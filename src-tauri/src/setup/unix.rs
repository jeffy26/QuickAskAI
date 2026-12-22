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

#[cfg(target_os = "macos")]
fn portable_record() -> Option<PathBuf> {
    Some(record()?.with_file_name("portable-version"))
}

#[cfg(target_os = "macos")]
fn offer_setup(source: &Path, installed: Option<&str>, portable: Option<&str>) -> bool {
    let current = env!("CARGO_PKG_VERSION");
    // The DMG puts the app at the volume root. Finder copies, custom folders
    // and macOS App Translocation paths must all start the chat directly.
    if source.parent().and_then(Path::parent) != Some(Path::new("/Volumes"))
        || portable == Some(current)
    {
        return false;
    }
    match installed {
        None => true,
        Some(version) => semver::Version::parse(version)
            .is_ok_and(|old| old < semver::Version::parse(current).unwrap()),
    }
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
        #[cfg(target_os = "macos")]
        {
            let portable = portable_record().and_then(|file| fs::read_to_string(file).ok());
            if !offer_setup(&source, previous.as_deref(), portable.as_deref()) {
                return None;
            }
        }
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
        #[cfg(target_os = "macos")]
        if portable {
            if let Some(file) = portable_record() {
                let _ = fs::create_dir_all(file.parent().unwrap())
                    .and_then(|_| fs::write(file, env!("CARGO_PKG_VERSION")));
            }
        }
        Ok(())
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn installer_only_offers_newer_disk_images() {
        let dmg = Path::new("/Volumes/QuickAskAI 1/QuickAskAI.app");
        let current = env!("CARGO_PKG_VERSION");
        assert!(offer_setup(dmg, None, None));
        assert!(offer_setup(dmg, Some("0.0.1"), Some("0.0.1")));
        assert!(!offer_setup(dmg, Some(current), None));
        assert!(!offer_setup(dmg, Some("99.0.0"), None));
        assert!(!offer_setup(dmg, None, Some(current)));
        assert!(!offer_setup(dmg, Some("0.0.1"), Some(current)));
        for path in [
            "/Applications/QuickAskAI.app",
            "/Users/test/Downloads/QuickAskAI.app",
            "/Volumes/External/Applications/QuickAskAI.app",
            "/private/var/folders/id/AppTranslocation/token/d/QuickAskAI.app",
        ] {
            assert!(!offer_setup(Path::new(path), Some("0.0.1"), None));
        }
    }
}
