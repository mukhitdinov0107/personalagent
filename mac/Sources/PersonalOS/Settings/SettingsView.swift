import AppKit
import ServiceManagement
import SwiftUI

/// The Mac app's own settings. Everything about tasks, the profile and the assistant stays in the
/// web app's Settings page; this is only what the Mac adds.
struct SettingsView: View {
    var body: some View {
        TabView {
            GeneralSettings().tabItem { Label("General", systemImage: "gearshape") }
            IslandSettings().tabItem { Label("Island", systemImage: "capsule.tophalf.filled") }
            FocusSettings().tabItem { Label("Focus", systemImage: "scope") }
            ServerSettings().tabItem { Label("Server", systemImage: "server.rack") }
        }
        .frame(width: 560)
        .scenePadding()
    }
}

// MARK: - General

private struct GeneralSettings: View {
    @Environment(AppModel.self) private var app
    @AppStorage(Pref.showInDock.key) private var showInDock = true
    @AppStorage(Pref.dockBadge.key) private var dockBadge = false
    @AppStorage(Pref.notifications.key) private var notifications = true
    @AppStorage(Pref.captureHotKey.key) private var captureKey = HotKeyPreset.optionSpace.rawValue
    @AppStorage(Pref.glanceHotKey.key) private var glanceKey = HotKeyPreset.optionShiftSpace.rawValue
    @AppStorage(Pref.morningBrief.key) private var morning = true
    @AppStorage(Pref.morningTime.key) private var morningTime = "08:30"
    @AppStorage(Pref.eveningWrap.key) private var evening = true
    @AppStorage(Pref.eveningTime.key) private var eveningTime = "21:00"
    @State private var openAtLogin = SMAppService.mainApp.status == .enabled
    @State private var loginError: String?

