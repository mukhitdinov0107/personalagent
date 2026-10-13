import Foundation

/// "Keep the server running" as a launchd login agent: the server starts at login and restarts if
/// it crashes, whether or not the Mac app is open, so the phone can always reach it. Installed and
/// removed only from Settings › Server, never on its own.
enum LoginAgent {
    static let label = "app.personalos.server"

    static var plistURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/LaunchAgents/\(label).plist")
    }

    static var logURL: URL {
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Personal OS/server.log")
    }

    static var isInstalled: Bool { FileManager.default.fileExists(atPath: plistURL.path) }

    /// The launchd job definition. It runs through a login shell for the user's PATH (Node), builds
    /// first when there's no production build, and waits 30s between restarts so a port clash
    /// doesn't spin.
    static func plist(projectPath: String, port: Int, lan: Bool) -> [String: Any] {
        let script = lan ? "npm run start:lan" : "npm start"
        let quoted = "'" + projectPath.replacingOccurrences(of: "'", with: "'\\''") + "'"
        let command = "cd \(quoted) && { [ -f .next/BUILD_ID ] || npm run build; } && PORT=\(port) exec \(script)"
        return [
            "Label": label,
            "ProgramArguments": ["/bin/zsh", "-lc", command],
            "RunAtLoad": true,
            "KeepAlive": ["SuccessfulExit": false],
            "ThrottleInterval": 30,
            "ProcessType": "Interactive",
            "StandardOutPath": logURL.path,
            "StandardErrorPath": logURL.path,
            "EnvironmentVariables": ["NEXT_TELEMETRY_DISABLED": "1"],
        ]
    }

    static func install(projectPath: String, port: Int, lan: Bool) throws {
        let fm = FileManager.default
        try fm.createDirectory(at: plistURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try fm.createDirectory(at: logURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        let data = try PropertyListSerialization.data(fromPropertyList: plist(projectPath: projectPath, port: port, lan: lan), format: .xml, options: 0)
        if isInstalled { _ = launchctl(["bootout", "gui/\(getuid())/\(label)"]) }
        try data.write(to: plistURL, options: .atomic)
        let status = launchctl(["bootstrap", "gui/\(getuid())", plistURL.path])
        if status != 0 {
            throw NSError(domain: "LoginAgent", code: Int(status), userInfo: [
                NSLocalizedDescriptionKey: "launchd didn't load the server job (\(status)). The log at \(logURL.path) may say why.",
            ])
        }
    }

    static func uninstall() {
        _ = launchctl(["bootout", "gui/\(getuid())/\(label)"])
        try? FileManager.default.removeItem(at: plistURL)
    }

    @discardableResult
    private static func launchctl(_ args: [String]) -> Int32 {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/launchctl")
        p.arguments = args
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        do {
            try p.run()
            p.waitUntilExit()
            return p.terminationStatus
        } catch {
            return -1
        }
    }
}
