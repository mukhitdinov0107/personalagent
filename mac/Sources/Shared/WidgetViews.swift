import SwiftUI
import WidgetKit

// The widgets' views. They live here, beside the snapshot, so the app's tests can render them
// offscreen; the extension only wires them to WidgetKit. Timers count with Text(timerInterval:)
// and ProgressView(timerInterval:), which the system animates without timeline reloads.

// MARK: - Now

/// The one thing to do now, or the running session counting down.
public struct NowWidgetView: View {
    let snapshot: WidgetSnapshot?
    let date: Date
    let family: WidgetFamily

    public init(snapshot: WidgetSnapshot?, date: Date, family: WidgetFamily) {
        self.snapshot = snapshot
        self.date = date
        self.family = family
    }

    public var body: some View {
        Group {
            if let s = snapshot {
                if let focus = s.focus {
                    FocusBody(s: s, focus: focus, date: date, family: family)
                } else if let end = s.breakEnds, end > date {
                    BreakBody(s: s, end: end, family: family, date: date)
                } else {
                    NextBody(s: s, date: date, family: family)
                }
            } else {
                WidgetEmpty()
            }
        }
        .widgetURL(WidgetLink.open("/").url(key: ""))
        .widgetBackground()
    }
}

private struct FocusBody: View {
    let s: WidgetSnapshot
    let focus: WidgetSnapshot.Focus
    let date: Date
    let family: WidgetFamily

    private var running: Bool { (focus.plannedEnd ?? .distantFuture) > date }

    var body: some View {
        if family == .systemSmall {
            VStack(alignment: .leading, spacing: 6) {
                Caption(running ? "Focusing" : "Over the plan")
                Spacer(minLength: 0)
                clock(size: 30)
                bar
                Text(focus.title).font(.system(size: 13, weight: .semibold)).lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            HStack(alignment: .top, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    Caption(running ? "Focusing" : "Over the plan")
                    Text(focus.title).font(.system(size: 15, weight: .semibold)).lineLimit(2)
                    Spacer(minLength: 0)
                    clock(size: 34)
                    bar
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .trailing, spacing: 8) {
                    if focus.taskId != nil { WidgetButton("Done", .completeFocus, key: s.actionKey, prominent: true) }
                    WidgetButton("End session", .stopFocus, key: s.actionKey)
                    Spacer(minLength: 0)
                    if let event = s.upcoming(at: date).first(where: { $0.start > date }) { EventLine(event: event, date: date, trailing: true) }
                }
            }
        }
    }

    @ViewBuilder private func clock(size: CGFloat) -> some View {
        if let end = focus.plannedEnd, running {
            Text(timerInterval: focus.started...end, countsDown: true)
                .font(.system(size: size, weight: .semibold, design: .rounded).monospacedDigit())
                .foregroundStyle(Theme.accent)
                .widgetAccentable()
        } else {
            // Past the plan (or no plan): time since the start, in warn when over.
            Text(focus.started, style: .timer)
                .font(.system(size: size, weight: .semibold, design: .rounded).monospacedDigit())
                .foregroundStyle(focus.plannedEnd == nil ? Theme.accent : Theme.warn)
                .widgetAccentable()
        }
    }

    @ViewBuilder private var bar: some View {
        if let end = focus.plannedEnd, running {
            ProgressView(timerInterval: focus.started...end, countsDown: false, label: { EmptyView() }, currentValueLabel: { EmptyView() })
                .progressViewStyle(.linear)
                .tint(Theme.accent)
                .widgetAccentable()
        }
    }
}

