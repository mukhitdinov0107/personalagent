import AppKit
import SwiftUI

/// The content of a moment. Each states what happened as a fact (docs/DESIGN.md §6.4) and offers
/// at most a couple of verbs.
struct AlertView: View {
    let alert: IslandAlert
    let notch: CGSize
    @Environment(LiveStore.self) private var store
    @Environment(Coach.self) private var coach

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Color.clear.frame(height: notch.height)
            content
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 14)
                .reportHeight(IslandPresentation.alert(alert).contentKey)
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
        .onTapGesture { if !alert.hasActions { coach.perform(.dismiss) } }
    }

    @ViewBuilder private var content: some View {
        switch alert.kind {
        case let .completed(title, done, goal):
            Row(icon: { CheckBurst(color: Theme.Island.good, size: 34) },
                title: title.map { "Done: \(Fmt.quoted($0))" } ?? "Task done",
                detail: { GoalBar(value: done, goal: goal, color: Theme.Island.good, label: "\(done) of \(goal) today") })

        case let .ringClosed(ring):
            Row(icon: { ClosedRing(ring: ring) },
                title: ringTitle(ring),
                detail: { Detail(ringDetail(ring)) })

        case let .streak(days, best):
            Row(icon: { StreakFlame(days: days) },
                title: "\(Fmt.count(days, "day")) in a row",
                detail: { Detail(days >= best ? "Longest so far" : "Best is \(Fmt.count(best, "day"))") })

        case let .focusStarted(title, minutes, endsAt):
            Row(icon: { SymbolBadge("play.fill", color: Theme.Island.accent) },
                title: "Focusing on \(Fmt.quoted(title))",
                detail: { Detail(focusPlan(minutes, endsAt)) })

        case let .focusEnded(session):
            if session.outcome == "completed" {
                Row(icon: { CheckBurst(color: Theme.Island.good, size: 34) },
                    title: "Completed \(Fmt.quoted(session.title))",
                    detail: { GoalBar(value: store.doneToday, goal: store.tasksGoal, color: Theme.Island.good, label: "\(store.doneToday) of \(store.tasksGoal) today") },
                    actions: { IslandButton("Undo") { coach.perform(.undoFocusEnd(session)) } })
            } else {
                Row(icon: { SymbolBadge("stop.fill", color: Theme.Island.fg2) },
                    title: "Logged \(Fmt.minutes(session.minutes ?? 0)) on \(Fmt.quoted(session.title))",
                    detail: { Detail(store.momentum.map { "\(Fmt.minutesShort($0.today.focusMin)) of \(Fmt.minutesShort($0.goals.focusMin)) focus today" } ?? "") },
                    actions: {
                        IslandButton("Take \(Fmt.minutes(Prefs.int(.breakMinutes))) break", prominent: true) { coach.perform(.startBreak) }
                        IslandButton("Undo") { coach.perform(.undoFocusEnd(session)) }
                    })
            }

        case let .timeUp(session):
            Row(icon: { ClosedRing(ring: .focus) },
                title: "\(Fmt.minutes(session.plannedMin ?? 0)) on \(Fmt.quoted(session.title))",
                detail: { Detail("The planned time is up.") },
                actions: {
                    if session.taskId != nil { IslandButton("Done", prominent: true) { coach.perform(.completeFocus) } }
                    IslandButton("Take \(Fmt.minutes(Prefs.int(.breakMinutes))) break", prominent: session.taskId == nil) { coach.perform(.stopAndBreak) }
                    IslandButton("Keep going") { coach.perform(.dismiss) }
                })

        case let .event(event, minutes, focusing):
            Row(icon: { SymbolBadge("calendar", color: Color(hex: 0x46B3B0)) },
                title: event.title,
                detail: { Detail(eventDetail(event, minutes: minutes, focusing: focusing)) },
                actions: {
                    if focusing { IslandButton("End session", prominent: true) { coach.perform(.stopFocus) } }
                    IslandButton("Open calendar") { coach.perform(.open("/calendar")) }
                })

        case let .drift(appName, bundleId):
            Row(icon: { AppIcon(bundleId: bundleId) },
                title: "\(appName) during focus",
                detail: { Detail(driftDetail) },
                actions: {
                    IslandButton("Back to focus", prominent: true) { coach.perform(.backToFocus) }
                    IslandButton("Allow 5 min") { coach.perform(.allowDrift(minutes: 5)) }
                })

        case let .idle(minutes):
            Row(icon: { SymbolBadge("pause.fill", color: Theme.Island.warn) },
                title: "Still on \(Fmt.quoted(store.focus?.title ?? "this"))?",
                detail: { Detail("No input for \(Fmt.minutes(minutes)).") },
                actions: {
                    IslandButton("Keep going", prominent: true) { coach.perform(.dismiss) }
                    IslandButton("End session") { coach.perform(.stopFocus) }
                })

        case let .captured(summary, taskId):
            Row(icon: { SymbolBadge("square.and.pencil", color: Theme.Island.fg) },
                title: summary,
                detail: { EmptyView() },
                actions: {
                    if let taskId {
                        IslandButton("Undo") { coach.perform(.undoCapture(taskId)) }
                        IslandButton("Open") { coach.perform(.open("/tasks?panel=task:\(taskId)")) }
                    }
                })

        case let .morning(brief):
            BriefView(icon: "sun.max.fill", tint: Theme.Island.warn, brief: brief) {
                if let next = brief.next {
                    IslandButton("Start \(Fmt.minutes(coach.sessionMinutes(for: next)))", prominent: true) {
                        coach.perform(.startTask(next.id, minutes: coach.sessionMinutes(for: next)))
                    }
                }
                IslandButton("Open Today") { coach.perform(.open("/")) }
            }

        case let .wrapUp(brief):
            BriefView(icon: "moon.stars.fill", tint: Theme.Island.violet, brief: brief) {
                IslandButton("Open Review", prominent: true) { coach.perform(.open("/analytics")) }
                IslandButton("Open Momentum") { coach.perform(.showMomentum) }
            }

        case let .breakOver(next):
            Row(icon: { SymbolBadge("cup.and.saucer.fill", color: Theme.Island.fg2) },
                title: "Break's over",
                detail: { Detail(next.map { "Next: \(Fmt.quoted($0.title))" } ?? "") },
                actions: {
                    if let next {
                        IslandButton("Start \(Fmt.minutes(coach.sessionMinutes(for: next)))", prominent: true) {
                            coach.perform(.startTask(next.id, minutes: coach.sessionMinutes(for: next)))
                        }
                    }
                    IslandButton("Not now") { coach.perform(.dismiss) }
                })

        case let .nudge(title, body):
            Row(icon: { SymbolBadge("tray.fill", color: Theme.Island.fg2) },
                title: title,
                detail: { Detail(body ?? "") })

        case let .message(title, detail):
            Row(icon: { SymbolBadge("info", color: Theme.Island.fg2) },
                title: title,
                detail: { Detail(detail ?? "") })
        }
    }

    // MARK: Copy

    private func ringTitle(_ ring: Ring) -> String {
        switch ring {
        case .focus: return "Focus goal reached"
        case .tasks: return "Task goal reached"
        case .habits: return "Every habit done today"
        }
    }

    private func ringDetail(_ ring: Ring) -> String {
        guard let m = store.momentum else { return "" }
        switch ring {
        case .focus: return "\(Fmt.minutes(m.today.focusMin)) focused today"
        case .tasks: return "\(Fmt.count(m.today.tasksDone, "task")) done today"
        case .habits: return "\(m.today.habitsDone) of \(m.today.habitsDue) habits"
        }
    }

    private func focusPlan(_ minutes: Int?, _ endsAt: Date?) -> String {
        guard let minutes, let endsAt else { return "No set length" }
        return "\(Fmt.minutes(minutes)), until \(Fmt.time(endsAt))"
    }

    private func eventDetail(_ event: Glance.Event, minutes: Int, focusing: Bool) -> String {
        let when = minutes <= 1 ? "Starting now" : "In \(Fmt.minutes(minutes)), at \(Fmt.time(event.start))"
        guard focusing, let title = store.focus?.title else { return when }
        return "\(when). Wrap up \(Fmt.quoted(title))."
    }

    private var driftDetail: String {
        guard let session = store.focus else { return "" }
        if let left = store.focusRemaining, left > 0 {
            return "\(Fmt.minutes(Int((left / 60).rounded(.up)))) left on \(Fmt.quoted(session.title))"
        }
        return "Focusing on \(Fmt.quoted(session.title))"
    }
}

