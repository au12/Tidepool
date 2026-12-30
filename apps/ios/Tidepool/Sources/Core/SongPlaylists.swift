import Foundation
import Observation

func trace(_ s: String) {
    let line = "\(Date().timeIntervalSince1970) app: \(s)\n"
    let url = URL(fileURLWithPath: "/tmp/uishots/trace.txt")
    if let h = try? FileHandle(forWritingTo: url) { h.seekToEndOfFile(); h.write(Data(line.utf8)); try? h.close() }
}

/// A playlist you can see and the songs in it.
struct SongPlaylist: Codable, Identifiable, Hashable, Sendable {
    enum Kind: String, Codable, Sendable { case own, family, smart, shared }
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
    /// When it last changed, for putting the ones in use first.
    var changed: String?
    /// Another copy of a song (from a best-of, a single) to the copy that's on the playlist.
    var copies: [String: String]?

    /// The song to open this playlist at, if it's on it.
    func place(of songID: String?) -> String? {
        guard let songID, songIds.contains(songID) else { return nil }
        return copies?[songID] ?? songID
    }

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

    /// Probe: change what the open menu shows, this long after it appeared.
    @ObservationIgnored var step = 0
    func probe(_ id: String) {
        guard let how = ProcessInfo.processInfo.environment["TP_PROBE"] else { return }
        let delays = [0, 40, 100, 200, 350, 600, 1000]
        let ms = delays[step % delays.count]
        step += 1
        Task {
            if ms > 0 { try? await Task.sleep(for: .milliseconds(ms)) }
            guard var l = lists, !l.isEmpty else { trace("no lists"); return }
            if how == "change" {
                if l[0].songIds.contains(id) { l[0].songIds.remove(id) } else { l[0].songIds.insert(id) }
            }
            if how != "none" { lists = l }
            trace("probe \(how) after \(ms) ms")
        }
    }

    /// The playlists with any of these songs on them.
    func containing(_ songIDs: [String], removable: Bool = false) -> [SongPlaylist] {
        SongPlaylists.containing(songIDs, in: lists ?? [], removable: removable)
    }

    nonisolated static func containing(_ songIDs: [String], in lists: [SongPlaylist], removable: Bool) -> [SongPlaylist] {
        lists.filter { p in (p.removable || !removable) && songIDs.contains { p.songIds.contains($0) } }
    }