private struct BreakBody: View {
    let s: WidgetSnapshot
    let end: Date
    let family: WidgetFamily
    var date = Date()

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Caption("On a break")
            Spacer(minLength: 0)
            Text(timerInterval: date...max(date, end), countsDown: true)
                .font(.system(size: 30, weight: .semibold, design: .rounded).monospacedDigit())
            if let next = s.next {
                Text("Next: \(Fmt.quoted(next.title))").font(.system(size: 12)).foregroundStyle(.secondary).lineLimit(2)
                if family != .systemSmall {
                    WidgetButton("Start \(Fmt.minutes(next.minutes))", .startTask(id: next.id, minutes: next.minutes), key: s.actionKey, prominent: true)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct NextBody: View {
    let s: WidgetSnapshot
    let date: Date
    let family: WidgetFamily

    var body: some View {
        if family == .systemSmall {
            VStack(alignment: .leading, spacing: 4) {
                Caption("Now")
                title(size: 15, lines: 4)
                Spacer(minLength: 0)
                if let next = s.next {
                    Label(Fmt.minutes(next.minutes), systemImage: "play.fill")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.accent)
                        .widgetAccentable()
                } else if let event = s.upcoming(at: date).first {
                    EventLine(event: event, date: date)
                }
                Footer(s: s, date: date)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            HStack(alignment: .top, spacing: 16) {
                VStack(alignment: .leading, spacing: 4) {
                    Caption(s.next == nil ? "Coming up" : "Now")
                    title(size: 15, lines: 2)
                    if let why = s.next?.reason ?? s.next?.context ?? s.lead?.context {
                        Text(why).font(.system(size: 12)).foregroundStyle(.secondary).lineLimit(2)
                    }
                    Spacer(minLength: 0)
                    if let next = s.next {
                        HStack(spacing: 6) {
                            WidgetButton("Start \(Fmt.minutes(next.minutes))", .startTask(id: next.id, minutes: next.minutes), key: s.actionKey, prominent: true)
                            WidgetButton("Done", .completeTask(id: next.id), key: s.actionKey)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .trailing, spacing: 6) {
                    Text(s.dueToday == 0 ? "Nothing due" : "\(s.dueToday) due today")
                        .font(.system(size: 12)).foregroundStyle(.secondary)
                    Spacer(minLength: 0)
                    ForEach(s.upcoming(at: date).prefix(2)) { EventLine(event: $0, date: date, trailing: true) }
                    Footer(s: s, date: date)
                }
                .frame(maxWidth: 130, alignment: .trailing)
            }
        }
    }

    @ViewBuilder private func title(size: CGFloat, lines: Int) -> some View {
        if let next = s.next {
            Text(next.title).font(.system(size: size, weight: .semibold)).lineLimit(lines)
        } else if let lead = s.lead {
            Text(lead.title).font(.system(size: size, weight: .semibold)).lineLimit(lines)
        } else {
            Text("Nothing ranked right now").font(.system(size: size, weight: .semibold)).lineLimit(lines)
        }
    }
}

// MARK: - Momentum

/// The three rings and the streak; the large size adds twelve weeks.
public struct MomentumWidgetView: View {
    let snapshot: WidgetSnapshot?
    let date: Date
    let family: WidgetFamily

    public init(snapshot: WidgetSnapshot?, date: Date, family: WidgetFamily) {
        self.snapshot = snapshot
        self.date = date
        self.family = family
    }

    public var body: some View {
        Group {
            if let s = snapshot {
                switch family {
                case .systemSmall: small(s)
                case .systemLarge, .systemExtraLarge: large(s)
                default: medium(s)
                }
            } else {
                WidgetEmpty()
            }
        }
        .widgetURL(WidgetLink.momentum.url(key: ""))
        .widgetBackground()
    }

    private func rings(_ s: WidgetSnapshot, lineWidth: CGFloat) -> some View {
        DayRings(focus: s.rings.focus, tasks: s.rings.tasks, habits: s.rings.habits, lineWidth: lineWidth, gap: lineWidth / 4)
            .widgetAccentable()
    }

    private func small(_ s: WidgetSnapshot) -> some View {
        VStack(spacing: 10) {
            rings(s, lineWidth: 10).frame(maxWidth: .infinity, maxHeight: .infinity)
            StreakLine(s: s, size: 12)
        }
    }

    private func medium(_ s: WidgetSnapshot) -> some View {
        HStack(spacing: 18) {
            rings(s, lineWidth: 11).frame(width: 112, height: 112)
            VStack(alignment: .leading, spacing: 7) {
                RingRow(ring: .focus, value: "\(Fmt.minutesShort(s.rings.focusMin)) of \(Fmt.minutesShort(s.rings.focusGoal))")
                RingRow(ring: .tasks, value: "\(s.rings.tasksDone) of \(s.rings.tasksGoal)")
                RingRow(ring: .habits, value: s.rings.habitsDue > 0 ? "\(s.rings.habitsDone) of \(s.rings.habitsDue)" : "\(s.rings.habitsDone) checked")
                Spacer(minLength: 0)
                HStack {
                    StreakLine(s: s, size: 12)
                    Spacer(minLength: 0)
                    WeekDots(days: Array(s.days.suffix(7)))
                }
            }
        }
    }

    private func large(_ s: WidgetSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            medium(s).frame(height: 120)
            Divider()
            HStack {
                Text("Last 12 weeks").font(.system(size: 13, weight: .semibold))
                Spacer()
                Text("\(s.days.filter(\.active).count) of \(s.days.count) days").font(.system(size: 12)).foregroundStyle(.secondary)
            }
            HeatStrip(days: s.days)
        }
    }
}

// MARK: - Today

/// The day in one place: Now, what's next on the calendar, habits to tick and tasks to finish.
public struct TodayWidgetView: View {
    let snapshot: WidgetSnapshot?
    let date: Date
    let family: WidgetFamily

    public init(snapshot: WidgetSnapshot?, date: Date, family: WidgetFamily) {
        self.snapshot = snapshot
        self.date = date
        self.family = family
    }

    public var body: some View {
        Group {
            if let s = snapshot {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(alignment: .firstTextBaseline) {
                        Text("Today").font(.system(size: 15, weight: .semibold))
                        Text(date.formatted(.dateTime.weekday(.wide).month(.abbreviated).day()))
                            .font(.system(size: 12)).foregroundStyle(.secondary)
                        Spacer()
                        StreakLine(s: s, size: 12)
                    }
                    NowBlock(s: s, date: date)
                    if family == .systemLarge || family == .systemExtraLarge {
                        let events = Array(s.upcoming(at: date).prefix(3))
                        if !events.isEmpty {
                            Section(title: "Coming up") {
                                ForEach(events) { EventLine(event: $0, date: date) }
                            }
                        }
                        if !s.habits.isEmpty {
                            Section(title: "Habits") {
                                ForEach(s.habits.prefix(3)) { habit in
                                    CheckRow(title: habit.name, done: habit.done,
                                             link: .habit(id: habit.id, done: !habit.done), key: s.actionKey)
                                }
                            }
                        }
                        if !s.upNext.isEmpty {
                            Section(title: "Up next") {
                                ForEach(s.upNext.prefix(events.isEmpty || s.habits.isEmpty ? 3 : 2)) { task in
                                    CheckRow(title: task.title, done: false, link: .completeTask(id: task.id), key: s.actionKey)
                                }
                            }
                        }
                    } else if let event = s.upcoming(at: date).first {
                        EventLine(event: event, date: date)
                    }
                    Spacer(minLength: 0)
                    Footer(s: s, date: date)
                }
            } else {
                WidgetEmpty()
            }
        }
        .widgetURL(WidgetLink.open("/").url(key: ""))
        .widgetBackground()
    }
}

private struct NowBlock: View {
    let s: WidgetSnapshot
    let date: Date

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let focus = s.focus {
                HStack(alignment: .firstTextBaseline) {
                    Caption("Focusing")
                    Spacer()
                    if let end = focus.plannedEnd, end > date {
                        Text(timerInterval: focus.started...end, countsDown: true)
                            .font(.system(size: 17, weight: .semibold, design: .rounded).monospacedDigit())
                            .foregroundStyle(Theme.accent).widgetAccentable()
                            .multilineTextAlignment(.trailing)
                    } else {
                        Text(focus.started, style: .timer)
                            .font(.system(size: 17, weight: .semibold, design: .rounded).monospacedDigit())
                            .foregroundStyle(Theme.warn).widgetAccentable()
                            .multilineTextAlignment(.trailing)
                    }
                }
                Text(focus.title).font(.system(size: 14, weight: .semibold)).lineLimit(2)
                HStack(spacing: 6) {
                    if focus.taskId != nil { WidgetButton("Done", .completeFocus, key: s.actionKey, prominent: true) }
                    WidgetButton("End session", .stopFocus, key: s.actionKey)
                }
            } else if let next = s.next {
                Caption("Now")
                Text(next.title).font(.system(size: 14, weight: .semibold)).lineLimit(2)
                if let why = next.reason ?? next.context {
                    Text(why).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
                }
                HStack(spacing: 6) {
                    WidgetButton("Start \(Fmt.minutes(next.minutes))", .startTask(id: next.id, minutes: next.minutes), key: s.actionKey, prominent: true)
                    WidgetButton("Done", .completeTask(id: next.id), key: s.actionKey)
                }
            } else {
                Caption("Now")
                Text(s.lead?.title ?? "Nothing ranked right now").font(.system(size: 14, weight: .semibold)).lineLimit(2)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.primary.opacity(0.06)))
    }
}

// MARK: - Pieces

private struct Caption: View {
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text).font(.system(size: 12)).foregroundStyle(.secondary)
    }
}

