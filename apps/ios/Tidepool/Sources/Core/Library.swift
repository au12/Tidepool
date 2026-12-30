import CryptoKit
import Foundation

/// Library reads with an on-disk copy of every answer, so browsing keeps working offline.
@MainActor
enum Library {
    private static let dir: URL = {
        let d = AppPaths.caches.appendingPathComponent("api", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()

    private static func key(_ method: String, _ params: [String: String]) -> URL {
        let raw = method + "?" + params.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: "&")
        let hash = SHA256.hash(data: Data(raw.utf8)).map { String(format: "%02x", $0) }.joined()
        return dir.appendingPathComponent(hash + ".json")
    }

    static func cached<T: Decodable>(_ type: T.Type, _ method: String, _ params: [String: String] = [:]) -> T? {
        guard let data = try? Data(contentsOf: key(method, params)) else { return nil }
        return try? API.decodeSubsonic(T.self, from: data)
    }

    static func fetch<T: Decodable>(_ type: T.Type, _ method: String, _ params: [String: String] = [:]) async throws -> T {
        let file = key(method, params)
        if NetworkMonitor.shared.offline {
            if let hit = cached(T.self, method, params) { return hit }
            throw APIError.offline
        }
        do {
            let data = try await AppSession.shared.api.subsonicData(method, params)
            let value = try API.decodeSubsonic(T.self, from: data)
            try? data.write(to: file, options: .atomic)
            return value
        } catch APIError.offline {
            if let hit = cached(T.self, method, params) { return hit }
            throw APIError.offline
        } catch APIError.unauthorized(let m) {
            AppSession.shared.handleUnauthorized()
            throw APIError.unauthorized(m)
        }
    }

    /// Fire-and-forget calls such as star and scrobble.
    @discardableResult
    static func action(_ method: String, _ params: [String: String]) async -> Bool {
        do {
            _ = try await AppSession.shared.api.subsonic(EmptyBody.self, method, params)
            return true
        } catch {
            return false
        }
    }

    static func clearCache() {
        try? FileManager.default.removeItem(at: dir)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    // MARK: Convenience

    static func albums(_ type: String, size: Int = 30, offset: Int = 0) async throws -> [Album] {
        try await fetch(AlbumListBody.self, "getAlbumList2", ["type": type, "size": String(size), "offset": String(offset)]).albumList2?.album ?? []
    }

    static func album(_ id: String) async throws -> Album {
        guard let a = try await fetch(AlbumBody.self, "getAlbum", ["id": id]).album else { throw APIError.server("Album not found.") }
        return a
    }

    static func artist(_ id: String) async throws -> Artist {
        guard let a = try await fetch(ArtistBody.self, "getArtist", ["id": id]).artist else { throw APIError.server("Artist not found.") }
        return a
    }

    static func playlist(_ id: String) async throws -> Playlist {
        guard let p = try await fetch(PlaylistBody.self, "getPlaylist", ["id": id]).playlist else { throw APIError.server("Playlist not found.") }
        return p
    }

    static func playlists() async throws -> [Playlist] {
        try await fetch(PlaylistsBody.self, "getPlaylists").playlists?.playlist ?? []
    }

    static func artists() async throws -> [ArtistIndex] {
        try await fetch(ArtistsBody.self, "getArtists").artists?.index ?? []
    }

    static func starred() async throws -> StarredBody.Starred {
        try await fetch(StarredBody.self, "getStarred2").starred2 ?? StarredBody.Starred()
    }

    static func randomSongs(_ size: Int = 100) async throws -> [Song] {
        // Never served from cache: a cached "random" list would repeat itself.
        if NetworkMonitor.shared.offline { return Shuffle.list(Downloads.shared.allSongs) }
        return try await AppSession.shared.api.subsonic(RandomSongsBody.self, "getRandomSongs", ["size": String(size)]).randomSongs?.song ?? []
    }

    static func topSongs(artist: String) async throws -> [Song] {
        try await fetch(TopSongsBody.self, "getTopSongs", ["artist": artist, "count": "10"]).topSongs?.song ?? []
    }

    /// Songs like a song, an album or an artist (getSimilarSongs takes any of the three ids).
    static func similarSongs(_ id: String, count: Int = 50) async throws -> [Song] {
        if NetworkMonitor.shared.offline { return [] }
        let body = try await AppSession.shared.api.subsonic(SimilarSongsBody.self, "getSimilarSongs", ["id": id, "count": String(count)])
        return body.similarSongs?.song ?? body.similarSongs2?.song ?? []
    }

    /// Word-synced lyrics when Navidrome has them (OpenSubsonic songLyrics v2), else line-synced.
    static func lyrics(_ id: String) async throws -> [StructuredLyrics] {
        try await fetch(LyricsListBody.self, "getLyricsBySongId", ["id": id, "enhanced": "true"]).lyricsList?.structuredLyrics ?? []
    }

    /// Saves a new playlist with these songs, in order, in one call.
    @discardableResult
    static func createPlaylist(name: String, songs: [Song]) async throws -> Playlist? {
        var items = [URLQueryItem(name: "name", value: name)]
        items += songs.filter { !$0.isPreview && !$0.isRadio }.map { URLQueryItem(name: "songId", value: $0.id) }
        return try await AppSession.shared.api.subsonic(PlaylistBody.self, "createPlaylist", items: items).playlist
    }

    /// Every song, 100 at a time (Navidrome lists them all for an empty search).
    static func allSongs(offset: Int, size: Int = 100) async throws -> [Song] {
        try await fetch(SearchBody.self, "search3", ["query": "", "songCount": String(size), "songOffset": String(offset), "albumCount": "0", "artistCount": "0"]).searchResult3?.song ?? []
    }

    static func search(_ q: String) async throws -> SearchBody.Result {
        try await fetch(SearchBody.self, "search3", ["query": q, "songCount": "25", "albumCount": "12", "artistCount": "8"]).searchResult3 ?? SearchBody.Result()
    }
}

