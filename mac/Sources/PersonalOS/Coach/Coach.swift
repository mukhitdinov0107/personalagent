import AppKit
import Foundation
import Observation

/// Everything the island's buttons can ask for.
enum IslandAction {
    case dismiss
    case completeFocus
    case stopFocus
    case stopAndBreak
    case startBreak
    case endBreak
    case startTask(Int, minutes: Int)
    case undoFocusEnd(FocusSession)
    case undoCapture(Int)
    case open(String)
    case showMomentum
    case backToFocus
    case allowDrift(minutes: Int)
}

/// Turns what the store notices into moments: which ones reach the island, which become
/// notifications, which get a sound or a tap on the trackpad, and when the morning brief and the
/// evening wrap-up run. It also keeps the drift guard and the idle check, and answers the
/// island's buttons.
@MainActor @Observable
final class Coach {
    @ObservationIgnored let store: LiveStore
    @ObservationIgnored let director: IslandDirector
    @ObservationIgnored let notifier = Notifier()
    @ObservationIgnored let drift = DriftGuard()

    /// Set by the app: open a page of the web app in the main window, show the Momentum window.
    @ObservationIgnored var openPath: (String) -> Void = { _ in }
    @ObservationIgnored var showMomentum: () -> Void = {}

    @ObservationIgnored private var suppressCompletionUntil = Date.distantPast
    @ObservationIgnored private var ritualTimer: Timer?
    @ObservationIgnored private var idleAlerted = false

    init(store: LiveStore, director: IslandDirector) {
        self.store = store
        self.director = director
    }

