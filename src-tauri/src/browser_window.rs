// A short-lived native helper runs before Tauri/single-instance initialization.
// It controls only the PID verified by the browser worker, without compiling
// PowerShell/C# each time a login window is shown or hidden.
pub fn run_helper() -> Option<i32> {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) != Some("--browser-window") {
        return None;
    }
    let pid = args
        .get(2)
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|value| *value > 0);
    let visible = match args.get(3).map(String::as_str) {
        Some("show") => Some(true),
        Some("hide") => Some(false),
        _ => None,
    };
    let (Some(pid), Some(visible)) = (pid, visible) else {
        return Some(2);
    };
    #[cfg(windows)]
    {
        Some(if windows::set_visibility(pid, visible) {
            0
        } else {
            1
        })
    }
    #[cfg(not(windows))]
    {
        let _ = (pid, visible);
        Some(2)
    }
}

#[cfg(windows)]
mod windows {
    use std::ffi::c_void;
    type Window = *mut c_void;
    const SWP_ASYNCWINDOWPOS: u32 = 0x4000;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_SHOWWINDOW: u32 = 0x0040;
    const SWP_HIDEWINDOW: u32 = 0x0080;
    const SW_RESTORE: i32 = 9;
    struct Operation {
        pid: u32,
        windows: Vec<Window>,
    }

    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(
            callback: unsafe extern "system" fn(Window, isize) -> i32,
            data: isize,
        ) -> i32;
        fn GetWindowThreadProcessId(window: Window, pid: *mut u32) -> u32;
        fn GetClassNameW(window: Window, name: *mut u16, capacity: i32) -> i32;
        fn ShowWindowAsync(window: Window, command: i32) -> i32;
        fn SetWindowPos(
            window: Window,
            after: Window,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            flags: u32,
        ) -> i32;
        fn IsWindowVisible(window: Window) -> i32;
        fn IsIconic(window: Window) -> i32;
    }
    unsafe extern "system" fn visit(window: Window, data: isize) -> i32 {
        let operation = &mut *(data as *mut Operation);
        let mut pid = 0;
        GetWindowThreadProcessId(window, &mut pid);
        if pid == operation.pid {
            let mut name = [0u16; 256];
            let length = GetClassNameW(window, name.as_mut_ptr(), name.len() as i32);
            if length > 0
                && String::from_utf16_lossy(&name[..length as usize]) == "Chrome_WidgetWin_1"
            {
                operation.windows.push(window);
            }
        }
        1
    }
    pub fn set_visibility(pid: u32, visible: bool) -> bool {
        let mut operation = Operation {
            pid,
            windows: Vec::new(),
        };
        if unsafe { EnumWindows(visit, &mut operation as *mut Operation as isize) } == 0 {
            return false;
        }
        if operation.windows.is_empty() {
            return !visible;
        }
        // This helper itself is started with SW_HIDE. ShowWindow can inherit
        // that startup state and hide the browser even when SW_SHOW was passed.
        // SetWindowPos changes visibility without inheriting startup show flags.
        for &window in &operation.windows {
            let flags = SWP_ASYNCWINDOWPOS
                | SWP_NOACTIVATE
                | SWP_NOSIZE
                | SWP_NOMOVE
                | SWP_NOZORDER
                | if visible {
                    SWP_SHOWWINDOW
                } else {
                    SWP_HIDEWINDOW
                };
            if unsafe { SetWindowPos(window, std::ptr::null_mut(), 0, 0, 0, 0, flags) } == 0 {
                return false;
            }
        }
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(1500);
        loop {
            let applied = operation.windows.iter().all(|&window| unsafe {
                if visible {
                    IsWindowVisible(window) != 0 && IsIconic(window) == 0
                } else {
                    IsWindowVisible(window) == 0
                }
            });
            if applied || std::time::Instant::now() >= deadline {
                return applied;
            }
            if visible {
                for &window in &operation.windows {
                    if unsafe { IsIconic(window) } != 0 {
                        unsafe {
                            ShowWindowAsync(window, SW_RESTORE);
                        }
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }
}
