pub fn web_url(value: &str) -> Result<tauri::Url, String> {
    let url = tauri::Url::parse(value).map_err(|_| "链接地址无效".to_string())?;
    if !matches!(url.scheme(), "https" | "http") || url.host_str().is_none() {
        return Err("仅支持打开网页链接".into());
    }
    Ok(url)
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let url = web_url(&url)?;
    #[cfg(windows)]
    {
        use std::ffi::c_void;
        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                window: *mut c_void,
                operation: *const u16,
                file: *const u16,
                parameters: *const u16,
                directory: *const u16,
                show: i32,
            ) -> isize;
        }
        let operation: Vec<u16> = "open\0".encode_utf16().collect();
        let target: Vec<u16> = url.as_str().encode_utf16().chain(Some(0)).collect();
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                operation.as_ptr(),
                target.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        if result <= 32 {
            return Err("无法打开系统浏览器".into());
        }
    }
    #[cfg(not(windows))]
    {
        let program = if cfg!(target_os = "macos") {
            "open"
        } else {
            "xdg-open"
        };
        std::process::Command::new(program)
            .arg(url.as_str())
            .spawn()
            .map_err(|_| "无法打开系统浏览器".to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::web_url;
    #[test]
    fn accepts_only_web_links() {
        assert!(web_url("https://example.com/a?x=1&y=2#part").is_ok());
        assert!(web_url("http://example.com/").is_ok());
        for value in [
            "javascript:alert(1)",
            "file:///C:/test",
            "data:text/html,hi",
            "cmd://test",
            "not a link",
        ] {
            assert!(web_url(value).is_err(), "{value}");
        }
    }
}
