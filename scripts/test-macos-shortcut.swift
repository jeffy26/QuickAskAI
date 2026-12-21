// Run against the mounted package's Finder copy on a disposable macOS runner.
import AppKit
import CoreGraphics

let pid = pid_t(CommandLine.arguments[1])!
guard let app = NSRunningApplication(processIdentifier: pid) else {
    fatalError("QuickAskAI exited during startup")
}

func visible() -> Bool {
    let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
    let windows = info as? [[String: Any]] ?? []
    return windows.contains { row in
        guard (row[kCGWindowOwnerPID as String] as? Int32) == pid,
              let bounds = row[kCGWindowBounds as String] as? [String: Any],
              let width = bounds["Width"] as? Double else { return false }
        return width > 400
    }
}

func expect(_ label: String, _ condition: () -> Bool) {
    let deadline = Date().addingTimeInterval(8)
    while Date() < deadline {
        RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        if condition() {
            print("PASS: \(label)")
            return
        }
    }
    fatalError("Timeout: \(label)")
}

func toggle() {
    for down in [true, false] {
        let event = CGEvent(keyboardEventSource: nil, virtualKey: 49, keyDown: down)!
        event.flags = [.maskControl, .maskAlternate]
        event.post(tap: .cghidEventTap)
    }
}

expect("Visible chat window") { visible() }
guard CGPreflightPostEventAccess() else {
    print("::warning::macOS denied synthetic keyboard input. Verified registration and window startup only.")
    exit(0)
}
app.activate(options: [.activateIgnoringOtherApps])
expect("QuickAskAI is frontmost") { app.isActive }
toggle()
expect("Control+Option+Space hides the focused panel") { !visible() }
toggle()
expect("Control+Option+Space restores the panel") { visible() && app.isActive }
if let finder = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first {
    finder.activate(options: [.activateIgnoringOtherApps])
    expect("Finder is frontmost") { finder.isActive }
    toggle()
    expect("Control+Option+Space brings a background panel forward") { visible() && app.isActive }
}
