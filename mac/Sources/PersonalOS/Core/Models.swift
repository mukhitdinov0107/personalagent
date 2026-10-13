import Foundation

// Wire types for the Personal OS API (src/app/api/*). Keys arrive in snake_case from the database
// rows and in camelCase from the computed reads; the decoder converts snake_case, which leaves
// camelCase keys untouched. Times stay strings here and are read by `Moment` (Time.swift), because
// the server mixes UTC instants with local wall-clock times and a blanket date strategy would read
// one of the two wrongly. Collections decode leniently: a field an older server leaves out reads
// as empty rather than failing the whole response.

// MARK: - Shell (GET /api/shell, polled)

struct FocusSession: Decodable, Equatable, Identifiable {
    let id: Int
    let taskId: Int?
    let projectId: Int?
    let label: String?
    let plannedMin: Int?
    let startedAt: String
    let endedAt: String?
    let minutes: Int?
    let outcome: String?
    let taskTitle: String?

    /// What the session is about, as the web focus player names it.
    var title: String { taskTitle ?? label ?? "Focus session" }
    var started: Date { Moment.instant(startedAt) ?? Date() }
    var plannedSeconds: TimeInterval? { plannedMin.flatMap { $0 > 0 ? TimeInterval($0 * 60) : nil } }
}

struct FreeWindow: Decodable, Equatable {
    let start: String?
    let end: String
    let minutes: Int
}

struct InboxCounts: Decodable, Equatable {
    var unread: Int = 0
    var pending: Int = 0
}

struct ShellData: Decodable, Equatable {
    struct Counts: Decodable, Equatable {
        let today: Int
        let tasks: Int
    }

    let counts: Counts
    let inbox: InboxCounts
    let focus: FocusSession?
    let doneToday: Int
    let freeWindow: FreeWindow?
    let hasApiKey: Bool
    let model: String
}

// MARK: - Glance (GET /api/glance): the Now task, the next events, due habits

struct Glance: Decodable, Equatable {
    struct NextTask: Decodable, Equatable, Identifiable {
        let id: Int
        let title: String
        let estimateMin: Int?
        let deadline: String?
        let context: String?
        let reason: String?
    }

    struct BriefTask: Decodable, Equatable, Identifiable {
        let id: Int
        let title: String
        let estimateMin: Int?
    }

    struct Lead: Decodable, Equatable {
        let title: String
        let due: String
        let context: String?
    }

    struct Event: Decodable, Equatable, Identifiable {
        let id: Int
        let title: String
        let kind: String
        let startAt: String
        let endAt: String?
        let startMs: Double
        let endMs: Double?
        let allDay: Bool

        var start: Date { Date(timeIntervalSince1970: startMs / 1000) }
        var end: Date? { endMs.map { Date(timeIntervalSince1970: $0 / 1000) } }
    }

    struct Habit: Decodable, Equatable, Identifiable {
        let id: Int
        let name: String
        let doneToday: Bool
    }

    var now: String = ""
    var day: String = ""
    var next: NextTask?
    var upNext: [BriefTask] = []
    var lead: Lead?
    var events: [Event] = []
    var freeWindow: FreeWindow?
    var habits: [Habit] = []
    var focus: FocusSession?
    var inbox = InboxCounts()

    init() {}

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        now = (try? c.decode(String.self, forKey: .now)) ?? ""
        day = (try? c.decode(String.self, forKey: .day)) ?? ""
        next = try? c.decodeIfPresent(NextTask.self, forKey: .next)
        upNext = c.lenientArray(BriefTask.self, forKey: .upNext)
        lead = try? c.decodeIfPresent(Lead.self, forKey: .lead)
        events = c.lenientArray(Event.self, forKey: .events)
        freeWindow = try? c.decodeIfPresent(FreeWindow.self, forKey: .freeWindow)
        habits = c.lenientArray(Habit.self, forKey: .habits)
        focus = try? c.decodeIfPresent(FocusSession.self, forKey: .focus)
        inbox = (try? c.decodeIfPresent(InboxCounts.self, forKey: .inbox)) ?? InboxCounts()
    }

    private enum CodingKeys: String, CodingKey {
        case now, day, next, upNext, lead, events, freeWindow, habits, focus, inbox
    }

    /// Timed events that haven't ended, soonest first. All-day rows never count down.
    func timedEvents(after now: Date) -> [Event] {
        events.filter { !$0.allDay && ($0.end ?? $0.start.addingTimeInterval(1)) > now }.sorted { $0.start < $1.start }
    }
}

// MARK: - Momentum (GET/POST /api/momentum): rings, streak, heat map

struct Momentum: Decodable, Equatable {
    struct Day: Decodable, Equatable, Identifiable {
        let day: String
        let focusMin: Int
        let tasksDone: Int
        let habitsDone: Int
        let active: Bool
        var id: String { day }
    }

