import AppKit
import SwiftUI

/// The island: one black shape that grows out of the notch. Its size springs between states; its
/// content blurs from one to the next, the way the Dynamic Island hands over.
struct IslandRootView: View {
    @Environment(IslandDirector.self) private var director
    @Environment(IslandLayout.self) private var layout
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let presentation = director.presentation
        let geometry = layout.geometry
        let size = IslandMetrics.size(for: presentation, geometry: geometry, measured: layout.measured)
        let radii = IslandMetrics.radii(for: presentation, geometry: geometry)
        let open = presentation.isOpen
        // Without a hardware notch there's nothing to hide behind: idle means gone.
        let visible = geometry.hasNotch || presentation != .idle

        VStack(spacing: 0) {
            ZStack(alignment: .top) {
                NotchShape(top: radii.top, bottom: radii.bottom)
                    .fill(Theme.Island.fill)
                    .shadow(color: .black.opacity(open ? 0.5 : 0), radius: open ? 16 : 0, y: open ? 8 : 0)
                IslandContent(presentation: presentation, notch: geometry.notch)
                    .padding(.horizontal, radii.top)
                    .onPreferenceChange(IslandHeightKey.self) { heights in
                        for (key, height) in heights { layout.record(key, height: height) }
                    }
                    .frame(width: size.width, height: size.height, alignment: .top)
                    .clipShape(NotchShape(top: radii.top, bottom: radii.bottom))
            }
            .frame(width: size.width, height: size.height)
            .contentShape(NotchShape(top: radii.top, bottom: radii.bottom))
            // A click opens a resting island (needed when hover-to-open is off) and closes a held one.
            .onTapGesture { if !presentation.isAlert { director.togglePinned() } }
            .opacity(visible ? 1 : 0)
            .scaleEffect(visible || reduceMotion ? 1 : 0.85, anchor: .top)
            Spacer(minLength: 0)
        }
        .frame(width: IslandMetrics.canvas.width, height: IslandMetrics.canvas.height, alignment: .top)
        .animation(reduceMotion ? Motion.reduced : Motion.island, value: presentation)
        .preferredColorScheme(.dark)
    }
}

extension IslandPresentation {
    var isAlert: Bool {
        if case .alert = self { return true }
        return false
    }

    var isOpen: Bool {
        switch self {
        case .expanded, .alert: return true
        default: return false
        }
    }

    /// Identity for content transitions: a new key blurs the old content out and the new one in.
    var contentKey: String {
        switch self {
        case .idle: return "idle"
        case .compact(.focus): return "compact.focus"
        case .compact(.breakTime): return "compact.break"
        case .compact(.event(let e)): return "compact.event.\(e.id)"
        case .expanded: return "expanded"
        case .alert(let a): return "alert.\(a.id)"
        }
    }
}

private struct IslandContent: View {
    let presentation: IslandPresentation
    let notch: CGSize

    var body: some View {
        ZStack(alignment: .top) {
            switch presentation {
            case .idle:
                Color.clear
            case .compact(let kind):
                CompactEars(kind: kind, notch: notch)
            case .expanded:
                ExpandedView(notch: notch)
            case .alert(let alert):
                AlertView(alert: alert, notch: notch)
            }
        }
        .id(presentation.contentKey)
        .transition(.blurReplace.combined(with: .opacity))
    }
}

// MARK: - Compact

/// Leading and trailing content beside the notch; the middle is the hardware.
private struct CompactEars: View {
    let kind: IslandPresentation.Compact
    let notch: CGSize
    @Environment(LiveStore.self) private var store

    var body: some View {
        HStack(spacing: 0) {
            leading.frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 8)
            Color.clear.frame(width: notch.width - 8)
            trailing.frame(maxWidth: .infinity, alignment: .trailing).padding(.trailing, 8)
        }
        .frame(height: notch.height)
    }

    @ViewBuilder private var leading: some View {
        switch kind {
        case .focus:
            ProgressRing(progress: store.focus?.plannedSeconds == nil ? 1 : store.focusProgress,
                         color: store.isOvertime ? Theme.Island.warn : Theme.Island.accent,
                         lineWidth: 2.5, track: Theme.Island.line)
                .frame(width: 18, height: 18)
                .accessibilityLabel("Focusing on \(store.focus?.title ?? "a session")")
        case .breakTime:
            Image(systemName: "cup.and.saucer.fill")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Island.fg2)
        case .event:
            Image(systemName: "calendar")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Color(hex: 0x46B3B0))
        }
    }

    @ViewBuilder private var trailing: some View {
        switch kind {
        case .focus:
            Text(store.focusClock)
                .font(.system(size: 13, weight: .semibold, design: .rounded).monospacedDigit())
                .foregroundStyle(store.isOvertime ? Theme.Island.warn : Theme.Island.fg)
                .contentTransition(.numericText(countsDown: true))
        case .breakTime:
            Text(Fmt.clock(store.breakRemaining ?? 0))
                .font(.system(size: 13, weight: .semibold, design: .rounded).monospacedDigit())
                .foregroundStyle(Theme.Island.fg)
        case .event(let event):
            Text(shortUntil(event.start))
                .font(.system(size: 13, weight: .semibold, design: .rounded).monospacedDigit())
                .foregroundStyle(Theme.Island.fg)
        }
    }

    private func shortUntil(_ date: Date) -> String {
        let m = Int((date.timeIntervalSince(store.now) / 60).rounded(.up))
        return m <= 0 ? "Now" : "\(m)m"
    }
}

