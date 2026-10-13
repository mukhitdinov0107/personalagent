import AppKit
import SwiftUI
import XCTest
@testable import PersonalOS
@testable import PersonalOSShared

/// Renders the island's states and the app's windows offscreen to PNGs, for looking at without
/// running the app. Runs only when SNAPSHOT_DIR is set:
///   SNAPSHOT_DIR=/tmp/pos-snapshots swift test --filter SnapshotTests
@MainActor
final class SnapshotTests: XCTestCase {
    private var dir: URL!
    private let now = Moment.instant("2026-10-12T14:14:00")!
    private let geometry = NotchGeometry(screenFrame: CGRect(x: 0, y: 0, width: 1710, height: 1112), hasNotch: true, notch: CGSize(width: 196, height: 37))

    override func setUp() async throws {
        guard let path = ProcessInfo.processInfo.environment["SNAPSHOT_DIR"] else { throw XCTSkip("Set SNAPSHOT_DIR to render snapshots.") }
        dir = URL(fileURLWithPath: path)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        Prefs.registerDefaults()
    }

    // MARK: Fixtures

    private func decode<T: Decodable>(_ json: String) -> T {
        try! APIClient.decoder.decode(T.self, from: Data(json.utf8))
    }

    private var momentum: Momentum {
        let days = (0..<84).map { i -> String in
            let day = Moment.dayKey(Calendar.current.date(byAdding: .day, value: i - 83, to: now)!)
            let f = [0, 0, 25, 50, 90, 140, 200][(i * 7 + i / 3) % 7]
            let t = (i % 5 == 0) ? 0 : (i % 3)
            return #"{"day":"\#(day)","focusMin":\#(f),"tasksDone":\#(t),"habitsDone":\#(i % 4 == 0 ? 1 : 0),"active":\#(f >= 25 || t > 0)}"#
        }.joined(separator: ",")
        return decode("""
        {"day":"2026-10-12","goals":{"focusMin":120,"tasks":3},
         "today":{"focusMin":80,"tasksDone":2,"habitsDone":1,"habitsDue":2,"plannedTasks":4},
         "streak":{"current":6,"best":9,"activeToday":true},
         "week":{"focusMin":380,"tasksDone":12,"activeDays":5,"lastWeekFocusMin":290,"lastWeekTasksDone":14},
         "days":[\(days)],
         "bests":{"longestSessionMin":95,"bestDayFocusMin":250,"bestDayFocusDay":"2026-10-03","mostTasksInDay":7}}
        """)
    }

    private func glance(focus: Bool) -> Glance {
        let start = Int(now.timeIntervalSince1970 * 1000) + 46 * 60_000
        return decode("""
        {"now":"2026-10-12T18:14:00Z","day":"2026-10-12",
         "next":{"id":6,"title":"Finish and submit Lab 5 enemy behaviour","estimate_min":30,"deadline":"2026-10-12","context":"CCT211","reason":"Due today, and it moves “Do well in Digital Enterprise Management”."},
         "upNext":[{"id":2,"title":"Set up the Pygame core loop","estimate_min":240}],
         "events":[{"id":52,"title":"CCT211 lecture","kind":"class","start_at":"x","end_at":null,"start_ms":\(start),"end_ms":\(start + 7_200_000),"all_day":false}],
         "freeWindow":{"start":"2026-10-12T14:14","end":"2026-10-12T15:00","minutes":46},
         "habits":[{"id":1,"name":"Read 20 minutes","doneToday":true},{"id":2,"name":"Gym","doneToday":false}],
         "focus":null,"inbox":{"unread":2,"pending":0}}
        """)
    }

