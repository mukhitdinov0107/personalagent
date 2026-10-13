import AppKit
import Foundation
import Observation
import WidgetKit

/// Keeps the widgets current: after the store changes it writes WidgetSnapshot to the shared file,
/// and asks WidgetKit to reload only when what a widget shows has changed. Changes you make (a
/// session starting or ending, a task done, a habit ticked, a new Now task) reload at once; drift
/// (minutes of focus adding up, the free window shrinking) at most every 15 minutes, which keeps
/// the app inside WidgetKit's daily reload budget. Countdowns need no reloads: widgets count alone.
@MainActor
final class WidgetBridge {
    private let store: LiveStore
    private let coach: Coach
    private var writeTask: Task<Void, Never>?
    private var lastSignature = Data()
    private var lastKey: Key?
    private var lastReload = Date.distantPast

    /// What changes at once when it changes.
    private struct Key: Equatable {
        var focusId: Int?
        var breakEnds: Date?
        var tasksDone: Int
        var habitsDone: [Int]
        var nextId: Int?
        var online: Bool
    }
    private var pendingReload: Task<Void, Never>?

    init(store: LiveStore, coach: Coach) {
        self.store = store
        self.coach = coach
    }

    /// The key widget action links carry (WidgetLink). Made once, kept in the app's preferences,
    /// which a web page can't read.
    static var actionKey: String {
        let key = "widget.actionKey"
        if let existing = Prefs.defaults.string(forKey: key), existing.count >= 32 { return existing }
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        let made = Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        Prefs.defaults.set(made, forKey: key)
        return made
    }

    func start() {
        track()
    }

    /// Re-arms on every change to what the snapshot reads.
    private func track() {
        withObservationTracking {
            _ = store.shell
            _ = store.glance
            _ = store.momentum
            _ = store.breakEndsAt
            _ = store.server.state
        } onChange: { [weak self] in
            Task { @MainActor in
                self?.scheduleWrite()
                self?.track()
            }
        }
    }

    private func scheduleWrite() {
        writeTask?.cancel()
        writeTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            self?.write()
        }
    }

    /// Writes the snapshot now and reloads the widgets if they'd look different.
    func write() {
        guard store.shell != nil || store.glance != nil || store.momentum != nil else { return }
        let snapshot = makeSnapshot()
        do {
            try snapshot.save()
        } catch {
            return
        }
        let signature = snapshot.signature
        guard signature != lastSignature else { return }
        lastSignature = signature

        let key = Key(
            focusId: store.focus?.id,
            breakEnds: store.breakEndsAt,
            tasksDone: snapshot.rings.tasksDone,
            habitsDone: snapshot.habits.filter(\.done).map(\.id),
            nextId: snapshot.next?.id,
            online: snapshot.online
        )
        let urgent = key != lastKey
        lastKey = key
        reload(urgent: urgent)
    }

    private func reload(urgent: Bool) {
        // A throttled reload already waiting covers this change too.
        if !urgent, let pendingReload, !pendingReload.isCancelled { return }
        pendingReload?.cancel()
        let wait = urgent ? 0 : max(0, 15 * 60 - Date().timeIntervalSince(lastReload))
        pendingReload = Task { [weak self] in
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
            guard !Task.isCancelled else { return }
            self?.lastReload = Date()
            self?.pendingReload = nil
            WidgetCenter.shared.reloadAllTimelines()
        }
    }

    func makeSnapshot(now: Date = Date()) -> WidgetSnapshot {
        let glance = store.glance
        let momentum = store.momentum
        let focus = store.focus.map { session in
            WidgetSnapshot.Focus(
                title: session.title,
                started: session.started,
                plannedEnd: session.plannedSeconds.map { session.started.addingTimeInterval($0) },
                taskId: session.taskId
            )
        }
        let next = glance?.next.map { task in
            WidgetSnapshot.Task(id: task.id, title: task.title, context: task.context, reason: task.reason, minutes: coach.sessionMinutes(for: task))
        }
        let upNext = (glance?.upNext ?? []).map { task in
            WidgetSnapshot.Task(id: task.id, title: task.title, context: nil, reason: nil, minutes: task.estimateMin ?? Prefs.int(.focusMinutes))
        }
        let events = (glance?.events ?? []).filter { !$0.allDay }.prefix(8).map { event in
            WidgetSnapshot.Event(id: event.id, title: event.title, kind: event.kind, start: event.start, end: event.end)
        }
        let habits = (glance?.habits ?? []).map { WidgetSnapshot.Habit(id: $0.id, name: $0.name, done: $0.doneToday) }
        let rings = WidgetSnapshot.Rings(
            focusMin: momentum?.today.focusMin ?? 0,
            focusGoal: momentum?.goals.focusMin ?? 120,
            tasksDone: store.doneToday,
            tasksGoal: store.tasksGoal,
            habitsDone: momentum?.today.habitsDone ?? habits.filter(\.done).count,
            habitsDue: momentum?.today.habitsDue ?? habits.count
        )
        let days = (momentum?.days ?? []).map { WidgetSnapshot.Day(day: $0.day, level: HeatGrid.level($0), active: $0.active) }
        return WidgetSnapshot(
            generatedAt: now,
            online: store.server.state.isOnline,
            focus: focus,
            breakEnds: store.breakEndsAt,
            next: next,
            lead: glance?.lead.map { WidgetSnapshot.Lead(title: $0.title, due: Moment.instant($0.due), context: $0.context) },
            upNext: Array(upNext.prefix(3)),
            events: Array(events),
            habits: habits,
            rings: rings,
            streak: momentum?.streak.current ?? 0,
            bestStreak: momentum?.streak.best ?? 0,
            activeToday: momentum?.streak.activeToday ?? false,
            days: days,
            dueToday: store.dueToday,
            actionKey: Self.actionKey
        )
    }
}
