use super::*;
use std::fs;
use uuid::Uuid;

fn record() -> Option<PathBuf> {
    Some(dirs::data_local_dir()?.join("ai.quickask.desktop/installed.json"))
}

fn installed() -> Option<(PathBuf, String)> {
    let (path, version): (PathBuf, String) =
        serde_json::from_slice(&fs::read(record()?).ok()?).ok()?;
    if !path.is_absolute() || !path.exists() || in_folder(&path) != path {
        return None;
    }
    #[cfg(target_os = "macos")]
    let version = bundle_version(&path).unwrap_or(version);
    Some((path, version))
}

#[cfg(target_os = "macos")]
fn source() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let bundle = exe.parent()?.parent()?.parent()?;
    if !bundle.ends_with("QuickAskAI.app") {
        return None;
    }
    Some(bundle.to_owned())
}
#[cfg(target_os = "linux")]
fn source() -> Option<PathBuf> {
    let path = PathBuf::from(std::env::var_os("APPIMAGE")?);
    if !path.is_absolute()
        || !path.is_file()
        || !std::env::current_exe()
            .ok()?
            .starts_with(std::env::var_os("APPDIR").map(PathBuf::from)?)
    {
        return None;
    }
    Some(path)
}

#[cfg(target_os = "macos")]
fn bundle_version(path: &Path) -> Option<String> {
    let read = |key: &str| {
        let output = Command::new("/usr/bin/plutil")
            .args(["-extract", key, "raw", "-o", "-"])
            .arg(path.join("Contents/Info.plist"))
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        Some(String::from_utf8_lossy(&output.stdout).trim().to_owned())
    };
    if read("CFBundleIdentifier")?.as_str() != "ai.quickask.desktop" {
        return None;
    }
    read("CFBundleShortVersionString")
}

impl Plan {
    pub fn detect() -> Option<Self> {
        if cfg!(debug_assertions) || std::env::args_os().any(|arg| arg == "--quickask-portable") {
            return None;
        }
        let source = source()?;
        let home = dirs::home_dir()?;
        let default = in_folder(&home.join("Applications"));
        let prior = installed();
        // An AppImage can have been replaced by the built-in updater.
        #[cfg(target_os = "linux")]
        if let Some((path, version)) = &prior {
            if path == &source && version != env!("CARGO_PKG_VERSION") {
                if let (Some(file), Ok(bytes)) = (
                    record(),
                    serde_json::to_vec(&(path, env!("CARGO_PKG_VERSION"))),
                ) {
                    let _ = fs::write(file, bytes);
                }
            }
        }
        if source == default
            || source.starts_with("/Applications")
            || source.starts_with("/opt")
            || source.starts_with("/usr")
            || prior.as_ref().is_some_and(|(p, _)| p == &source)
        {
            return None;
        }
        #[cfg(target_os = "macos")]
        let prior = prior.or_else(|| {
            [
                PathBuf::from("/Applications/QuickAskAI.app"),
                default.clone(),
            ]
            .into_iter()
            .find_map(|p| bundle_version(&p).map(|v| (p, v)))
        });
        let (target, previous) = match prior {
            Some((p, v)) => (p, Some(v)),
            None => (default, None),
        };
        Some(Self {
            source,
            target,
            previous,
            installed: false,
        })
    }

    pub(super) fn install(&self, app: &AppHandle) -> Result<()> {
        let data = app.path().app_local_data_dir().map_err(|_| "failed")?;
        crate::storage::before_upgrade(&data).map_err(|_| "backup")?;
        let parent = self.target.parent().ok_or("failed")?;
        fs::create_dir_all(parent).map_err(|_| "failed")?;
        fs::create_dir_all(&data).map_err(|_| "failed")?;
        if self.target.is_symlink() || self.target == self.source {
            return Err("occupied");
        }
        if self.target.exists() {
            #[cfg(target_os = "macos")]
            if bundle_version(&self.target).is_none() {
                return Err("occupied");
            }
            #[cfg(target_os = "linux")]
            if !self.target.is_file() || !installed().is_some_and(|(p, _)| p == self.target) {
                return Err("occupied");
            }
        }
        let temp = parent.join(format!(".quickaskai-{}", Uuid::new_v4()));
        #[cfg(target_os = "linux")]
        {
            // The staging file is adjacent so the final rename is atomic.
            use std::os::unix::fs::PermissionsExt;
            let result = (|| -> std::io::Result<()> {
                let mut output = fs::File::create_new(&temp)?;
                std::io::copy(&mut fs::File::open(&self.source)?, &mut output)?;
                output.set_permissions(fs::Permissions::from_mode(0o755))?;
                output.sync_all()?;
                fs::rename(&temp, &self.target)
            })();
            if result.is_err() {
                let _ = fs::remove_file(temp);
                return Err("failed");
            }
        }
        #[cfg(target_os = "macos")]
        {
            let copied = Command::new("/usr/bin/ditto")
                .arg(&self.source)
                .arg(&temp)
                .status()
                .is_ok_and(|s| s.success());
            if !copied || bundle_version(&temp).as_deref() != Some(env!("CARGO_PKG_VERSION")) {
                let _ = fs::remove_dir_all(&temp);
                return Err("failed");
            }
            let old = parent.join(format!(".quickaskai-old-{}", Uuid::new_v4()));
            let replace = self.target.exists();
            if replace {
                fs::rename(&self.target, &old).map_err(|_| "failed")?;
            }
            if fs::rename(&temp, &self.target).is_err() {
                if replace {
                    let _ = fs::rename(&old, &self.target);
                }
                let _ = fs::remove_dir_all(&temp);
                return Err("failed");
            }
            if replace {
                let _ = fs::remove_dir_all(old);
            }
        }
        let meta =
            serde_json::to_vec(&(&self.target, env!("CARGO_PKG_VERSION"))).map_err(|_| "failed")?;
        fs::write(data.join("installed.json"), meta).map_err(|_| "failed")?;
        Ok(())
    }

    pub(super) fn launch(&self, portable: bool) -> Result<()> {
        let file = if portable { &self.source } else { &self.target };
        #[cfg(target_os = "macos")]
        let mut cmd = {
            let mut command = Command::new("/usr/bin/open");
            command.arg("-n").arg(file).arg("--args");
            command
        };
        #[cfg(target_os = "linux")]
        let mut cmd = {
            let mut command = Command::new(file);
            for key in [
                "APPDIR",
                "APPIMAGE",
                "ARGV0",
                "LD_LIBRARY_PATH",
                "GSETTINGS_SCHEMA_DIR",
                "GDK_PIXBUF_MODULE_FILE",
                "GIO_MODULE_DIR",
            ] {
                command.env_remove(key);
            }
            command
        };
        if portable {
            cmd.arg("--quickask-portable");
        }
        cmd.spawn().map_err(|_| "launch")?;
        Ok(())
    }
}