    private func shell(focus: Bool) -> ShellData {
        let session = focus ? #"{"id":7,"task_id":6,"project_id":null,"label":null,"planned_min":30,"started_at":"2026-10-12T14:00:00","ended_at":null,"minutes":null,"outcome":null,"task_title":"Finish and submit Lab 5 enemy behaviour"}"# : "null"
        return decode(#"{"counts":{"today":4,"tasks":10},"inbox":{"unread":2,"pending":0},"focus":\#(session),"doneToday":2,"freeWindow":null,"hasApiKey":true,"model":"m"}"#)
    }

    private func model(focus: Bool) -> (AppModel, IslandLayout) {
        let model = AppModel()
        model.server.force(.online)
        model.store.inject(shell: shell(focus: focus), glance: glance(focus: focus), momentum: momentum, now: now)
        let layout = IslandLayout()
        layout.geometry = geometry
        return (model, layout)
    }

    // MARK: Rendering

    private func render<V: View>(_ name: String, size: CGSize, scheme: ColorScheme = .light, @ViewBuilder _ view: () -> V) {
        let content = view()
            .frame(width: size.width, height: size.height, alignment: .top)
            .environment(\.colorScheme, scheme)
        let renderer = ImageRenderer(content: content)
        renderer.scale = 2
        guard let image = renderer.cgImage else { return XCTFail("\(name) didn't render") }
        let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])!
        try! png.write(to: dir.appendingPathComponent("\(name).png"))
    }

    /// The island over a stand-in desktop: a menu bar and the hardware notch drawn in black.
    private func island(_ name: String, focus: Bool, configure: (AppModel) -> Void = { _ in }) {
        let (model, layout) = self.model(focus: focus)
        configure(model)
        render(name, size: IslandMetrics.canvas) {
            ZStack(alignment: .top) {
                LinearGradient(colors: [Color(hex: 0x6B7F99), Color(hex: 0x2E3A4F)], startPoint: .top, endPoint: .bottom)
                Rectangle().fill(Color.white.opacity(0.35)).frame(height: geometry.notch.height)
                UnevenRoundedRectangle(bottomLeadingRadius: 10, bottomTrailingRadius: 10)
                    .fill(Color.black)
                    .frame(width: geometry.notch.width, height: geometry.notch.height)
                IslandRootView()
                    .environment(model.director)
                    .environment(model.store)
                    .environment(model.coach)
                    .environment(layout)
                    .transaction { $0.animation = nil }
            }
        }
    }

    func testIslandStates() {
        island("island-1-idle", focus: false)
        island("island-2-compact-focus", focus: true)
        island("island-3-glance", focus: false) { $0.director.pinned = true }
        island("island-4-focus-expanded", focus: true) { $0.director.pinned = true }
    }

    func testIslandMoments() {
        let lab = "Finish and submit Lab 5 enemy behaviour"
        let session: FocusSession = decode(#"{"id":7,"task_id":6,"planned_min":30,"started_at":"2026-10-12T14:00:00","task_title":"\#(lab)","minutes":30,"outcome":"stopped"}"#)
        let moments: [(String, IslandAlert.Kind)] = [
            ("completed", .completed(title: "Email Prof. Lee about midterm", done: 2, goal: 3)),
            ("ring", .ringClosed(.focus)),
            ("streak", .streak(days: 6, best: 9)),
            ("time-up", .timeUp(session)),
            ("drift", .drift(appName: "Messages", bundleId: "com.apple.MobileSMS")),
            ("event", .event(glance(focus: false).events[0], minutes: 10, focusing: true)),
            ("captured", .captured(summary: "Added “Email TA” for tomorrow in CSC 263", taskId: 12)),
            ("ended", .focusEnded(session)),
        ]
        for (name, kind) in moments {
            island("moment-\(name)", focus: name == "drift" || name == "event") { model in
                model.director.show(IslandAlert(kind: kind, duration: 60, priority: 5))
            }
        }
        island("moment-morning", focus: false) { model in
            model.director.show(IslandAlert(kind: .morning(model.coach.morningBrief(self.now)), duration: 60, priority: 5))
        }
        island("moment-wrap-up", focus: false) { model in
            model.director.show(IslandAlert(kind: .wrapUp(model.coach.eveningBrief()), duration: 60, priority: 5))
        }
    }

    func testWindows() {
        for scheme in [ColorScheme.light, .dark] {
            let suffix = scheme == .dark ? "dark" : "light"
            let (model, _) = self.model(focus: false)
            render("menubar-\(suffix)", size: CGSize(width: 348, height: 560), scheme: scheme) {
                MenuBarView().appEnvironment(model).background(Color(nsColor: .windowBackgroundColor))
            }
            let (focusing, _) = self.model(focus: true)
            render("menubar-focus-\(suffix)", size: CGSize(width: 348, height: 560), scheme: scheme) {
                MenuBarView().appEnvironment(focusing).background(Color(nsColor: .windowBackgroundColor))
            }
            render("momentum-\(suffix)", size: CGSize(width: 760, height: 1180), scheme: scheme) {
                MomentumContent().appEnvironment(model).background(Color(nsColor: .windowBackgroundColor))
            }
        }
    }
}
