import SwiftUI

/// The menu bar label: the mark, filling with the session's progress, and the clock while focusing.
struct MenuBarLabel: View {
    @Environment(LiveStore.self) private var store

    var body: some View {
        if store.isFocusing {
            Image(nsImage: Mark.menuBarImage(progress: store.focus?.plannedSeconds == nil ? 1 : store.focusProgress))
            Text(store.focusClock).monospacedDigit()
        } else if let left = store.breakRemaining {
            Image(systemName: "cup.and.saucer")
            Text(Fmt.clock(left)).monospacedDigit()
        } else {
            Image(nsImage: Mark.menuBarImage())
        }
    }
}

/// The menu bar window: the one thing to do now, the day's rings, what's next on the calendar,
/// today's habits and a capture field. Everything takes one click.
struct MenuBarView: View {
    @Environment(LiveStore.self) private var store
    @Environment(AppModel.self) private var app
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openSettings) private var openSettings

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
                .padding(.horizontal, 16)
                .padding(.top, 14)
                .padding(.bottom, 10)
            if store.server.state.isOnline {
                NowCard()
                    .padding(.horizontal, 12)
                Divider().padding(.vertical, 10)
                RingsRow()
                    .padding(.horizontal, 16)
                EventsSection()
                HabitsSection()
                Divider().padding(.vertical, 10)
                InlineCapture()
                    .padding(.horizontal, 12)
            } else {
                ServerStatusCard()
                    .padding(.horizontal, 12)
            }
            Divider().padding(.top, 12)
            footer
                .padding(.horizontal, 8)
                .padding(.vertical, 6)
        }
        .frame(width: 348)
        .onAppear { app.openWindowAction = openWindow }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 1) {
                Text("Today")
                    .font(.system(size: 15, weight: .semibold))
                Text(Fmt.dayTitle(store.now))
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
            }
            Spacer()
            if let m = store.momentum, m.streak.current > 0 {
                Button { app.showMomentum() } label: {
                    Label(Fmt.count(m.streak.current, "day"), systemImage: m.streak.activeToday ? "flame.fill" : "flame")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(m.streak.activeToday ? Theme.warn : .secondary)
                }
                .buttonStyle(.plain)
                .help(m.streak.activeToday ? "Streak: \(Fmt.count(m.streak.current, "day")), today counts" : "Streak: \(Fmt.count(m.streak.current, "day")). One thing done today keeps it.")
            }
        }
    }

    private var footer: some View {
        HStack(spacing: 2) {
            FooterButton(title: "Open Personal OS", systemImage: "macwindow") { app.showMain() }
            FooterButton(title: "Momentum", systemImage: "chart.bar") { app.showMomentum() }
            Spacer()
            Menu {
                Button("Settings…") {
                    NSApp.activate()
                    openSettings()
                }
                Button("Restart the server") { Task { await store.server.restart() } }
                    .disabled(!store.server.managed)
                Divider()
                Button("Quit Personal OS") { NSApp.terminate(nil) }
            } label: {
                Image(systemName: "ellipsis.circle")
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
            .padding(.trailing, 6)
        }
    }
}

private struct FooterButton: View {
    let title: String
    let systemImage: String
    let action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            Label(title, systemImage: systemImage)
                .font(.system(size: 12))
                .padding(.horizontal, 8)
                .frame(height: 26)
                .background(RoundedRectangle(cornerRadius: 6).fill(hovered ? Color.primary.opacity(0.08) : .clear))
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
    }
}

// MARK: - Now

