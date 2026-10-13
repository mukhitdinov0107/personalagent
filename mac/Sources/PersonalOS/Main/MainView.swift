import SwiftUI

/// The main window: the full web app, with a native toolbar for navigation, the running session,
/// Momentum and capture. While the server is away a native screen says why and offers to start it.
struct MainView: View {
    @Environment(ServerController.self) private var server
    @Environment(WebRouter.self) private var router
    @Environment(LiveStore.self) private var store
    @Environment(AppModel.self) private var app

    var body: some View {
        ZStack {
            if router.created || server.state.isOnline {
                WebView(router: router, baseURL: server.baseURL, token: server.token) { [store] in
                    store.refreshSoon()
                }
            }
            if !server.state.isOnline {
                ConnectionView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(.background)
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.2), value: server.state.isOnline)
        .frame(minWidth: 760, minHeight: 520)
        .navigationTitle(router.title)
        .toolbar {
            ToolbarItemGroup(placement: .navigation) {
                Button { router.goBack() } label: { Label("Back", systemImage: "chevron.left") }
                    .disabled(!router.canGoBack)
                    .help("Back")
                Button { router.goForward() } label: { Label("Forward", systemImage: "chevron.right") }
                    .disabled(!router.canGoForward)
                    .help("Forward")
            }
            ToolbarItemGroup(placement: .primaryAction) {
                if let focus = store.focus {
                    Button { app.director.togglePinned() } label: {
                        HStack(spacing: 6) {
                            ProgressRing(progress: focus.plannedSeconds == nil ? 1 : store.focusProgress,
                                         color: store.isOvertime ? Theme.warn : Theme.accent, lineWidth: 2)
                                .frame(width: 14, height: 14)
                            Text(store.focusClock)
                                .font(.system(size: 12, weight: .semibold).monospacedDigit())
                        }
                    }
                    .help("Focusing on \(Fmt.quoted(focus.title))")
                }
                Button { app.showMomentum() } label: {
                    Label("Momentum", systemImage: "flame")
                }
                .help(store.momentum.map { "Momentum: \(Fmt.count($0.streak.current, "day")) streak" } ?? "Momentum")
                Button { app.capture.show() } label: { Label("New task", systemImage: "square.and.pencil") }
                    .help("New task (\(HotKeyPreset(rawValue: Prefs.string(.captureHotKey))?.label ?? "⌥ Space"))")
            }
        }
    }
}

/// Why the web app isn't showing, and what to do about it.
struct ConnectionView: View {
    @Environment(ServerController.self) private var server
    @Environment(\.openSettings) private var openSettings

    var body: some View {
        VStack(spacing: 16) {
            MarkView(size: 44)
            VStack(spacing: 6) {
                Text(headline)
                    .font(.system(size: 20, weight: .semibold))
                if let detail = server.state.detail {
                    Text(detail)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 420)
                }
            }
            if busy {
                ProgressView().controlSize(.small)
            } else {
                HStack(spacing: 10) {
                    if server.state == .offline || isFailed, server.canManage {
                        Button("Start the server") { Task { await server.start() } }
                            .buttonStyle(.primary)
                    }
                    Button("Try again") { Task { await server.connect(autostart: false) } }
                        .buttonStyle(.secondary)
                    Button("Server settings…") { openSettings() }
                        .buttonStyle(.secondary)
                }
            }
            if !server.logs.isEmpty {
                LogView(lines: server.logs)
                    .frame(maxWidth: 620, maxHeight: 180)
            }
        }
        .padding(32)
    }

    private var busy: Bool {
        switch server.state {
        case .checking, .starting, .building: return true
        default: return false
        }
    }

    private var isFailed: Bool {
        if case .failed = server.state { return true }
        return false
    }

    private var headline: String {
        switch server.state {
        case .checking, .starting: return "Connecting to Personal OS"
        case .building: return "Building Personal OS"
        case .offline: return "Personal OS isn't running"
        case .needsAttention(.locked): return "Personal OS is locked"
        case .needsAttention: return "Personal OS needs an update"
        case .failed: return "Personal OS couldn't start"
        case .online: return "Connected"
        }
    }
}

/// The server's output, newest at the bottom.
struct LogView: View {
    let lines: [String]

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 1) {
                    ForEach(Array(lines.suffix(200).enumerated()), id: \.offset) { index, line in
                        Text(line.isEmpty ? " " : line)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(.secondary)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .id(index)
                    }
                }
                .padding(10)
            }
            .background(RoundedRectangle(cornerRadius: 8).fill(Color.primary.opacity(0.04)))
            .onChange(of: lines.count) { _, _ in proxy.scrollTo(min(lines.count, 200) - 1, anchor: .bottom) }
            .onAppear { proxy.scrollTo(min(lines.count, 200) - 1, anchor: .bottom) }
        }
    }
}
