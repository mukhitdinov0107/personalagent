import AppKit
import Foundation
import Observation

/// Something worth reacting to, found by comparing one read of the server with the next or by the
/// local clock. The Coach decides what each one becomes (an island moment, a notification, a
/// sound); the store only notices.
enum StoreEvent: Equatable {
    case focusStarted(FocusSession)
    case focusEnded(FocusSession)
    case focusTimeUp(FocusSession)
    case taskCompleted(title: String?, done: Int, goal: Int)
    case ringClosed(Ring)
    case streakExtended(days: Int, best: Int)
    case eventSoon(Glance.Event, minutes: Int)
    case breakOver
    case newNudges([InboxNudge])
}

/// The app's live picture of the day: what the server says (shell every 10s, glance and momentum
/// every minute, the inbox every 5) plus a one-second clock for countdowns. Every action the menu
/// bar, island and capture panel offer goes through here, so one refresh path follows each change.
@MainActor @Observable
final class LiveStore {
    let server: ServerController

    private(set) var shell: ShellData?
    private(set) var glance: Glance?
    private(set) var momentum: Momentum?
    private(set) var lastError: APIError?
    /// Ticks every second; views that count down read it.
    private(set) var now = Date()
    /// A break started from the island; local only, the server has no breaks.
    private(set) var breakEndsAt: Date?

    /// Set by the Coach.
    @ObservationIgnored var onEvent: ((StoreEvent) -> Void)?
    /// Called after the app changes data, so the web view can refresh (WebBridge).
    @ObservationIgnored var onMutation: (() -> Void)?

    @ObservationIgnored private var pollTask: Task<Void, Never>?
    @ObservationIgnored private var refreshTask: Task<Void, Never>?
    @ObservationIgnored private var clock: Timer?
    @ObservationIgnored private var fired = Set<String>()
    /// The title of a task this app just completed, so the celebration can name it.
    @ObservationIgnored private var justCompleted: (title: String, at: Date)?

    init(server: ServerController) {
        self.server = server
    }

    // MARK: Derived

    var focus: FocusSession? { shell?.focus ?? glance?.focus }
    var isFocusing: Bool { focus != nil }
    var focusElapsed: TimeInterval { focus.map { max(0, now.timeIntervalSince($0.started)) } ?? 0 }

    /// Seconds left of the planned length; negative once over. Nil without a plan.
    var focusRemaining: TimeInterval? {
        guard let planned = focus?.plannedSeconds else { return nil }
        return planned - focusElapsed
    }

    var focusProgress: Double {
        guard let planned = focus?.plannedSeconds, planned > 0 else { return 0 }
        return min(1, focusElapsed / planned)
    }

    var isOvertime: Bool { (focusRemaining ?? 1) < 0 }

    /// The clock the island and menu bar show: time left, or time elapsed when there's no plan or
    /// the plan has run out ("Over by" is said in words beside it).
    var focusClock: String {
        if let left = focusRemaining, left >= 0 { return Fmt.clock(left) }
        if let left = focusRemaining { return "+" + Fmt.clock(-left) }
        return Fmt.clock(focusElapsed)
    }

    var breakRemaining: TimeInterval? {
        guard let end = breakEndsAt else { return nil }
        let left = end.timeIntervalSince(now)
        return left > 0 ? left : nil
    }

    var upcomingEvents: [Glance.Event] { glance?.timedEvents(after: now) ?? [] }
    var nextEvent: Glance.Event? { upcomingEvents.first { $0.start > now } }
    var currentEvent: Glance.Event? { upcomingEvents.first { $0.start <= now } }

    var doneToday: Int { momentum?.today.tasksDone ?? shell?.doneToday ?? 0 }
    var tasksGoal: Int { momentum?.goals.tasks ?? 3 }
    var dueToday: Int { shell?.counts.today ?? 0 }

    // MARK: Lifecycle