// MARK: - Expanded

private struct ExpandedView: View {
    let notch: CGSize
    @Environment(LiveStore.self) private var store

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            EarRow(notch: notch)
            Group {
                if store.isFocusing {
                    FocusDetail()
                } else if let remaining = store.breakRemaining {
                    BreakDetail(remaining: remaining)
                } else {
                    GlanceDetail()
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 6)
            .padding(.bottom, 14)
            .reportHeight("expanded")
            Spacer(minLength: 0)
        }
    }
}

/// The row level with the notch: the date on the left, the time on the right.
private struct EarRow: View {
    let notch: CGSize
    @Environment(LiveStore.self) private var store

    var body: some View {
        HStack(spacing: 0) {
            Text(store.now.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.leading, 10)
            Color.clear.frame(width: notch.width)
            Text(Fmt.time(store.now))
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.trailing, 10)
        }
        .font(.system(size: 12, weight: .medium))
        .foregroundStyle(Theme.Island.fg3)
        .frame(height: notch.height)
    }
}

private struct FocusDetail: View {
    @Environment(LiveStore.self) private var store
    @Environment(Coach.self) private var coach

    var body: some View {
        let session = store.focus
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center, spacing: 14) {
                ZStack {
                    ProgressRing(progress: session?.plannedSeconds == nil ? 1 : store.focusProgress,
                                 color: store.isOvertime ? Theme.Island.warn : Theme.Island.accent,
                                 lineWidth: 5, track: Theme.Island.line)
                    Text(store.focusClock)
                        .font(.system(size: 12, weight: .semibold, design: .rounded).monospacedDigit())
                        .foregroundStyle(Theme.Island.fg)
                        .contentTransition(.numericText(countsDown: true))
                }
                .frame(width: 58, height: 58)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Focusing")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Island.fg3)
                    Text(session?.title ?? "Focus session")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Island.fg)
                        .lineLimit(2)
                    Text(status)
                        .font(.system(size: 12))
                        .foregroundStyle(store.isOvertime ? Theme.Island.warn : Theme.Island.fg2)
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                if session?.taskId != nil {
                    IslandButton("Done", prominent: true) { coach.perform(.completeFocus) }
                        .help("Mark \(Fmt.quoted(session?.title ?? "")) done and end the session")
                }
                IslandButton("End session") { coach.perform(.stopFocus) }
                Spacer(minLength: 0)
                if let event = store.nextEvent, event.start.timeIntervalSince(store.now) < 2 * 3600 {
                    Label("\(event.title) at \(Fmt.time(event.start))", systemImage: "calendar")
                        .labelStyle(.titleAndIcon)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Island.fg3)
                        .lineLimit(1)
                }
            }
        }
    }

    private var status: String {
        guard let session = store.focus else { return "" }
        if let left = store.focusRemaining, let planned = session.plannedMin {
            if left < 0 { return "Over by \(Fmt.minutes(Int((-left / 60).rounded(.up))))" }
            return "\(Fmt.minutes(Int((left / 60).rounded(.up)))) left of \(Fmt.minutes(planned))"
        }
        return "Started at \(Fmt.time(session.started))"
    }
}

private struct BreakDetail: View {
    let remaining: TimeInterval
    @Environment(LiveStore.self) private var store
    @Environment(Coach.self) private var coach

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 14) {
                Image(systemName: "cup.and.saucer.fill")
                    .font(.system(size: 22))
                    .foregroundStyle(Theme.Island.fg2)
                    .frame(width: 40)
                VStack(alignment: .leading, spacing: 3) {
                    Text("On a break")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Island.fg)
                    Text("\(Fmt.clock(remaining)) left")
                        .font(.system(size: 12).monospacedDigit())
                        .foregroundStyle(Theme.Island.fg2)
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                if let next = store.glance?.next {
                    IslandButton("Start \(Fmt.minutes(coach.sessionMinutes(for: next)))", prominent: true) {
                        coach.perform(.startTask(next.id, minutes: coach.sessionMinutes(for: next)))
                    }
                }
                IslandButton("End break") { coach.perform(.endBreak) }
                Spacer(minLength: 0)
            }
        }
    }
}

