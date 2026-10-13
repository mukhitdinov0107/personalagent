import AppKit
import SwiftUI

@main
struct PersonalOSApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate

    var body: some Scene {
        let model = delegate.model

        Window("Personal OS", id: "main") {
            MainView()
                .appEnvironment(model)
                .onAppearCaptureOpenWindow(model)
        }
        .defaultSize(width: 1280, height: 820)
        .commands { AppCommands(model: model) }

        Window("Momentum", id: "momentum") {
            MomentumView()
                .appEnvironment(model)
                .onAppearCaptureOpenWindow(model)
        }
        .defaultSize(width: 760, height: 700)
        .windowResizability(.contentMinSize)

        MenuBarExtra {
            MenuBarView()
                .appEnvironment(model)
        } label: {
            MenuBarLabel()
                .environment(model.store)
        }
        .menuBarExtraStyle(.window)

        Settings {
            SettingsView()
                .appEnvironment(model)
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    @MainActor let model: AppModel

    @MainActor override init() {
        Prefs.registerDefaults()
        model = AppModel()
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        MainActor.assumeIsolated { model.launch() }
    }

    func applicationWillTerminate(_ notification: Notification) {
        MainActor.assumeIsolated { model.shutdown() }
    }

    /// Closing the window keeps the app in the menu bar and the notch.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    /// Clicking the Dock icon with no window open brings the main window back.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows { MainActor.assumeIsolated { model.showMain() } }
        return true
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        MainActor.assumeIsolated { urls.forEach(model.handle) }
    }
}

extension View {
    /// Every object the app's views read.
    func appEnvironment(_ model: AppModel) -> some View {
        environment(model)
            .environment(model.server)
            .environment(model.store)
            .environment(model.director)
            .environment(model.coach)
            .environment(model.router)
    }

    func onAppearCaptureOpenWindow(_ model: AppModel) -> some View {
        modifier(CaptureOpenWindow(model: model))
    }
}

private struct CaptureOpenWindow: ViewModifier {
    let model: AppModel
    @Environment(\.openWindow) private var openWindow

    func body(content: Content) -> some View {
        content.onAppear { model.openWindowAction = openWindow }
    }
}

/// Menu commands. The web view keeps its own keys (⌘K, ⌘J, ⌘⇧↵ …); these add the native ones.
struct AppCommands: Commands {
    let model: AppModel

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("New task…") { model.capture.show() }
                .keyboardShortcut("n")
            Button("Open Personal OS") { model.showMain() }
                .keyboardShortcut("0")
        }
        CommandMenu("Go") {
            ForEach(Array(Self.pages.enumerated()), id: \.offset) { index, page in
                Button(page.title) { model.showMain(path: page.path) }
                    .keyboardShortcut(KeyEquivalent(Character("\(index + 1)")), modifiers: .command)
            }
            Divider()
            Button("Back") { model.router.goBack() }.keyboardShortcut("[")
            Button("Forward") { model.router.goForward() }.keyboardShortcut("]")
            Button("Reload page") { model.router.reload() }.keyboardShortcut("r")
        }
        CommandMenu("Focus") {
            Button("Start focus on the Now task") {
                if let next = model.store.glance?.next {
                    model.coach.perform(.startTask(next.id, minutes: model.coach.sessionMinutes(for: next)))
                }
            }
            Button("Complete task and end session") { model.coach.perform(.completeFocus) }
            Button("End session") { model.coach.perform(.stopFocus) }
            Button("Take a break") { model.coach.perform(.startBreak) }
            Divider()
            Button("Show the island") { model.director.togglePinned() }
            Button("Momentum") { model.showMomentum() }
                .keyboardShortcut("m", modifiers: [.command, .shift])
        }
    }

    static let pages: [(title: String, path: String)] = [
        ("Today", "/"), ("Tasks", "/tasks"), ("Calendar", "/calendar"), ("University", "/university"),
        ("Projects", "/projects"), ("Goals & habits", "/goals"), ("Review", "/analytics"), ("Assistant", "/ai"),
        ("Settings", "/settings"),
    ]
}