// MARK: - Building blocks

private struct Row<Icon: View, DetailView: View, Actions: View>: View {
    let icon: Icon
    let title: String
    let detail: DetailView
    let actions: Actions

    init(@ViewBuilder icon: () -> Icon, title: String, @ViewBuilder detail: () -> DetailView, @ViewBuilder actions: () -> Actions) {
        self.icon = icon()
        self.title = title
        self.detail = detail()
        self.actions = actions()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center, spacing: 14) {
                icon.frame(width: 40, height: 40)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Island.fg)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                    detail
                }
                Spacer(minLength: 0)
            }
            if Actions.self != EmptyView.self {
                HStack(spacing: 8) {
                    actions
                    Spacer(minLength: 0)
                }
                .padding(.leading, 54)
            }
        }
    }
}

extension Row where Actions == EmptyView {
    init(@ViewBuilder icon: () -> Icon, title: String, @ViewBuilder detail: () -> DetailView) {
        self.init(icon: icon, title: title, detail: detail, actions: { EmptyView() })
    }
}

private struct Detail: View {
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        if !text.isEmpty {
            Text(text)
                .font(.system(size: 12))
                .foregroundStyle(Theme.Island.fg2)
                .lineLimit(2)
        }
    }
}

/// A thin bar toward the day's goal, with its count.
private struct GoalBar: View {
    let value: Int
    let goal: Int
    let color: Color
    let label: String
    @State private var shown = false