    func start() {
        guard pollTask == nil else { return }
        clock = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        clock?.tolerance = 0.1
        pollTask = Task { [weak self] in
            var round = 0
            while !Task.isCancelled {
                guard let self else { return }
                if self.server.state.isOnline {
                    await self.refreshShell()
                    if round % 6 == 0 { await self.refreshGlance(); await self.refreshMomentum() }
                    if round % 30 == 0 { await self.refreshNudges() }
                } else if round % 3 == 0 {
                    await self.server.connect(autostart: false)
                    if self.server.state.isOnline { await self.refreshAll() }
                }
                round += 1
                try? await Task.sleep(for: .seconds(10))
            }
        }

        let center = NSWorkspace.shared.notificationCenter
        center.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.refreshSoon(after: 2) }
        }
    }

    func stop() {
        pollTask?.cancel()
        pollTask = nil
        clock?.invalidate()
        clock = nil
    }

    /// Everything, now: after connecting, after a change made here, after the web view changed data.
    func refreshAll() async {
        await refreshShell()
        await refreshGlance()
        await refreshMomentum()
    }

    /// A refresh shortly, collapsing bursts (several web writes in a row) into one.
    func refreshSoon(after delay: TimeInterval = 0.35) {
        refreshTask?.cancel()
        refreshTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled, let self else { return }
            if !self.server.state.isOnline { await self.server.connect(autostart: false) }
            await self.refreshAll()
        }
    }

    // MARK: Reads

    private func refreshShell() async {
        do {
            let next: ShellData = try await server.client.get("/api/shell")
            let previous = shell
            shell = next
            lastError = nil
            if let previous { compare(previous, next) }
        } catch {
            fail(error)
        }
    }

    private func refreshGlance() async {
        do {
            glance = try await server.client.get("/api/glance")
        } catch {
            fail(error)
        }
    }

    private func refreshMomentum() async {
        do {
            let next: Momentum = try await server.client.get("/api/momentum")
            let previous = momentum
            momentum = next
            if let previous { compare(previous, next) }
        } catch {
            fail(error)
        }
    }

    private func refreshNudges() async {
        guard let nudges: [InboxNudge] = try? await server.client.get("/api/notifications") else { return }
        let key = "inbox.lastNudgeId"
        let newest = nudges.map(\.id).max() ?? 0
        let seen = Prefs.defaults.object(forKey: key) as? Int
        Prefs.defaults.set(max(newest, seen ?? 0), forKey: key)
        // The first read only sets the mark: nothing from before the app ran is news.
        guard let seen else { return }
        let fresh = nudges.filter { $0.id > seen && $0.readAt == nil }
        if !fresh.isEmpty { onEvent?(.newNudges(fresh)) }
    }

    private func fail(_ error: Error) {
        lastError = error as? APIError
        server.report(error)
    }

    // MARK: Noticing

    private func compare(_ old: ShellData, _ new: ShellData) {
        if old.focus?.id != new.focus?.id {
            if let ended = old.focus { emit(.focusEnded(ended)) }
            if let started = new.focus { emit(.focusStarted(started)) }
        }
        if new.doneToday > old.doneToday {
            let known = completedTitle(endedFocus: old.focus?.id != new.focus?.id ? old.focus : nil)
            let before = glance
            // Momentum and glance follow, so the count and the Now task are current when shown.
            Task {
                await refreshGlance()
                await refreshMomentum()
                emit(.taskCompleted(title: known ?? Self.vanished(from: before, to: glance), done: doneToday, goal: tasksGoal))
            }
        }
    }

    /// The one ranked task that left the list between two reads, if exactly one did.
    nonisolated static func vanished(from before: Glance?, to after: Glance?) -> String? {
        guard let before, let after else { return nil }
        let was = ([before.next.map { ($0.id, $0.title) }] + before.upNext.map { ($0.id, $0.title) }).compactMap { $0 }
        let still = Set([after.next?.id].compactMap { $0 } + after.upNext.map(\.id))
        let gone = was.filter { !still.contains($0.0) }
        return gone.count == 1 ? gone[0].1 : nil
    }

    private func compare(_ old: Momentum, _ new: Momentum) {
        guard old.day == new.day else { return }
        if old.today.focusMin < new.goals.focusMin, new.today.focusMin >= new.goals.focusMin { ringClosed(.focus, day: new.day) }
        if old.today.tasksDone < new.goals.tasks, new.today.tasksDone >= new.goals.tasks { ringClosed(.tasks, day: new.day) }
        if new.today.habitsDue > 0, old.today.habitsDone < new.today.habitsDue, new.today.habitsDone >= new.today.habitsDue {
            ringClosed(.habits, day: new.day)
        }
        if !old.streak.activeToday, new.streak.activeToday, Prefs.firstTime("streak", day: new.day) {
            emit(.streakExtended(days: new.streak.current, best: new.streak.best))
        }
    }

    private func ringClosed(_ ring: Ring, day: String) {
        if Prefs.firstTime("ring.\(ring.rawValue)", day: day) { emit(.ringClosed(ring)) }
    }

    /// Names the task behind a new completion when it can be known: one this app just completed,
    /// the focus session that just ended, or the Now/Up next task that left the list.
    private func completedTitle(endedFocus: FocusSession?) -> String? {
        if let recent = justCompleted, Date().timeIntervalSince(recent.at) < 15 {
            justCompleted = nil
            return recent.title
        }
        if let ended = endedFocus, ended.taskId != nil { return ended.title }
        return nil
    }

    private func emit(_ event: StoreEvent) { onEvent?(event) }

    // MARK: The clock

    private func tick() {
        now = Date()
        if let session = focus, let planned = session.plannedSeconds, focusElapsed >= planned,
           fired.insert("timeup-\(session.id)").inserted {
            emit(.focusTimeUp(session))
        }
        if let event = nextEvent {
            let minutes = Int((event.start.timeIntervalSince(now) / 60).rounded(.up))
            let lead = Prefs.int(.eventLeadMinutes)
            if minutes <= lead, minutes > 1, fired.insert("event-\(event.id)-\(event.startMs)-lead").inserted {
                emit(.eventSoon(event, minutes: minutes))
            } else if minutes <= 1, fired.insert("event-\(event.id)-\(event.startMs)-now").inserted {
                fired.insert("event-\(event.id)-\(event.startMs)-lead")
                emit(.eventSoon(event, minutes: max(0, minutes)))
            }
        }
        if let end = breakEndsAt, now >= end {
            breakEndsAt = nil
            emit(.breakOver)
        }
    }

    // MARK: Actions

    @discardableResult
    private func mutate(_ work: () async throws -> Void) async -> Bool {
        do {
            try await work()
            await refreshAll()
            onMutation?()
            return true
        } catch {
            fail(error)
            refreshSoon()
            return false
        }
    }

    /// Starts focus on a task (or a free session) for `minutes`; a running session ends first, as
    /// on the web (lib/focus startSession).
    func startFocus(taskId: Int?, minutes: Int?, label: String? = nil) async {
        breakEndsAt = nil
        await mutate {
            var body: [String: JSON] = ["action": "start"]
            if let taskId { body["task_id"] = .int(taskId) }
            if let minutes { body["minutes"] = .int(minutes) }
            if let label { body["label"] = .string(label) }
            try await server.client.post("/api/focus", body)
        }
    }

    /// Done: completes the session's task and ends it. Returns the ended session for Undo.
    func completeFocus() async -> FocusSession? {
        if let f = focus, f.taskId != nil { justCompleted = (f.title, Date()) }
        var ended: FocusSession?
        await mutate { ended = try await server.client.post("/api/focus", ["action": "complete"], as: FocusSession?.self) }
        return ended
    }

    /// End session: logs the time without completing. Returns the ended session for Undo.
    func stopFocus() async -> FocusSession? {
        var ended: FocusSession?
        await mutate { ended = try await server.client.post("/api/focus", ["action": "stop"], as: FocusSession?.self) }
        return ended
    }

    /// Undo of Done or End session: the same session runs again from its original start.
    func undoFocusEnd(_ session: FocusSession) async {
        let action = session.outcome == "completed" ? "undo_focus_complete" : "resume_focus"
        await mutate { try await server.client.post("/api/shell", ["action": .string(action), "id": .int(session.id)]) }
    }

    func completeTask(_ id: Int, title: String) async {
        justCompleted = (title, Date())
        await mutate { try await server.client.post("/api/tasks/\(id)/action", ["action": "complete"]) }
    }

    func reopenTask(_ id: Int) async {
        await mutate { try await server.client.post("/api/tasks/\(id)/action", ["action": "reopen"]) }
    }

    /// Not today.
    func deferTask(_ id: Int) async {
        await mutate { try await server.client.post("/api/tasks/\(id)/action", ["action": "defer", "days": 1]) }
    }

    func setHabit(_ id: Int, done: Bool) async {
        await mutate { try await server.client.post("/api/habits", ["habit_id": .int(id), "done": .bool(done)]) }
    }

    /// Parses (dry run) or adds a task from capture text.
    func capture(_ text: String, dryRun: Bool) async throws -> CaptureResult {
        let result: CaptureResult = try await server.client.post("/api/capture", ["text": .string(text), "dry_run": .bool(dryRun)])
        if !dryRun {
            await refreshAll()
            onMutation?()
        }
        return result
    }

    func deleteTask(_ id: Int) async {
        await mutate { try await server.client.delete("/api/data/tasks/\(id)") }
    }

    func setGoals(focusMin: Int? = nil, tasks: Int? = nil) async {
        var body: [String: JSON] = [:]
        if let focusMin { body["focus_min"] = .int(focusMin) }
        if let tasks { body["tasks"] = .int(tasks) }
        do {
            momentum = try await server.client.post("/api/momentum", body)
        } catch {
            fail(error)
        }
    }

    #if DEBUG
    /// Tests and snapshots: a fixed picture of the day, without a server.
    func inject(shell: ShellData?, glance: Glance?, momentum: Momentum?, now: Date) {
        self.shell = shell
        self.glance = glance
        self.momentum = momentum
        self.now = now
    }
    #endif

    // MARK: Breaks

    func startBreak(minutes: Int) {
        breakEndsAt = Date().addingTimeInterval(TimeInterval(minutes * 60))
    }

    func endBreak() {
        breakEndsAt = nil
    }
}
