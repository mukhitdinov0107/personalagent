import SwiftUI

/// Momentum: today's rings, the streak, twelve weeks of showing up, this week against last, and
/// personal bests. Numbers stated plainly; the motion is in the rings filling, not in the copy.
struct MomentumView: View {
    @Environment(LiveStore.self) private var store

    var body: some View {
        ScrollView { MomentumContent() }
            .frame(minWidth: 620, minHeight: 560)
            .navigationTitle("Momentum")
            .task { await store.refreshAll() }
    }
}

/// The page itself, apart from its scroll view (so it can also be rendered offscreen).
struct MomentumContent: View {
    @Environment(LiveStore.self) private var store

    var body: some View {
        if let m = store.momentum {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Momentum")
                        .font(.system(size: 20, weight: .semibold))
                    Text(Fmt.dayTitle(store.now))
                        .foregroundStyle(.secondary)
                }
                TodaySection(m: m)
                Divider()
                StreakSection(m: m)
                HeatSection(days: m.days)
                Divider()
                WeekSection(week: m.week)
                BestsSection(bests: m.bests)
                Divider()
                GoalsSection(goals: m.goals)
            }
            .padding(28)
            .frame(maxWidth: 760, alignment: .leading)
        } else {
            VStack(spacing: 10) {
                Text(store.server.state.isOnline ? "Reading your momentum" : store.server.state.headline)
                    .font(.system(size: 15, weight: .semibold))
                if let detail = store.server.state.detail {
                    Text(detail).foregroundStyle(.secondary).multilineTextAlignment(.center)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 400)
            .padding(28)
        }
    }
}

// MARK: - Today

private struct TodaySection: View {
    let m: Momentum

    var body: some View {
        HStack(alignment: .center, spacing: 36) {
            DayRings(focus: m.focusProgress, tasks: m.tasksProgress, habits: m.habitsProgress, lineWidth: 15, gap: 3)
                .frame(width: 168, height: 168)
            VStack(alignment: .leading, spacing: 18) {
                RingLine(ring: .focus, value: Fmt.minutes(m.today.focusMin), goal: "of \(Fmt.minutes(m.goals.focusMin))", progress: m.focusProgress)
                RingLine(ring: .tasks, value: "\(m.today.tasksDone)", goal: "of \(Fmt.count(m.goals.tasks, "task"))", progress: m.tasksProgress)
                if m.today.habitsDue > 0 {
                    RingLine(ring: .habits, value: "\(m.today.habitsDone)", goal: "of \(Fmt.count(m.today.habitsDue, "habit"))", progress: m.habitsProgress)
                } else {
                    RingLine(ring: .habits, value: "\(m.today.habitsDone)", goal: "habits checked", progress: m.habitsProgress)
                }
            }
            Spacer(minLength: 0)
        }
    }
}

private struct RingLine: View {
    let ring: Ring
    let value: String
    let goal: String
    let progress: Double

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Circle().fill(Theme.ring(ring)).frame(width: 8, height: 8)
                Text(ring.title).foregroundStyle(.secondary)
                if progress >= 1 {
                    Image(systemName: "checkmark")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(Theme.ring(ring))
                }
            }
            .font(.system(size: 12))
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(value)
                    .font(.system(size: 22, weight: .semibold, design: .rounded).monospacedDigit())
                    .contentTransition(.numericText())
                Text(goal)
                    .foregroundStyle(.secondary)
            }
        }
        .animation(.spring(response: 0.5, dampingFraction: 0.85), value: value)
    }
}

// MARK: - Streak

private struct StreakSection: View {
    let m: Momentum

    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            Image(systemName: m.streak.activeToday ? "flame.fill" : "flame")
                .font(.system(size: 26))
                .foregroundStyle(m.streak.current > 0 ? Theme.warn : .secondary)
                .frame(width: 36)
                .symbolEffect(.bounce, value: m.streak.current)
            VStack(alignment: .leading, spacing: 2) {
                Text(m.streak.current == 0 ? "No streak yet" : "\(Fmt.count(m.streak.current, "day")) in a row")
                    .font(.system(size: 17, weight: .semibold))
                    .contentTransition(.numericText())
                Text(streakDetail)
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
            }
            Spacer()
            WeekDots(days: Array(m.days.suffix(7)))
        }
    }

    private var streakDetail: String {
        let best = "Best \(Fmt.count(m.streak.best, "day"))"
        if m.streak.activeToday { return "Today counts. \(best)." }
        return "A day counts with one task done, 25 min of focus or a habit. \(best)."
    }
}

/// The last seven days as dots, today last.
private struct WeekDots: View {
    let days: [Momentum.Day]