    var body: some View {
        HStack(spacing: 8) {
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.Island.line)
                    Capsule()
                        .fill(color)
                        .frame(width: geo.size.width * min(1, goal > 0 ? Double(shown ? value : max(0, value - 1)) / Double(goal) : 0))
                }
            }
            .frame(width: 80, height: 4)
            Text(label)
                .font(.system(size: 12).monospacedDigit())
                .foregroundStyle(Theme.Island.fg2)
        }
        .onAppear { withAnimation(.spring(response: 0.6, dampingFraction: 0.8).delay(0.25)) { shown = true } }
    }
}

private struct SymbolBadge: View {
    let name: String
    let color: Color
    init(_ name: String, color: Color) {
        self.name = name
        self.color = color
    }

    var body: some View {
        ZStack {
            Circle().fill(Color.white.opacity(0.08))
            Image(systemName: name)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(color)
        }
        .frame(width: 36, height: 36)
    }
}

/// A ring that fills to closed, then breathes once.
private struct ClosedRing: View {
    let ring: Ring
    @State private var progress = 0.0
    @State private var glow = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ProgressRing(progress: progress, color: Theme.Island.ring(ring), lineWidth: 6, track: Theme.Island.line)
            .frame(width: 36, height: 36)
            .scaleEffect(glow && !reduceMotion ? 1.08 : 1)
            .shadow(color: Theme.Island.ring(ring).opacity(glow ? 0.7 : 0), radius: glow ? 8 : 0)
            .onAppear {
                progress = 0.72
                withAnimation(.spring(response: 0.7, dampingFraction: 0.8).delay(0.1)) { progress = 1 }
                withAnimation(.easeOut(duration: 0.25).delay(0.65)) { glow = true }
                withAnimation(.easeOut(duration: 0.3).delay(0.95)) { glow = false }
            }
    }
}

private struct StreakFlame: View {
    let days: Int
    @State private var bounced = 0

    var body: some View {
        ZStack {
            Circle().fill(Color(hex: 0xE3A646).opacity(0.16))
            Image(systemName: "flame.fill")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(Color(hex: 0xE3A646))
                .symbolEffect(.bounce, value: bounced)
        }
        .frame(width: 36, height: 36)
        .onAppear { DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { bounced += 1 } }
    }
}

private struct AppIcon: View {
    let bundleId: String

    var body: some View {
        if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) {
            Image(nsImage: NSWorkspace.shared.icon(forFile: url.path))
                .resizable()
                .frame(width: 34, height: 34)
        } else {
            SymbolBadge("app.badge", color: Theme.Island.warn)
        }
    }
}

private struct BriefView<Actions: View>: View {
    let icon: String
    let tint: Color
    let brief: IslandAlert.Brief
    let actions: Actions

    init(icon: String, tint: Color, brief: IslandAlert.Brief, @ViewBuilder actions: () -> Actions) {
        self.icon = icon
        self.tint = tint
        self.brief = brief
        self.actions = actions()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 14) {
                SymbolBadge(icon, color: tint)
                VStack(alignment: .leading, spacing: 4) {
                    Text(brief.headline)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Island.fg)
                    ForEach(brief.lines, id: \.self) { line in
                        Text(line)
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.Island.fg2)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                actions
                Spacer(minLength: 0)
            }
            .padding(.leading, 50)
        }
    }
}
