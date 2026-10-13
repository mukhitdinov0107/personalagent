import Foundation

/// Why a request failed, in the words the app shows (docs/DESIGN.md §6.7: what happened and how to
/// fix it).
enum APIError: LocalizedError, Equatable {
    /// Nothing answered on the port.
    case offline
    /// The server answered 401: LAN mode is on and this app's token is missing or stale.
    case locked
    /// The route doesn't exist: the server predates the Mac app's endpoints.
    case outdated
    case server(status: Int, message: String?)
    case decoding(String)

    var errorDescription: String? {
        switch self {
        case .offline: return "The server isn't responding. Start it here, or start it in Terminal."
        case .locked: return "The server asked for the passcode. Rebuild and restart it so it accepts this Mac's app key."
        case .outdated: return "The server is older than this app. Rebuild and restart it from Settings › Server."
        case .server(_, let message): return message ?? "The server hit an error. Try again."
        case .decoding: return "The server sent something this app can't read. Rebuild and restart it from Settings › Server."
        }
    }
}

/// A thin JSON client for the local server. Requests carry the app token (lib/app-token on the
/// server) as a bearer header and no Origin, which the request guard accepts from this computer for
/// JSON bodies (src/lib/guard.ts).
struct APIClient {
    var baseURL: URL
    var token: String?

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 10
        config.timeoutIntervalForResource = 30
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.httpShouldSetCookies = false
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }()

    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        return d
    }()

    func get<T: Decodable>(_ path: String, as type: T.Type = T.self) async throws -> T {
        try await send(path, method: "GET", body: nil)
    }

    func post<T: Decodable>(_ path: String, _ body: [String: JSON], as type: T.Type = T.self) async throws -> T {
        try await send(path, method: "POST", body: body)
    }

    /// A POST whose answer the caller doesn't read.
    func post(_ path: String, _ body: [String: JSON]) async throws {
        let _: Discard = try await send(path, method: "POST", body: body)
    }

    func delete(_ path: String) async throws {
        let _: Discard = try await send(path, method: "DELETE", body: nil)
    }

    private struct Discard: Decodable {
        init(from decoder: Decoder) throws {}
    }

    private func send<T: Decodable>(_ path: String, method: String, body: [String: JSON]?) async throws -> T {
        guard let url = URL(string: path, relativeTo: baseURL) else { throw APIError.server(status: 0, message: nil) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await Self.session.data(for: request)
        } catch {
            throw APIError.offline
        }
        guard let http = response as? HTTPURLResponse else { throw APIError.offline }
        switch http.statusCode {
        case 200..<300: break
        case 401: throw APIError.locked
        case 404 where !path.contains("/api/data/"): throw APIError.outdated
        default:
            let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw APIError.server(status: http.statusCode, message: message)
        }
        if T.self == Discard.self { return try Self.decoder.decode(T.self, from: Data("{}".utf8)) }
        // `null` is a valid answer (no running session); an Optional T decodes it.
        do {
            return try Self.decoder.decode(T.self, from: data.isEmpty ? Data("null".utf8) : data)
        } catch {
            throw APIError.decoding(String(describing: error))
        }
    }
}
