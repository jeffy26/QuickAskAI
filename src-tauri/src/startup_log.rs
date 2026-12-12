#[cfg(all(test, not(windows)))]
use std::io::Write;
use std::path::PathBuf;
#[cfg(not(test))]
use std::{
    fs::OpenOptions,
    io::Write,
    time::{SystemTime, UNIX_EPOCH},
};

fn path() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("ai.quickask.desktop")
        .join("startup.log")
}
#[cfg(test)]
pub fn write(_message: &str) {}

#[cfg(not(test))]
pub fn write(message: &str) {
    let path = path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > 128 * 1024) {
        let _ = std::fs::write(&path, "");
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let _ = writeln!(file, "{time} pid={} {message}", std::process::id());
    }
}
pub fn install() {
    write(&format!(
        "start {} cwd={:?}",
        env!("CARGO_PKG_VERSION"),
        std::env::current_dir()
    ));
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        write(&format!(
            "{info}\n{}",
            std::backtrace::Backtrace::force_capture()
        ));
        previous(info);
    }));
}

pub fn fatal(message: &str) -> ! {
    write(&format!("startup failed: {message}"));
    let text = format!(
        "应用暂时无法启动。\n\n{message}\n\n诊断日志：{}",
        path().display()
    );
    #[cfg(windows)]
    {
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(
                window: *mut std::ffi::c_void,
                text: *const u16,
                title: *const u16,
                kind: u32,
            ) -> i32;
        }
        let text: Vec<u16> = text.encode_utf16().chain(Some(0)).collect();
        let title: Vec<u16> = "QuickAskAI 启动失败"
            .encode_utf16()
            .chain(Some(0))
            .collect();
        unsafe {
            MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), 0x10010);
        }
    }
    #[cfg(not(windows))]
    {
        let _ = writeln!(std::io::stderr(), "{text}");
    }
    std::process::exit(1)
}
