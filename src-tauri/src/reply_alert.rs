use crate::{preferences, settings, State};
use serde_json::Value;
use tauri::{AppHandle, Manager};

pub fn new_completion(chat: &Value, event: &Value) -> bool {
    event["kind"] == "completed"
        && event["requestId"].is_string()
        && chat["messages"].as_array().is_some_and(|messages| {
            messages.iter().any(|m| {
                m["role"] == "assistant"
                    && m["requestId"] == event["requestId"]
                    && matches!(
                        m["status"].as_str(),
                        Some("queued" | "uploading" | "generating")
                    )
            })
        })
}

fn channels(settings: &Value, foreground: bool) -> (bool, bool) {
    (
        !foreground && settings["sound"] != false,
        !foreground && settings["notifications"] != false,
    )
}

pub fn foreground(app: &AppHandle) -> bool {
    let Some(window) = app.get_webview_window("main") else {
        return true;
    };
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        // WebView2 can own the keyboard focus inside the active top-level window.
        window
            .hwnd()
            .is_ok_and(|hwnd| hwnd == unsafe { GetForegroundWindow() })
    }
    #[cfg(not(windows))]
    {
        window.is_visible().unwrap_or(false)
            && !window.is_minimized().unwrap_or(false)
            && window.is_focused().unwrap_or(false)
    }
}

pub fn deliver(app: &AppHandle, provider: &str, foreground: bool) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let prefs = settings(&app.state::<State>());
    let (sound, notify) = channels(&prefs, foreground);
    if sound {
        let handle = app.clone();
        tauri::async_runtime::spawn_blocking(move || play(&handle));
    }
    if !notify {
        return;
    }
    let lang = preferences::language(&prefs);
    let name = match provider {
        "doubao" => preferences::text(lang, "豆包"),
        "qianwen" => preferences::text(lang, "千问"),
        "deepseek" => "DeepSeek",
        _ => "QuickAskAI",
    };
    let message = format!("{} · {}", name, preferences::text(lang, "回复已完成"));
    #[cfg(target_os = "macos")]
    {
        let count = UNREAD.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
        let _ = window.set_badge_count(Some(count));
    }
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        let id = app.config().identifier.clone();
        let raw = hwnd.0 as isize;
        tauri::async_runtime::spawn_blocking(move || windows_notice(raw, &id, &message));
    }
    #[cfg(target_os = "linux")]
    tauri::async_runtime::spawn_blocking(move || {
        let _ = std::process::Command::new("notify-send")
            .args([
                "--app-name=QuickAskAI",
                "--hint=boolean:suppress-sound:true",
                "QuickAskAI",
                &message,
            ])
            .status();
    });
}

#[cfg(target_os = "macos")]
static UNREAD: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);

pub fn clear_badge(_app: &AppHandle) {
    #[cfg(target_os = "macos")]
    if let Some(window) = _app.get_webview_window("main") {
        UNREAD.store(0, std::sync::atomic::Ordering::Relaxed);
        let _ = window.set_badge_count(None);
    }
}

// Two soft overlapping bell notes, mono 16-bit PCM. The short attack and release
// avoid clicks when the sound starts and ends.
fn chime() -> Vec<u8> {
    const RATE: u32 = 24000;
    let mut bytes = Vec::with_capacity((44 + RATE * 2) as usize);
    bytes.extend(b"RIFF");
    bytes.extend((36 + RATE * 2).to_le_bytes());
    bytes.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    bytes.extend(RATE.to_le_bytes());
    bytes.extend((2 * RATE).to_le_bytes());
    bytes.extend(b"\x02\0\x10\0data");
    bytes.extend((2 * RATE).to_le_bytes());
    for i in 0..RATE {
        let t = i as f64 / RATE as f64;
        let mut sample = 0.0;
        for (offset, frequency) in [(0.0, 659.25), (0.145, 987.77)] {
            let age = (t - offset).max(0.0);
            let phase = age * frequency * std::f64::consts::TAU;
            let envelope = (1.0 - (-140.0 * age).exp()) * (-6.4 * age).exp();
            sample += envelope * (phase.sin() + 0.13 * (2.01 * phase).sin());
        }
        let fade = ((1.0 - t) * 20.0).min(1.0);
        bytes.extend(((sample * fade * 7400.0) as i16).to_le_bytes());
    }
    bytes
}

fn play(_app: &AppHandle) {
    static SOUND: std::sync::LazyLock<Vec<u8>> = std::sync::LazyLock::new(chime);
    #[cfg(windows)]
    {
        use windows::{
            core::PCWSTR,
            Win32::Media::Audio::{PlaySoundW, SND_MEMORY, SND_NODEFAULT},
        };
        // PlaySound reads the in-memory WAV synchronously on this worker.
        unsafe {
            let _ = PlaySoundW(
                PCWSTR(SOUND.as_ptr().cast()),
                None,
                SND_MEMORY | SND_NODEFAULT,
            );
        }
    }
    #[cfg(not(windows))]
    {
        let file = _app.state::<State>().dir.join("reply-chime.wav");
        if std::fs::write(&file, SOUND.as_slice()).is_err() {
            return;
        }
        #[cfg(target_os = "macos")]
        let players = ["/usr/bin/afplay"];
        #[cfg(not(target_os = "macos"))]
        let players = ["paplay", "pw-play", "aplay"];
        for player in players {
            if std::process::Command::new(player)
                .arg(&file)
                .status()
                .is_ok_and(|status| status.success())
            {
                break;
            }
        }
    }
}