    var body: some View {
        HStack(spacing: 8) {
            ForEach(days) { day in
                VStack(spacing: 4) {
                    Circle()
                        .fill(day.active ? Theme.warn : Color.clear)
                        .overlay(Circle().strokeBorder(day.active ? Theme.warn : Color.primary.opacity(0.25), lineWidth: 1.5))
                        .frame(width: 14, height: 14)
                    Text(weekday(day.day))
                        .font(.system(size: 10))
                        .foregroundStyle(.secondary)
                }
                .help("\(Fmt.shortDay(day.day)): \(day.active ? "counted" : "nothing logged")")
            }
        }
    }

    private func weekday(_ key: String) -> String {
        guard let d = Moment.instant(key) else { return "" }
        return String(d.formatted(.dateTime.weekday(.narrow)))
    }
}

// MARK: - Heat map

private struct HeatSection: View {
    let days: [Momentum.Day]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Last 12 weeks").font(.system(size: 15, weight: .semibold))
                Spacer()
                Legend()
            }
            HeatGrid(days: days)
            Text("\(days.filter(\.active).count) of \(days.count) days counted, \(Fmt.minutes(days.reduce(0) { $0 + $1.focusMin })) of focus, \(Fmt.count(days.reduce(0) { $0 + $1.tasksDone }, "task")) done")
                .font(.system(size: 12))
                .foregroundStyle(.secondary)
        }
    }
}

/// Weeks run left to right, Monday to Sunday top to bottom, like the web HeatGrid. Intensity is a
/// blend of focus, completions and habits on the neutral ramp of §2.4.
struct HeatGrid: View {
    let days: [Momentum.Day]
    var cell: CGFloat = 22
    var gap: CGFloat = 4

    static func level(_ day: Momentum.Day) -> Int {
        let points = day.focusMin + day.tasksDone * 20 + day.habitsDone * 10
        switch points {
        case 0: return 0
        case ..<30: return 1
        case ..<90: return 2
        case ..<180: return 3
        default: return 4
        }
    }

    /// Monday-first weekday index (0 = Monday) of a "YYYY-MM-DD" key.
    static func weekdayIndex(_ key: String) -> Int {
        guard let d = Moment.instant(key) else { return 0 }
        return (Calendar(identifier: .gregorian).component(.weekday, from: d) + 5) % 7
    }

    var body: some View {
        let offset = days.first.map { Self.weekdayIndex($0.day) } ?? 0
        let columns = Int(ceil(Double(offset + days.count) / 7))
        HStack(alignment: .top, spacing: gap) {
            VStack(alignment: .trailing, spacing: gap) {
                ForEach(0..<7, id: \.self) { row in
                    Text(row % 2 == 0 ? ["Mon", "", "Wed", "", "Fri", "", "Sun"][row] : "")
                        .font(.system(size: 10))
                        .foregroundStyle(.secondary)
                        .frame(height: cell)
                }
            }
            .padding(.trailing, 4)
            ForEach(0..<columns, id: \.self) { column in
                VStack(spacing: gap) {
                    ForEach(0..<7, id: \.self) { row in
                        let index = column * 7 + row - offset
                        if index >= 0, index < days.count {
                            let day = days[index]
                            RoundedRectangle(cornerRadius: 3, style: .continuous)
                                .fill(Theme.heat[Self.level(day)])
                                .overlay(
                                    RoundedRectangle(cornerRadius: 3, style: .continuous)
                                        .strokeBorder(index == days.count - 1 ? Theme.accent : Color.primary.opacity(Self.level(day) == 0 ? 0.18 : 0), lineWidth: index == days.count - 1 ? 1.5 : 1)
                                )
                                .frame(width: cell, height: cell)
                                .help(tooltip(day))
                        } else {
                            Color.clear.frame(width: cell, height: cell)
                        }
                    }
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(days.filter(\.active).count) of the last \(days.count) days counted")
    }

    private func tooltip(_ day: Momentum.Day) -> String {
        var parts: [String] = []
        if day.focusMin > 0 { parts.append("\(Fmt.minutes(day.focusMin)) focus") }
        if day.tasksDone > 0 { parts.append(Fmt.count(day.tasksDone, "task") + " done") }
        if day.habitsDone > 0 { parts.append(Fmt.count(day.habitsDone, "habit")) }
        return "\(Fmt.shortDay(day.day)): " + (parts.isEmpty ? "nothing logged" : parts.joined(separator: ", "))
    }
}

private struct Legend: View {
    var body: some View {
        HStack(spacing: 4) {
            Text("Less")
            ForEach(0..<5, id: \.self) { level in
                RoundedRectangle(cornerRadius: 2)
                    .fill(Theme.heat[level])
                    .overlay(RoundedRectangle(cornerRadius: 2).strokeBorder(Color.primary.opacity(level == 0 ? 0.18 : 0)))
                    .frame(width: 10, height: 10)
            }
            Text("More")
        }
        .font(.system(size: 11))
        .foregroundStyle(.secondary)
    }
}

// MARK: - This week

private struct WeekSection: View {
    let week: Momentum.Week

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("This week").font(.system(size: 15, weight: .semibold))
            HStack(alignment: .top, spacing: 40) {
                Compare(title: "Focus", value: Fmt.minutes(week.focusMin), delta: week.focusMin - week.lastWeekFocusMin,
                        last: "Last week \(Fmt.minutes(week.lastWeekFocusMin))", format: { Fmt.minutes(abs($0)) })
                Compare(title: "Tasks done", value: "\(week.tasksDone)", delta: week.tasksDone - week.lastWeekTasksDone,
                        last: "Last week \(week.lastWeekTasksDone)", format: { "\(abs($0))" })
                VStack(alignment: .leading, spacing: 4) {
                    Text("Days counted").font(.system(size: 12)).foregroundStyle(.secondary)
                    Text("\(week.activeDays) of 7").font(.system(size: 22, weight: .semibold, design: .rounded).monospacedDigit())
                }
            }
        }
    }
}

/// A value against last week, colored by meaning and always with an arrow and a sign (§2.4).
private struct Compare: View {
    let title: String
    let value: String
    let delta: Int
    let last: String
    let format: (Int) -> String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.system(size: 12)).foregroundStyle(.secondary)
            Text(value).font(.system(size: 22, weight: .semibold, design: .rounded).monospacedDigit())
            HStack(spacing: 4) {
                if delta != 0 {
                    Image(systemName: delta > 0 ? "arrow.up.right" : "arrow.down.right")
                    Text("\(delta > 0 ? "+" : "−")\(format(delta))")
                }
                Text(last).foregroundStyle(.secondary)
            }
            .font(.system(size: 12))
            .foregroundStyle(delta > 0 ? Theme.good : (delta < 0 ? Theme.bad : .secondary))
        }
    }
}

