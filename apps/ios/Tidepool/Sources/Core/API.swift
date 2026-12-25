import Foundation

enum APIError: LocalizedError, Equatable {
    case unauthorized(String)
    case server(String)
    case offline
    case decoding(String)

    var errorDescription: String? {
        switch self {
        case .unauthorized(let m), .server(let m): return m
        case .offline: return "You're offline. Downloaded music still plays."
        case .decoding: return "The server sent something unexpected."
        }
    }
}

/// Talks to the Tidepool server: its own API and the Subsonic passthrough at /api/subsonic.
struct API: Sendable {
    let base: URL
    let token: String?

    static let userAgent: String = {
        let v = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
        #if os(macOS)
        return "Tidepool/\(v) (Macintosh; Mac OS X)"
        #else
        return "Tidepool/\(v) (iPhone; iOS)"
        #endif
    }()

    static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 25
        c.waitsForConnectivity = false
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: c)
    }()

    var headers: [String: String] {
        var h = ["X-Tidepool-Client": "native", "User-Agent": API.userAgent]
        if let token { h["Authorization"] = "Bearer \(token)" }
        return h
    }

    func url(_ path: String, _ query: [String: String] = [:]) -> URL {
        var root = base.absoluteString
        while root.hasSuffix("/") { root.removeLast() }
        var c = URLComponents(string: root + path)!
        if !query.isEmpty {
            c.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        return c.url!
    }

    /// Resolves a server-relative path (like a signed preview link) against the server.
    func absolute(_ pathOrURL: String) -> URL? {
        if pathOrURL.hasPrefix("http://") || pathOrURL.hasPrefix("https://") { return URL(string: pathOrURL) }
        var root = base.absoluteString
        while root.hasSuffix("/") { root.removeLast() }
        return URL(string: root + pathOrURL)
    }

    func request(_ url: URL, method: String = "GET", body: Data? = nil) -> URLRequest {
        var r = URLRequest(url: url)
        r.httpMethod = method
        for (k, v) in headers { r.setValue(v, forHTTPHeaderField: k) }
        if let body {
            r.httpBody = body
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        r.setValue("application/json", forHTTPHeaderField: "Accept")
        return r
    }

    private struct ErrorBody: Decodable { var error: String?; var message: String? }

    func data(_ req: URLRequest) async throws -> Data {
        let data: Data
        let resp: URLResponse
        do {
            (data, resp) = try await API.session.data(for: req)
        } catch let e as URLError {
            switch e.code {
            case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .cannotFindHost, .cannotConnectToHost, .timedOut, .internationalRoamingOff:
                Diagnostics.shared.note("request", "\(req.httpMethod ?? "GET") \(req.url?.path ?? "") couldn't reach the server", ["error": "\(e.code.rawValue) \(e.localizedDescription)", "host": req.url?.host ?? ""])
                throw APIError.offline
            case .cancelled:
                throw CancellationError()
            default:
                Diagnostics.shared.note("request", "\(req.httpMethod ?? "GET") \(req.url?.path ?? "") failed", ["error": "\(e.code.rawValue) \(e.localizedDescription)"])
                throw APIError.server(e.localizedDescription)
            }
        }
        guard let http = resp as? HTTPURLResponse else { throw APIError.server("No response from the server.") }
        if (200..<300).contains(http.statusCode) {
            if SongPlaylists.isChange(method: req.httpMethod ?? "GET", path: req.url?.path ?? "") {
                Task { @MainActor in SongPlaylists.shared.changed() }
            }
            return data
        }
        let msg = (try? JSONDecoder().decode(ErrorBody.self, from: data))?.message
        if http.statusCode >= 500 || http.statusCode == 429 {
            Diagnostics.shared.note("request", "\(req.httpMethod ?? "GET") \(req.url?.path ?? "") → \(http.statusCode)", ["message": msg ?? ""])
        }
        if http.statusCode == 401 { throw APIError.unauthorized(msg ?? "Please sign in again.") }
        throw APIError.server(msg ?? "The server returned an error (\(http.statusCode)).")
    }

    func send<T: Decodable>(_ type: T.Type, _ path: String, query: [String: String] = [:], method: String = "GET", body: (any Encodable)? = nil) async throws -> T {
        let payload = try body.map { try JSONEncoder().encode($0) }
        let d = try await data(request(url(path, query), method: method, body: payload))
        do {
            return try JSONDecoder().decode(T.self, from: d)
        } catch {
            throw APIError.decoding(String(describing: error))
        }
    }

    // MARK: Subsonic

    func subsonicURL(_ method: String, _ params: [String: String] = [:]) -> URL {
        url("/api/subsonic/\(method)", params)
    }

    /// For Subsonic calls that repeat a key (songId=1&songId=2).
    func subsonicURL(_ method: String, items: [URLQueryItem]) -> URL {
        var root = base.absoluteString
        while root.hasSuffix("/") { root.removeLast() }
        var c = URLComponents(string: root + "/api/subsonic/\(method)")!
        c.queryItems = items
        return c.url!
    }

    func subsonic<T: Decodable>(_ type: T.Type, _ method: String, items: [URLQueryItem]) async throws -> T {
        try API.decodeSubsonic(T.self, from: try await data(request(subsonicURL(method, items: items))))
    }

    /// A Tidepool call whose answer doesn't matter.
    func call(_ path: String, method: String = "POST", body: (any Encodable)? = nil) async throws {
        let payload = try body.map { try JSONEncoder().encode($0) }
        _ = try await data(request(url(path), method: method, body: payload))
    }

    func subsonicData(_ method: String, _ params: [String: String] = [:]) async throws -> Data {
        try await data(request(subsonicURL(method, params)))
    }

    static func decodeSubsonic<T: Decodable>(_ type: T.Type, from data: Data) throws -> T {
        do {
            let env = try JSONDecoder().decode(SubsonicEnvelope<T>.self, from: data)
            if env.status != "ok" { throw APIError.server(env.error?.message ?? "Navidrome returned an error.") }
            guard let body = env.body else { throw APIError.decoding("empty") }
            return body
        } catch let e as APIError {
            throw e
        } catch {
            throw APIError.decoding(String(describing: error))
        }
    }

    func subsonic<T: Decodable>(_ type: T.Type, _ method: String, _ params: [String: String] = [:]) async throws -> T {
        try API.decodeSubsonic(T.self, from: try await subsonicData(method, params))
    }

    func coverArtURL(_ id: String, size: Int) -> URL {
        subsonicURL("getCoverArt", ["id": id, "size": String(size)])
    }

    func tidepoolImageURL(_ ref: String, size: Int) -> URL {
        let allowed = CharacterSet.urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))
        let enc = ref.addingPercentEncoding(withAllowedCharacters: allowed) ?? ref
        return url("/img/\(enc)/\(size)")
    }
}

struct SubsonicError: Decodable { var code: Int?; var message: String? }

struct SubsonicEnvelope<T: Decodable>: Decodable {
    var status: String
    var error: SubsonicError?
    var body: T?

    private enum Outer: String, CodingKey { case response = "subsonic-response" }
    private enum Inner: String, CodingKey { case status, error }

    init(from decoder: Decoder) throws {
        let outer = try decoder.container(keyedBy: Outer.self)
        let inner = try outer.nestedContainer(keyedBy: Inner.self, forKey: .response)
        status = try inner.decode(String.self, forKey: .status)
        error = try inner.decodeIfPresent(SubsonicError.self, forKey: .error)
        body = status == "ok" ? try T(from: try outer.superDecoder(forKey: .response)) : nil
    }
}