    func attach() {
        store.onEvent = { [weak self] event in self?.handle(event) }
        notifier.onOpen = { [weak self] path in self?.openPath(path) }
        notifier.setUp()
        drift.isFocusing = { [weak self] in self?.store.isFocusing ?? false }
        drift.onDrift = { [weak self] name, bundleId in
            self?.director.show(IslandAlert(kind: .drift(appName: name, bundleId: bundleId), duration: 30, priority: 8))
            self?.feedback(.attention)
        }
        drift.start()
        ritualTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.checkClock() }
        }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                // Give the store a moment to refresh after sleep before a brief reads it.
                DispatchQueue.main.asyncAfter(deadline: .now() + 6) { self?.checkClock() }
            }
        }
    }

    // MARK: Session length

    /// The length "Start" offers for a task: its estimate (or the default), trimmed to the free
    /// time before the next commitment, as the web Now block trims it, and never under 15 minutes.
    func sessionMinutes(for task: Glance.NextTask) -> Int {
        var minutes = task.estimateMin ?? Prefs.int(.focusMinutes)
        if let free = store.glance?.freeWindow?.minutes, free >= 15 { minutes = min(minutes, free) }
        if let event = store.nextEvent {
            let until = Int(event.start.timeIntervalSince(store.now) / 60) - 5
            if until >= 15 { minutes = min(minutes, until) }
        }
        minutes = max(15, min(minutes, 180))
        return minutes >= 30 ? minutes / 5 * 5 : minutes
    }

    // MARK: Events

    private func handle(_ event: StoreEvent) {
        let celebrate = Prefs.bool(.islandCelebrations)
        switch event {
        case .focusStarted(let session):
            drift.reset()
            idleAlerted = false
            let ends = session.plannedSeconds.map { session.started.addingTimeInterval($0) }
            director.show(IslandAlert(kind: .focusStarted(title: session.title, minutes: session.plannedMin, endsAt: ends), duration: 3.5, priority: 3))
            ShortcutRunner.run(Prefs.string(.shortcutOnStart))

        case .focusEnded:
            director.withdraw { kind in
                switch kind {
                case .timeUp, .drift, .idle: return true
                default: return false
                }
            }
            ShortcutRunner.run(Prefs.string(.shortcutOnEnd))

        case .focusTimeUp(let session):
            director.show(IslandAlert(kind: .timeUp(session), duration: 120, priority: 8))
            feedback(.attention)
            if !Prefs.bool(.islandEnabled) {
                notifier.post(id: "timeup-\(session.id)", title: "\(Fmt.minutes(session.plannedMin ?? 0)) on \(Fmt.quoted(session.title))", body: "The planned time is up.", path: "/")
            }

        case let .taskCompleted(title, done, goal):
            guard celebrate, Date() > suppressCompletionUntil else { return }
            director.show(IslandAlert(kind: .completed(title: title, done: done, goal: goal), duration: 4, priority: 5))
            feedback(.done)

        case .ringClosed(let ring):
            guard celebrate else { return }
            director.show(IslandAlert(kind: .ringClosed(ring), duration: 5, priority: 6))
            feedback(.milestone)

        case let .streakExtended(days, best):
            guard celebrate, days > 1 else { return }
            director.show(IslandAlert(kind: .streak(days: days, best: best), duration: 5, priority: 6))
            feedback(.milestone)

        case let .eventSoon(calendarEvent, minutes):
            guard Prefs.bool(.eventHeadsUp) else { return }
            let focusing = store.isFocusing
            director.show(IslandAlert(kind: .event(calendarEvent, minutes: minutes, focusing: focusing), duration: minutes <= 1 ? 20 : 12, priority: focusing ? 7 : 5))
            if !Prefs.bool(.islandEnabled) {
                notifier.post(id: "event-\(calendarEvent.id)-\(minutes <= 1 ? "now" : "lead")", title: calendarEvent.title,
                              body: minutes <= 1 ? "Starting now" : "In \(Fmt.minutes(minutes)), at \(Fmt.time(calendarEvent.start))", path: "/calendar")
            }

        case .breakOver:
            director.show(IslandAlert(kind: .breakOver(next: store.glance?.next), duration: 45, priority: 7))
            feedback(.attention)

        case .newNudges(let nudges):
            for nudge in nudges.prefix(2) where Prefs.bool(.notifications) {
                notifier.post(id: "nudge-\(nudge.id)", title: nudge.title, body: nudge.body, path: "/?panel=inbox")
            }
            if let first = nudges.first {
                director.show(IslandAlert(kind: .nudge(title: first.title, body: first.body), duration: 6, priority: 2))
            }
        }
    }

    // MARK: Actions

    func perform(_ action: IslandAction) {
        switch action {
        case .dismiss:
            director.pinned = false
            director.dismiss()

        case .completeFocus:
            director.dismiss()
            suppressCompletionUntil = Date().addingTimeInterval(15)
            Task {
                if let ended = await store.completeFocus() {
                    director.show(IslandAlert(kind: .focusEnded(ended), duration: 6, priority: 6))
                    feedback(.done)
                }
            }

        case .stopFocus:
            director.dismiss()
            Task {
                if let ended = await store.stopFocus() {
                    director.show(IslandAlert(kind: .focusEnded(ended), duration: 8, priority: 6))
                }
            }

        case .stopAndBreak:
            director.dismiss()
            Task {
                _ = await store.stopFocus()
                store.startBreak(minutes: Prefs.int(.breakMinutes))
            }

        case .startBreak:
            director.dismiss()
            store.startBreak(minutes: Prefs.int(.breakMinutes))

        case .endBreak:
            store.endBreak()

        case let .startTask(id, minutes):
            director.pinned = false
            director.dismiss()
            Task { await store.startFocus(taskId: id, minutes: minutes) }

        case .undoFocusEnd(let session):
            director.dismiss()
            Task { await store.undoFocusEnd(session) }

        case .undoCapture(let id):
            director.dismiss()
            Task { await store.deleteTask(id) }

        case .open(let path):
            director.pinned = false
            director.dismiss()
            openPath(path)

        case .showMomentum:
            director.pinned = false
            director.dismiss()
            showMomentum()

        case .backToFocus:
            director.dismiss()
            drift.returnToWork()

        case .allowDrift(let minutes):
            director.dismiss()
            drift.allow(minutes: minutes)
        }
    }

    /// The capture panel's confirmation, with Undo.
    func captured(_ result: CaptureResult) {
        let summary = result.summary.isEmpty ? "Added \(Fmt.quoted(result.title))" : result.summary
        director.show(IslandAlert(kind: .captured(summary: summary, taskId: result.task?.id), duration: 6, priority: 6))
        feedback(.done)
    }

    // MARK: The clock: rituals and the idle check

    private func checkClock() {
        let now = Date()
        checkIdle()
        guard store.server.state.isOnline, store.glance != nil, store.momentum != nil, userIsActive(within: 120) else { return }
        let minutes = Calendar.current.component(.hour, from: now) * 60 + Calendar.current.component(.minute, from: now)
        let day = store.momentum?.day.isEmpty == false ? store.momentum!.day : Moment.dayKey(now)

        if Prefs.bool(.morningBrief), let start = Prefs.minutesOfDay(.morningTime), minutes >= start, minutes < 12 * 60,
           Prefs.firstTime("morning", day: day) {
            director.show(IslandAlert(kind: .morning(morningBrief(now)), duration: 30, priority: 4))
        }
        if Prefs.bool(.eveningWrap), let start = Prefs.minutesOfDay(.eveningTime), minutes >= start,
           Prefs.firstTime("evening", day: day) {
            director.show(IslandAlert(kind: .wrapUp(eveningBrief()), duration: 30, priority: 4))
        }
    }

    private func checkIdle() {
        let limit = Prefs.int(.idleMinutes)
        guard limit > 0, store.isFocusing else { return }
        let idle = Self.secondsSinceInput()
        if idle < 30 { idleAlerted = false }
        if idle >= TimeInterval(limit * 60), !idleAlerted {
            idleAlerted = true
            director.show(IslandAlert(kind: .idle(minutes: Int(idle / 60)), duration: 90, priority: 7))
        }
    }

    func morningBrief(_ now: Date) -> IslandAlert.Brief {
        var lines: [String] = []
        let due = store.dueToday
        lines.append(due == 0 ? "Nothing due today" : "\(Fmt.count(due, "task")) due today")
        let todays = store.upcomingEvents.filter { Calendar.current.isDate($0.start, inSameDayAs: now) }
        if let first = todays.first {
            let more = todays.count > 1 ? ", then \(todays.count - 1) more" : ""
            lines.append("\(first.title) at \(Fmt.time(first.start))\(more)")
        }
        if let next = store.glance?.next { lines.append("First up: \(Fmt.quoted(next.title))") }
        if let streak = store.momentum?.streak.current, streak > 1 { lines.append("Streak: \(Fmt.count(streak, "day"))") }
        return IslandAlert.Brief(headline: Fmt.dayTitle(now), lines: Array(lines.prefix(4)), next: store.glance?.next)
    }

    func eveningBrief() -> IslandAlert.Brief {
        guard let m = store.momentum else { return IslandAlert.Brief(headline: "Today", lines: [], next: nil) }
        var lines = ["\(Fmt.count(m.today.tasksDone, "task")) done, \(Fmt.minutes(m.today.focusMin)) focused"]
        if m.today.habitsDue > 0 { lines.append("\(m.today.habitsDone) of \(m.today.habitsDue) habits") }
        if m.streak.current > 0 {
            lines.append(m.streak.activeToday ? "Streak: \(Fmt.count(m.streak.current, "day"))" : "Your \(Fmt.count(m.streak.current, "day")) streak needs one thing done today")
        }
        let week = m.week
        lines.append("This week: \(Fmt.minutes(week.focusMin)) focused, \(Fmt.count(week.tasksDone, "task")) done")
        return IslandAlert.Brief(headline: "Today", lines: lines, next: nil)
    }

    // MARK: Feedback

    enum Feedback { case done, milestone, attention }

    func feedback(_ kind: Feedback) {
        if Prefs.bool(.islandHaptics) {
            NSHapticFeedbackManager.defaultPerformer.perform(kind == .attention ? .generic : .levelChange, performanceTime: .now)
        }
        if Prefs.bool(.islandSounds) {
            let name: String
            switch kind {
            case .done: name = "Pop"
            case .milestone: name = "Hero"
            case .attention: name = "Glass"
            }
            NSSound(named: NSSound.Name(name))?.play()
        }
    }

    // MARK: Input

    /// Seconds since the last keyboard, mouse or trackpad input anywhere. Needs no permission.
    static func secondsSinceInput() -> TimeInterval {
        guard let any = CGEventType(rawValue: ~0) else { return 0 }
        return CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: any)
    }

    private func userIsActive(within seconds: TimeInterval) -> Bool {
        Self.secondsSinceInput() < seconds
    }
}
