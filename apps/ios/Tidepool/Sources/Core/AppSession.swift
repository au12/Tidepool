import Foundation
import Observation

/// Who is signed in, and to which Tidepool server.
@Observable @MainActor
final class AppSession {
    static let shared = AppSession()

    private(set) var serverURL: URL?
    private(set) var token: String?
    private(set) var me: Me?
    /// The address in use right now: the home (LAN) address when it answers, else the one typed at sign-in
    /// or the away address. See `chooseAddress()`.
    private(set) var activeURL: URL?

    var isSignedIn: Bool { serverURL != nil && token != nil }
    var usingHomeAddress: Bool { activeURL != nil && activeURL != serverURL && activeURL == me?.addresses?.home.flatMap(AppSession.normalize) }

    var api: API {
        API(base: activeURL ?? serverURL ?? URL(string: "http://localhost")!, token: token)
    }

    @ObservationIgnored private var choosing = false

    /// Fetches the signed-in person again (addresses and preferences can change on the server).
    func refreshMe() async {
        guard isSignedIn else { return }
        do {
            let m = try await api.send(Me.self, "/api/me")
            me = m
            if let d = try? JSONEncoder().encode(m) { UserDefaults.standard.set(d, forKey: "me") }
        } catch APIError.unauthorized {
            handleUnauthorized()
        } catch {}
    }

    /// Home and away: use the home address when it answers (and we're not on cellular), so music
    /// streams straight over the home network; otherwise the typed or away address.
    func chooseAddress() async {
        guard let server = serverURL, !choosing else { return }
        choosing = true
        defer { choosing = false }
        var candidates: [URL] = []
        if let home = me?.addresses?.home.flatMap(AppSession.normalize), !NetworkMonitor.shared.isExpensive { candidates.append(home) }
        candidates.append(server)
        if let away = me?.addresses?.away.flatMap(AppSession.normalize), away != server { candidates.append(away) }
        for c in candidates {
            if await AppSession.answers(c) {
                if activeURL != c { activeURL = c; SongStreams.shared.networkChanged() }
                return
            }
        }
        if activeURL != server { activeURL = server; SongStreams.shared.networkChanged() }
    }

