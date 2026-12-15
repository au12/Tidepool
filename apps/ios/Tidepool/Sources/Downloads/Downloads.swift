import Foundation
import Observation

struct DownloadRecord: Codable, Identifiable, Hashable, Sendable {
    enum State: String, Codable { case queued, downloading, done, failed }
    var id: String { song.id }
    var song: Song
    var quality: AudioQuality
    var fileName: String?
    var bytes: Int64 = 0
    var state: State = .queued
    var addedAt = Date()
    var error: String?
    /// Fetched ahead of time because it's coming up in the queue, not saved by the person.
    /// Cached songs play offline but don't show as downloads, and the oldest make way for new ones.
    var cached: Bool?
}

/// An album or playlist saved for offline. Songs live in `records`; this remembers the grouping.
struct DownloadedCollection: Codable, Identifiable, Hashable, Sendable {
    enum Kind: String, Codable { case album, playlist }
    var id: String
    var kind: Kind
    var name: String
    var artist: String?
    var coverArt: String?
    var songIDs: [String]
    var addedAt = Date()
}

/// Offline downloads, using a background URLSession so they finish even when the app is closed.
@Observable @MainActor
final class Downloads {
    static let shared = Downloads()

    private(set) var records: [String: DownloadRecord] = [:]
    private(set) var collections: [String: DownloadedCollection] = [:]
    /// 0...1 for songs currently downloading.
    private(set) var progress: [String: Double] = [:]

    nonisolated static let root: URL = {
        let d = AppPaths.support.appendingPathComponent("Downloads", isDirectory: true)
        try? FileManager.default.createDirectory(at: d.appendingPathComponent("files"), withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: d.appendingPathComponent("art"), withIntermediateDirectories: true)
        var url = d
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
        return d
    }()

    nonisolated static var filesDir: URL { root.appendingPathComponent("files", isDirectory: true) }
    nonisolated static var artDir: URL { root.appendingPathComponent("art", isDirectory: true) }
    private static var indexFile: URL { root.appendingPathComponent("index.json") }

    nonisolated static func artFile(_ coverArt: String) -> URL? {
        let safe = coverArt.replacingOccurrences(of: "/", with: "_")
        let f = artDir.appendingPathComponent(safe + ".jpg")
        return FileManager.default.fileExists(atPath: f.path) ? f : nil
    }

    /// Downloads run a few at a time, never a whole album at once. Each song that needs converting
    /// (FLAC to MP3, say) starts an ffmpeg on the Navidrome server, and a dozen of those at once can
    /// take Navidrome down. Songs downloaded as they are only cost disk reads, so more of those may run.
    static let maxConverting = 2
    static let maxRunning = 4
    /// Waits before trying a failed song again (busy server, dropped Wi-Fi). Then it shows as failed.
    static let retryDelays: [TimeInterval] = [10, 30, 90]

    /// Songs handed to the download session and not finished yet.
    @ObservationIgnored private var inFlight: Set<String> = []
    @ObservationIgnored private var attempts: [String: Int] = [:]
    @ObservationIgnored private var notBefore: [String: Date] = [:]
    /// False until we know what the session is already running (it carries on across launches).
    @ObservationIgnored private var reconciled = false
    /// Songs whose task ended while we were still asking the session what it runs.
    @ObservationIgnored private var endedEarly: Set<String> = []

    private init() {
        load()
        DownloadSession.shared.attach()
        reconcile()
    }

    // MARK: Queries

    func state(of songID: String) -> DownloadRecord.State? { records[songID]?.state }

