//! Static, unprivileged runner for the inline artifact frame. Generated
//! documents never enter the native command path or the app's origin.
use tauri::{
    http::{Request, Response},
    UriSchemeContext, Wry,
};

const CSP: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
const RUNNER: &str = include_str!("artifact-runner.html");

// WebView2 also runs initialization scripts in subframes. Give only the
// trusted, top-level application document Tauri's authenticated transport.
pub fn top_frame_ipc() -> String {
    include_str!("top-frame-ipc.js").replace(
        "__DEV__",
        if cfg!(debug_assertions) {
            "true"
        } else {
            "false"
        },
    )
}

pub fn serve(ctx: UriSchemeContext<'_, Wry>, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    if ctx.webview_label() != "main"
        || request.method() != "GET"
        || request.uri().path() != "/runner"
    {
        return Response::builder().status(404).body(Vec::new()).unwrap();
    }
    Response::builder()
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Content-Security-Policy", CSP)
        .header("X-Content-Type-Options", "nosniff")
        .header("X-DNS-Prefetch-Control", "off")
        .header("Referrer-Policy", "no-referrer")
        .header("Cache-Control", "no-store")
        .header("Permissions-Policy","camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), display-capture=(), payment=(), usb=(), fullscreen=()")
        .body(RUNNER.as_bytes().to_vec()).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runner_has_no_native_access_or_external_resources() {
        assert!(RUNNER.contains(r#"sandbox="allow-scripts""#));
        assert!(!RUNNER.contains("allow-same-origin"));
        assert!(!RUNNER.contains("__TAURI"));
        for rule in [
            "default-src 'none'",
            "connect-src 'none'",
            "form-action 'none'",
            "frame-src 'none'",
            "worker-src 'none'",
        ] {
            assert!(CSP.contains(rule));
        }
        let ipc = top_frame_ipc();
        assert!(ipc.find("window !== window.top").unwrap() < ipc.find("__INVOKE_KEY__").unwrap());
        assert!(!ipc.contains("__DEV__"));
    }
}
