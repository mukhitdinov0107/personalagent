import Foundation

/// What a widget's buttons ask the app to do, as personalos:// links. Links that change data carry
/// the app's widget key (`k`), which only the app and its widgets know: any web page can open a
/// personalos:// link, so without the key the app ignores a change and only opens itself.
public enum WidgetLink: Equatable, Sendable {
    case open(String)
    case startTask(id: Int, minutes: Int)
    case completeFocus
    case stopFocus
    case completeTask(id: Int)
    case habit(id: Int, done: Bool)
    case capture
    case momentum

    /// Whether following it changes data (and so must carry the key).
    public var changesData: Bool {
        switch self {
        case .open, .capture, .momentum: return false
        default: return true
        }
    }

    public func url(key: String) -> URL {
        var c = URLComponents()
        c.scheme = "personalos"
        var items: [URLQueryItem] = []
        switch self {
        case .open(let path):
            c.host = "open"
            let parts = path.split(separator: "?", maxSplits: 1).map(String.init)
            c.path = parts.first.map { $0.hasPrefix("/") ? $0 : "/" + $0 } ?? "/"
            if parts.count > 1 { c.percentEncodedQuery = parts[1] }
        case .capture:
            c.host = "capture"
        case .momentum:
            c.host = "momentum"
        case let .startTask(id, minutes):
            c.host = "do"
            c.path = "/start"
            items = [URLQueryItem(name: "task", value: "\(id)"), URLQueryItem(name: "minutes", value: "\(minutes)")]
        case .completeFocus:
            c.host = "do"
            c.path = "/complete-focus"
        case .stopFocus:
            c.host = "do"
            c.path = "/stop-focus"
        case .completeTask(let id):
            c.host = "do"
            c.path = "/done"
            items = [URLQueryItem(name: "task", value: "\(id)")]
        case let .habit(id, done):
            c.host = "do"
            c.path = "/habit"
            items = [URLQueryItem(name: "id", value: "\(id)"), URLQueryItem(name: "done", value: done ? "1" : "0")]
        }
        if changesData { items.append(URLQueryItem(name: "k", value: key)) }
        if !items.isEmpty { c.queryItems = items }
        return c.url!
    }

    /// Reads a personalos://do/… link. The key is checked by `isSigned`, not here.
    public init?(doURL url: URL) {
        guard url.scheme == "personalos", url.host == "do" else { return nil }
        let q = Dictionary(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.compactMap { item in
            item.value.map { (item.name, $0) }
        } ?? [], uniquingKeysWith: { first, _ in first })
        let int = { (name: String) in q[name].flatMap(Int.init) }
        switch url.path {
        case "/start":
            guard let id = int("task"), let minutes = int("minutes"), (5...480).contains(minutes) else { return nil }
            self = .startTask(id: id, minutes: minutes)
        case "/complete-focus": self = .completeFocus
        case "/stop-focus": self = .stopFocus
        case "/done":
            guard let id = int("task") else { return nil }
            self = .completeTask(id: id)
        case "/habit":
            guard let id = int("id") else { return nil }
            self = .habit(id: id, done: q["done"] == "1")
        default: return nil
        }
    }

    /// Whether `url` carries `key`, compared in constant time.
    public static func isSigned(_ url: URL, key: String) -> Bool {
        guard !key.isEmpty,
              let given = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "k" })?.value
        else { return false }
        let a = Array(given.utf8), b = Array(key.utf8)
        guard a.count == b.count else { return false }
        var diff: UInt8 = 0
        for i in 0..<a.count { diff |= a[i] ^ b[i] }
        return diff == 0
    }
}
