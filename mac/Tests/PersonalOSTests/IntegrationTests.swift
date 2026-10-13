import XCTest
@testable import PersonalOS
@testable import PersonalOSShared

/// The store against a real server: reads, capture, focus with Done and Undo, and the events the
/// island receives. Runs only against a throwaway server, never your own data:
///   POS_E2E_PORT=3300 POS_E2E_TOKEN_FILE=<scratch>/app-token swift test --filter IntegrationTests
@MainActor
final class IntegrationTests: XCTestCase {
    private var store: LiveStore!
    private var events: [StoreEvent] = []

    override func setUp() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let port = env["POS_E2E_PORT"].flatMap(Int.init), let token = env["POS_E2E_TOKEN_FILE"] else {
            throw XCTSkip("Set POS_E2E_PORT and POS_E2E_TOKEN_FILE to run against a scratch server.")
        }
        Prefs.registerDefaults()
        Prefs.set(port, .port)
        Prefs.set(token, .tokenFile)
        let server = ServerController()
        await server.connect(autostart: false)
        XCTAssertEqual(server.state, .online, "the scratch server answers with the app key")
        store = LiveStore(server: server)
        store.onEvent = { [weak self] in self?.events.append($0) }
        await store.refreshAll()
    }

    override func tearDown() async throws {
        Prefs.defaults.removeObject(forKey: Pref.port.key)
        Prefs.defaults.removeObject(forKey: Pref.tokenFile.key)
    }

    func testReads() {
        XCTAssertNotNil(store.shell)
        XCTAssertNotNil(store.glance)
        XCTAssertEqual(store.momentum?.days.count, 84)
        XCTAssertFalse(store.momentum?.day.isEmpty ?? true)
    }

    func testCaptureParsesAddsAndUndoes() async throws {
        let preview = try await store.capture("Email TA tomorrow 15m p1", dryRun: true)
        XCTAssertEqual(preview.title, "Email TA")
        XCTAssertTrue(preview.labels.contains("Tomorrow"))
        XCTAssertTrue(preview.labels.contains("15m"))
        XCTAssertNil(preview.task, "a dry run adds nothing")

        let added = try await store.capture("Native capture check 10m", dryRun: false)
        let id = try XCTUnwrap(added.task?.id)
        XCTAssertTrue(added.summary.hasPrefix("Added"))
        await store.deleteTask(id)
        XCTAssertNil(store.lastError)
    }

    func testFocusDoneUndoAndEnd() async throws {
        if store.isFocusing { _ = await store.stopFocus() }
        let next = try XCTUnwrap(store.glance?.next, "the scratch copy has a ranked task")
        let doneBefore = store.shell?.doneToday ?? 0
        events.removeAll()

        // Start: the store sees the new session (the island's compact state reads this).
        await store.startFocus(taskId: next.id, minutes: 25)
        XCTAssertEqual(store.focus?.taskId, next.id)
        XCTAssertEqual(store.focus?.plannedMin, 25)
        XCTAssertTrue(events.contains { if case .focusStarted = $0 { return true } else { return false } })
        XCTAssertEqual(store.focusRemaining ?? 0, 25 * 60, accuracy: 5)

        // Done: the task completes, the count rises, and the celebration names the task.
        let ended = try await XCTUnwrapAsync(await store.completeFocus())
        XCTAssertEqual(ended.outcome, "completed")
        XCTAssertNil(store.focus)
        XCTAssertEqual(store.shell?.doneToday, doneBefore + 1)
        try await Task.sleep(for: .milliseconds(800)) // the completion event waits for glance and momentum
        let completed = events.compactMap { event -> String?? in
            if case let .taskCompleted(title, _, _) = event { return .some(title) } else { return nil }
        }
        XCTAssertEqual(completed.first ?? nil, next.title)

        // Undo: the same session runs again and the task is open.
        await store.undoFocusEnd(ended)
        XCTAssertEqual(store.focus?.id, ended.id)
        XCTAssertEqual(store.shell?.doneToday, doneBefore)

        // End session: logged, not completed; Undo of that resumes it; end it for good.
        let stopped = try await XCTUnwrapAsync(await store.stopFocus())
        XCTAssertEqual(stopped.outcome, "stopped")
        await store.undoFocusEnd(stopped)
        XCTAssertEqual(store.focus?.id, stopped.id)
        _ = await store.stopFocus()
        XCTAssertNil(store.focus)
        XCTAssertNil(store.lastError)
    }

    func testGoalsRoundTrip() async throws {
        let before = try XCTUnwrap(store.momentum?.goals)
        await store.setGoals(focusMin: 150, tasks: 4)
        XCTAssertEqual(store.momentum?.goals.focusMin, 150)
        XCTAssertEqual(store.momentum?.goals.tasks, 4)
        await store.setGoals(focusMin: before.focusMin, tasks: before.tasks)
        XCTAssertEqual(store.momentum?.goals, before)
    }

    private func XCTUnwrapAsync<T>(_ value: T?) async throws -> T { try XCTUnwrap(value) }
}
