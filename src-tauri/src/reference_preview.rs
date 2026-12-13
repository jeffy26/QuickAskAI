use tauri::{
    webview::{NewWindowResponse, PermissionResponse, WebviewBuilder},
    window::WindowBuilder,
    AppHandle, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewUrl,
};

const WINDOW: &str = "reference-preview";
const HEADER: &str = "reference-header";
const PAGE: &str = "reference-page";
const HEADER_HEIGHT: f64 = 50.0;
static OPEN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn allowed(url: &Url) -> bool {
    matches!(url.scheme(), "https" | "http")
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|host| {
            !matches!(
                host.trim_end_matches('.'),
                "tauri.localhost" | "ipc.localhost"
            )
        })
}

pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_window(WINDOW) {
        let _ = window.destroy();
    }
}

pub fn allows_command(webview: &str, command: &str) -> bool {
    webview == "main" || (webview == HEADER && command == "close_reference_preview")
}

#[tauri::command]
pub async fn open_reference_preview(
    caller: Webview,
    url: String,
    title: Option<String>,
) -> Result<(), String> {
    if caller.label() != "main" {
        return Err("请从当前对话打开引用。".into());
    }
    let url = super::external_link::web_url(&url)?;
    let app = caller.app_handle();
    let prefs = super::settings(&app.state::<super::State>());
    let language = super::preferences::language(&prefs);
    let dev_origin = app.config().build.dev_url.as_ref().map(Url::origin);
    let can_navigate =
        move |target: &Url| allowed(target) && dev_origin.as_ref() != Some(&target.origin());
    if !can_navigate(&url) {
        return Err("此地址无法在引用窗口中打开。".into());
    }
    let _opening = OPEN.lock().await;
    let parent = caller.window();
    if !parent.is_visible().unwrap_or(false) {
        return Err("请先打开对话窗口。".into());
    }
    let monitor = parent.current_monitor().ok().flatten();
    let (width, height) = monitor.as_ref().map_or((900.0, 650.0), |monitor| {
        let work = monitor
            .work_area()
            .size
            .to_logical::<f64>(monitor.scale_factor());
        (
            (work.width - 40.0).clamp(320.0, 900.0),
            (work.height - 40.0).clamp(240.0, 650.0),
        )
    });
    let mut query = Url::parse("https://local.invalid/").expect("constant URL");
    let host = url.host_str().unwrap_or_default();
    query
        .query_pairs_mut()
        .append_pair("previewHost", host)
        .append_pair("lang", language)
        .append_pair(
            "previewTitle",
            &title
                .filter(|value| !value.trim().is_empty())
                .unwrap_or_else(|| host.into())
                .chars()
                .take(180)
                .collect::<String>(),
        );
    if let Some(existing) = app.get_window(WINDOW) {
        let header = app
            .get_webview(HEADER)
            .ok_or("引用窗口正在关闭，请重试。")?;
        let page = app.get_webview(PAGE).ok_or("引用窗口正在关闭，请重试。")?;
        let mut location = header.url().map_err(|error| error.to_string())?;
        if location.scheme() == "about" {
            return Err("引用窗口正在加载，请重试。".into());
        }
        location.set_query(query.query());
        header
            .navigate(location)
            .map_err(|error| error.to_string())?;
        page.navigate(url).map_err(|error| error.to_string())?;
        return existing.set_focus().map_err(|error| error.to_string());
    }
    let header_url = WebviewUrl::App(format!("index.html?{}", query.query().unwrap_or("")).into());
    let window = WindowBuilder::new(app, WINDOW)
        .parent(&parent)
        .map_err(|error| error.to_string())?
        .title(format!(
            "QuickAskAI · {}",
            super::preferences::text(language, "引用预览")
        ))
        .decorations(false)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .inner_size(width, height)
        .center()
        .build()
        .map_err(|error| error.to_string())?;
    let build_views = || -> tauri::Result<()> {
        let logical = window
            .inner_size()?
            .to_logical::<f64>(window.scale_factor()?);
        window.add_child(
            WebviewBuilder::new(HEADER, header_url),
            LogicalPosition::new(0.0, 0.0),
            LogicalSize::new(logical.width, HEADER_HEIGHT),
        )?;
        window.add_child(
            WebviewBuilder::new(PAGE, WebviewUrl::External(url))
                .incognito(true)
                .devtools(false)
                .general_autofill_enabled(false)
                .on_permission_request(|_, _| PermissionResponse::Deny)
                .on_download(|_, _| false)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_navigation(can_navigate),
            LogicalPosition::new(0.0, HEADER_HEIGHT),
            LogicalSize::new(logical.width, logical.height - HEADER_HEIGHT),
        )?;
        window.show()?;
        window.set_focus()
    };
    if let Err(error) = build_views() {
        let _ = window.destroy();
        return Err(error.to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn close_reference_preview(caller: Webview) -> Result<(), String> {
    if caller.label() != HEADER {
        return Err("请从引用窗口关闭。".into());
    }
    let app = caller.app_handle();
    caller
        .window()
        .destroy()
        .map_err(|error| error.to_string())?;
    if let Some(parent) = app.get_webview_window("main") {
        let _ = parent.set_focus();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{allowed, Url};

    #[test]
    fn preview_navigates_to_public_pages_and_rejects_app_origins() {
        assert!(allowed(&Url::parse("https://example.com/weather").unwrap()));
        for url in [
            "https://tauri.localhost./",
            "http://ipc.localhost/",
            "https://user@example.com/",
            "file:///C:/local",
            "mailto:a@example.com",
        ] {
            assert!(!allowed(&Url::parse(url).unwrap()), "{url}");
        }
    }
}