private struct Section<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Caption(title)
            content
        }
    }
}

/// A button-looking link. Primary is inverted neutral (docs/DESIGN.md law 2), never accent.
struct WidgetButton: View {
    let title: String
    let link: WidgetLink
    let key: String
    var prominent = false

    init(_ title: String, _ link: WidgetLink, key: String, prominent: Bool = false) {
        self.title = title
        self.link = link
        self.key = key
        self.prominent = prominent
    }

    var body: some View {
        Link(destination: link.url(key: key)) {
            Text(title)
                .font(.system(size: 12, weight: .semibold))
                .lineLimit(1)
                .padding(.horizontal, 10)
                .frame(height: 24)
                .foregroundStyle(prominent ? Color(nsColor: .windowBackgroundColor) : Color.primary)
                .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(prominent ? Color.primary : Color.primary.opacity(0.1)))
        }
    }
}

/// A row with a circle that, tapped, ticks it (a habit) or completes it (a task).
private struct CheckRow: View {
    let title: String
    let done: Bool
    let link: WidgetLink
    let key: String

    var body: some View {
        Link(destination: link.url(key: key)) {
            HStack(spacing: 8) {
                Image(systemName: done ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 14))
                    .foregroundStyle(done ? Theme.good : Color.secondary)
                    .widgetAccentable(done)
                Text(title)
                    .font(.system(size: 13))
                    .strikethrough(done, color: .secondary)
                    .foregroundStyle(done ? .secondary : .primary)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
        }
    }
}

