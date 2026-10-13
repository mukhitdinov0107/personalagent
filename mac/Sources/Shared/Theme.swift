import AppKit
import SwiftUI

/// The three daily rings (Momentum).
public enum Ring: String, CaseIterable, Equatable, Sendable {
    case focus, tasks, habits

    public var title: String {
        switch self {
        case .focus: return "Focus"
        case .tasks: return "Tasks"
        case .habits: return "Habits"
        }
    }
}

/// The design tokens of docs/DESIGN.md §2, for the app and its widgets. Blue still means "now":
/// the running focus session and the Focus ring. Done is `good`, over time is `warn`. Everything
/// else is the system's own greys, so the app sits in macOS rather than beside it.
public enum Theme {
    public static let accent = dynamic(dark: 0x5CA4F5, light: 0x1C66C9)
    public static let good = dynamic(dark: 0x5DBE83, light: 0x1C7A44)
    public static let warn = dynamic(dark: 0xE3A646, light: 0x965A06)
    public static let bad = dynamic(dark: 0xF06C64, light: 0xC1352B)
    public static let violet = dynamic(dark: 0xA68DE2, light: 0x7A5BC1)
    public static let sea = dynamic(dark: 0x46B3B0, light: 0x1A8582)

    /// The heat ramp of §2.4 (neutral luminance), empty first.
    public static let heat: [Color] = [
        dynamic(dark: 0x262625, light: 0xEEEEEB),
        dynamic(dark: 0x3A3A38, light: 0xE3E3E0),
        dynamic(dark: 0x5E5E5B, light: 0xBDBCB7),
        dynamic(dark: 0x8E8D88, light: 0x8A8984),
        dynamic(dark: 0xC9C8C3, light: 0x4A4944),
    ]

    public static func ring(_ ring: Ring) -> Color {
        switch ring {
        case .focus: return accent
        case .tasks: return good
        case .habits: return violet
        }
    }

    /// The island is always dark, like the notch it grows from.
    public enum Island {
        public static let fill = Color.black
        public static let fg = Color(hex: 0xEDEDEA)
        public static let fg2 = Color(hex: 0xB4B3AD)
        public static let fg3 = Color(hex: 0x9A9993)
        public static let line = Color.white.opacity(0.10)
        public static let control = Color.white.opacity(0.12)
        public static let controlHover = Color.white.opacity(0.18)
        public static let accent = Color(hex: 0x5CA4F5)
        public static let good = Color(hex: 0x5DBE83)
        public static let warn = Color(hex: 0xE3A646)
        public static let violet = Color(hex: 0xA68DE2)

        public static func ring(_ ring: Ring) -> Color {
            switch ring {
            case .focus: return accent
            case .tasks: return good
            case .habits: return violet
            }
        }
    }

    private static func dynamic(dark: UInt32, light: UInt32) -> Color {
        Color(nsColor: NSColor(name: nil) { appearance in
            appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(hex: dark) : NSColor(hex: light)
        })
    }
}

public extension NSColor {
    convenience init(hex: UInt32, alpha: CGFloat = 1) {
        self.init(
            srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: alpha
        )
    }
}

public extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(nsColor: NSColor(hex: hex, alpha: opacity))
    }
}

/// One progress ring: a track and an arc from twelve o'clock. Progress past 1 draws a full ring.
public struct ProgressRing: View {
    var progress: Double
    var color: Color
    var lineWidth: CGFloat
    var track: Color

    public init(progress: Double, color: Color, lineWidth: CGFloat = 4, track: Color = Color.primary.opacity(0.12)) {
        self.progress = progress
        self.color = color
        self.lineWidth = lineWidth
        self.track = track
    }

    public var body: some View {
        ZStack {
            Circle().stroke(track, lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: max(0.0001, min(1, progress)))
                .stroke(color, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(-90))
        }
        .padding(lineWidth / 2)
        .animation(.spring(response: 0.6, dampingFraction: 0.85), value: progress)
    }
}

/// The three daily rings, nested: Focus outside, Tasks, Habits inside.
public struct DayRings: View {
    var focus: Double
    var tasks: Double
    var habits: Double
    var lineWidth: CGFloat
    var gap: CGFloat
    var onDark: Bool

    public init(focus: Double, tasks: Double, habits: Double, lineWidth: CGFloat = 6, gap: CGFloat = 2, onDark: Bool = false) {
        self.focus = focus
        self.tasks = tasks
        self.habits = habits
        self.lineWidth = lineWidth
        self.gap = gap
        self.onDark = onDark
    }

    public var body: some View {
        let track = onDark ? Color.white.opacity(0.14) : Color.primary.opacity(0.10)
        ZStack {
            ring(.focus, focus, inset: 0, track: track)
            ring(.tasks, tasks, inset: lineWidth + gap, track: track)
            ring(.habits, habits, inset: (lineWidth + gap) * 2, track: track)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Focus \(Int(focus * 100)) percent, tasks \(Int(tasks * 100)) percent, habits \(Int(habits * 100)) percent")
    }

    private func ring(_ ring: Ring, _ value: Double, inset: CGFloat, track: Color) -> some View {
        ProgressRing(
            progress: value,
            color: onDark ? Theme.Island.ring(ring) : Theme.ring(ring),
            lineWidth: lineWidth,
            track: track
        )
        .padding(inset)
    }
}
