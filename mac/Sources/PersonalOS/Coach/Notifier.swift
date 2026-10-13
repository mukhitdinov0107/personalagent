import Foundation
import UserNotifications

/// macOS notifications for what shouldn't wait for a glance at the notch: Inbox nudges from the
/// server, and the island's moments when the island is off. Clicking one opens its page.
@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    var onOpen: (String) -> Void = { _ in }

    /// Notification Center needs a real app bundle; `swift run` has none.
    private var available: Bool { Bundle.main.bundleIdentifier != nil && Bundle.main.bundlePath.hasSuffix(".app") }

    func setUp() {
        guard available else { return }
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    func post(id: String, title: String, body: String?, path: String?) {
        guard available, Prefs.bool(.notifications) else { return }
        let content = UNMutableNotificationContent()
        content.title = title
        if let body, !body.isEmpty { content.body = body }
        if let path { content.userInfo = ["path": path] }
        content.sound = Prefs.bool(.islandSounds) ? .default : nil
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list])
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler completionHandler: @escaping () -> Void) {
        let path = response.notification.request.content.userInfo["path"] as? String
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                if let path { self.onOpen(path) }
            }
        }
        completionHandler()
    }
}

/// Runs one of the user's Shortcuts by name, e.g. one that turns on a Focus mode when a session
/// starts and off when it ends (Settings › Focus).
enum ShortcutRunner {
    static func run(_ name: String) {
        let name = name.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return }
        DispatchQueue.global(qos: .utility).async {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/shortcuts")
            p.arguments = ["run", name]
            p.standardOutput = FileHandle.nullDevice
            p.standardError = FileHandle.nullDevice
            try? p.run()
            p.waitUntilExit()
        }
    }

    /// The user's shortcuts, for the Settings picker.
    static func list() async -> [String] {
        await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .utility).async {
                let p = Process()
                let pipe = Pipe()
                p.executableURL = URL(fileURLWithPath: "/usr/bin/shortcuts")
                p.arguments = ["list"]
                p.standardOutput = pipe
                p.standardError = FileHandle.nullDevice
                do {
                    try p.run()
                    let data = pipe.fileHandleForReading.readDataToEndOfFile()
                    p.waitUntilExit()
                    let names = String(decoding: data, as: UTF8.self).split(separator: "\n").map(String.init).filter { !$0.isEmpty }
                    continuation.resume(returning: names.sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending })
                } catch {
                    continuation.resume(returning: [])
                }
            }
        }
    }
}