private struct EventLine: View {
    let event: WidgetSnapshot.Event
    let date: Date
    var trailing = false

    var body: some View {
        let now = event.start <= date
        if trailing {
            VStack(alignment: .trailing, spacing: 1) {
                Text(now ? "Now" : Fmt.time(event.start))
                    .font(.system(size: 12, weight: .semibold).monospacedDigit())
                    .foregroundStyle(now ? Theme.accent : .primary)
                Text(event.title).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
            }
        } else {
            HStack(spacing: 8) {
                Text(now ? "Now" : Fmt.time(event.start))
                    .font(.system(size: 12, weight: .medium).monospacedDigit())
                    .foregroundStyle(now ? Theme.accent : .secondary)
                    .frame(width: 62, alignment: .leading)
                Text(event.title).font(.system(size: 13)).lineLimit(1)
                Spacer(minLength: 0)
            }
        }
    }
}

private struct RingRow: View {
    let ring: Ring
    let value: String

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(Theme.ring(ring)).frame(width: 7, height: 7).widgetAccentable()
            Text(ring.title).font(.system(size: 12)).foregroundStyle(.secondary)
            Spacer(minLength: 4)
            Text(value).font(.system(size: 13, weight: .semibold).monospacedDigit())
        }
    }
}

private struct StreakLine: View {
    let s: WidgetSnapshot
    let size: CGFloat

    var body: some View {
        if s.streak > 0 {
            Label(Fmt.count(s.streak, "day"), systemImage: s.activeToday ? "flame.fill" : "flame")
                .font(.system(size: size, weight: .medium))
                .foregroundStyle(s.activeToday ? Theme.warn : .secondary)
        } else {
            Label("No streak yet", systemImage: "flame")
                .font(.system(size: size))
                .foregroundStyle(.secondary)
        }
    }
}

private struct WeekDots: View {
    let days: [WidgetSnapshot.Day]

    var body: some View {
        HStack(spacing: 4) {
            ForEach(Array(days.enumerated()), id: \.offset) { _, day in
                Circle()
                    .fill(day.active ? Theme.warn : Color.clear)
                    .overlay(Circle().strokeBorder(day.active ? Theme.warn : Color.primary.opacity(0.25), lineWidth: 1.2))
                    .frame(width: 9, height: 9)
            }
        }
    }
}