private struct NowCard: View {
    @Environment(LiveStore.self) private var store
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let session = store.focus {
                focusing(session)
            } else if let left = store.breakRemaining {
                onBreak(left)
            } else if let next = store.glance?.next {
                now(next)
            } else if let lead = store.glance?.lead {
                caption("Coming up")
                Text(lead.title).font(.system(size: 15, weight: .semibold)).lineLimit(2)
                if let context = lead.context { Text(context).font(.system(size: 12)).foregroundStyle(.secondary) }
            } else {
                caption("Now")
                Text("Nothing ranked right now").font(.system(size: 15, weight: .semibold))
                Text("Add a task below, or plan the day in the app.").font(.system(size: 12)).foregroundStyle(.secondary)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.primary.opacity(0.045)))
    }

    private func caption(_ text: String) -> some View {
        Text(text).font(.system(size: 12)).foregroundStyle(.secondary)
    }

    @ViewBuilder private func focusing(_ session: FocusSession) -> some View {
        HStack(alignment: .firstTextBaseline) {
            caption("Focusing")
            Spacer()
            Text(store.focusClock)
                .font(.system(size: 22, weight: .semibold, design: .rounded).monospacedDigit())
                .foregroundStyle(store.isOvertime ? Theme.warn : Theme.accent)
                .contentTransition(.numericText(countsDown: true))
        }
        Text(session.title).font(.system(size: 15, weight: .semibold)).lineLimit(2)
        if session.plannedSeconds != nil {
            ProgressBar(value: store.focusProgress, color: store.isOvertime ? Theme.warn : Theme.accent)
        }
        HStack(spacing: 8) {
            if session.taskId != nil {
                Button("Done") { app.coach.perform(.completeFocus) }.buttonStyle(.primaryCompact)
            }
            Button("End session") { app.coach.perform(.stopFocus) }.buttonStyle(.secondaryCompact)
            Spacer()
        }
    }

    @ViewBuilder private func onBreak(_ left: TimeInterval) -> some View {
        HStack(alignment: .firstTextBaseline) {
            caption("On a break")
            Spacer()
            Text(Fmt.clock(left)).font(.system(size: 22, weight: .semibold, design: .rounded).monospacedDigit())
        }
        if let next = store.glance?.next {
            Text("Next: \(Fmt.quoted(next.title))").font(.system(size: 13)).foregroundStyle(.secondary).lineLimit(1)
        }
        HStack(spacing: 8) {
            if let next = store.glance?.next {
                let minutes = app.coach.sessionMinutes(for: next)
                Button("Start \(Fmt.minutes(minutes))") { app.coach.perform(.startTask(next.id, minutes: minutes)) }.buttonStyle(.primaryCompact)
            }
            Button("End break") { store.endBreak() }.buttonStyle(.secondaryCompact)
            Spacer()
        }
    }

    @ViewBuilder private func now(_ next: Glance.NextTask) -> some View {
        caption(store.glance?.freeWindow.map { "Ranked for \(Fmt.minutes($0.minutes)) free" } ?? "Now")
        Text(next.title).font(.system(size: 15, weight: .semibold)).lineLimit(2)
        if let why = next.reason ?? next.context {
            Text(why).font(.system(size: 12)).foregroundStyle(.secondary).lineLimit(2)
        }
        HStack(spacing: 8) {
            let minutes = app.coach.sessionMinutes(for: next)
            Button("Start \(Fmt.minutes(minutes))") { app.coach.perform(.startTask(next.id, minutes: minutes)) }
                .buttonStyle(.primaryCompact)
            Button("Done") { Task { await store.completeTask(next.id, title: next.title) } }
                .buttonStyle(.secondaryCompact)
            Button("Not today") { Task { await store.deferTask(next.id) } }
                .buttonStyle(.secondaryCompact)
            Spacer()
        }
    }
}

// MARK: - Rings

private struct RingsRow: View {
    @Environment(LiveStore.self) private var store

    var body: some View {
        let m = store.momentum
        HStack(spacing: 16) {
            DayRings(focus: m?.focusProgress ?? 0, tasks: m?.tasksProgress ?? 0, habits: m?.habitsProgress ?? 0, lineWidth: 5, gap: 1.5)
                .frame(width: 50, height: 50)
            RingStat(ring: .focus, value: "\(Fmt.minutesShort(m?.today.focusMin ?? 0)) of \(Fmt.minutesShort(m?.goals.focusMin ?? 120))")
            RingStat(ring: .tasks, value: "\(store.doneToday) of \(store.tasksGoal)")
            if (m?.today.habitsDue ?? 0) > 0 {
                RingStat(ring: .habits, value: "\(m?.today.habitsDone ?? 0) of \(m?.today.habitsDue ?? 0)")
            }
            Spacer(minLength: 0)
        }
    }
}

