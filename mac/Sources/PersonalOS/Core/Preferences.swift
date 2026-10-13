import Foundation

/// Every setting the Mac app keeps, in one place. Views bind with `@AppStorage(Pref.x.key)`;
/// non-view code reads through the typed accessors on `Prefs`. Defaults are registered once at
/// launch so both paths agree on them.
enum Pref: String, CaseIterable {
    // Server
    case projectPath = "server.projectPath"
    case port = "server.port"
    case startServer = "server.startIfStopped"
    case lanMode = "server.lanMode"
    /// Advanced, no UI: the app key's file when the server keeps its database elsewhere.
    case tokenFile = "server.tokenFile"

    // Island
    case islandEnabled = "island.enabled"
    case islandHoverGlance = "island.hoverGlance"
    case islandCelebrations = "island.celebrations"
    case islandSounds = "island.sounds"
    case islandHaptics = "island.haptics"
    case eventHeadsUp = "island.eventHeadsUp"
    case eventLeadMinutes = "island.eventLeadMinutes"

    // Focus
    case focusMinutes = "focus.defaultMinutes"
    case breakMinutes = "focus.breakMinutes"
    case driftGuard = "focus.driftGuard"
    case driftApps = "focus.driftApps"
    case idleMinutes = "focus.idleMinutes"
    case shortcutOnStart = "focus.shortcutOnStart"
    case shortcutOnEnd = "focus.shortcutOnEnd"

    // Rituals
    case morningBrief = "rituals.morning"
    case morningTime = "rituals.morningTime"
    case eveningWrap = "rituals.evening"
    case eveningTime = "rituals.eveningTime"

    // App
    case showInDock = "app.showInDock"
    case dockBadge = "app.dockBadge"
    case notifications = "app.notifications"
    case captureHotKey = "hotkey.capture"
    case glanceHotKey = "hotkey.glance"

    var key: String { rawValue }

    /// Apps that pull attention during focus by default: chat and games. Music stays off the list,
    /// since plenty of people focus with it.
    static let suggestedDriftApps = [
        "com.apple.MobileSMS", "com.hnc.Discord", "ru.keepcoder.Telegram", "net.whatsapp.WhatsApp",
        "com.valvesoftware.steam", "com.facebook.archon", "com.tinyspeck.slackmacgap",
    ]

    var defaultValue: Any {
        switch self {
        case .projectPath: return Prefs.bundledProjectPath
        case .port: return 3100
        case .startServer: return true
        case .lanMode: return true
        case .tokenFile: return ""
        case .islandEnabled, .islandHoverGlance, .islandCelebrations, .islandHaptics, .eventHeadsUp: return true
        case .islandSounds: return false
        case .eventLeadMinutes: return 10
        case .focusMinutes: return 25
        case .breakMinutes: return 5
        case .driftGuard: return true
        case .driftApps: return Pref.suggestedDriftApps
        case .idleMinutes: return 15
        case .shortcutOnStart, .shortcutOnEnd: return ""
        case .morningBrief, .eveningWrap: return true
        case .morningTime: return "08:30"
        case .eveningTime: return "21:00"
        case .showInDock: return true
        case .dockBadge: return false
        case .notifications: return true
        case .captureHotKey: return HotKeyPreset.optionSpace.rawValue
        case .glanceHotKey: return HotKeyPreset.optionShiftSpace.rawValue
        }
    }
}

enum Prefs {
    static let defaults = UserDefaults.standard

    /// The repository the app was built from, written into Info.plist by build.sh.
    static var bundledProjectPath: String {
        if let path = Bundle.main.object(forInfoDictionaryKey: "POSProjectPath") as? String, !path.isEmpty { return path }
        return (NSHomeDirectory() as NSString).appendingPathComponent("cursorprojects/personalagent")
    }

    static func registerDefaults() {
        var values: [String: Any] = [:]
        for pref in Pref.allCases { values[pref.key] = pref.defaultValue }
        defaults.register(defaults: values)
    }

    static func bool(_ p: Pref) -> Bool { defaults.bool(forKey: p.key) }
    static func int(_ p: Pref) -> Int { defaults.integer(forKey: p.key) }
    static func string(_ p: Pref) -> String { defaults.string(forKey: p.key) ?? (p.defaultValue as? String ?? "") }
    static func strings(_ p: Pref) -> [String] { defaults.stringArray(forKey: p.key) ?? [] }
    static func set(_ value: Any?, _ p: Pref) { defaults.set(value, forKey: p.key) }

    static var projectPath: String { (string(.projectPath) as NSString).expandingTildeInPath }
    static var port: Int { let p = int(.port); return (1...65535).contains(p) ? p : 3100 }

    /// Minutes since midnight for an "HH:MM" setting, or nil when it doesn't read as one.
    static func minutesOfDay(_ p: Pref) -> Int? {
        let parts = string(p).split(separator: ":").compactMap { Int($0) }
        guard parts.count == 2, (0..<24).contains(parts[0]), (0..<60).contains(parts[1]) else { return nil }
        return parts[0] * 60 + parts[1]
    }

    // MARK: Once-a-day markers

    /// Whether `marker` already fired for `day` ("YYYY-MM-DD"); marking it is part of asking, so a
    /// celebration or ritual never repeats after a relaunch.
    static func firstTime(_ marker: String, day: String) -> Bool {
        let key = "once.\(marker)"
        if defaults.string(forKey: key) == day { return false }
        defaults.set(day, forKey: key)
        return true
    }
}
