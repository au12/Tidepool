import Foundation
import Observation

/// A playlist you can see and the songs in it.
struct SongPlaylist: Decodable, Identifiable, Hashable, Sendable {
    enum Kind: String, Decodable, Sendable { case own, family, smart, shared }
    var id: String
    var name: String
    var kind: Kind
    /// Whose it is, for ones other people share.
    var owner: String?
    var coverArt: String?
    var songCount: Int
    /// Whether you can take songs out of it.
    var removable: Bool
    var songIds: Set<String>

    /// "Family playlist · 12 songs".
    var about: String {
        let count = songCount == 1 ? "1 song" : "\(songCount) songs"
        switch kind {
        case .own: return count
        case .family: return "Family playlist · \(count)"
        case .smart: return "Smart playlist · \(count)"
        case .shared: return "By \(owner ?? "someone else") · \(count)"
        }
    }
}

/// Which playlists each song is on, kept in memory so a song's menu knows straight away whether to
/// offer Remove from Playlist. Loaded again after every playlist change this app makes, when a menu
/// or list opens on old answers, and when the app comes to the front.
@Observable @MainActor
final class SongPlaylists {
    static let shared = SongPlaylists()

    private(set) var lists: [SongPlaylist]?
    /// Goes up after each playlist change, so an open playlist page loads again.
    private(set) var changes = 0
    @ObservationIgnored private var loadedAt = Date.distantPast
    @ObservationIgnored private var latest = 0

    private struct Removal: Encodable { var songIds: [String]; var playlistIds: [String] }
    private struct Removed: Decodable {
        struct Item: Decodable { var id: String; var name: String }
        var removed: [Item]
        var failed: [Item]
    }

    /// The playlists with any of these songs on them.
    func containing(_ songIDs: [String], removable: Bool = false) -> [SongPlaylist] {
        SongPlaylists.containing(songIDs, in: lists ?? [], removable: removable)
    }

    nonisolated static func containing(_ songIDs: [String], in lists: [SongPlaylist], removable: Bool) -> [SongPlaylist] {
        lists.filter { p in (p.removable || !removable) && songIDs.contains { p.songIds.contains($0) } }
    }

    /// Whether this playlist is one you can take songs out of (family playlists too, which aren't your own).
    func canRemove(from p: Playlist) -> Bool {
        p.editable(by: AppSession.shared.me?.username) || lists?.first { $0.id == p.id }?.removable == true
    }

    func refresh() async throws {
        guard AppSession.shared.isSignedIn else { return }
        latest += 1
        let mine = latest
        let all = try await AppSession.shared.api.send([SongPlaylist].self, "/api/playlists/songs")
        // A newer load is on its way (a change was made meanwhile): this answer may be from before it.
        guard mine == latest else { return }
        lists = all
        loadedAt = Date()
    }

    func refreshIfStale(after seconds: TimeInterval = 300) {
        guard Date().timeIntervalSince(loadedAt) > seconds, !NetworkMonitor.shared.offline else { return }
        loadedAt = Date()
        Task { do { try await refresh() } catch { loadedAt = .distantPast } }
    }

    /// Signed out: the next person has other playlists.
    func clear() {
        latest += 1
        lists = nil
        loadedAt = .distantPast
    }

    /// A playlist was made, changed or deleted (called by `API` after such a request).
    func changed() {
        changes += 1
        Task { try? await refresh() }
    }

    /// Whether a request changes a playlist.
    nonisolated static func isChange(method: String, path: String) -> Bool {
        if ["createPlaylist", "updatePlaylist", "deletePlaylist"].contains(where: { path.hasSuffix("/api/subsonic/\($0)") }) { return true }
        return method != "GET" && (path.contains("/api/household/playlists") || path.contains("/api/playlists/"))
    }

    /// Takes songs out of playlists (yours or the family's). Returns a sentence for a toast.
    func remove(_ songIDs: [String], from playlists: [(id: String, name: String)]) async -> String {
        do {
            let body = Removal(songIds: songIDs, playlistIds: playlists.map(\.id))
            let r = try await AppSession.shared.api.send(Removed.self, "/api/playlists/remove-songs", method: "POST", body: body)
            if !r.failed.isEmpty {
                let names = playlists.filter { p in r.failed.contains { $0.id == p.id } }.map(\.name)
                return "Couldn't remove from \(ListFormatter.localizedString(byJoining: names))."
            }
            return playlists.count == 1 ? "Removed from \(playlists[0].name)" : "Removed from \(playlists.count) playlists"
        } catch {
            return error.localizedDescription
        }
    }

    /// Takes the songs at these rows of an open playlist out of it. `shown` is what the page lists
    /// (offline it can be fewer than the playlist has). Returns a sentence for a toast.
    func remove(rows: [Int], of shown: [Song], from p: Playlist) async -> String {
        let all = (p.entry ?? []).map(\.id)
        let places = SongPlaylists.places(of: rows, shown: shown.map(\.id), all: all)
        let ids = Set(places.map { all[$0] })
        guard !ids.isEmpty else { return "Couldn't remove from \(p.name)." }
        // Another copy of the song stays: say exactly which one goes.
        if p.editable(by: AppSession.shared.me?.username), all.enumerated().contains(where: { !places.contains($0.offset) && ids.contains($0.element) }) {
            let items = [URLQueryItem(name: "playlistId", value: p.id)] + places.sorted().map { URLQueryItem(name: "songIndexToRemove", value: String($0)) }
            do {
                _ = try await AppSession.shared.api.subsonic(EmptyBody.self, "updatePlaylist", items: items)
                return "Removed from \(p.name)"
            } catch {
                return error.localizedDescription
            }
        }
        return await remove(Array(ids), from: [(p.id, p.name)])
    }

    /// Positions in the whole playlist of the rows picked in a (perhaps shorter) list of its songs:
    /// the second copy shown is the second copy there.
    nonisolated static func places(of rows: [Int], shown: [String], all: [String]) -> Set<Int> {
        var out = Set<Int>()
        for row in rows where shown.indices.contains(row) {
            let id = shown[row]
            let nth = shown[..<row].filter { $0 == id }.count
            let copies = all.indices.filter { all[$0] == id }
            if copies.indices.contains(nth) { out.insert(copies[nth]) }
        }
        return out
    }
}