    func localFile(for songID: String) -> URL? {
        guard let r = records[songID], r.state == .done, let name = r.fileName else { return nil }
        let url = Downloads.filesDir.appendingPathComponent(name)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    var doneRecords: [DownloadRecord] { records.values.filter { $0.state == .done && $0.cached != true }.sorted { $0.addedAt > $1.addedAt } }
    var allSongs: [Song] { doneRecords.map(\.song) }
    var activeCount: Int { records.values.filter { ($0.state == .queued || $0.state == .downloading) && $0.cached != true }.count }
    var totalBytes: Int64 { records.values.reduce(0) { $0 + $1.bytes } }

    /// Albums that have at least one downloaded song, including ones downloaded song by song.
    var albums: [DownloadedCollection] {
        var byAlbum: [String: DownloadedCollection] = [:]
        for r in doneRecords {
            guard let id = r.song.albumId else { continue }
            if byAlbum[id] == nil {
                byAlbum[id] = DownloadedCollection(id: id, kind: .album, name: r.song.album ?? "Album", artist: r.song.artist, coverArt: r.song.coverArt, songIDs: [], addedAt: r.addedAt)
            }
            byAlbum[id]!.songIDs.append(r.song.id)
        }
        return byAlbum.values.sorted { $0.addedAt > $1.addedAt }
    }

    var playlists: [DownloadedCollection] { collections.values.filter { $0.kind == .playlist }.sorted { $0.name < $1.name } }

    /// How much of a group is downloaded: nil when none of it, 0...1 otherwise.
    func groupProgress(_ songs: [Song]) -> Double? {
        guard !songs.isEmpty else { return nil }
        var total = 0.0
        var any = false
        for s in songs {
            guard let r = records[s.id], r.cached != true else { continue }
            any = true
            total += r.state == .done ? 1 : (progress[s.id] ?? 0)
        }
        return any ? total / Double(songs.count) : nil
    }

    func isCollectionSaved(_ id: String) -> Bool { collections[id] != nil }

    // MARK: Actions

    func download(_ songs: [Song], collection: DownloadedCollection? = nil) {
        let settings = AppSettings.shared
        if settings.storageLimitGB > 0, totalBytes >= Int64(settings.storageLimitGB) * 1_073_741_824 {
            Toast.show("Download storage limit reached. Change it in Settings.")
            return
        }
        if let collection { collections[collection.id] = collection }
        var added = 0
        for s in songs where !s.isPreview && !s.isRadio {
            if let r = records[s.id], r.state != .failed {
                // Already fetched ahead for the queue: keep it for good now.
                if r.cached == true { records[s.id]?.cached = nil; records[s.id]?.addedAt = Date() }
                continue
            }
            records[s.id] = DownloadRecord(song: s, quality: settings.downloadQuality)
            attempts[s.id] = nil
            notBefore[s.id] = nil
            added += 1
        }
        save()
        pump()
        if added > 0 {
            Haptics.soft()
            if NetworkMonitor.shared.isExpensive && !settings.downloadOverCellular {
                Toast.show("Downloads will start on Wi-Fi")
            }
        }
        // Keep the art for offline.
        let arts = Set(songs.compactMap(\.coverArt) + [collection?.coverArt].compactMap { $0 })
        Task.detached(priority: .utility) {
            for a in arts where Downloads.artFile(a) == nil {
                if let data = await ImagePipeline.shared.data(.navidrome(a)) {
                    try? data.write(to: Downloads.artDir.appendingPathComponent(a.replacingOccurrences(of: "/", with: "_") + ".jpg"))
                }
            }
        }
    }

    func remove(_ songIDs: [String]) {
        for id in songIDs {
            inFlight.remove(id)
            DownloadSession.shared.cancel(songID: id)
            attempts[id] = nil
            notBefore[id] = nil
            if let name = records[id]?.fileName {
                try? FileManager.default.removeItem(at: Downloads.filesDir.appendingPathComponent(name))
            }
            records[id] = nil
            progress[id] = nil
        }
        for (k, var c) in collections {
            c.songIDs.removeAll { songIDs.contains($0) }
            collections[k] = c.songIDs.isEmpty ? nil : c
        }
        save()
        pump()
    }

    func removeCollection(_ id: String) {
        guard let c = collections[id] else { return }
        collections[id] = nil
        // Songs that another saved playlist still needs stay.
        let keep = Set(collections.values.flatMap(\.songIDs))
        remove(c.songIDs.filter { !keep.contains($0) })
    }

    func removeAlbum(_ albumID: String) {
        collections[albumID] = nil
        remove(records.values.filter { $0.song.albumId == albumID }.map(\.id))
    }

    func removeAll() {
        DownloadSession.shared.cancelAll()
        inFlight = []
        attempts = [:]
        notBefore = [:]
        try? FileManager.default.removeItem(at: Downloads.filesDir)
        try? FileManager.default.createDirectory(at: Downloads.filesDir, withIntermediateDirectories: true)
        records = [:]
        collections = [:]
        progress = [:]
        save()
    }

    func retryFailed() {
        let failed = records.values.filter { $0.state == .failed }.map(\.song)
        download(failed)
    }

    // MARK: Offline that keeps itself current

    /// How many songs fetched ahead for the queue to keep.
    static let cacheLimit = 40

    /// Fetches the next few songs in the queue on Wi-Fi, so a tunnel or a dead zone doesn't stop the music.
    func precache(_ songs: [Song]) {
        guard AppSettings.shared.precacheQueue, !NetworkMonitor.shared.offline, !NetworkMonitor.shared.isExpensive else { return }
        let quality = AppSettings.shared.streamingQuality
        var added = false
        for s in songs where !s.isPreview && !s.isRadio && records[s.id] == nil {
            var r = DownloadRecord(song: s, quality: quality)
            r.cached = true
            records[s.id] = r
            added = true
        }
        guard added else { return }
        defer { pump() }
        // Make room: the oldest cached songs that aren't coming up go first.
        let upcoming = Set(songs.map(\.id))
        let cachedOnes = records.values.filter { $0.cached == true && !upcoming.contains($0.id) }.sorted { $0.addedAt < $1.addedAt }
        let extra = records.values.filter { $0.cached == true }.count - Downloads.cacheLimit
        if extra > 0 { remove(cachedOnes.prefix(extra).map(\.id)) } else { save() }
    }

    func clearCached() {
        remove(records.values.filter { $0.cached == true }.map(\.id))
    }

    var cachedBytes: Int64 { records.values.filter { $0.cached == true }.reduce(0) { $0 + $1.bytes } }

    @ObservationIgnored private var lastPlaylistSync = Date.distantPast

    /// Downloaded playlists follow their playlist: new songs download, removed ones go
    /// (unless something else still needs them). Runs at most every 20 minutes, on Wi-Fi or with
    /// cellular downloads allowed.
    func syncPlaylists(force: Bool = false) async {
        let settings = AppSettings.shared
        guard !NetworkMonitor.shared.offline, settings.downloadOverCellular || !NetworkMonitor.shared.isExpensive else { return }
        guard force || Date().timeIntervalSince(lastPlaylistSync) > 20 * 60 else { return }
        lastPlaylistSync = Date()
        for c in collections.values where c.kind == .playlist {
            guard let p = try? await Library.playlist(c.id) else { continue }
            let songs = p.entry ?? []
            let now = songs.map(\.id)
            let gone = Set(c.songIDs).subtracting(now)
            var updated = c
            updated.songIDs = now
            updated.name = p.name
            updated.coverArt = p.coverArt ?? c.coverArt
            collections[c.id] = updated
            let missing = songs.filter { records[$0.id] == nil || records[$0.id]?.state == .failed || records[$0.id]?.cached == true }
            if !missing.isEmpty { download(missing) }
            if !gone.isEmpty {
                let stillNeeded = Set(collections.values.flatMap(\.songIDs)).union(settings.autoDownloadFavorites ? Favorites.shared.songs.map(\.id) : [])
                let drop = gone.filter { !stillNeeded.contains($0) }
                if !drop.isEmpty { remove(Array(drop)) }
            }
            save()
        }
    }

    /// Keeps Favorites downloaded when that setting is on.
    func syncFavorites(_ songs: [Song]) {
        let missing = songs.filter { records[$0.id] == nil }
        if !missing.isEmpty { download(missing) }
    }

    /// Picks up anything the system dropped (app was force-quit mid-download) and starts what's waiting.
    func resumePending() {
        if reconciled { pump() } else { reconcile() }
    }

    /// Learns which songs the session is still fetching (it outlives the app), once per launch.
    private func reconcile() {
        Task {
            let running = await DownloadSession.shared.runningSongIDs()
            guard !reconciled else { pump(); return }
            for id in running where records[id] == nil { DownloadSession.shared.cancel(songID: id) }
            inFlight.formUnion(running.filter { records[$0] != nil && !endedEarly.contains($0) })
            endedEarly = []
            for (id, r) in records where r.state == .downloading && !inFlight.contains(id) {
                records[id]?.state = .queued
            }
            reconciled = true
            pump()
        }
    }

    /// Hands waiting songs to the session, a few at a time. Songs coming up in the queue go first,
    /// then the oldest requests.
    private func pump() {
        guard reconciled else { return }
        let now = Date()
        var converting = inFlight.filter { id in records[id].map { $0.quality.transcodes($0.song) } ?? false }.count
        var running = inFlight.count
        guard running < Downloads.maxRunning else { return }
        let waiting = records.values
            .filter { $0.state == .queued && !inFlight.contains($0.id) && (notBefore[$0.id] ?? .distantPast) <= now }
            .sorted { ($0.cached == true ? 0 : 1, $0.addedAt) < ($1.cached == true ? 0 : 1, $1.addedAt) }
        for r in waiting {
            guard running < Downloads.maxRunning else { break }
            let converts = r.quality.transcodes(r.song)
            if converts && converting >= Downloads.maxConverting { continue }
            inFlight.insert(r.id)
            running += 1
            if converts { converting += 1 }
            DownloadSession.shared.start(song: r.song, quality: r.quality)
        }
    }

    // MARK: Callbacks from the session

    func didProgress(_ songID: String, fraction: Double) {
        guard records[songID] != nil else { return }
        if records[songID]?.state != .downloading { records[songID]?.state = .downloading }
        progress[songID] = fraction
    }

    func didFinish(_ songID: String, fileName: String, bytes: Int64) {
        inFlight.remove(songID)
        if !reconciled { endedEarly.insert(songID) }
        attempts[songID] = nil
        notBefore[songID] = nil
        defer { pump() }
        guard records[songID] != nil else {
            try? FileManager.default.removeItem(at: Downloads.filesDir.appendingPathComponent(fileName))
            return
        }
        records[songID]?.fileName = fileName
        records[songID]?.bytes = bytes
        records[songID]?.state = .done
        records[songID]?.error = nil
        progress[songID] = nil
        save()
    }

    /// `retry` is false for answers that won't change (the song is gone, the sign-in expired).
    func didFail(_ songID: String, message: String, retry: Bool = true) {
        inFlight.remove(songID)
        if !reconciled { endedEarly.insert(songID) }
        defer { pump() }
        guard records[songID] != nil else { return }
        let tries = attempts[songID] ?? 0
        if retry, tries < Downloads.retryDelays.count {
            let wait = Downloads.retryDelays[tries]
            attempts[songID] = tries + 1
            notBefore[songID] = Date().addingTimeInterval(wait)
            records[songID]?.state = .queued
            progress[songID] = nil
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(wait))
                self?.pump()
            }
            return
        }
        attempts[songID] = nil
        notBefore[songID] = nil
        records[songID]?.state = .failed
        records[songID]?.error = message
        progress[songID] = nil
        save()
    }

    // MARK: Persistence

    private struct Index: Codable {
        var records: [String: DownloadRecord]
        var collections: [String: DownloadedCollection]
    }

    private func load() {
        guard let d = try? Data(contentsOf: Downloads.indexFile), let idx = try? JSONDecoder().decode(Index.self, from: d) else { return }
        records = idx.records
        collections = idx.collections
    }

    private func save() {
        let idx = Index(records: records, collections: collections)
        let file = Downloads.indexFile
        if let d = try? JSONEncoder().encode(idx) { try? d.write(to: file, options: .atomic) }
    }
}
