import XCTest
@testable import PersonalOS
@testable import PersonalOSShared

final class TimeTests: XCTestCase {
    func testInstantsWithZoneAreExact() {
        let d = Moment.instant("2026-10-12T14:03:22.123Z")
        XCTAssertEqual(d?.timeIntervalSince1970 ?? 0, 1_791_813_802.123, accuracy: 0.001)
        XCTAssertNotNil(Moment.instant("2026-10-12T14:03:22Z"))
        XCTAssertNotNil(Moment.instant("2026-10-12T14:03:22+02:00"))
    }

    func testSQLiteStampsAreUTC() {
        let utc = Moment.instant("2026-10-12 14:03:22")
        XCTAssertEqual(utc, Moment.instant("2026-10-12T14:03:22Z"))
    }

    func testWallClockTimesAreLocal() {
        let local = Moment.instant("2026-10-12T14:00")!
        let c = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: local)
        XCTAssertEqual([c.year, c.month, c.day, c.hour, c.minute], [2026, 10, 12, 14, 0])
        let day = Moment.instant("2026-10-12")!
        XCTAssertEqual(Calendar.current.component(.hour, from: day), 0)
        XCTAssertEqual(Moment.dayKey(day), "2026-10-12")
    }

    func testGarbageIsNil() {
        XCTAssertNil(Moment.instant(""))
        XCTAssertNil(Moment.instant(nil))
        XCTAssertNil(Moment.instant("tomorrow"))
    }

    func testDurations() {
        XCTAssertEqual(Fmt.minutes(25), "25\u{00A0}min")
        XCTAssertEqual(Fmt.minutes(60), "1h")
        XCTAssertEqual(Fmt.minutes(100), "1h 40m")
        XCTAssertEqual(Fmt.minutesShort(45), "45m")
        XCTAssertEqual(Fmt.minutes(-5), "0\u{00A0}min")
    }

    func testClock() {
        XCTAssertEqual(Fmt.clock(0), "0:00")
        XCTAssertEqual(Fmt.clock(247.9), "4:07")
        XCTAssertEqual(Fmt.clock(23 * 60 + 14), "23:14")
        XCTAssertEqual(Fmt.clock(3912), "1:05:12")
        XCTAssertEqual(Fmt.clock(-3), "0:00")
    }

    func testCountsAndQuotes() {
        XCTAssertEqual(Fmt.count(1, "task"), "1 task")
        XCTAssertEqual(Fmt.count(3, "day"), "3 days")
        XCTAssertEqual(Fmt.quoted("Essay"), "\u{201C}Essay\u{201D}")
    }
}

/// Decoding against the responses the server produced in its smoke run (src/app/api/*).
final class WireTests: XCTestCase {
    func decode<T: Decodable>(_ json: String, as: T.Type = T.self) throws -> T {
        try APIClient.decoder.decode(T.self, from: Data(json.utf8))
    }

    func testGlance() throws {
        let g: Glance = try decode("""
        {"now":"2026-10-13T02:24:43.106Z","day":"2026-10-12",
         "next":{"id":8,"title":"Email Prof. Lee about midterm coverage","estimate_min":10,"deadline":"2026-10-13","context":"CSC 263","reason":"Due tomorrow and it moves “Graduate successfully”."},
         "upNext":[{"id":1,"title":"Study CSC — Chapter 5 (BSTs)","estimate_min":50},{"id":3,"title":"Review eigenvalue problems","estimate_min":40}],
         "lead":{"title":"Midterm","due":"2026-10-19T10:00","context":"CSC 263"},
         "events":[{"id":2,"title":"MAT 223 tutorial","kind":"class","start_at":"2026-10-13T13:00","end_at":"2026-10-13T14:00","start_ms":1791910800000,"end_ms":1791914400000,"all_day":false},
                   {"id":5,"title":"Reading week","kind":"event","start_at":"2026-10-13","end_at":"2026-10-14","start_ms":1791864000000,"end_ms":1791950400000,"all_day":true}],
         "freeWindow":null,
         "habits":[{"id":1,"name":"Read 20 minutes","doneToday":false}],
         "focus":null,"inbox":{"unread":2,"pending":1}}
        """)
        XCTAssertEqual(g.next?.estimateMin, 10)
        XCTAssertEqual(g.next?.context, "CSC 263")
        XCTAssertEqual(g.upNext.count, 2)
        XCTAssertEqual(g.events.count, 2)
        XCTAssertEqual(g.events[0].start, Date(timeIntervalSince1970: 1_791_910_800))
        XCTAssertEqual(g.inbox.unread, 2)
        // All-day rows never count down.
        let before = Date(timeIntervalSince1970: 1_791_860_000)
        XCTAssertEqual(g.timedEvents(after: before).map(\.id), [2])
    }

