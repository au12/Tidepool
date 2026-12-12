import Foundation
import Observation

/// Who is signed in, and to which Tidepool server.
@Observable @MainActor
final class AppSession {
    static let shared = AppSession()

    private(set) var serverURL: URL?
    private(set) var token: String?
    private(set) var me: Me?

    var isSignedIn: Bool { serverURL != nil && token != nil }

    var api: API {
        API(base: serverURL ?? URL(string: "http://localhost")!, token: token)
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
            self.token = token
            self.me = r.me
            UserDefaults.standard.set(server.absoluteString, forKey: "serverURL")
            Keychain.set(token, for: "token")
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

    func signOut() {
        let api = self.api
        Task { _ = try? await api.data(api.request(api.url("/api/auth/logout"), method: "POST")) }
        token = nil
        me = nil
        Keychain.set(nil, for: "token")
        UserDefaults.standard.removeObject(forKey: "me")
        Player.shared.stop(clearQueue: true)
    }

    /// Called when the server says the token is no longer valid.
    func handleUnauthorized() {
        guard token != nil else { return }
        token = nil
        Keychain.set(nil, for: "token")
    }
}