/// Hovering the notch with nothing running: the day at a glance.
private struct GlanceDetail: View {
    @Environment(LiveStore.self) private var store
    @Environment(Coach.self) private var coach

    var body: some View {
        let m = store.momentum
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center, spacing: 14) {
                DayRings(focus: m?.focusProgress ?? 0, tasks: m?.tasksProgress ?? 0, habits: m?.habitsProgress ?? 0,
                         lineWidth: 5, gap: 1.5, onDark: true)
                    .frame(width: 58, height: 58)
                VStack(alignment: .leading, spacing: 3) {
                    if let next = store.glance?.next {
                        Text("Now")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.Island.fg3)
                        Text(next.title)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.Island.fg)
                            .lineLimit(2)
                        if let why = next.reason ?? next.context {
                            Text(why)
                                .font(.system(size: 12))
                                .foregroundStyle(Theme.Island.fg2)
                                .lineLimit(1)
                        }
                    } else if let lead = store.glance?.lead {
                        Text("Coming up")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.Island.fg3)
                        Text(lead.title)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.Island.fg)
                            .lineLimit(2)
                    } else {
                        Text(store.server.state.isOnline ? "Nothing ranked right now" : store.server.state.headline)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.Island.fg)
                        Text(store.server.state.isOnline ? "New tasks show up here." : (store.server.state.detail ?? ""))
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.Island.fg2)
                            .lineLimit(2)
                    }
                }
                Spacer(minLength: 0)
                if let next = store.glance?.next {
                    IslandButton("Start \(Fmt.minutes(coach.sessionMinutes(for: next)))", prominent: true) {
                        coach.perform(.startTask(next.id, minutes: coach.sessionMinutes(for: next)))
                    }
                }
            }
            HStack(spacing: 18) {
                Stat(label: "Focus", value: "\(Fmt.minutesShort(m?.today.focusMin ?? 0)) of \(Fmt.minutesShort(m?.goals.focusMin ?? 120))", color: Theme.Island.accent)
                Stat(label: "Tasks", value: "\(store.doneToday) of \(store.tasksGoal)", color: Theme.Island.good)
                if (m?.today.habitsDue ?? 0) > 0 {
                    Stat(label: "Habits", value: "\(m?.today.habitsDone ?? 0) of \(m?.today.habitsDue ?? 0)", color: Theme.Island.violet)
                }
                Stat(label: "Streak", value: Fmt.count(m?.streak.current ?? 0, "day"), color: nil)
                Spacer(minLength: 0)
                if let event = store.nextEvent {
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(Fmt.time(event.start))
                            .font(.system(size: 12, weight: .semibold).monospacedDigit())
                            .foregroundStyle(Theme.Island.fg)
                        Text(event.title)
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.Island.fg3)
                            .lineLimit(1)
                            .frame(maxWidth: 110, alignment: .trailing)
                    }
                }
            }
        }
    }
}

private struct Stat: View {
    let label: String
    let value: String
    let color: Color?

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 4) {
                if let color { Circle().fill(color).frame(width: 6, height: 6) }
                Text(label)
            }
            .font(.system(size: 11))
            .foregroundStyle(Theme.Island.fg3)
            Text(value)
                .font(.system(size: 12, weight: .semibold).monospacedDigit())
                .foregroundStyle(Theme.Island.fg)
        }
    }
}

// MARK: - Measuring

/// Content heights below the notch row, by presentation key.
struct IslandHeightKey: PreferenceKey {
    static let defaultValue: [String: CGFloat] = [:]
    static func reduce(value: inout [String: CGFloat], nextValue: () -> [String: CGFloat]) {
        value.merge(nextValue()) { _, new in new }
    }
}

extension View {
    /// Reports this view's ideal height, even while the island is still too short to show all of it.
    func reportHeight(_ key: String) -> some View {
        fixedSize(horizontal: false, vertical: true)
            .background(GeometryReader { geo in
                Color.clear.preference(key: IslandHeightKey.self, value: [key: geo.size.height])
            })
    }
}

// MARK: - Buttons

struct IslandButton: View {
    let title: String
    var prominent = false
    let action: () -> Void
    @State private var hovered = false

    init(_ title: String, prominent: Bool = false, action: @escaping () -> Void) {
        self.title = title
        self.prominent = prominent
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 12, weight: .semibold))
                .lineLimit(1)
                .padding(.horizontal, 12)
                .frame(height: 28)
                .foregroundStyle(prominent ? Color.black : Theme.Island.fg)
                .background(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(prominent ? Theme.Island.fg.opacity(hovered ? 0.88 : 1) : (hovered ? Theme.Island.controlHover : Theme.Island.control))
                )
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle())
        .onHover { hovered = $0 }
    }
}

/// §2.9's press: a 2% scale for 100ms, skipped under Reduce Motion.
struct PressScaleStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.98 : 1)
            .animation(.easeOut(duration: 0.1), value: configuration.isPressed)
    }
}
