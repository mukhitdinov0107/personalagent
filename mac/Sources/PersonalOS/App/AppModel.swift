import AppKit
import Observation
import SwiftUI

/// Owns the app's parts and wires them together: server → store → coach → island, plus the web
/// router, capture panel, hot keys and Dock. One instance, made by the app delegate.
@MainActor @Observable
final class AppModel {
    @ObservationIgnored let server = ServerController()
    @ObservationIgnored let store: LiveStore
    @ObservationIgnored let director: IslandDirector
    @ObservationIgnored let coach: Coach
    @ObservationIgnored let router = WebRouter()
    @ObservationIgnored let capture: CaptureController
    @ObservationIgnored let widgets: WidgetBridge
    @ObservationIgnored private var island: IslandController?
    /// The app that was in front before this one, to hand focus back after a widget action.
    @ObservationIgnored private var previousApp: NSRunningApplication?
    /// Captured from a SwiftUI view, so code outside views can open the app's windows.
    @ObservationIgnored var openWindowAction: OpenWindowAction?

    init() {
        store = LiveStore(server: server)
        director = IslandDirector(store: store)
        coach = Coach(store: store, director: director)
        capture = CaptureController(store: store, coach: coach)
        widgets = WidgetBridge(store: store, coach: coach)
    }

    func launch() {
        coach.openPath = { [weak self] path in self?.showMain(path: path) }
        coach.showMomentum = { [weak self] in self?.showMomentum() }
        coach.attach()
        store.onMutation = { [weak self] in self?.router.refreshPage() }

        let island = IslandController(director: director, store: store, coach: coach)
        island.install()
        self.island = island

        applyPreferences()
        trackDockBadge()
        widgets.start()
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            MainActor.assumeIsolated {
                if let app, app.bundleIdentifier != Bundle.main.bundleIdentifier { self?.previousApp = app }
            }
        }
        Task {
            await server.connect()
            await store.refreshAll()
            store.start()
        }
    }

    func shutdown() {
        store.stop()
        server.shutdown()
    }

    /// Re-reads the settings that change the app's shape: Dock icon, island, hot keys.
    func applyPreferences() {
        NSApp.setActivationPolicy(Prefs.bool(.showInDock) ? .regular : .accessory)
        island?.setVisible(Prefs.bool(.islandEnabled))
        HotKeyCenter.shared.register(id: 1, preset: HotKeyPreset(rawValue: Prefs.string(.captureHotKey)) ?? .off) { [weak self] in
            self?.capture.toggle()
        }
        HotKeyCenter.shared.register(id: 2, preset: HotKeyPreset(rawValue: Prefs.string(.glanceHotKey)) ?? .off) { [weak self] in
            guard let self, Prefs.bool(.islandEnabled) else { return }
            self.director.togglePinned()
            if Prefs.bool(.islandHaptics) { NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now) }
        }
        updateDockBadge()
    }

    // MARK: Windows

    func showMain(path: String? = nil) {
        if let path { router.open(path) }
        NSApp.activate()
        if let window = NSApp.windows.first(where: { $0.identifier?.rawValue == "main" }) {
            window.makeKeyAndOrderFront(nil)
        } else {
            openWindowAction?(id: "main")
        }
    }

    func showMomentum() {
        NSApp.activate()
        if let window = NSApp.windows.first(where: { $0.identifier?.rawValue == "momentum" }) {
            window.makeKeyAndOrderFront(nil)
        } else {
            openWindowAction?(id: "momentum")
        }
    }

    // MARK: Deep links

    /// personalos://open/calendar, personalos://capture?text=…, personalos://momentum open things.
    /// personalos://do/… changes data (the widgets' buttons) and needs the widget key, which a web
    /// page can't know; without it the link only brings the app forward.
    func handle(_ url: URL) {
        guard url.scheme == "personalos" else { return }
        switch url.host {
        case "do":
            guard let action = WidgetLink(doURL: url), WidgetLink.isSigned(url, key: WidgetBridge.actionKey) else {
                showMain()
                return
            }
            perform(action)
        case "open":
            let rest = url.path.isEmpty ? "/" : url.path
            let query = url.query.map { "?\($0)" } ?? ""
            showMain(path: rest + query)
        case "capture":
            let text = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "text" }?.value
            capture.show(prefill: text)
        case "momentum":
            showMomentum()
        default:
            showMain()
        }
    }

    /// A widget button: do it, let the island confirm it, and hand focus back to the app that had
    /// it (opening the link brought this one forward), unless a window of ours is in use.
    private func perform(_ action: WidgetLink) {
        let returnTo = previousApp
        Task {
            if !server.state.isOnline {
                await server.connect(autostart: false)
                await store.refreshAll()
            }
            switch action {
            case let .startTask(id, minutes): coach.perform(.startTask(id, minutes: minutes))
            case .completeFocus: coach.perform(.completeFocus)
            case .stopFocus: coach.perform(.stopFocus)
            case .completeTask(let id):
                let title = store.glance.flatMap { g in ([g.next.map { ($0.id, $0.title) }] + g.upNext.map { ($0.id, $0.title) }).compactMap { $0 }.first { $0.0 == id }?.1 }
                await store.completeTask(id, title: title ?? "Task")
            case let .habit(id, done): await store.setHabit(id, done: done)
            case .open, .capture, .momentum: break
            }
            let ourWindowInUse = NSApp.windows.contains { $0.isVisible && $0.isKeyWindow && ($0.identifier?.rawValue == "main" || $0.identifier?.rawValue == "momentum") }
            if !ourWindowInUse { returnTo?.activate() }
        }
    }

    // MARK: Dock

    private func trackDockBadge() {
        withObservationTracking {
            _ = store.shell?.counts.today
        } onChange: { [weak self] in
            Task { @MainActor in
                self?.updateDockBadge()
                self?.trackDockBadge()
            }
        }
    }

    private func updateDockBadge() {
        let due = store.shell?.counts.today ?? 0
        NSApp.dockTile.badgeLabel = Prefs.bool(.dockBadge) && due > 0 ? "\(due)" : nil
    }
}
