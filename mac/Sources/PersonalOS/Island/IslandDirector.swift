import AppKit
import Foundation
import Observation

/// A moment the island shows on its own, then lets go of: a completion, a closed ring, a class
/// about to start, a nudge back to work. Moments queue; the most important one goes first.
struct IslandAlert: Identifiable, Equatable {
    enum Kind: Equatable {
        case completed(title: String?, done: Int, goal: Int)
        case ringClosed(Ring)
        case streak(days: Int, best: Int)
        case focusStarted(title: String, minutes: Int?, endsAt: Date?)
        case focusEnded(FocusSession)
        case timeUp(FocusSession)
        case event(Glance.Event, minutes: Int, focusing: Bool)
        case drift(appName: String, bundleId: String)
        case idle(minutes: Int)
        case captured(summary: String, taskId: Int?)
        case morning(Brief)
        case wrapUp(Brief)
        case breakOver(next: Glance.NextTask?)
        case nudge(title: String, body: String?)
        case message(title: String, detail: String?)
    }

    /// The facts a morning brief or evening wrap-up states (docs/DESIGN.md §6.4: facts, no cheer).
    struct Brief: Equatable {
        var headline: String
        var lines: [String]
        var next: Glance.NextTask?
    }

    let id = UUID()
    var kind: Kind
    /// Seconds before it goes on its own; nil waits for an answer (or a click away).
    var duration: TimeInterval?
    var priority: Int

    /// Whether it asks for a decision, which sizes the island for buttons.
    var hasActions: Bool {
        switch kind {
        case .timeUp, .drift, .idle, .focusEnded, .breakOver, .morning, .wrapUp, .captured, .event: return true
        default: return false
        }
    }

    static func == (a: IslandAlert, b: IslandAlert) -> Bool { a.id == b.id }
}

/// What the island is doing, worked out from the store and the alert queue. The panel sizes the
/// shape from it; the view picks the content.
enum IslandPresentation: Equatable {
    /// Nothing to say: the shape hides behind the hardware notch (or vanishes without one).
    case idle
    /// Leading and trailing "ears" beside the notch: a running session, a break, an event soon.
    case compact(Compact)
    /// Opened by hover, click or the glance hot key.
    case expanded
    case alert(IslandAlert)

    enum Compact: Equatable {
        case focus
        case breakTime
        case event(Glance.Event)
    }
}

@MainActor @Observable
final class IslandDirector {
    let store: LiveStore

    private(set) var alert: IslandAlert?
    private var queue: [IslandAlert] = []
    /// The pointer is over the island.
    var hovering = false {
        didSet { if hovering != oldValue { hoverChanged() } }
    }
    /// Held open by a click or the glance hot key until the pointer leaves it or Esc.
    var pinned = false
    private var dismissTask: Task<Void, Never>?
    private var remaining: TimeInterval = 0
    private var shownAt = Date()

    init(store: LiveStore) {
        self.store = store
    }

    var presentation: IslandPresentation {
        if let alert { return .alert(alert) }
        if (hovering && Prefs.bool(.islandHoverGlance)) || pinned { return .expanded }
        if let compact { return .compact(compact) }
        return .idle
    }

    /// The compact state the island rests in, if any.
    var compact: IslandPresentation.Compact? {
        if store.isFocusing { return .focus }
        if store.breakRemaining != nil { return .breakTime }
        if Prefs.bool(.eventHeadsUp), let event = store.nextEvent,
           event.start.timeIntervalSince(store.now) <= TimeInterval(Prefs.int(.eventLeadMinutes) * 60) {
            return .event(event)
        }
        return nil
    }

    // MARK: Alerts

    func show(_ new: IslandAlert) {
        guard Prefs.bool(.islandEnabled) else { return }
        // A newer moment of the same kind replaces a queued one (two completions in a row show
        // the later count once).
        queue.removeAll { sameKind($0, new) }
        if let current = alert {
            if new.priority > current.priority {
                queue.insert(current, at: 0)
                present(new)
            } else {
                queue.append(new)
                queue.sort { $0.priority > $1.priority }
            }
        } else {
            present(new)
        }
    }

    /// Lets the current moment go; the next queued one follows after a beat.
    func dismiss() {
        dismissTask?.cancel()
        alert = nil
        guard !queue.isEmpty else { return }
        let next = queue.removeFirst()
        Task {
            try? await Task.sleep(for: .milliseconds(450))
            if self.alert == nil { self.present(next) } else { self.queue.insert(next, at: 0) }
        }
    }

    /// Drops queued and showing moments that no longer hold (a session that ended elsewhere).
    func withdraw(where matches: (IslandAlert.Kind) -> Bool) {
        queue.removeAll { matches($0.kind) }
        if let alert, matches(alert.kind) { dismiss() }
    }

    func togglePinned() {
        if alert != nil { dismiss(); return }
        pinned.toggle()
    }

    private func present(_ next: IslandAlert) {
        alert = next
        shownAt = Date()
        remaining = next.duration ?? 0
        scheduleDismiss()
    }

    private func scheduleDismiss() {
        dismissTask?.cancel()
        guard let alert, alert.duration != nil, !hovering else { return }
        let id = alert.id
        let wait = max(1.5, remaining)
        shownAt = Date()
        dismissTask = Task {
            try? await Task.sleep(for: .seconds(wait))
            guard !Task.isCancelled, self.alert?.id == id else { return }
            self.dismiss()
        }
    }

    /// Hovering holds a moment on screen; leaving gives it a little more time.
    private func hoverChanged() {
        if hovering {
            if alert?.duration != nil {
                remaining = max(2, remaining - Date().timeIntervalSince(shownAt))
                dismissTask?.cancel()
            }
        } else {
            pinned = false
            scheduleDismiss()
        }
    }

    private func sameKind(_ a: IslandAlert, _ b: IslandAlert) -> Bool {
        switch (a.kind, b.kind) {
        case (.completed, .completed), (.streak, .streak), (.timeUp, .timeUp), (.drift, .drift), (.idle, .idle),
             (.captured, .captured), (.morning, .morning), (.wrapUp, .wrapUp), (.breakOver, .breakOver):
            return true
        case (.ringClosed(let x), .ringClosed(let y)): return x == y
        case (.event(let x, _, _), .event(let y, _, _)): return x.id == y.id
        default: return false
        }
    }
}