    struct Goals: Decodable, Equatable {
        var focusMin: Int = 120
        var tasks: Int = 3
    }

    struct Today: Decodable, Equatable {
        var focusMin: Int = 0
        var tasksDone: Int = 0
        var habitsDone: Int = 0
        var habitsDue: Int = 0
        var plannedTasks: Int = 0
    }

    struct Streak: Decodable, Equatable {
        var current: Int = 0
        var best: Int = 0
        var activeToday: Bool = false
    }

    struct Week: Decodable, Equatable {
        var focusMin: Int = 0
        var tasksDone: Int = 0
        var activeDays: Int = 0
        var lastWeekFocusMin: Int = 0
        var lastWeekTasksDone: Int = 0
    }

    struct Bests: Decodable, Equatable {
        var longestSessionMin: Int = 0
        var bestDayFocusMin: Int = 0
        var bestDayFocusDay: String?
        var mostTasksInDay: Int = 0
    }

    var day: String = ""
    var goals = Goals()
    var today = Today()
    var streak = Streak()
    var week = Week()
    var days: [Day] = []
    var bests = Bests()

    init() {}

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        day = (try? c.decode(String.self, forKey: .day)) ?? ""
        goals = (try? c.decode(Goals.self, forKey: .goals)) ?? Goals()
        today = (try? c.decode(Today.self, forKey: .today)) ?? Today()
        streak = (try? c.decode(Streak.self, forKey: .streak)) ?? Streak()
        week = (try? c.decode(Week.self, forKey: .week)) ?? Week()
        days = c.lenientArray(Day.self, forKey: .days)
        bests = (try? c.decode(Bests.self, forKey: .bests)) ?? Bests()
    }

    private enum CodingKeys: String, CodingKey {
        case day, goals, today, streak, week, days, bests
    }

    /// The three daily rings, each 0…1 (a ring may run past 1; views clamp what they draw).
    var focusProgress: Double { ratio(today.focusMin, goals.focusMin) }
    var tasksProgress: Double { ratio(today.tasksDone, goals.tasks) }
    var habitsProgress: Double { today.habitsDue == 0 ? (today.habitsDone > 0 ? 1 : 0) : ratio(today.habitsDone, today.habitsDue) }

    private func ratio(_ a: Int, _ b: Int) -> Double { b <= 0 ? 0 : Double(a) / Double(b) }
}

// MARK: - Capture (POST /api/capture)

struct CaptureResult: Decodable, Equatable {
    struct CreatedTask: Decodable, Equatable {
        let id: Int
        let title: String
    }

    var title: String = ""
    var labels: [String] = []
    var summary: String = ""
    var task: CreatedTask?

    init() {}

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        title = (try? c.decode(String.self, forKey: .title)) ?? ""
        labels = c.lenientArray(String.self, forKey: .labels)
        summary = (try? c.decode(String.self, forKey: .summary)) ?? ""
        task = try? c.decodeIfPresent(CreatedTask.self, forKey: .task)
    }

    private enum CodingKeys: String, CodingKey {
        case title, labels, summary, task
    }
}

// MARK: - Inbox nudges (GET /api/notifications)

struct InboxNudge: Decodable, Equatable, Identifiable {
    let id: Int
    let kind: String
    let title: String
    let body: String?
    let readAt: String?
    let createdAt: String?
}

// MARK: - Status (GET /api/status)

struct ServerStatus: Decodable, Equatable {
    let hasApiKey: Bool
    let model: String
}

// MARK: - JSON bodies

/// A JSON value for request bodies, so callers can write `["action": "start", "task_id": 4]`.
enum JSON: Encodable, Equatable, ExpressibleByStringLiteral, ExpressibleByIntegerLiteral, ExpressibleByBooleanLiteral {
    case string(String)
    case int(Int)
    case double(Double)
    case bool(Bool)
    case null

    init(stringLiteral value: String) { self = .string(value) }
    init(integerLiteral value: Int) { self = .int(value) }
    init(booleanLiteral value: Bool) { self = .bool(value) }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let s): try c.encode(s)
        case .int(let i): try c.encode(i)
        case .double(let d): try c.encode(d)
        case .bool(let b): try c.encode(b)
        case .null: try c.encodeNil()
        }
    }
}

// MARK: - Lenient decoding

private struct Lenient<T: Decodable>: Decodable {
    let value: T?
    init(from decoder: Decoder) throws { value = try? T(from: decoder) }
}

extension KeyedDecodingContainer {
    /// The array at `key`, skipping elements that don't decode; empty when the key is absent.
    func lenientArray<T: Decodable>(_ type: T.Type, forKey key: Key) -> [T] {
        guard let items = try? decodeIfPresent([Lenient<T>].self, forKey: key) else { return [] }
        return items.compactMap(\.value)
    }
}
