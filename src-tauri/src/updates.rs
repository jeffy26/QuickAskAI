use crate::{rpc, State};
use serde_json::{json, Value};
use std::{process::Stdio, time::Duration};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::{process::Command, sync::Mutex, time::timeout};

const REPO: &str = "jeffy26/QuickAskAI";

#[derive(Default)]
pub struct Pending(Mutex<Option<(Update, bool)>>);

// Only a user-initiated check without a public release can fall back to gh.
// Use the CLI's own session. Never read, store or forward a GitHub token.
async fn private_asset(name: &str, tag: Option<&str>) -> Result<Vec<u8>, &'static str> {
    let mut cmd = Command::new(github_cli());
    cmd.args([
        "release",
        "download",
        "--repo",
        &format!("github.com/{REPO}"),
        "--pattern",
        name,
        "--output",
        "-",
    ]);
    if let Some(tag) = tag {
        cmd.arg(tag);
    }
    cmd.env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        cmd.creation_flags(0x08000000);
        // gh uses environment proxies, unlike the native updater.
        if std::env::var_os("HTTPS_PROXY").is_none() {
            if let Ok(key) = windows_registry::CURRENT_USER
                .open(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")
            {
                if key.get_u32("ProxyEnable") == Ok(1) {
                    if let Ok(server) = key.get_string("ProxyServer") {
                        if server.parse::<std::net::SocketAddr>().is_ok() {
                            cmd.env("HTTPS_PROXY", format!("http://{server}"));
                        }
                    }
                }
            }
        }
    }
    let limit = if tag.is_some() { 600 } else { 30 };
    let result = timeout(Duration::from_secs(limit), cmd.output())
        .await
        .map_err(|_| "network")?
        .map_err(|_| "cli")?;
    if !result.status.success() {
        return Err("cli");
    }
    Ok(result.stdout)
}

fn github_cli() -> std::path::PathBuf {
    let mut dirs =
        std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect::<Vec<_>>();
    #[cfg(target_os = "macos")]
    dirs.extend(["/opt/homebrew/bin".into(), "/usr/local/bin".into()]);
    #[cfg(windows)]
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        dirs.push(std::path::PathBuf::from(local).join(
            "Microsoft/WinGet/Packages/GitHub.cli_Microsoft.Winget.Source_8wekyb3d8bbwe/bin",
        ));
    }
    dirs.into_iter()
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(if cfg!(windows) { "gh.exe" } else { "gh" }))
        .find(|path| path.is_file())
        .unwrap_or_default()
}

fn asset_name(version: &str, url: &str) -> Result<String, &'static str> {
    let suffix = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => "windows-x86_64-setup.exe",
        ("linux", "x86_64") => "linux-x86_64.AppImage",
        ("macos", "aarch64") => "darwin-aarch64.app.tar.gz",
        ("macos", "x86_64") => "darwin-x86_64.app.tar.gz",
        _ => return Err("platform"),
    };
    let name = format!("QuickAskAI-{version}-{suffix}");
    if url != format!("https://github.com/{REPO}/releases/download/v{version}/{name}") {
        return Err("manifest");
    }
    Ok(name)
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Value, &'static str> {
    let state = app.state::<Pending>();
    let mut pending = state.0.try_lock().map_err(|_| "busy")?;
    *pending = None;
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "platform")?;
    let (update, private) = match updater.check().await {
        Ok(result) => (result, false),
        // GitHub hides private releases behind a not-found response.
        Err(tauri_plugin_updater::Error::ReleaseNotFound) => {
            if !github_cli().is_file() {
                return Err("cli");
            }
            let manifest = private_asset("latest.json", None).await?;
            let result = updater
                .restore_update(serde_json::from_slice(&manifest).map_err(|_| "manifest")?)
                .map_err(|_| "manifest")?;
            (result, true)
        }
        Err(_) => return Err("network"),
    };
    let Some(mut update) = update else {
        return Ok(Value::Null);
    };
    asset_name(&update.version, update.download_url.as_str())?;
    update.timeout = Some(Duration::from_secs(600));
    let info = json!({"version": update.version, "notes": update.body});
    *pending = Some((update, private));
    Ok(info)
}

fn ensure_idle(app: &AppHandle) -> Result<(), &'static str> {
    let state = app.state::<State>();
    let db = state.db.lock().map_err(|_| "busy")?;
    let active: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM conversations WHERE json_extract(payload, '$.status') IN ('queued','uploading','generating'))",
        [], |row| row.get(0)).map_err(|_| "busy")?;
    if active {
        return Err("busy");
    }
    Ok(())
}

#[tauri::command]
pub async fn install_update(app: AppHandle, version: String) -> Result<(), &'static str> {
    let state = app.state::<Pending>();
    let mut pending = state.0.try_lock().map_err(|_| "busy")?;
    let (update, private) = pending
        .take()
        .filter(|(u, _)| u.version == version)
        .ok_or("manifest")?;
    ensure_idle(&app)?;
    let bytes = if private {
        let name = asset_name(&version, update.download_url.as_str())?;
        private_asset(&name, Some(&format!("v{version}"))).await?
    } else {
        update
            .download(|_, _| {}, || {})
            .await
            .map_err(|_| "download")?
    };
    update.verify(&bytes).map_err(|_| "download")?;
    ensure_idle(&app)?;
    let app_state = app.state::<State>();
    // Windows backs up inside NSIS, including installs started outside the app.
    #[cfg(not(windows))]
    crate::storage::before_upgrade(&app_state.dir).map_err(|_| "backup")?;
    if app_state.engine.lock().await.is_some() {
        let _ = timeout(Duration::from_secs(6), rpc(&app, "shutdown", json!({}))).await;
        if let Some(mut engine) = app_state.engine.lock().await.take() {
            if timeout(Duration::from_secs(2), engine.child.wait())
                .await
                .is_err()
            {
                let _ = engine.child.kill().await;
            }
        }
    }
    update.install(bytes).map_err(|_| "install")?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_matching_version_platform_and_repository() {
        let url = match (std::env::consts::OS, std::env::consts::ARCH) {
            ("windows", _) => "windows-x86_64-setup.exe",
            ("linux", _) => "linux-x86_64.AppImage",
            ("macos", "aarch64") => "darwin-aarch64.app.tar.gz",
            _ => "darwin-x86_64.app.tar.gz",
        };
        let url =
            format!("https://github.com/{REPO}/releases/download/v1.2.3/QuickAskAI-1.2.3-{url}");
        assert!(asset_name("1.2.3", &url).is_ok());
        assert!(asset_name("1.2.2", &url).is_err());
        assert!(asset_name("1.2.3", &url.replace(REPO, "someone/else")).is_err());
        assert!(asset_name("1.2.3", &format!("{url}?next=1")).is_err());
    }
}
