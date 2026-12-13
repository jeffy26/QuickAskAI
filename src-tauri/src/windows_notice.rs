use serde_json::Value;
use std::sync::Mutex;
use tauri::{
    image::Image, AppHandle, Manager, PhysicalPosition, Webview, WebviewUrl, WebviewWindowBuilder,
};

struct Notices {
    unread: u32,
    sequence: u64,
    current: Option<(String, String)>,
}

static NOTICES: Mutex<Notices> = Mutex::new(Notices {
    unread: 0,
    sequence: 0,
    current: None,
});

// Draw the number at the icon's native resolution so the shell can scale it
// to the tray's current DPI. Three by five glyphs stay legible at 16px.
fn badge(count: u32) -> tauri::Result<Image<'static>> {
    let base = Image::from_bytes(include_bytes!("../icons/icon.png"))?;
    if count == 0 {
        return Ok(base);
    }
    let w = base.width();
    let h = base.height();
    let mut rgba = base.rgba().to_vec();
    let digits = [
        [7, 5, 5, 5, 7],
        [2, 6, 2, 2, 7],
        [7, 1, 7, 4, 7],
        [7, 1, 7, 1, 7],
        [5, 5, 7, 1, 1],
        [7, 4, 7, 1, 7],
        [7, 4, 7, 5, 7],
        [7, 1, 2, 2, 2],
        [7, 5, 7, 5, 7],
        [7, 5, 7, 1, 7],
    ];
    let glyph = digits[count.min(9) as usize];
    for y in 0..h {
        for x in 0..w {
            let dx = (x as f32 + 0.5) * 16.0 / w as f32 - 11.5;
            let dy = (y as f32 + 0.5) * 16.0 / h as f32 - 4.5;
            let distance = dx * dx + dy * dy;
            if distance > 21.0 {
                continue;
            }
            let col = (dx + if count > 9 { 3.5 } else { 1.5 }).floor() as i32;
            let row = (dy + 2.5).floor() as i32;
            let plus = count > 9
                && ((col == 5 && (1..=3).contains(&row)) || (row == 2 && (4..=6).contains(&col)));
            let white = plus
                || ((0..3).contains(&col)
                    && (0..5).contains(&row)
                    && (glyph[row as usize] & (4 >> col)) != 0);
            let color = if white || distance > 18.5 {
                [255, 255, 255, 255]
            } else {
                [228, 44, 72, 255]
            };
            let offset = ((y * w + x) * 4) as usize;
            rgba[offset..offset + 4].copy_from_slice(&color);
        }
    }
    Ok(Image::new_owned(rgba, w, h))
}

fn update_tray(app: &AppHandle, count: u32) {
    if let Some(tray) = app.tray_by_id("quickaskai") {
        if let Ok(icon) = badge(count) {
            let _ = tray.set_icon(Some(icon));
        }
        let tooltip = if count == 0 {
            "QuickAskAI".to_owned()
        } else {
            format!("QuickAskAI · {count}")
        };
        let _ = tray.set_tooltip(Some(tooltip));
    }
}

fn close(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.destroy();
    }
}

pub fn clear(app: &AppHandle) {
    let current = {
        let mut notices = NOTICES.lock().unwrap();
        if notices.unread == 0 {
            return;
        }
        notices.unread = 0;
        notices.current.take()
    };
    if let Some((label, _)) = current {
        close(app, &label);
    }
    update_tray(app, 0);
}

pub fn publish(app: &AppHandle, provider: &str, conversation_id: &str, prefs: &Value) {
    let (label, old, count) = {
        let mut notices = NOTICES.lock().unwrap();
        notices.sequence += 1;
        notices.unread = notices.unread.saturating_add(1);
        let label = format!("reply-notice-{}", notices.sequence);
        let old = notices
            .current
            .replace((label.clone(), conversation_id.to_owned()));
        (label, old, notices.unread)
    };
    if let Some((previous, _)) = old {
        close(app, &previous);
    }
    update_tray(app, count);
    if crate::reply_alert::foreground(app) {
        clear(app);
        return;
    }
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    let Some(monitor) = main
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| main.primary_monitor().ok().flatten())
    else {
        return;
    };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let x = area.position.x + (area.size.width as i32 - (344.0 * scale).round() as i32).max(0);
    let y = area.position.y + (area.size.height as i32 - (100.0 * scale).round() as i32).max(0);
    let mut query = tauri::Url::parse("https://local.invalid/").unwrap();
    query
        .query_pairs_mut()
        .append_pair("replyNotice", provider)
        .append_pair("lang", crate::preferences::language(prefs))
        .append_pair("theme", prefs["theme"].as_str().unwrap_or("system"));
    let url = WebviewUrl::App(format!("index.html?{}", query.query().unwrap()).into());
    let popup = WebviewWindowBuilder::new(app, &label, url)
        .title("QuickAskAI")
        .inner_size(336.0, 92.0)
        .position(x as f64 / scale, y as f64 / scale)
        .decorations(false)
        .resizable(false)
        .shadow(false)
        .transparent(true)
        .visible(false)
        .focusable(false)
        .focused(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .build();
    let Ok(window) = popup else {
        crate::startup_log::write("Reply notification window could not open");
        return;
    };
    let _ = window.set_position(PhysicalPosition::new(x, y));
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(8)).await;
        close(&handle, &label);
    });
}

#[tauri::command]
pub async fn notice_action(caller: Webview, action: String) {
    let app = caller.app_handle();
    let current = NOTICES.lock().unwrap().current.clone();
    let Some((label, chat)) = current.filter(|(label, _)| label == caller.label()) else {
        close(app, caller.label());
        return;
    };
    match action.as_str() {
        "ready" => {
            if crate::reply_alert::foreground(app) {
                clear(app);
                return;
            }
            if let Ok(hwnd) = caller.window().hwnd() {
                use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
                unsafe {
                    let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                }
            }
        }
        "open" => {
            close(app, &label);
            crate::show_chat(app, Some(&chat));
        }
        "dismiss" => close(app, &label),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn numbered_icons_are_distinct_and_clearing_restores_original() {
        let plain = badge(0).unwrap();
        assert_eq!(
            plain.rgba(),
            Image::from_bytes(include_bytes!("../icons/icon.png"))
                .unwrap()
                .rgba()
        );
        assert_ne!(plain.rgba(), badge(1).unwrap().rgba());
        assert_ne!(badge(1).unwrap().rgba(), badge(2).unwrap().rgba());
        assert_ne!(badge(9).unwrap().rgba(), badge(10).unwrap().rgba());
    }
}
