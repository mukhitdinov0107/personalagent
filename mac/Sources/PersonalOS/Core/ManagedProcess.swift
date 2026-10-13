import Darwin
import Foundation

/// A child process in its own process group, so stopping it stops everything it started: `npm run`
/// starts a shell, which starts `next`, which starts workers, and a plain terminate would orphan
/// them still holding the port. Output arrives line by line on the main queue.
final class ManagedProcess {
    private(set) var pid: pid_t = 0
    private var output: FileHandle?
    private var exitSource: DispatchSourceProcess?
    private var pending = Data()

    var onLine: ((String) -> Void)?
    var onExit: ((Int32) -> Void)?

    var isRunning: Bool { pid > 0 && kill(pid, 0) == 0 }

    /// Runs `command` through a login shell (so Node from Homebrew, nvm or Volta is on PATH) in
    /// `directory`, with `environment` added to the user's own.
    func start(command: String, directory: String, environment: [String: String]) throws {
        let pipe = Pipe()
        var actions: posix_spawn_file_actions_t?
        posix_spawn_file_actions_init(&actions)
        defer { posix_spawn_file_actions_destroy(&actions) }
        posix_spawn_file_actions_adddup2(&actions, pipe.fileHandleForWriting.fileDescriptor, STDOUT_FILENO)
        posix_spawn_file_actions_adddup2(&actions, pipe.fileHandleForWriting.fileDescriptor, STDERR_FILENO)
        posix_spawn_file_actions_addopen(&actions, STDIN_FILENO, "/dev/null", O_RDONLY, 0)
        posix_spawn_file_actions_addchdir_np(&actions, directory)

        var attributes: posix_spawnattr_t?
        posix_spawnattr_init(&attributes)
        defer { posix_spawnattr_destroy(&attributes) }
        posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_SETPGROUP))
        posix_spawnattr_setpgroup(&attributes, 0)

        var env = ProcessInfo.processInfo.environment
        for (k, v) in environment { env[k] = v }
        let shell = "/bin/zsh"
        let argv = [shell, "-lc", command]
        let cArgs = argv.map { strdup($0) } + [nil]
        let cEnv = env.map { strdup("\($0.key)=\($0.value)") } + [nil]
        defer {
            cArgs.forEach { free($0) }
            cEnv.forEach { free($0) }
        }

        var child: pid_t = 0
        let status = posix_spawn(&child, shell, &actions, &attributes, cArgs, cEnv)
        try? pipe.fileHandleForWriting.close()
        guard status == 0 else {
            throw NSError(domain: NSPOSIXErrorDomain, code: Int(status), userInfo: [NSLocalizedDescriptionKey: String(cString: strerror(status))])
        }
        pid = child
        output = pipe.fileHandleForReading
        output?.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            DispatchQueue.main.async { self?.consume(chunk) }
        }

        let source = DispatchSource.makeProcessSource(identifier: child, eventMask: .exit, queue: .main)
        source.setEventHandler { [weak self] in
            guard let self else { return }
            var code: Int32 = 0
            waitpid(child, &code, 0)
            self.output?.readabilityHandler = nil
            self.exitSource?.cancel()
            self.exitSource = nil
            self.pid = 0
            self.onExit?(code)
        }
        source.resume()
        exitSource = source
    }

    /// SIGTERM to the whole group, then SIGKILL if it hasn't gone after `grace` seconds.
    func stop(grace: TimeInterval = 5) {
        guard pid > 0 else { return }
        let group = pid
        killpg(group, SIGTERM)
        DispatchQueue.global().asyncAfter(deadline: .now() + grace) {
            if killpg(group, 0) == 0 { killpg(group, SIGKILL) }
        }
    }

    private func consume(_ chunk: Data) {
        guard !chunk.isEmpty else { return }
        pending.append(chunk)
        while let newline = pending.firstIndex(of: 0x0A) {
            let line = String(decoding: pending[pending.startIndex..<newline], as: UTF8.self)
            pending.removeSubrange(pending.startIndex...newline)
            onLine?(line)
        }
    }
}
