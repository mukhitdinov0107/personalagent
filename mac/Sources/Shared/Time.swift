import Foundation

/// Reads the server's time strings. The server stores three shapes (src/lib/time.ts, lib/db.ts):
/// instants from `toISOString()` ("2026-10-12T14:03:22.123Z"), SQLite's `datetime('now')` in UTC
/// ("2026-10-12 14:03:22"), and wall-clock local times without a zone ("2026-10-12T14:00", or a bare
/// "2026-10-12"). The separator tells the last two apart: a space is SQLite's UTC, a "T" without a
/// zone is local.
public enum Moment {
    private static let isoFractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    private static func fixed(_ format: String, utc: Bool) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = format
        f.timeZone = utc ? TimeZone(identifier: "UTC") : .current
        return f
    }

    private static let sqliteUTC = fixed("yyyy-MM-dd HH:mm:ss", utc: true)
    private static let localSeconds = fixed("yyyy-MM-dd'T'HH:mm:ss", utc: false)
    private static let localMinutes = fixed("yyyy-MM-dd'T'HH:mm", utc: false)
    private static let localDay = fixed("yyyy-MM-dd", utc: false)

    /// The instant a server time string names, or nil when it isn't one of the known shapes.
    public static func instant(_ raw: String?) -> Date? {
        guard let s = raw?.trimmingCharacters(in: .whitespaces), !s.isEmpty else { return nil }
        if s.hasSuffix("Z") || s.range(of: #"[+-]\d{2}:?\d{2}$"#, options: .regularExpression) != nil {
            return isoFractional.date(from: s) ?? iso.date(from: s)
        }
        if s.count == 19, s.contains(" ") { return sqliteUTC.date(from: s) }
        let trimmed = s.count > 19 ? String(s.prefix(19)) : s
        switch trimmed.count {
        case 19: return localSeconds.date(from: trimmed)
        case 16: return localMinutes.date(from: trimmed)
        case 10: return localDay.date(from: trimmed)
        default: return nil
        }
    }

    /// "YYYY-MM-DD" for a local date.
    public static func dayKey(_ date: Date) -> String { localDay.string(from: date) }
}

/// Formats that follow docs/DESIGN.md §6.5: numerals, a non-breaking space between a number and its
/// unit, "50 min" in prose, "1h 40m" past an hour.
public enum Fmt {
    public static let nbsp = "\u{00A0}"

    /// "25 min", "1h 40m", "2h".
    public static func minutes(_ m: Int) -> String {
        let m = max(0, m)
        if m < 60 { return "\(m)\(nbsp)min" }
        let h = m / 60, r = m % 60
        return r == 0 ? "\(h)h" : "\(h)h \(r)m"
    }

    /// Compact for tight spaces: "25m", "1h 40m".
    public static func minutesShort(_ m: Int) -> String {
        let m = max(0, m)
        if m < 60 { return "\(m)m" }
        let h = m / 60, r = m % 60
        return r == 0 ? "\(h)h" : "\(h)h \(r)m"
    }

    /// A running clock: "4:07", "23:14", "1:05:12".
    public static func clock(_ seconds: TimeInterval) -> String {
        let s = Int(max(0, seconds.rounded(.down)))
        let h = s / 3600, m = (s % 3600) / 60, sec = s % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, sec) : String(format: "%d:%02d", m, sec)
    }

    /// Time of day in the user's locale: "14:00" or "2:00 PM".
    public static func time(_ date: Date) -> String {
        date.formatted(date: .omitted, time: .shortened)
    }

    /// "Monday, October 12".
    public static func dayTitle(_ date: Date) -> String {
        date.formatted(.dateTime.weekday(.wide).month(.wide).day())
    }

    /// "Oct 3" for a "YYYY-MM-DD" key.
    public static func shortDay(_ key: String) -> String {
        guard let d = Moment.instant(key) else { return key }
        return d.formatted(.dateTime.month(.abbreviated).day())
    }

    /// How far off a moment is, for countdowns: "now", "in 1 min", "in 9 min", "in 1h 5m".
    public static func until(_ date: Date, from now: Date) -> String {
        let m = Int((date.timeIntervalSince(now) / 60).rounded(.up))
        if m <= 0 { return "now" }
        return "in \(minutes(m))"
    }

    /// "1 task", "3 tasks".
    public static func count(_ n: Int, _ singular: String, _ plural: String? = nil) -> String {
        "\(n) \(n == 1 ? singular : (plural ?? singular + "s"))"
    }

    /// The entity-name quotes of §6.5.
    public static func quoted(_ s: String) -> String { "\u{201C}\(s)\u{201D}" }
}
