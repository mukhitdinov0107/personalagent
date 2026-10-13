import AppKit

/// Notices when a distracting app (Settings › Focus) stays in front during a focus session and asks
/// once whether to go back. It reads only which app is frontmost, which needs no permission, and
/// never closes or hides anything.
@MainActor
final class DriftGuard {
    var isFocusing: () -> Bool = { false }
    var onDrift: (String, String) -> Void = { _, _ in }

    /// How long a distracting app has to stay in front before it counts: a glance at a message
    /// isn't drift.
    var grace: TimeInterval = 8

    private var returnTo: NSRunningApplication?
    private var pending: Task<Void, Never>?
    private var allowedUntil = Date.distantPast
    private var nudged = Set<String>()
    private(set) var drifts = 0

    func start() {
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
        ) { [weak self] note in
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            MainActor.assumeIsolated { self?.activated(app) }
        }
    }

    /// A new session: every app gets one nudge again.
    func reset() {
        nudged.removeAll()
        drifts = 0
        allowedUntil = .distantPast
    }

    func allow(minutes: Int) {
        allowedUntil = Date().addingTimeInterval(TimeInterval(minutes * 60))
    }

    /// Back to the app that was in front before the distraction.
    func returnToWork() {
        if let app = returnTo, !app.isTerminated {
            app.activate()
        } else if let frontmost = NSWorkspace.shared.frontmostApplication, isDistracting(frontmost) {
            frontmost.hide()
        }
    }

    private func activated(_ app: NSRunningApplication?) {
        pending?.cancel()
        guard let app, let bundleId = app.bundleIdentifier else { return }
        guard isDistracting(app) else {
            if bundleId != Bundle.main.bundleIdentifier { returnTo = app }
            return
        }
        guard Prefs.bool(.driftGuard), isFocusing(), Date() > allowedUntil, !nudged.contains(bundleId) else { return }
        pending = Task { [weak self] in
            try? await Task.sleep(for: .seconds(self?.grace ?? 8))
            guard !Task.isCancelled, let self,
                  NSWorkspace.shared.frontmostApplication?.bundleIdentifier == bundleId,
                  self.isFocusing() else { return }
            self.nudged.insert(bundleId)
            self.drifts += 1
            self.onDrift(app.localizedName ?? "An app", bundleId)
        }
    }

    private func isDistracting(_ app: NSRunningApplication) -> Bool {
        guard let id = app.bundleIdentifier else { return false }
        return Prefs.strings(.driftApps).contains(id)
    }
}