    /// Where a song already is, for its menu: the playlist's name, or how many.
    func hint(for songID: String) -> String? {
        guard lists != nil else { return nil }
        let on = containing([songID])
        return on.isEmpty ? "Not on any yet" : on.count == 1 ? on[0].name : "\(on.count) playlists"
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
        trace("lists set")
        lists = all
        loadedAt = Date()
        keep(all)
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
        try? FileManager.default.removeItem(at: file)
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

    // MARK: Changing them

    private struct ChangeBody: Encodable { var songIds: [String]; var add: [String]; var remove: [String] }
    private struct UndoBody: Encodable { var undo: String }
    private struct RemoveBody: Encodable {
        struct Item: Encodable { var index: Int; var songId: String }
        var items: [Item]
    }
    private struct NewFamilyPlaylist: Encodable { var name: String; var songIds: [String] }
    private struct Made: Decodable { var id: String }

    /// Puts songs on some playlists and takes them off others.
    func change(_ songIDs: [String], add: [String], remove: [String]) async throws -> PlaylistChange {
        try await AppSession.shared.api.send(PlaylistChange.self, "/api/playlists/change", method: "POST", body: ChangeBody(songIds: songIDs, add: add, remove: remove)).orThrow()
    }

    /// Puts removed songs back where they were (for half an hour after).
    @discardableResult
    func undo(_ token: String) async throws -> PlaylistChange {
        try await AppSession.shared.api.send(PlaylistChange.self, "/api/playlists/undo", method: "POST", body: UndoBody(undo: token)).orThrow()
    }

    /// Takes songs out of an open playlist by their place in it, so another copy of a song stays.
    /// Says so, with an Undo. False if it failed.
    func removeAt(_ playlistID: String, name: String, items: [(index: Int, songID: String)]) async -> Bool {
        do {
            let id = playlistID.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? playlistID
            let body = RemoveBody(items: items.map { RemoveBody.Item(index: $0.index, songId: $0.songID) })
            let r = try await AppSession.shared.api.send(PlaylistChange.self, "/api/playlists/\(id)/remove", method: "POST", body: body).orThrow()
            let n = r.removed.first?.count ?? 0
            let text: String = n > 1 ? "Removed \(n) songs from \(name)" : "Removed from \(name)"
            if let token = r.undo {
                Toast.show(text, action: "Undo") {
                    Task {
                        do { try await self.undo(token) } catch { Toast.show(SongPlaylists.explain(error)) }
                    }
                }
            } else {
                Toast.show(text)
            }
            return true
        } catch {
            Toast.show(SongPlaylists.explain(error))
            return false
        }
    }

    /// Makes a playlist (yours, or the family's) with these songs on it.
    func make(_ name: String, family: Bool, songs: [Song]) async throws {
        if family {
            let body = NewFamilyPlaylist(name: name, songIds: songs.filter { !$0.isPreview && !$0.isRadio }.map(\.id))
            _ = try await AppSession.shared.api.send(Made.self, "/api/household/playlists", method: "POST", body: body)
        } else {
            try await Library.createPlaylist(name: name, songs: songs)
        }
        try? await refresh()
    }

    /// What to tell the person. An app newer than the server is the one thing they can put right themselves.
    nonisolated static func explain(_ error: Error) -> String {
        if let e = error as? APIError, e == .server("Not found.") { return "Your Tidepool server needs an update for this." }
        return error.localizedDescription
    }

    // MARK: Kept for the next launch

    private var file: URL { AppPaths.support.appendingPathComponent("song-playlists.json") }

    private func keep(_ all: [SongPlaylist]) {
        let file = file
        Task.detached(priority: .utility) { try? JSONEncoder().encode(all).write(to: file, options: .atomic) }
    }

    /// What the last run knew, so a song's menu has the answer at launch and with no signal.
    func restore() async {
        guard lists == nil, AppSession.shared.isSignedIn else { return }
        let file = file
        let kept = await Task.detached { (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode([SongPlaylist].self, from: $0) } }.value
        trace("restored \(kept?.count ?? -1)")
        if lists == nil { lists = kept }
    }
}

/// What a change to playlists did. `undo` puts removed songs back where they were.
struct PlaylistChange: Decodable, Sendable {
    struct Item: Decodable, Sendable { var id: String; var name: String; var count: Int?; var message: String? }
    var added: [Item] = []
    var removed: [Item] = []
    var failed: [Item] = []
    var undo: String?

    func orThrow() throws -> PlaylistChange {
        if let f = failed.first { throw APIError.server(f.message ?? "Something went wrong.") }
        return self
    }
}

/// The checks in the Playlists sheet. A tap shows at once and the server follows, one tap after
/// another for each playlist; checking again what was just unchecked puts the songs back where they were.
@Observable @MainActor
final class PlaylistEditor {
    enum Held { case all, some, none }
    typealias Change = (_ songs: [String], _ add: [String], _ remove: [String]) async throws -> PlaylistChange
    typealias Undo = (String) async throws -> PlaylistChange

    let songs: [String]
    /// What each tapped playlist should be.
    private(set) var wanted: [String: Bool] = [:]
    private(set) var problems: [String: String] = [:]
    /// Counts the playlists made in the sheet.
    var made = 0

    private final class Job {
        var want: Bool
        var done: Bool
        var undo: String?
        var running = false
        init(want: Bool) { self.want = want; done = !want }
    }
    @ObservationIgnored private var jobs: [String: Job] = [:]
    @ObservationIgnored private let change: Change
    @ObservationIgnored private let undo: Undo