    func testGlanceToleratesMissingFields() throws {
        let g: Glance = try decode(#"{"next":null,"events":[{"id":1}]}"#)
        XCTAssertNil(g.next)
        XCTAssertTrue(g.events.isEmpty, "a malformed event is skipped, not fatal")
        XCTAssertTrue(g.habits.isEmpty)
    }

    func testMomentum() throws {
        let m: Momentum = try decode("""
        {"day":"2026-10-12","goals":{"focusMin":120,"tasks":3},
         "today":{"focusMin":60,"tasksDone":3,"habitsDone":1,"habitsDue":2,"plannedTasks":2},
         "streak":{"current":4,"best":4,"activeToday":true},
         "week":{"focusMin":200,"tasksDone":7,"activeDays":3,"lastWeekFocusMin":120,"lastWeekTasksDone":9},
         "days":[{"day":"2026-10-11","focusMin":30,"tasksDone":0,"habitsDone":0,"active":true},{"day":"2026-10-12","focusMin":60,"tasksDone":3,"habitsDone":1,"active":true}],
         "bests":{"longestSessionMin":95,"bestDayFocusMin":250,"bestDayFocusDay":"2026-10-03","mostTasksInDay":7}}
        """)
        XCTAssertEqual(m.focusProgress, 0.5, accuracy: 0.0001)
        XCTAssertEqual(m.tasksProgress, 1, accuracy: 0.0001)
        XCTAssertEqual(m.habitsProgress, 0.5, accuracy: 0.0001)
        XCTAssertEqual(m.streak.current, 4)
        XCTAssertEqual(m.days.last?.id, "2026-10-12")
        XCTAssertEqual(m.bests.bestDayFocusDay, "2026-10-03")
    }

    func testCapture() throws {
        let c: CaptureResult = try decode("""
        {"title":"Finish essay","fields":{"deadline":"2026-10-16","estimate_min":90,"project_id":1,"energy":"high"},
         "labels":["Fri","1h 30m","ZamonPrep","High energy"],"summary":"Added “Finish essay”, due Fri in ZamonPrep",
         "task":{"id":11,"title":"Finish essay","status":"todo","priority":3}}
        """)
        XCTAssertEqual(c.labels, ["Fri", "1h 30m", "ZamonPrep", "High energy"])
        XCTAssertEqual(c.task?.id, 11)
        XCTAssertTrue(c.summary.hasPrefix("Added"))
    }

    func testShellWithRunningSession() throws {
        let s: ShellData = try decode("""
        {"counts":{"today":4,"tasks":10},"inbox":{"unread":1,"pending":0},
         "focus":{"id":7,"task_id":3,"project_id":null,"label":"Essay","planned_min":50,"started_at":"2026-10-12T14:00:00.000Z","ended_at":null,"minutes":null,"outcome":null,"task_title":"Essay draft"},
         "doneToday":2,"freeWindow":{"start":"2026-10-12T14:00","end":"2026-10-12T16:00","minutes":120},"hasApiKey":true,"model":"claude-sonnet-5-5"}
        """)
        XCTAssertEqual(s.focus?.title, "Essay draft")
        XCTAssertEqual(s.focus?.plannedSeconds, 3000)
        XCTAssertEqual(s.focus?.started, Moment.instant("2026-10-12T14:00:00Z"))
        XCTAssertEqual(s.freeWindow?.minutes, 120)
    }

    func testJSONBodies() throws {
        let body: [String: JSON] = ["action": "start", "task_id": 4, "done": true, "x": .null]
        let data = try JSONEncoder().encode(body)
        let back = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        XCTAssertEqual(back?["action"] as? String, "start")
        XCTAssertEqual(back?["task_id"] as? Int, 4)
        XCTAssertEqual(back?["done"] as? Bool, true)
        XCTAssertTrue(back?["x"] is NSNull)
    }
}

final class LogicTests: XCTestCase {
    private func glance(next: (Int, String)?, upNext: [(Int, String)]) -> Glance {
        var g = Glance()
        if let next {
            g.next = try? APIClient.decoder.decode(Glance.NextTask.self, from: Data(#"{"id":\#(next.0),"title":"\#(next.1)"}"#.utf8))
        }
        g.upNext = upNext.compactMap { try? APIClient.decoder.decode(Glance.BriefTask.self, from: Data(#"{"id":\#($0.0),"title":"\#($0.1)"}"#.utf8)) }
        return g
    }

    func testVanishedNamesTheOneTaskThatLeft() {
        let before = glance(next: (1, "Essay"), upNext: [(2, "Email"), (3, "Gym")])
        let after = glance(next: (2, "Email"), upNext: [(3, "Gym"), (4, "Read")])
        XCTAssertEqual(LiveStore.vanished(from: before, to: after), "Essay")
    }

    func testVanishedStaysQuietWhenUnsure() {
        let before = glance(next: (1, "Essay"), upNext: [(2, "Email")])
        let after = glance(next: (5, "New"), upNext: [(6, "Other")])
        XCTAssertNil(LiveStore.vanished(from: before, to: after), "two left: don't guess")
        XCTAssertNil(LiveStore.vanished(from: nil, to: after))
    }

    func testHeatLevels() {
        func day(_ f: Int, _ t: Int, _ h: Int) -> Momentum.Day {
            try! APIClient.decoder.decode(Momentum.Day.self, from: Data(#"{"day":"2026-10-12","focusMin":\#(f),"tasksDone":\#(t),"habitsDone":\#(h),"active":true}"#.utf8))
        }
        XCTAssertEqual(HeatGrid.level(day(0, 0, 0)), 0)
        XCTAssertEqual(HeatGrid.level(day(0, 0, 1)), 1)
        XCTAssertEqual(HeatGrid.level(day(25, 1, 0)), 2)
        XCTAssertEqual(HeatGrid.level(day(120, 2, 1)), 3)
        XCTAssertEqual(HeatGrid.level(day(240, 0, 0)), 4)
    }

    func testWeekdayIndexIsMondayFirst() {
        XCTAssertEqual(HeatGrid.weekdayIndex("2026-10-12"), 0) // a Monday
        XCTAssertEqual(HeatGrid.weekdayIndex("2026-10-18"), 6) // a Sunday
    }

    func testWindowTitle() {
        XCTAssertEqual(WebRouter.windowTitle("Tasks – Personal OS"), "Tasks")
        XCTAssertEqual(WebRouter.windowTitle("23:14 Study CSC"), "23:14 Study CSC")
        XCTAssertEqual(WebRouter.windowTitle(""), "Personal OS")
        XCTAssertEqual(WebRouter.windowTitle(nil), "Personal OS")
    }

    func testLoginAgentQuotesThePath() {
        let plist = LoginAgent.plist(projectPath: "/Users/me/it's here", port: 3100, lan: true)
        let args = plist["ProgramArguments"] as? [String]
        XCTAssertEqual(args?.first, "/bin/zsh")
        XCTAssertTrue(args?.last?.contains("cd '/Users/me/it'\\''s here'") == true)
        XCTAssertTrue(args?.last?.contains("PORT=3100 exec npm run start:lan") == true)
        XCTAssertEqual(LoginAgent.plist(projectPath: "/p", port: 3200, lan: false)["ProgramArguments"].flatMap { ($0 as? [String])?.last }?.hasSuffix("PORT=3200 exec npm start"), true)
    }
}

final class IslandTests: XCTestCase {
    let notched = NotchGeometry(screenFrame: CGRect(x: 0, y: 0, width: 1710, height: 1112), hasNotch: true, notch: CGSize(width: 200, height: 38))

    func testIslandHangsFromTheTopCenter() {
        let rect = notched.islandRect(size: CGSize(width: 400, height: 100))
        XCTAssertEqual(rect.midX, 855)
        XCTAssertEqual(rect.maxY, 1112)
        XCTAssertEqual(rect.height, 100)
    }

    func testSizesGrowWithTheState() {
        let idle = IslandMetrics.size(for: .idle, geometry: notched)
        let compact = IslandMetrics.size(for: .compact(.focus), geometry: notched)
        let expanded = IslandMetrics.size(for: .expanded, geometry: notched)
        XCTAssertEqual(idle, notched.notch)
        XCTAssertEqual(compact.height, notched.notch.height, "ears sit level with the notch")
        XCTAssertGreaterThan(compact.width, idle.width)
        XCTAssertGreaterThan(expanded.height, compact.height)
        XCTAssertLessThanOrEqual(expanded.width, IslandMetrics.canvas.width)
        XCTAssertLessThanOrEqual(expanded.height, IslandMetrics.canvas.height)
    }

    func testEveryAlertFitsTheCanvas() {
        let kinds: [IslandAlert.Kind] = [
            .completed(title: "x", done: 1, goal: 3), .ringClosed(.focus), .streak(days: 3, best: 5),
            .drift(appName: "Discord", bundleId: "com.hnc.Discord"), .idle(minutes: 15), .captured(summary: "Added", taskId: 1),
            .morning(.init(headline: "Monday", lines: ["a", "b", "c", "d"], next: nil)), .breakOver(next: nil),
        ]
        for kind in kinds {
            let size = IslandMetrics.size(for: .alert(IslandAlert(kind: kind, duration: 3, priority: 1)), geometry: notched)
            XCTAssertLessThanOrEqual(size.width, IslandMetrics.canvas.width)
            XCTAssertLessThanOrEqual(size.height, IslandMetrics.canvas.height - 20, "room for the shadow")
        }
    }

    @MainActor
    func testQueuePutsTheMoreImportantMomentFirst() {
        Prefs.registerDefaults()
        let director = IslandDirector(store: LiveStore(server: ServerController()))
        director.show(IslandAlert(kind: .nudge(title: "a", body: nil), duration: 5, priority: 2))
        XCTAssertEqual(director.alert?.priority, 2)
        director.show(IslandAlert(kind: .idle(minutes: 15), duration: 5, priority: 7))
        XCTAssertEqual(director.alert?.priority, 7, "a more important moment takes over")
        director.show(IslandAlert(kind: .completed(title: nil, done: 1, goal: 3), duration: 5, priority: 5))
        XCTAssertEqual(director.alert?.priority, 7, "a less important one waits")
        director.show(IslandAlert(kind: .completed(title: nil, done: 2, goal: 3), duration: 5, priority: 5))
        if case .alert = director.presentation {} else { XCTFail("an alert is showing") }
    }

    @MainActor
    func testIdleWithoutAnythingToShow() {
        Prefs.registerDefaults()
        let director = IslandDirector(store: LiveStore(server: ServerController()))
        XCTAssertEqual(director.presentation, .idle)
        director.pinned = true
        XCTAssertEqual(director.presentation, .expanded)
    }
}
