import AppKit
import SwiftUI
import WidgetKit
import XCTest
@testable import PersonalOS
@testable import PersonalOSShared

final class WidgetLinkTests: XCTestCase {
    let key = "k3y-0123456789abcdefghijklmnopqrstuvwxyzABCD"

    func testActionsRoundTripWithTheKey() {
        let actions: [WidgetLink] = [
            .startTask(id: 6, minutes: 30), .completeFocus, .stopFocus, .completeTask(id: 9), .habit(id: 2, done: true), .habit(id: 2, done: false),
        ]
        for action in actions {
            let url = action.url(key: key)
            XCTAssertEqual(url.host, "do")
            XCTAssertEqual(WidgetLink(doURL: url), action, url.absoluteString)
            XCTAssertTrue(WidgetLink.isSigned(url, key: key))
        }
    }

    func testUnsignedOrForgedLinksAreRefused() {
        let forged = URL(string: "personalos://do/start?task=6&minutes=30&k=guess")!
        XCTAssertNotNil(WidgetLink(doURL: forged), "it parses")
        XCTAssertFalse(WidgetLink.isSigned(forged, key: key), "but isn't signed")
        XCTAssertFalse(WidgetLink.isSigned(URL(string: "personalos://do/stop-focus")!, key: key))
        XCTAssertFalse(WidgetLink.isSigned(URL(string: "personalos://do/stop-focus?k=")!, key: ""), "an empty key never signs")
    }

    func testOpeningLinksCarryNoKey() {
        let url = WidgetLink.open("/tasks?panel=task:4").url(key: key)
        XCTAssertEqual(url.host, "open")
        XCTAssertEqual(url.path, "/tasks")
        XCTAssertEqual(url.query, "panel=task:4")
        XCTAssertFalse(url.absoluteString.contains(key))
        XCTAssertFalse(WidgetLink.momentum.url(key: key).absoluteString.contains(key))
    }

    func testOutOfRangeValuesDontParse() {
        XCTAssertNil(WidgetLink(doURL: URL(string: "personalos://do/start?task=6&minutes=9999")!))
        XCTAssertNil(WidgetLink(doURL: URL(string: "personalos://do/start?minutes=30")!))
        XCTAssertNil(WidgetLink(doURL: URL(string: "personalos://do/delete-everything")!))
        XCTAssertNil(WidgetLink(doURL: URL(string: "https://do/start?task=1&minutes=30")!))
    }
}

final class WidgetSnapshotTests: XCTestCase {
    func testSavesAndLoads() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathComponent("widget.json")
        var snapshot = WidgetSnapshot.placeholder
        snapshot.focus = .init(title: "Essay", started: Date(timeIntervalSince1970: 1_000), plannedEnd: Date(timeIntervalSince1970: 2_800), taskId: 3)
        try snapshot.save(to: url)
        let loaded = try XCTUnwrap(WidgetSnapshot.load(from: url))
        XCTAssertEqual(loaded.focus, snapshot.focus)
        XCTAssertEqual(loaded.days, snapshot.days)
        XCTAssertEqual(loaded.next, snapshot.next)
        XCTAssertEqual(loaded.habits, snapshot.habits)
        // Dates survive to well under a millisecond (JSON doubles).
        XCTAssertEqual(loaded.generatedAt.timeIntervalSince1970, snapshot.generatedAt.timeIntervalSince1970, accuracy: 0.001)
        let mode = try FileManager.default.attributesOfItem(atPath: url.path)[.posixPermissions] as? Int
        XCTAssertEqual(mode, 0o600, "only this user can read it")
    }

    func testSignatureIgnoresTheWriteTime() {
        var a = WidgetSnapshot.placeholder
        var b = a
        b.generatedAt = a.generatedAt.addingTimeInterval(500)
        XCTAssertEqual(a.signature, b.signature)
        a.dueToday += 1
        XCTAssertNotEqual(a.signature, b.signature)
    }

    func testChangePointsAreTheMomentsTheWidgetChanges() {
        let now = Date(timeIntervalSince1970: 10_000)
        var s = WidgetSnapshot.placeholder
        s.focus = .init(title: "x", started: now.addingTimeInterval(-600), plannedEnd: now.addingTimeInterval(900), taskId: nil)
        s.events = [
            .init(id: 1, title: "Past", kind: "class", start: now.addingTimeInterval(-7200), end: now.addingTimeInterval(-3600)),
            .init(id: 2, title: "Soon", kind: "class", start: now.addingTimeInterval(1800), end: now.addingTimeInterval(5400)),
            .init(id: 3, title: "Tomorrow", kind: "class", start: now.addingTimeInterval(30 * 3600), end: nil),
        ]
        XCTAssertEqual(s.changePoints(after: now), [now.addingTimeInterval(900), now.addingTimeInterval(1800), now.addingTimeInterval(5400)])
        XCTAssertEqual(s.upcoming(at: now).map(\.id), [2, 3])
    }

    func testRealHomeIsNotAContainer() {
        XCTAssertTrue(WidgetSnapshot.fileURL.path.hasSuffix("Library/Application Support/Personal OS/widget.json"))
        XCTAssertFalse(WidgetSnapshot.fileURL.path.contains("/Containers/"))
    }
}

