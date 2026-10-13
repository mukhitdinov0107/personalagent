import Foundation

/// What the widgets show, written by the app and read by the widget extension. The extension is
/// sandboxed and has no network access or app key, so it never talks to the server. The app writes
/// this file after each refresh (WidgetBridge), and the extension may read only this folder (a
/// read-only exception in Widgets.entitlements). Times are absolute, so a widget can count a focus
/// session or an event down on its own between updates.
public struct WidgetSnapshot: Codable, Equatable, Sendable {
    public struct Focus: Codable, Equatable, Sendable {
        public var title: String
        public var started: Date
        public var plannedEnd: Date?
        public var taskId: Int?

        public init(title: String, started: Date, plannedEnd: Date?, taskId: Int?) {
            self.title = title
            self.started = started
            self.plannedEnd = plannedEnd
            self.taskId = taskId
        }
    }

    public struct Task: Codable, Equatable, Identifiable, Sendable {
        public var id: Int
        public var title: String
        public var context: String?
        public var reason: String?
        /// The session length Start offers (the estimate trimmed to the free time).
        public var minutes: Int

        public init(id: Int, title: String, context: String?, reason: String?, minutes: Int) {
            self.id = id
            self.title = title
            self.context = context
            self.reason = reason
            self.minutes = minutes
        }
    }

    public struct Lead: Codable, Equatable, Sendable {
        public var title: String
        public var due: Date?
        public var context: String?

        public init(title: String, due: Date?, context: String?) {
            self.title = title
            self.due = due
            self.context = context
        }
    }

    public struct Event: Codable, Equatable, Identifiable, Sendable {
        public var id: Int
        public var title: String
        public var kind: String
        public var start: Date
        public var end: Date?

        public init(id: Int, title: String, kind: String, start: Date, end: Date?) {
            self.id = id
            self.title = title
            self.kind = kind
            self.start = start
            self.end = end
        }
    }

    public struct Habit: Codable, Equatable, Identifiable, Sendable {
        public var id: Int
        public var name: String
        public var done: Bool

        public init(id: Int, name: String, done: Bool) {
            self.id = id
            self.name = name
            self.done = done
        }
    }

    public struct Rings: Codable, Equatable, Sendable {
        public var focusMin: Int
        public var focusGoal: Int
        public var tasksDone: Int
        public var tasksGoal: Int
        public var habitsDone: Int
        public var habitsDue: Int

        public init(focusMin: Int, focusGoal: Int, tasksDone: Int, tasksGoal: Int, habitsDone: Int, habitsDue: Int) {
            self.focusMin = focusMin
            self.focusGoal = focusGoal
            self.tasksDone = tasksDone
            self.tasksGoal = tasksGoal
            self.habitsDone = habitsDone
            self.habitsDue = habitsDue
        }

        public var focus: Double { focusGoal > 0 ? Double(focusMin) / Double(focusGoal) : 0 }
        public var tasks: Double { tasksGoal > 0 ? Double(tasksDone) / Double(tasksGoal) : 0 }
        public var habits: Double { habitsDue > 0 ? Double(habitsDone) / Double(habitsDue) : (habitsDone > 0 ? 1 : 0) }
    }

    public struct Day: Codable, Equatable, Sendable {
        public var day: String
        /// 0–4 on the neutral heat ramp.
        public var level: Int
        public var active: Bool

        public init(day: String, level: Int, active: Bool) {
            self.day = day
            self.level = level
            self.active = active
        }
    }

    public var version = 1
    public var generatedAt: Date
    public var online: Bool
    public var focus: Focus?
    public var breakEnds: Date?
    public var next: Task?
    public var lead: Lead?
    public var upNext: [Task]
    public var events: [Event]
    public var habits: [Habit]
    public var rings: Rings
    public var streak: Int
    public var bestStreak: Int
    public var activeToday: Bool
    /// The last 84 days, oldest first.
    public var days: [Day]
    public var dueToday: Int
    /// Signs the widget's action links (WidgetLink), so only this Mac's widgets can act.
    public var actionKey: String

    public init(generatedAt: Date, online: Bool, focus: Focus?, breakEnds: Date?, next: Task?, lead: Lead?, upNext: [Task],
                events: [Event], habits: [Habit], rings: Rings, streak: Int, bestStreak: Int, activeToday: Bool,
                days: [Day], dueToday: Int, actionKey: String) {
        self.generatedAt = generatedAt
        self.online = online
        self.focus = focus
        self.breakEnds = breakEnds
        self.next = next
        self.lead = lead
        self.upNext = upNext
        self.events = events
        self.habits = habits
        self.rings = rings
        self.streak = streak
        self.bestStreak = bestStreak
        self.activeToday = activeToday
        self.days = days
        self.dueToday = dueToday
        self.actionKey = actionKey
    }

    // MARK: Reading the day at a moment

    /// Timed events that haven't ended at `now`, soonest first.
    public func upcoming(at now: Date) -> [Event] {
        events.filter { ($0.end ?? $0.start.addingTimeInterval(60)) > now }.sorted { $0.start < $1.start }
    }

    /// The moments a widget's look changes on its own: a session's planned end, a break's end, an
    /// event starting or ending. The timeline gets an entry at each.
    public func changePoints(after now: Date, within horizon: TimeInterval = 6 * 3600) -> [Date] {
        var points: [Date] = []
        if let end = focus?.plannedEnd { points.append(end) }
        if let end = breakEnds { points.append(end) }
        for event in events {
            points.append(event.start)
            if let end = event.end { points.append(end) }
        }
        let limit = now.addingTimeInterval(horizon)
        return Array(Set(points.filter { $0 > now && $0 <= limit })).sorted()
    }

    /// Older than this, the widget says when it was last updated (the app isn't running).
    public func isStale(at now: Date) -> Bool { now.timeIntervalSince(generatedAt) > 20 * 60 }

    // MARK: The file

    /// The real home folder, also from inside the extension's sandbox (where NSHomeDirectory() is
    /// the container).
    public static var realHome: URL {
        if let pw = getpwuid(getuid()), let dir = pw.pointee.pw_dir {
            return URL(fileURLWithPath: String(cString: dir), isDirectory: true)
        }
        return URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true)
    }

    /// ~/Library/Application Support/Personal OS/widget.json
    public static var fileURL: URL {
        realHome.appendingPathComponent("Library/Application Support/Personal OS/widget.json")
    }

    private static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .secondsSince1970
        e.outputFormatting = [.sortedKeys]
        return e
    }()

    private static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .secondsSince1970
        return d
    }()

    public static func load(from url: URL = fileURL) -> WidgetSnapshot? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? decoder.decode(WidgetSnapshot.self, from: data)
    }

    public func save(to url: URL = fileURL) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Self.encoder.encode(self).write(to: url, options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
    }

    /// Everything but the time it was written: unchanged content needs no widget reload.
    public var signature: Data {
        var copy = self
        copy.generatedAt = .distantPast
        return (try? Self.encoder.encode(copy)) ?? Data()
    }
}
