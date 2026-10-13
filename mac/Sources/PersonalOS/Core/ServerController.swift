import Foundation
import Observation

/// Finds the Personal OS server and, when asked, runs it. The user may already run it themselves
/// (`PORT=3100 npm run start:lan` in Terminal) or from the login agent; the app then only attaches.
/// When nothing answers and "Start the server when it's not running" is on, the app builds it if
/// there's no production build yet and starts it as its own child, which stops when the app quits.
@MainActor @Observable
final class ServerController {
    enum State: Equatable {
        case checking
        case online
        /// Answering, but this app can't use it yet (locked or outdated); the error says why.
        case needsAttention(APIError)
        case offline
        case building
        case starting
        case failed(String)

        var isOnline: Bool { self == .online }

        var headline: String {
            switch self {
            case .checking: return "Connecting"
            case .online: return "Running"
            case .needsAttention(.locked): return "Locked"
            case .needsAttention: return "Needs an update"
            case .offline: return "Not running"
            case .building: return "Building"
            case .starting: return "Starting"
            case .failed: return "Couldn't start"
            }
        }

        var detail: String? {
            switch self {
            case .needsAttention(let e): return e.errorDescription
            case .failed(let why): return why
            case .building: return "Making the production build once. This takes a minute or two."
            case .offline: return APIError.offline.errorDescription
            default: return nil
            }
        }
    }

    private(set) var state: State = .checking
    private(set) var logs: [String] = []
    private(set) var managed = false
    private(set) var token: String?

    private let process = ManagedProcess()
    private var startedAt: Date?

    var port: Int { Prefs.port }
    var projectPath: String { Prefs.projectPath }
    var baseURL: URL { URL(string: "http://127.0.0.1:\(port)")! }
    var client: APIClient { APIClient(baseURL: baseURL, token: token) }

    /// Where the server keeps this Mac's app key: next to its database (src/lib/app-token.ts).
    var tokenPath: String {
        let custom = Prefs.string(.tokenFile)
        return custom.isEmpty ? (projectPath as NSString).appendingPathComponent("data/app-token") : (custom as NSString).expandingTildeInPath
    }

    init() {
        process.onLine = { [weak self] line in self?.log(line) }
        process.onExit = { [weak self] code in self?.processExited(code) }
    }

    // MARK: Connecting

    /// Reads the token and asks the server how it is. Starts it when it's down and allowed to.
    func connect(autostart: Bool = true) async {
        if state != .building && state != .starting { state = .checking }
        loadToken()
        let result = await probe()
        switch result {
        case .online:
            state = .online
        case .needsAttention(.locked):
            // The server may have just created the token: read it once more before reporting.
            loadToken()
            state = await probe()
        case .offline where autostart && Prefs.bool(.startServer) && !managed:
            await start()
        default:
            if !(managed && (state == .building || state == .starting)) { state = result }
        }
    }

    private func probe() async -> State {
        do {
            let _: ServerStatus = try await client.get("/api/status")
            // /api/glance is the newest route the app relies on; its 404 means an old build.
            let _: Glance = try await client.get("/api/glance")
            return .online
        } catch let error as APIError {
            return error == .offline ? .offline : .needsAttention(error)
        } catch {
            return .offline
        }
    }

