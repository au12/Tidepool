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
        let d = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Downloads", isDirectory: true)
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

    private init() {
        load()
        DownloadSession.shared.attach()
    }

    // MARK: Queries

    func state(of songID: String) -> DownloadRecord.State? { records[songID]?.state }

    func localFile(for songID: String) -> URL? {
        guard let r = records[songID], r.state == .done, let name = r.fileName else { return nil }
        let url = Downloads.filesDir.appendingPathComponent(name)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    var doneRecords: [DownloadRecord] { records.values.filter { $0.state == .done }.sorted { $0.addedAt > $1.addedAt } }
    var allSongs: [Song] { doneRecords.map(\.song) }
    var activeCount: Int { records.values.filter { $0.state == .queued || $0.state == .downloading }.count }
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
            guard let r = records[s.id] else { continue }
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
        for s in songs where !s.isPreview {
            if let r = records[s.id], r.state != .failed { continue }
            records[s.id] = DownloadRecord(song: s, quality: settings.downloadQuality)
            DownloadSession.shared.start(song: s, quality: settings.downloadQuality)
            added += 1
        }
        save()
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
            DownloadSession.shared.cancel(songID: id)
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

    /// Keeps Favorites downloaded when that setting is on.
    func syncFavorites(_ songs: [Song]) {
        let missing = songs.filter { records[$0.id] == nil }
        if !missing.isEmpty { download(missing) }
    }

    /// Re-queue anything the system dropped (app was force-quit mid-download).
    func resumePending() {
        Task {
            let running = await DownloadSession.shared.runningSongIDs()
            for r in records.values where (r.state == .queued || r.state == .downloading) && !running.contains(r.id) {
                DownloadSession.shared.start(song: r.song, quality: r.quality)
            }
        }
    }

    // MARK: Callbacks from the session

    func didProgress(_ songID: String, fraction: Double) {
        guard records[songID] != nil else { return }
        if records[songID]?.state != .downloading { records[songID]?.state = .downloading }
        progress[songID] = fraction
    }

    func didFinish(_ songID: String, fileName: String, bytes: Int64) {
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

    func didFail(_ songID: String, message: String) {
        guard records[songID] != nil else { return }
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