    // Rows keep their place while you tap, so nothing jumps away from under a finger.
    @ObservationIgnored private var on = Set<String>()
    @ObservationIgnored private var recent: [String: Int] = [:]

    init(songs: [String], change: Change? = nil, undo: Undo? = nil) {
        var seen = Set<String>()
        self.songs = songs.filter { seen.insert($0).inserted }
        self.change = change ?? { try await SongPlaylists.shared.change($0, add: $1, remove: $2) }
        self.undo = undo ?? { try await SongPlaylists.shared.undo($0) }
    }

    func count(_ p: SongPlaylist) -> Int { songs.filter { p.songIds.contains($0) }.count }

    func held(_ p: SongPlaylist) -> Held {
        if let w = wanted[p.id] { return w ? .all : .none }
        let n = count(p)
        return n == 0 ? .none : n == songs.count ? .all : .some
    }

    /// Said instead of the "On these playlists" group when the sheet opened with none. Always one line,
    /// so the rows under it don't move when a playlist gets checked.
    func noneYet(_ lists: [SongPlaylist]) -> String {
        let n = lists.filter { held($0) != .none }.count
        if n > 0 { return n == 1 ? "Now on 1 playlist." : "Now on \(n) playlists." }
        return songs.count == 1 ? "Not on any playlist yet." : "None of these are on a playlist yet."
    }

    /// The line under a playlist's name.
    func note(_ p: SongPlaylist) -> String {
        if held(p) == .some { return "\(count(p)) of these \(songs.count) songs · \(p.about)" }
        if let w = wanted[p.id] { return w ? "Added" : "Removed" }
        return p.about
    }

    /// The song to open a playlist at.
    func place(in p: SongPlaylist) -> String? { p.place(of: songs.first { p.songIds.contains($0) }) }

    /// The playlists the songs were on when the sheet opened, and the ones they could go on, the ones used last first.
    func groups(_ lists: [SongPlaylist], find: String) -> (on: [SongPlaylist], others: [SongPlaylist], anyOn: Bool) {
        if wanted.isEmpty && problems.isEmpty && made == 0 {
            on = Set(lists.filter { count($0) > 0 }.map(\.id))
            let sorted = lists.sorted { a, b in
                let x = a.changed ?? "", y = b.changed ?? ""
                return x == y ? a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending : x > y
            }
            recent = Dictionary(uniqueKeysWithValues: sorted.enumerated().map { ($0.element.id, $0.offset) })
        }
        let text = find.trimmingCharacters(in: .whitespaces)
        let shown = text.isEmpty ? lists : lists.filter { $0.name.localizedCaseInsensitiveContains(text) }
        let others = shown.filter { !on.contains($0.id) && $0.removable }.sorted { (recent[$0.id] ?? -1) < (recent[$1.id] ?? -1) }
        return (shown.filter { on.contains($0.id) }, others, !on.isEmpty)
    }

    func toggle(_ p: SongPlaylist) { set(p.id, held(p) != .all) }

    func set(_ id: String, _ want: Bool) {
        wanted[id] = want
        problems[id] = nil
        let job = jobs[id] ?? Job(want: want)
        jobs[id] = job
        job.want = want
        guard !job.running else { return }
        job.running = true
        Task { await run(id, job) }
    }

    private func run(_ id: String, _ job: Job) async {
        defer { job.running = false }
        do {
            while job.want != job.done {
                let to = job.want
                let back = job.undo
                job.undo = nil
                if !to {
                    job.undo = try await change(songs, [], [id]).undo
                } else if let back {
                    do { _ = try await undo(back) } catch { _ = try await change(songs, [id], []) }
                } else {
                    _ = try await change(songs, [id], [])
                }
                job.done = to
            }
        } catch {
            // Back to what the playlist really has.
            wanted[id] = nil
            jobs[id] = nil
            problems[id] = SongPlaylists.explain(error)
        }
    }
}