    private func loadToken() {
        token = (try? String(contentsOfFile: tokenPath, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
        if token?.isEmpty == true { token = nil }
    }

    /// Called by the store when a request fails, so the status follows reality between probes.
    func report(_ error: Error) {
        guard let error = error as? APIError else { return }
        switch error {
        case .offline: if state == .online { state = .offline }
        case .locked, .outdated: state = .needsAttention(error)
        default: break
        }
    }

    #if DEBUG
    func force(_ state: State) { self.state = state }
    #endif

    // MARK: Running it

    var hasProductionBuild: Bool {
        FileManager.default.fileExists(atPath: (projectPath as NSString).appendingPathComponent(".next/BUILD_ID"))
    }

    /// Whether the source changed after the production build was made (a pull, an edit), so
    /// starting it would serve old code: any file under src/, or the package and Next config,
    /// newer than .next/BUILD_ID.
    var buildIsStale: Bool {
        let fm = FileManager.default
        let root = URL(fileURLWithPath: projectPath)
        guard let built = (try? fm.attributesOfItem(atPath: root.appendingPathComponent(".next/BUILD_ID").path))?[.modificationDate] as? Date else {
            return true
        }
        let newer: (URL) -> Bool = { url in
            ((try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast) > built
        }
        if ["package.json", "package-lock.json", "next.config.ts"].contains(where: { newer(root.appendingPathComponent($0)) }) { return true }
        guard let files = fm.enumerator(at: root.appendingPathComponent("src"), includingPropertiesForKeys: [.contentModificationDateKey]) else { return false }
        for case let url as URL in files where newer(url) { return true }
        return false
    }

    var canManage: Bool {
        FileManager.default.fileExists(atPath: (projectPath as NSString).appendingPathComponent("package.json"))
    }

    func start() async {
        guard !process.isRunning else { return }
        guard canManage else {
            state = .failed("There's no Personal OS project at \(projectPath). Choose its folder in Settings › Server.")
            return
        }
        if !hasProductionBuild || buildIsStale {
            state = .building
            log(hasProductionBuild ? "The source changed since the last build. Building it again…" : "Building the production build…")
            let built = await runToEnd("npm run build")
            guard built == 0 else {
                state = .failed("The build failed. The log in Settings › Server shows why.")
                return
            }
        }
        let script = Prefs.bool(.lanMode) ? "npm run start:lan" : "npm start"
        do {
            log("Starting: PORT=\(port) \(script)")
            try process.start(command: "exec \(script)", directory: projectPath, environment: ["PORT": "\(port)"])
            managed = true
            startedAt = Date()
            state = .starting
        } catch {
            state = .failed("Couldn't start the server: \(error.localizedDescription)")
            return
        }
        // Next takes a few seconds to listen; poll until it answers or the process dies.
        for _ in 0..<60 {
            try? await Task.sleep(for: .milliseconds(750))
            guard process.isRunning else { return }
            loadToken()
            let result = await probe()
            if result != .offline {
                state = result
                return
            }
        }
        state = .failed("The server started but never answered on port \(port).")
    }

    /// Builds the current source and starts it. Only for a server this app runs (or none): a
    /// rebuild under a server started in Terminal would pull its files from under it.
    func rebuildAndRestart() async {
        if managed {
            process.stop()
            for _ in 0..<20 where process.isRunning { try? await Task.sleep(for: .milliseconds(250)) }
        } else if state.isOnline {
            return
        }
        state = .building
        log("Building the production build…")
        guard await runToEnd("npm run build") == 0 else {
            state = .failed("The build failed. The log in Settings › Server shows why.")
            return
        }
        await start()
    }

    func stop() {
        guard managed else { return }
        log("Stopping the server.")
        process.stop()
    }

    func restart() async {
        if managed {
            process.stop()
            for _ in 0..<20 where process.isRunning { try? await Task.sleep(for: .milliseconds(250)) }
        }
        await connect()
    }

    /// Stops a server this app started; one the user started themselves keeps running.
    func shutdown() {
        if managed { process.stop(grace: 2) }
    }

    private func processExited(_ code: Int32) {
        log("The server exited (\(code)).")
        let quick = startedAt.map { Date().timeIntervalSince($0) < 10 } ?? false
        managed = false
        if quick, code != 0 {
            // Most often the port is taken or LAN mode has no passcode; the log has the server's words.
            state = .failed(logs.last(where: { !$0.isEmpty && !$0.hasPrefix("The server exited") }) ?? "The server stopped right after starting.")
        } else {
            state = .offline
        }
    }

    /// Runs a one-off command (the build) to the end, logging as it goes.
    private func runToEnd(_ command: String) async -> Int32 {
        let job = ManagedProcess()
        oneOff = job
        defer { oneOff = nil }
        job.onLine = { [weak self] line in self?.log(line) }
        return await withCheckedContinuation { continuation in
            job.onExit = { code in continuation.resume(returning: code) }
            do {
                try job.start(command: command, directory: projectPath, environment: ["NEXT_TELEMETRY_DISABLED": "1"])
            } catch {
                job.onExit = nil
                continuation.resume(returning: -1)
            }
        }
    }

    /// Keeps a one-off job alive (and stoppable) while it runs.
    private var oneOff: ManagedProcess?

    private func log(_ line: String) {
        // Strip ANSI colors so the log view reads plainly.
        let clean = line.replacingOccurrences(of: #"\u{1B}\[[0-9;]*m"#, with: "", options: .regularExpression)
        logs.append(clean)
        if logs.count > 400 { logs.removeFirst(logs.count - 400) }
    }
}