private struct RingStat: View {
    let ring: Ring
    let value: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Circle().fill(Theme.ring(ring)).frame(width: 6, height: 6)
                Text(ring.title)
            }
            .font(.system(size: 11))
            .foregroundStyle(.secondary)
            Text(value).font(.system(size: 13, weight: .semibold).monospacedDigit())
        }
    }
}

// MARK: - Events and habits

private struct EventsSection: View {
    @Environment(LiveStore.self) private var store

    var body: some View {
        let events = Array(store.upcomingEvents.prefix(3))
        if !events.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text("Coming up").font(.system(size: 12)).foregroundStyle(.secondary)
                ForEach(events) { event in
                    HStack(spacing: 10) {
                        Text(event.start <= store.now ? "Now" : timeLabel(event.start))
                            .font(.system(size: 12, weight: .medium).monospacedDigit())
                            .foregroundStyle(event.start <= store.now ? Theme.accent : .secondary)
                            .frame(width: 64, alignment: .leading)
                        Text(event.title).font(.system(size: 13)).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
        }
    }

    private func timeLabel(_ date: Date) -> String {
        Calendar.current.isDateInToday(date) ? Fmt.time(date) : date.formatted(.dateTime.weekday(.abbreviated).hour().minute())
    }
}

private struct HabitsSection: View {
    @Environment(LiveStore.self) private var store

    var body: some View {
        let habits = store.glance?.habits ?? []
        if !habits.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text("Habits").font(.system(size: 12)).foregroundStyle(.secondary)
                ForEach(habits) { habit in
                    Toggle(isOn: Binding(
                        get: { habit.doneToday },
                        set: { done in Task { await store.setHabit(habit.id, done: done) } }
                    )) {
                        Text(habit.name).font(.system(size: 13))
                    }
                    .toggleStyle(.checkbox)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
        }
    }
}

// MARK: - Capture

private struct InlineCapture: View {
    @Environment(LiveStore.self) private var store
    @Environment(AppModel.self) private var app
    @State private var text = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Image(systemName: "plus").foregroundStyle(.secondary)
                TextField("New task", text: $text)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13))
                    .onSubmit(add)
                    .disabled(busy)
            }
            .padding(.horizontal, 10)
            .frame(height: 32)
            .background(RoundedRectangle(cornerRadius: 8).strokeBorder(Color.primary.opacity(0.15)))
            if let error {
                Text(error).font(.system(size: 11)).foregroundStyle(Theme.bad)
            }
        }
    }

    private func add() {
        let value = text.trimmingCharacters(in: .whitespaces)
        guard !value.isEmpty else { return }
        busy = true
        Task {
            do {
                let result = try await store.capture(value, dryRun: false)
                text = ""
                error = nil
                app.coach.captured(result)
            } catch {
                self.error = (error as? LocalizedError)?.errorDescription ?? "Couldn't add the task."
            }
            busy = false
        }
    }
}

// MARK: - Server

private struct ServerStatusCard: View {
    @Environment(LiveStore.self) private var store

    var body: some View {
        let server = store.server
        VStack(alignment: .leading, spacing: 8) {
            Text(server.state.headline).font(.system(size: 15, weight: .semibold))
            if let detail = server.state.detail {
                Text(detail).font(.system(size: 12)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 8) {
                if server.state == .offline, server.canManage {
                    Button("Start the server") { Task { await server.start() } }.buttonStyle(.primaryCompact)
                }
                Button("Try again") { Task { await server.connect(autostart: false) } }.buttonStyle(.secondaryCompact)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10).fill(Color.primary.opacity(0.045)))
    }
}