    var body: some View {
        Form {
            Section {
                Toggle("Open at login", isOn: $openAtLogin)
                    .onChange(of: openAtLogin) { _, on in setOpenAtLogin(on) }
                if let loginError { Text(loginError).font(.caption).foregroundStyle(Theme.bad) }
                Toggle("Show in the Dock", isOn: $showInDock)
                Toggle("Show the count due today on the Dock icon", isOn: $dockBadge)
                    .disabled(!showInDock)
                Toggle("Notify me about new Inbox items", isOn: $notifications)
            }
            Section("Keyboard") {
                Picker("New task from anywhere", selection: $captureKey) {
                    ForEach(HotKeyPreset.allCases) { Text($0.label).tag($0.rawValue) }
                }
                Picker("Open the island", selection: $glanceKey) {
                    ForEach(HotKeyPreset.allCases) { Text($0.label).tag($0.rawValue) }
                }
            }
            Section {
                HStack {
                    Toggle("Morning brief after", isOn: $morning)
                    Spacer()
                    TimeField(value: $morningTime).disabled(!morning)
                }
                HStack {
                    Toggle("Evening wrap-up after", isOn: $evening)
                    Spacer()
                    TimeField(value: $eveningTime).disabled(!evening)
                }
            } header: {
                Text("Rituals")
            } footer: {
                Text("Each shows once a day in the island, the first time you're at the Mac after its time.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
        .onChange(of: showInDock) { _, _ in app.applyPreferences() }
        .onChange(of: dockBadge) { _, _ in app.applyPreferences() }
        .onChange(of: captureKey) { _, _ in app.applyPreferences() }
        .onChange(of: glanceKey) { _, _ in app.applyPreferences() }
    }

    private func setOpenAtLogin(_ on: Bool) {
        do {
            if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
            loginError = nil
        } catch {
            loginError = "Couldn't change this: \(error.localizedDescription) Moving the app to Applications usually fixes it."
            openAtLogin = SMAppService.mainApp.status == .enabled
        }
    }
}

/// An "HH:MM" setting edited as a time.
private struct TimeField: View {
    @Binding var value: String

    var body: some View {
        DatePicker("", selection: Binding(get: { date }, set: { value = Self.format($0) }), displayedComponents: .hourAndMinute)
            .labelsHidden()
            .frame(width: 90)
    }

    private var date: Date {
        let parts = value.split(separator: ":").compactMap { Int($0) }
        return Calendar.current.date(bySettingHour: parts.first ?? 8, minute: parts.count > 1 ? parts[1] : 0, second: 0, of: Date()) ?? Date()
    }

    private static func format(_ date: Date) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
    }
}

// MARK: - Island

private struct IslandSettings: View {
    @Environment(AppModel.self) private var app
    @AppStorage(Pref.islandEnabled.key) private var enabled = true
    @AppStorage(Pref.islandHoverGlance.key) private var hover = true
    @AppStorage(Pref.islandCelebrations.key) private var celebrations = true
    @AppStorage(Pref.islandHaptics.key) private var haptics = true
    @AppStorage(Pref.islandSounds.key) private var sounds = false
    @AppStorage(Pref.eventHeadsUp.key) private var headsUp = true
    @AppStorage(Pref.eventLeadMinutes.key) private var lead = 10

    var body: some View {
        Form {
            Section {
                Toggle("Show the island at the top of the screen", isOn: $enabled)
                    .onChange(of: enabled) { _, _ in app.applyPreferences() }
                Toggle("Open it when the pointer rests on it", isOn: $hover)
                    .disabled(!enabled)
            } footer: {
                Text("On a MacBook with a notch the island grows out of the notch. On other displays it appears at the top center only when it has something to show.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            Section("Moments") {
                Toggle("Mark completions, closed rings and streaks", isOn: $celebrations)
                Toggle("Tap the trackpad", isOn: $haptics)
                Toggle("Play sounds", isOn: $sounds)
                Toggle("Count down to the next event", isOn: $headsUp)
                Stepper(value: $lead, in: 2...30) {
                    Text("Start \(Fmt.minutes(lead)) before it")
                }
                .disabled(!headsUp)
            }
            Section("Try it") {
                HStack(spacing: 8) {
                    Button("Completion") { preview(.completed(title: "Email Prof. Lee", done: 2, goal: 3)) }
                    Button("Closed ring") { preview(.ringClosed(.focus)) }
                    Button("Streak") { preview(.streak(days: 6, best: 9)) }
                    Button("Morning brief") { preview(.morning(app.coach.morningBrief(Date()))) }
                }
                .disabled(!enabled)
            }
        }
        .formStyle(.grouped)
    }

    private func preview(_ kind: IslandAlert.Kind) {
        app.director.show(IslandAlert(kind: kind, duration: 5, priority: 9))
        app.coach.feedback(.milestone)
    }
}

// MARK: - Focus

private struct FocusSettings: View {
    @Environment(LiveStore.self) private var store
    @AppStorage(Pref.focusMinutes.key) private var minutes = 25
    @AppStorage(Pref.breakMinutes.key) private var breakMinutes = 5
    @AppStorage(Pref.driftGuard.key) private var driftGuard = true
    @AppStorage(Pref.idleMinutes.key) private var idle = 15
    @AppStorage(Pref.shortcutOnStart.key) private var onStart = ""
    @AppStorage(Pref.shortcutOnEnd.key) private var onEnd = ""
    @State private var apps: [String] = Prefs.strings(.driftApps)
    @State private var shortcuts: [String] = []

    var body: some View {
        Form {
            Section("Sessions") {
                Stepper(value: $minutes, in: 10...120, step: 5) { Text("Without an estimate, start \(Fmt.minutes(minutes))") }
                Stepper(value: $breakMinutes, in: 3...30) { Text("Breaks last \(Fmt.minutes(breakMinutes))") }
                if let goals = store.momentum?.goals {
                    Stepper(value: Binding(get: { goals.focusMin }, set: { v in Task { await store.setGoals(focusMin: v) } }), in: 15...720, step: 15) {
                        Text("Daily focus goal \(Fmt.minutes(goals.focusMin))")
                    }
                    Stepper(value: Binding(get: { goals.tasks }, set: { v in Task { await store.setGoals(tasks: v) } }), in: 1...30) {
                        Text("Daily task goal \(goals.tasks)")
                    }
                }
            }
            Section {
                Toggle("Ask when a distracting app stays in front", isOn: $driftGuard)
                ForEach(apps, id: \.self) { id in
                    HStack {
                        AppRow(bundleId: id)
                        Spacer()
                        Button { remove(id) } label: { Image(systemName: "minus.circle") }
                            .buttonStyle(.borderless)
                            .help("Remove from the list")
                    }
                }
                Button("Add an app…", action: addApp)
            } header: {
                Text("Staying on track")
            } footer: {
                Text("After 8 seconds in one of these apps during a session, the island offers to take you back. The app only reads which app is in front.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            Section {
                Picker("Check in after no input for", selection: $idle) {
                    Text("Never").tag(0)
                    ForEach([5, 10, 15, 20, 30, 45], id: \.self) { Text(Fmt.minutes($0)).tag($0) }
                }
            }
            Section {
                Picker("When a session starts, run", selection: $onStart) {
                    Text("Nothing").tag("")
                    ForEach(shortcuts, id: \.self) { Text($0).tag($0) }
                }
                Picker("When it ends, run", selection: $onEnd) {
                    Text("Nothing").tag("")
                    ForEach(shortcuts, id: \.self) { Text($0).tag($0) }
                }
            } header: {
                Text("Shortcuts")
            } footer: {
                Text("For example, a shortcut that turns on a Focus mode and one that turns it off.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
        .task { shortcuts = await ShortcutRunner.list() }
    }

    private func remove(_ id: String) {
        apps.removeAll { $0 == id }
        Prefs.set(apps, .driftApps)
    }

    private func addApp() {
        let panel = NSOpenPanel()
        panel.directoryURL = URL(fileURLWithPath: "/Applications")
        panel.allowedContentTypes = [.application]
        panel.allowsMultipleSelection = true
        guard panel.runModal() == .OK else { return }
        for url in panel.urls {
            if let id = Bundle(url: url)?.bundleIdentifier, !apps.contains(id) { apps.append(id) }
        }
        Prefs.set(apps, .driftApps)
    }
}

private struct AppRow: View {
    let bundleId: String

    var body: some View {
        let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId)
        HStack(spacing: 8) {
            if let url {
                Image(nsImage: NSWorkspace.shared.icon(forFile: url.path)).resizable().frame(width: 18, height: 18)
                Text(FileManager.default.displayName(atPath: url.path).replacingOccurrences(of: ".app", with: ""))
            } else {
                Image(systemName: "app.dashed").frame(width: 18)
                Text(bundleId).foregroundStyle(.secondary)
                Text("Not installed").font(.caption).foregroundStyle(.tertiary)
            }
        }
    }
}

// MARK: - Server

private struct ServerSettings: View {
    @Environment(ServerController.self) private var server
    @AppStorage(Pref.projectPath.key) private var projectPath = Prefs.bundledProjectPath
    @AppStorage(Pref.port.key) private var port = 3100
    @AppStorage(Pref.startServer.key) private var startServer = true
    @AppStorage(Pref.lanMode.key) private var lanMode = true
    @State private var agentInstalled = LoginAgent.isInstalled
    @State private var agentError: String?

    var body: some View {
        Form {
            Section {
                HStack(spacing: 8) {
                    Circle().fill(dotColor).frame(width: 8, height: 8)
                    Text(server.state.headline).fontWeight(.medium)
                    if server.state.isOnline {
                        Text(server.managed ? "Started by this app" : "Started outside this app").foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("Reconnect") { Task { await server.connect(autostart: false) } }
                }
                if let detail = server.state.detail {
                    Text(detail).font(.caption).foregroundStyle(.secondary)
                }
                if server.state.isOnline, !server.managed {
                    Text("To update a server you started in Terminal, stop it there, then use Rebuild and restart here, or rebuild and start it in Terminal.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                HStack {
                    if server.managed {
                        Button("Restart") { Task { await server.restart() } }
                        Button("Stop") { server.stop() }
                    } else if !server.state.isOnline {
                        Button("Start") { Task { await server.start() } }.disabled(!server.canManage)
                    }
                    if server.managed || !server.state.isOnline {
                        Button("Rebuild and restart") { Task { await server.rebuildAndRestart() } }
                            .disabled(!server.canManage)
                            .help("Builds the current source, then starts it")
                    }
                    Spacer()
                    Link("Open in the browser", destination: server.baseURL)
                }
            }
            Section("Where it runs") {
                LabeledContent("Project folder") {
                    HStack {
                        Text(projectPath).lineLimit(1).truncationMode(.middle).foregroundStyle(.secondary)
                        Button("Choose…", action: chooseFolder)
                    }
                }
                LabeledContent("Port") {
                    TextField("Port", value: $port, format: .number.grouping(.never))
                        .frame(width: 80)
                        .multilineTextAlignment(.trailing)
                }
                Toggle("Start the server when it's not running", isOn: $startServer)
                Toggle("Open it to devices on your network", isOn: $lanMode)
            }
            Section {
                Toggle("Keep the server running, even when this app is closed", isOn: $agentInstalled)
                    .onChange(of: agentInstalled) { _, on in setAgent(on) }
                if let agentError { Text(agentError).font(.caption).foregroundStyle(Theme.bad) }
            } footer: {
                Text("Starts it at login and restarts it if it stops, so your phone can always reach it. Stop a server you started in Terminal first, since both want the same port.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            if !server.logs.isEmpty {
                Section("Log") {
                    LogView(lines: server.logs).frame(height: 160)
                }
            }
        }
        .formStyle(.grouped)
    }

    private var dotColor: Color {
        switch server.state {
        case .online: return Theme.good
        case .checking, .starting, .building: return Theme.warn
        default: return Theme.bad
        }
    }

    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.directoryURL = URL(fileURLWithPath: projectPath)
        if panel.runModal() == .OK, let url = panel.url { projectPath = url.path }
    }

    private func setAgent(_ on: Bool) {
        do {
            if on {
                try LoginAgent.install(projectPath: Prefs.projectPath, port: Prefs.port, lan: Prefs.bool(.lanMode))
            } else {
                LoginAgent.uninstall()
            }
            agentError = nil
        } catch {
            agentError = error.localizedDescription
            agentInstalled = LoginAgent.isInstalled
        }
        Task {
            try? await Task.sleep(for: .seconds(3))
            await server.connect(autostart: false)
        }
    }
}