/// Renders every widget at every size offscreen (SNAPSHOT_DIR), in both appearances.
@MainActor
final class WidgetRenderTests: XCTestCase {
    func testRenderWidgets() throws {
        guard let path = ProcessInfo.processInfo.environment["SNAPSHOT_DIR"] else { throw XCTSkip("Set SNAPSHOT_DIR to render widgets.") }
        let dir = URL(fileURLWithPath: path)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let now = Date()
        var idle = WidgetSnapshot.placeholder
        idle.next = .init(id: 6, title: "Finish and submit Lab 5 enemy behaviour", context: "CCT211",
                          reason: "Due today, and it moves \u{201C}Do well in Digital Enterprise Management\u{201D}.", minutes: 30)
        idle.events = [.init(id: 52, title: "CCT211 lecture", kind: "class", start: now.addingTimeInterval(46 * 60), end: now.addingTimeInterval(166 * 60))]
        var focusing = idle
        focusing.focus = .init(title: idle.next!.title, started: now.addingTimeInterval(-14 * 60), plannedEnd: now.addingTimeInterval(16 * 60), taskId: 6)

        let sizes: [(WidgetFamily, CGSize)] = [(.systemSmall, CGSize(width: 170, height: 170)), (.systemMedium, CGSize(width: 364, height: 170)), (.systemLarge, CGSize(width: 364, height: 382))]
        for scheme in [ColorScheme.light, .dark] {
            for (family, size) in sizes {
                let name = "\(family)".replacingOccurrences(of: "system", with: "").lowercased() + "-\(scheme == .dark ? "dark" : "light")"
                if family != .systemLarge {
                    render(dir, "widget-now-\(name)", size, scheme) { NowWidgetView(snapshot: idle, date: now, family: family) }
                    render(dir, "widget-now-focus-\(name)", size, scheme) { NowWidgetView(snapshot: focusing, date: now, family: family) }
                }
                render(dir, "widget-momentum-\(name)", size, scheme) { MomentumWidgetView(snapshot: idle, date: now, family: family) }
                if family != .systemSmall {
                    render(dir, "widget-today-\(name)", size, scheme) { TodayWidgetView(snapshot: idle, date: now, family: family) }
                    render(dir, "widget-today-focus-\(name)", size, scheme) { TodayWidgetView(snapshot: focusing, date: now, family: family) }
                }
            }
        }
        render(dir, "widget-empty-small-light", sizes[0].1, .light) { NowWidgetView(snapshot: nil, date: now, family: .systemSmall) }
    }

    private func render<V: View>(_ dir: URL, _ name: String, _ size: CGSize, _ scheme: ColorScheme, @ViewBuilder _ view: () -> V) {
        // A widget's own margins (16) and background, as the desktop draws them.
        let content = view()
            .padding(16)
            .frame(width: size.width, height: size.height)
            .background(Color(nsColor: .windowBackgroundColor))
            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
            .padding(12)
            .background(Color(hex: scheme == .dark ? 0x1D2433 : 0x8FA3BF))
            .environment(\.colorScheme, scheme)
        let renderer = ImageRenderer(content: content)
        renderer.scale = 2
        guard let image = renderer.cgImage else { return XCTFail("\(name) didn't render") }
        try? NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])?.write(to: dir.appendingPathComponent("\(name).png"))
    }
}
