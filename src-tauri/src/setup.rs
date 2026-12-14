//! Installer process. No chat IPC, main-window plugins, tray or global shortcut.
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

#[cfg(not(windows))]
mod unix;
type Result<T> = std::result::Result<T, &'static str>;

pub struct Plan {
    source: PathBuf,
    target: PathBuf,
    previous: Option<String>,
    installed: bool,
}

#[cfg(windows)]
pub fn preflight() -> Option<i32> {
    use std::os::windows::fs::OpenOptionsExt;
    if std::env::args_os().nth(1)?.to_str()? != "--quickask-backup" {
        return None;
    }
    let Some(dir) = std::env::args_os().nth(2).map(PathBuf::from) else {
        return Some(2);
    };
    // Don't terminate the running app or its browser. A locked executable
    // blocks replacement even if the main window was hidden in the tray.
    for name in ["quickaskai.exe", "quickask-node.exe"] {
        let file = dir.join(name);
        // Allow an updater-initiated restart to finish releasing the executable.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
        while file.exists()
            && std::fs::OpenOptions::new()
                .write(true)
                .share_mode(0)
                .open(&file)
                .is_err()
        {
            if std::time::Instant::now() >= deadline {
                return Some(11);
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }
    let Some(local) = std::env::var_os("LOCALAPPDATA") else {
        return Some(12);
    };
    Some(
        if crate::storage::before_upgrade(&PathBuf::from(local).join("ai.quickask.desktop")).is_ok()
        {
            0
        } else {
            12
        },
    )
}

#[cfg(not(windows))]
pub fn preflight() -> Option<i32> {
    None
}

#[cfg(windows)]
impl Plan {
    pub fn detect() -> Option<Self> {
        let mut args = std::env::args_os().skip(1);
        if args.next()? != "--quickask-setup" {
            return None;
        }
        let source = PathBuf::from(args.next()?);
        let target = PathBuf::from(args.next()?);
        let previous = args
            .next()
            .and_then(|s| s.into_string().ok())
            .filter(|v| !v.is_empty());
        Some(Self {
            source,
            target,
            previous,
            installed: false,
        })
    }

    fn install(&self, _app: &AppHandle) -> Result<()> {
        if !self.source.is_absolute()
            || !self.target.is_absolute()
            || self.target.as_os_str().len() > 210
        {
            return Err("failed");
        }
        // /D must be the last argument and NSIS explicitly requires no quotes,
        // including for paths containing spaces. No shell is involved.
        use std::os::windows::process::CommandExt;
        let status = Command::new(&self.source)
            .arg("/S")
            .raw_arg(format!("/D={}", self.target.display()))
            .status()
            .map_err(|_| "failed")?;
        match status.code() {
            Some(0) if self.target.join("quickaskai.exe").is_file() => Ok(()),
            Some(11) => Err("running"),
            Some(12) => Err("backup"),
            _ => Err("failed"),
        }
    }
    fn launch(&self, _portable: bool) -> Result<()> {
        Command::new(self.target.join("quickaskai.exe"))
            .current_dir(&self.target)
            .spawn()
            .map_err(|_| "launch")?;
        Ok(())
    }
}

fn in_folder(folder: &Path) -> PathBuf {
    let name = if cfg!(windows) {
        "QuickAskAI"
    } else if cfg!(target_os = "macos") {
        "QuickAskAI.app"
    } else {
        "QuickAskAI.AppImage"
    };
    if folder.file_name().is_some_and(|s| s == name) {
        folder.to_owned()
    } else {
        folder.join(name)
    }
}

#[tauri::command]
fn setup_plan(app: AppHandle) -> Result<serde_json::Value> {
    let state = app.state::<Mutex<Plan>>();
    let plan = state.lock().map_err(|_| "failed")?;
    #[cfg(windows)]
    let locale = match unsafe { windows::Win32::Globalization::GetUserDefaultUILanguage() } {
        0x404 | 0xc04 | 0x1404 => "zh-TW",
        lang => match lang & 0x3ff {
            4 => "zh",
            9 => "en",
            10 => "es",
            12 => "fr",
            17 => "ja",
            18 => "ko",
            25 => "ru",
            _ => "en",
        },
    };
    #[cfg(not(windows))]
    let locale = ""; // WebKit's preferred language
    Ok(
        serde_json::json!({"destination": plan.target,"previous":plan.previous,"portable":!cfg!(windows),"locale":locale}),
    )
}

#[tauri::command]
async fn setup_pick(app: AppHandle) -> Result<Option<PathBuf>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = app.dialog().file().blocking_pick_folder() else {
            return Ok(None);
        };
        let folder = folder.into_path().map_err(|_| "failed")?;
        let state = app.state::<Mutex<Plan>>();
        let mut plan = state.lock().map_err(|_| "failed")?;
        if plan.previous.is_some() || plan.installed {
            return Err("failed");
        }
        let target = in_folder(&folder);
        if target.is_symlink()
            || target.exists()
                && (!cfg!(windows)
                    || !target.is_dir()
                    || target.read_dir().map_err(|_| "failed")?.next().is_some())
        {
            return Err("occupied");
        }
        plan.target = target.clone();
        Ok(Some(target))
    })
    .await
    .map_err(|_| "failed")?
}

#[tauri::command]
async fn setup_install(app: AppHandle) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Mutex<Plan>>();
        let mut plan = state.try_lock().map_err(|_| "running")?;
        if plan.installed {
            return Err("failed");
        }
        plan.install(&app)?;
        plan.installed = true;
        Ok(())
    })
    .await
    .map_err(|_| "failed")?
}
#[tauri::command]
fn setup_launch(app: AppHandle, portable: bool) -> Result<()> {
    {
        let state = app.state::<Mutex<Plan>>();
        let plan = state.try_lock().map_err(|_| "running")?;
        if !plan.installed && (!portable || cfg!(windows)) {
            return Err("failed");
        }
        plan.launch(portable)?;
    }
    app.exit(0);
    Ok(())
}
#[tauri::command]
fn setup_drag(window: tauri::WebviewWindow) {
    let _ = window.start_dragging();
}
#[tauri::command]
fn setup_minimize(window: tauri::WebviewWindow) {
    let _ = window.minimize();
}
#[tauri::command]
fn setup_close(window: tauri::WebviewWindow) {
    let _ = window.close();
}

pub fn run(mut context: tauri::Context<tauri::Wry>, plan: Plan) {
    context.config_mut().app.windows.clear();
    tauri::Builder::default()
        .manage(Mutex::new(plan))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            setup_plan,
            setup_pick,
            setup_install,
            setup_launch,
            setup_drag,
            setup_minimize,
            setup_close
        ])
        .setup(|app| {
            let window =
                WebviewWindowBuilder::new(app, "setup", WebviewUrl::App("setup.html".into()))
                    .title("QuickAskAI")
                    .inner_size(540., 410.)
                    .resizable(false)
                    .decorations(false)
                    .transparent(true)
                    .center()
                    .build()?;
            let handle = app.handle().clone();
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    if handle.state::<Mutex<Plan>>().try_lock().is_err() {
                        api.prevent_close()
                    }
                }
            });
            Ok(())
        })
        .run(context)
        .expect("QuickAskAI setup failed");
}