#[cfg(windows)]
fn toast(id: &str, message: &str) -> windows::core::Result<()> {
    use windows::{
        core::HSTRING,
        Data::Xml::Dom::XmlDocument,
        Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
        UI::Notifications::{ToastNotification, ToastNotificationManager},
    };
    unsafe {
        RoInitialize(RO_INIT_MULTITHREADED)?;
    }
    let result = (|| {
        let xml = XmlDocument::new()?;
        // Only bundled labels are shown. No message text or user input is interpolated.
        xml.LoadXml(&HSTRING::from(format!(r#"<toast><visual><binding template="ToastGeneric"><text>QuickAskAI</text><text>{message}</text></binding></visual><audio silent="true"/></toast>"#)))?;
        let notification = ToastNotification::CreateToastNotification(&xml)?;
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(id))?.Show(&notification)
    })();
    unsafe {
        RoUninitialize();
    }
    result
}

#[cfg(windows)]
fn windows_notice(raw: isize, id: &str, message: &str) {
    use windows::Win32::{
        Foundation::HWND,
        UI::{
            Shell::*,
            WindowsAndMessaging::{LoadIconW, IDI_INFORMATION},
        },
    };
    let installed = ["APPDATA", "PROGRAMDATA"]
        .into_iter()
        .filter_map(std::env::var_os)
        .any(|root| {
            std::path::PathBuf::from(root)
                .join(r"Microsoft\Windows\Start Menu\Programs\QuickAskAI.lnk")
                .is_file()
        });
    if installed && toast(id, message).is_ok() {
        return;
    }
    // A portable build has no registered Start Menu shortcut. Ask the Windows
    // notification area to display a silent balloon under a temporary icon.
    let mut data = NOTIFYICONDATAW {
        cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
        hWnd: HWND(raw as _),
        uID: 0x5141,
        uFlags: NIF_ICON | NIF_INFO,
        dwInfoFlags: NIIF_INFO | NIIF_NOSOUND,
        ..Default::default()
    };
    for (dest, src) in data.szInfoTitle.iter_mut().zip("QuickAskAI".encode_utf16()) {
        *dest = src;
    }
    for (dest, src) in data.szInfo.iter_mut().zip(message.encode_utf16()) {
        *dest = src;
    }
    unsafe {
        data.hIcon = LoadIconW(None, IDI_INFORMATION).unwrap_or_default();
        if !Shell_NotifyIconW(NIM_ADD, &data).as_bool() {
            let _ = Shell_NotifyIconW(NIM_MODIFY, &data);
        }
    }
    static LAST_NOTICE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let generation = LAST_NOTICE.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
    let window_id = data.uID;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(12)).await;
        if LAST_NOTICE.load(std::sync::atomic::Ordering::Relaxed) != generation {
            return;
        }
        let icon = NOTIFYICONDATAW {
            cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
            hWnd: HWND(raw as _),
            uID: window_id,
            ..Default::default()
        };
        unsafe {
            let _ = Shell_NotifyIconW(NIM_DELETE, &icon);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn background_channels_are_independent() {
        assert_eq!(channels(&json!({}), false), (true, true));
        for sound in [false, true] {
            for notifications in [false, true] {
                let prefs = json!({"sound":sound,"notifications":notifications});
                assert_eq!(channels(&prefs, true), (false, false));
                assert_eq!(channels(&prefs, false), (sound, notifications));
            }
        }
    }
    #[test]
    fn only_a_matching_live_reply_can_notify_once() {
        let mut chat =
            json!({"messages":[{"role":"assistant","requestId":"r","status":"generating"}]});
        let event = json!({"kind":"completed","requestId":"r"});
        assert!(new_completion(&chat, &event));
        for kind in ["delta", "error", "interrupted"] {
            assert!(!new_completion(
                &chat,
                &json!({"kind":kind,"requestId":"r"})
            ));
        }
        chat["messages"][0]["status"] = json!("complete");
        assert!(!new_completion(&chat, &event));
    }
    #[test]
    fn chime_has_valid_pcm_header_and_silent_edges() {
        let bytes = chime();
        assert_eq!(bytes.len(), 48044);
        assert_eq!(&bytes[..4], b"RIFF");
        assert_eq!(&bytes[44..46], &[0, 0]);
        assert_eq!(&bytes[48042..], &[0, 0]);
        assert!(bytes[1000..24000].iter().any(|v| *v != 0));
    }
}