/// Twelve weeks as columns of seven, sized to the widget's width.
private struct HeatStrip: View {
    let days: [WidgetSnapshot.Day]

    var body: some View {
        GeometryReader { geo in
            let offset = days.first.map { Self.weekday($0.day) } ?? 0
            let columns = max(1, Int(ceil(Double(offset + days.count) / 7)))
            let gap: CGFloat = 3
            let cell = min((geo.size.width - gap * CGFloat(columns - 1)) / CGFloat(columns), (geo.size.height - gap * 6) / 7)
            HStack(alignment: .top, spacing: gap) {
                Spacer(minLength: 0)
                ForEach(0..<columns, id: \.self) { column in
                    VStack(spacing: gap) {
                        ForEach(0..<7, id: \.self) { row in
                            let index = column * 7 + row - offset
                            if index >= 0, index < days.count {
                                RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                                    .fill(Theme.heat[max(0, min(4, days[index].level))])
                                    .overlay(RoundedRectangle(cornerRadius: 2.5).strokeBorder(Color.primary.opacity(days[index].level == 0 ? 0.15 : 0)))
                                    .frame(width: cell, height: cell)
                            } else {
                                Color.clear.frame(width: cell, height: cell)
                            }
                        }
                    }
                }
                Spacer(minLength: 0)
            }
        }
        .frame(maxHeight: .infinity)
    }

    static func weekday(_ key: String) -> Int {
        guard let d = Moment.instant(key) else { return 0 }
        return (Calendar(identifier: .gregorian).component(.weekday, from: d) + 5) % 7
    }
}

/// When the picture is old (the app isn't running) or the server is down, say so in one line.
private struct Footer: View {
    let s: WidgetSnapshot
    let date: Date

    var body: some View {
        if !s.online {
            Text("Server not running").font(.system(size: 11)).foregroundStyle(.secondary)
        } else if s.isStale(at: date) {
            Text("Updated \(Fmt.time(s.generatedAt))").font(.system(size: 11)).foregroundStyle(.secondary)
        }
    }
}

private struct WidgetEmpty: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Open Personal OS").font(.system(size: 14, weight: .semibold))
            Text("Widgets fill in once the app has run on this Mac.").font(.system(size: 12)).foregroundStyle(.secondary)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension View {
    /// The system's widget background (required from macOS 14), the window color elsewhere.
    func widgetBackground() -> some View {
        containerBackground(for: .widget) { Color(nsColor: .windowBackgroundColor) }
    }
}

// MARK: - Preview data

public extension WidgetSnapshot {
    /// What the widget gallery shows before the app has written anything.
    static var placeholder: WidgetSnapshot {
        let now = Date()
        let days = (0..<84).map { i -> Day in
            let day = Moment.dayKey(Calendar.current.date(byAdding: .day, value: i - 83, to: now) ?? now)
            let level = [0, 1, 2, 3, 2, 4, 1][(i * 5 + i / 4) % 7]
            return Day(day: day, level: level, active: level > 0)
        }
        return WidgetSnapshot(
            generatedAt: now, online: true, focus: nil, breakEnds: nil,
            next: Task(id: 0, title: "Draft the essay outline", context: "Writing", reason: "Due tomorrow.", minutes: 45),
            lead: nil,
            upNext: [Task(id: 1, title: "Email the TA", context: nil, reason: nil, minutes: 15),
                     Task(id: 2, title: "Review lecture notes", context: nil, reason: nil, minutes: 30)],
            events: [Event(id: 0, title: "Lecture", kind: "class", start: now.addingTimeInterval(50 * 60), end: now.addingTimeInterval(110 * 60))],
            habits: [Habit(id: 0, name: "Read 20 minutes", done: true), Habit(id: 1, name: "Gym", done: false)],
            rings: Rings(focusMin: 80, focusGoal: 120, tasksDone: 2, tasksGoal: 3, habitsDone: 1, habitsDue: 2),
            streak: 6, bestStreak: 9, activeToday: true, days: days, dueToday: 3, actionKey: ""
        )
    }
}
