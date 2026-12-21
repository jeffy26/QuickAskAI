import AppKit
import ApplicationServices

let pid = pid_t(CommandLine.arguments[1])!
guard let app = NSRunningApplication(processIdentifier: pid) else {
    fatalError("QuickAskAI quit before the login test")
}
let expected = CommandLine.arguments[2]
let action = CommandLine.arguments[3]
let target = AXUIElementCreateApplication(pid)
func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return value
}
func findButton(_ element: AXUIElement, depth: Int) -> Bool {
    if depth > 30 { return false }
    if let role = attribute(element, "AXRole") as? String, role == "AXButton" {
        for attr in ["AXTitle", "AXDescription"] {
            let label = attribute(element, attr) as? String ?? ""
            if label == expected {
                print("Found button: \(expected)")
                if action == "check" { return true }
                return AXUIElementPerformAction(element, kAXPressAction as CFString) == .success
            }
        }
    }
    let children = attribute(element, "AXChildren") as? [AXUIElement] ?? []
    return children.contains { findButton($0, depth: depth+1) }
}
if AXIsProcessTrusted() {
    for _ in 1...35 {
        if findButton(target, depth: 0) { exit(0) }
        Thread.sleep(forTimeInterval: 0.6)
    }
}
fatalError("Could not find button: \(expected)")