// MARK: - Bests

private struct BestsSection: View {
    let bests: Momentum.Bests

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Personal bests").font(.system(size: 15, weight: .semibold))
            HStack(alignment: .top, spacing: 40) {
                Best(title: "Longest session", value: bests.longestSessionMin > 0 ? Fmt.minutes(bests.longestSessionMin) : "—", detail: nil)
                Best(title: "Most focus in a day", value: bests.bestDayFocusMin > 0 ? Fmt.minutes(bests.bestDayFocusMin) : "—",
                     detail: bests.bestDayFocusDay.map(Fmt.shortDay))
                Best(title: "Most tasks in a day", value: bests.mostTasksInDay > 0 ? "\(bests.mostTasksInDay)" : "—", detail: nil)
            }
        }
    }
}

private struct Best: View {
    let title: String
    let value: String
    let detail: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.system(size: 12)).foregroundStyle(.secondary)
            Text(value).font(.system(size: 22, weight: .semibold, design: .rounded).monospacedDigit())
            if let detail { Text(detail).font(.system(size: 12)).foregroundStyle(.secondary) }
        }
    }
}

// MARK: - Goals

private struct GoalsSection: View {
    let goals: Momentum.Goals
    @Environment(LiveStore.self) private var store

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Daily goals").font(.system(size: 15, weight: .semibold))
            HStack(spacing: 40) {
                Stepper(value: Binding(get: { goals.focusMin }, set: { v in Task { await store.setGoals(focusMin: v) } }), in: 15...720, step: 15) {
                    HStack(spacing: 6) {
                        Circle().fill(Theme.ring(.focus)).frame(width: 8, height: 8)
                        Text("Focus")
                        Text(Fmt.minutes(goals.focusMin)).monospacedDigit().foregroundStyle(.secondary)
                    }
                }
                .fixedSize()
                Stepper(value: Binding(get: { goals.tasks }, set: { v in Task { await store.setGoals(tasks: v) } }), in: 1...30) {
                    HStack(spacing: 6) {
                        Circle().fill(Theme.ring(.tasks)).frame(width: 8, height: 8)
                        Text("Tasks")
                        Text("\(goals.tasks)").monospacedDigit().foregroundStyle(.secondary)
                    }
                }
                .fixedSize()
            }
            Text("The Habits ring follows the habits due today on Goals & habits.")
                .font(.system(size: 12))
                .foregroundStyle(.secondary)
        }
    }
}
