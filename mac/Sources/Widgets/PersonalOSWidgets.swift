import PersonalOSShared
import SwiftUI
import WidgetKit

// The widget extension: three widgets over the snapshot the app writes (WidgetSnapshot). It
// reads one file and never reaches the network; the views live in PersonalOSShared.

struct Entry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot?
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry {
        Entry(date: Date(), snapshot: .placeholder)
    }

    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        let saved = WidgetSnapshot.load()
        completion(Entry(date: Date(), snapshot: saved ?? (context.isPreview ? .placeholder : nil)))
    }

    /// An entry now and one at each moment the picture changes by itself (a session's planned end,
    /// an event starting), so "Now" and "Over the plan" switch on time. The app reloads the
    /// timeline whenever its data changes; the half-hour refresh is the fallback.
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        let now = Date()
        let snapshot = WidgetSnapshot.load()
        let points = [now] + (snapshot?.changePoints(after: now) ?? [])
        let entries = points.map { Entry(date: $0, snapshot: snapshot) }
        completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(30 * 60))))
    }
}

struct NowWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "app.personalos.now", provider: Provider()) { entry in
            FamilyReader { NowWidgetView(snapshot: entry.snapshot, date: entry.date, family: $0) }
        }
        .configurationDisplayName("Now")
        .description("The one task to do now, or your session counting down.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct MomentumWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "app.personalos.momentum", provider: Provider()) { entry in
            FamilyReader { MomentumWidgetView(snapshot: entry.snapshot, date: entry.date, family: $0) }
        }
        .configurationDisplayName("Momentum")
        .description("Today's focus, task and habit rings, and your streak.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "app.personalos.today", provider: Provider()) { entry in
            FamilyReader { TodayWidgetView(snapshot: entry.snapshot, date: entry.date, family: $0) }
        }
        .configurationDisplayName("Today")
        .description("Now, what's next on your calendar, habits to tick and tasks to finish.")
        .supportedFamilies([.systemMedium, .systemLarge])
    }
}

/// Hands the view its widget family.
private struct FamilyReader<Content: View>: View {
    @Environment(\.widgetFamily) private var family
    let content: (WidgetFamily) -> Content

    init(@ViewBuilder _ content: @escaping (WidgetFamily) -> Content) {
        self.content = content
    }

    var body: some View { content(family) }
}

@main
struct PersonalOSWidgets: WidgetBundle {
    var body: some Widget {
        NowWidget()
        TodayWidget()
        MomentumWidget()
    }
}
