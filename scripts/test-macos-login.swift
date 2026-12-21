import AppKit
import ApplicationServices

let pid = pid_t(CommandLine.arguments[1])!
guard let app = NSRunningApplication(processIdentifier: pid) else {
    fatalError("QuickAskAI quit before the login test")
}
let target = AXUIElementCreateApplication(pid)
func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return value
}
func pressLogin(_ element: AXUIElement, depth: Int) -> Bool {
    if depth > 30 { return false }
    if let role = attribute(element, "AXRole") as? String, role == "AXButton" {
        for attr in ["AXTitle", "AXDescription"] {
            let label = attribute(element, attr) as? String ?? ""
            if label == "Sign in DeepSeek" || label == "登录 DeepSeek" {
                print("Found DeepSeek login button")
                return AXUIElementPerformAction(element, kAXPressAction as CFString) == .success
            }
        }
    }
    let children = attribute(element, "AXChildren") as? [AXUIElement] ?? []
    return children.contains { pressLogin($0, depth: depth+1) }
}
if AXIsProcessTrusted() {
    for _ in 1...5 {
        if pressLogin(target, depth: 0) { exit(0) }
        Thread.sleep(forTimeInterval: 0.6)
    }
}
guard CGPreflightPostEventAccess(), app.isActive else {
    fatalError("Unable to post a local click")
}
let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String:Any]] ?? []
for row in windows {
    guard (row[kCGWindowOwnerPID as String] as? Int32) == pid,
          let bounds = row[kCGWindowBounds as String] as? [String: Any],
          let w = bounds["Width"] as? Double, w > 400,
          let h = bounds["Height"] as? Double,
          let x = bounds["X"] as? Double, let y = bounds["Y"] as? Double else { continue }
    print("Clicking local QuickAskAI footer in \(w) x \(h) window")
    let point = CGPoint(x:x+w-91, y:y+h-41)
    for type in [CGEventType.leftMouseDown, CGEventType.leftMouseUp] {
        CGEvent(mouseEventSource:nil, mouseType:type, mouseCursorPosition:point, mouseButton:.left)?.post(tap:.cghidEventTap)
    }
    exit(0)
}
fatalError("Missing main window")