    nonisolated private static func answers(_ base: URL) async -> Bool {
        var root = base.absoluteString
        while root.hasSuffix("/") { root.removeLast() }
        guard let url = URL(string: root + "/healthz") else { return false }
        var r = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 2.5)
        r.setValue(API.userAgent, forHTTPHeaderField: "User-Agent")
        guard let (_, resp) = try? await probeSession.data(for: r), let http = resp as? HTTPURLResponse else { return false }
        return http.statusCode == 200
    }

    nonisolated private static let probeSession: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 2.5
        c.timeoutIntervalForResource = 4
        c.waitsForConnectivity = false
        return URLSession(configuration: c)
    }()

    /// Saves server-side preferences (autoplay, theme, Discover...). Only the fields set in `patch` change.
    func setPref(_ patch: Me.Prefs) async {
        if var m = me {
            var prefs = m.prefs ?? Me.Prefs()
            if let v = patch.autoplay { prefs.autoplay = v }
            if let v = patch.shuffleStyle { prefs.shuffleStyle = v }
            if let v = patch.shareListening { prefs.shareListening = v }
            if let v = patch.theme { prefs.theme = v }
            if let v = patch.skipIntro { prefs.skipIntro = v }
            if let v = patch.downloadOnLove { prefs.downloadOnLove = v }
            if let v = patch.carPlaylistId { prefs.carPlaylistId = v }
            m.prefs = prefs
            me = m
            if let d = try? JSONEncoder().encode(m) { UserDefaults.standard.set(d, forKey: "me") }
        }
        do { try await api.call("/api/me/prefs", method: "PATCH", body: patch) } catch {
            Toast.show(error.localizedDescription)
        }
    }

    /// Sets or clears the car playlist (clearing needs an explicit null, which `setPref` can't send).
    func setCarPlaylist(_ id: String?) async {
        struct Body: Encodable {
            var id: String?
            enum K: String, CodingKey { case carPlaylistId }
            func encode(to e: Encoder) throws { var c = e.container(keyedBy: K.self); try c.encode(id, forKey: .carPlaylistId) }
        }
        if var m = me {
            var prefs = m.prefs ?? Me.Prefs()
            prefs.carPlaylistId = id
            m.prefs = prefs
            me = m
            if let d = try? JSONEncoder().encode(m) { UserDefaults.standard.set(d, forKey: "me") }
        }
        do { try await api.call("/api/me/prefs", method: "PATCH", body: Body(id: id)) } catch {
            Toast.show(error.localizedDescription)
        }
    }

    private init() {
        if let s = UserDefaults.standard.string(forKey: "serverURL") { serverURL = URL(string: s) }
        token = Keychain.get("token")
        if let data = UserDefaults.standard.data(forKey: "me") { me = try? JSONDecoder().decode(Me.self, from: data) }
    }

    var lastServer: String { UserDefaults.standard.string(forKey: "serverURL") ?? "" }

    static func normalize(_ input: String) -> URL? {
        var s = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return nil }
        if !s.lowercased().hasPrefix("http://") && !s.lowercased().hasPrefix("https://") { s = "https://" + s }
        while s.hasSuffix("/") { s.removeLast() }
        guard let u = URL(string: s), u.host != nil else { return nil }
        return u
    }

    enum Step { case done, needsCode(String) }

    func login(server: URL, username: String, password: String) async throws -> Step {
        let api = API(base: server, token: nil)
        struct Body: Encodable { var username: String; var password: String }
        let r = try await api.send(LoginResponse.self, "/api/auth/login", method: "POST", body: Body(username: username, password: password))
        return try finish(r, server: server)
    }

    func submitCode(server: URL, mfaToken: String, code: String) async throws {
        let api = API(base: server, token: nil)
        struct Body: Encodable { var token: String; var code: String }
        let r = try await api.send(LoginResponse.self, "/api/auth/mfa", method: "POST", body: Body(token: mfaToken, code: code))
        _ = try finish(r, server: server)
    }

    private func finish(_ r: LoginResponse, server: URL) throws -> Step {
        switch r.status {
        case "ok":
            guard let token = r.token else { throw APIError.server("This Tidepool server is too old for the app. Update it and try again.") }
            self.serverURL = server
            self.activeURL = server
            self.token = token
            self.me = r.me
            UserDefaults.standard.set(server.absoluteString, forKey: "serverURL")
            Keychain.set(token, for: "token")
            SongStreams.shared.networkChanged()
            if let me = r.me, let d = try? JSONEncoder().encode(me) { UserDefaults.standard.set(d, forKey: "me") }
            return .done
        case "mfa":
            return .needsCode(r.mfaToken ?? "")
        case "enroll":
            throw APIError.server("Admins need to set up two-step sign-in in the Tidepool web app first, from home. Then sign in here.")
        default:
            throw APIError.server("Unexpected sign-in response.")
        }
    }

    #if DEBUG
    /// Screenshots in CI (`App/ScreenshotMode.swift`): signs in with a token made beforehand.
    func debugSignIn(server: URL, token: String) {
        serverURL = server
        activeURL = server
        self.token = token
        UserDefaults.standard.set(server.absoluteString, forKey: "serverURL")
        Keychain.set(token, for: "token")
        SongStreams.shared.networkChanged()
    }
    #endif

    func signOut() {
        let api = self.api
        Task { _ = try? await api.data(api.request(api.url("/api/auth/logout"), method: "POST")) }
        token = nil
        me = nil
        Keychain.set(nil, for: "token")
        UserDefaults.standard.removeObject(forKey: "me")
        Player.shared.stop(clearQueue: true)
        SongPlaylists.shared.clear()
        SongStreams.shared.cache.clear()
    }

    /// Called when the server says the token is no longer valid.
    func handleUnauthorized() {
        guard token != nil else { return }
        token = nil
        SongPlaylists.shared.clear()
        Keychain.set(nil, for: "token")
    }
}
