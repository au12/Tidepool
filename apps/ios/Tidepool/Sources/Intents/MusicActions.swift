import Foundation

/// Turns "play X" requests from Siri, Shortcuts and CarPlay into a queue: a song (then similar
/// songs), an artist, an album start to finish, a playlist, or favorites, optionally shuffled.
@MainActor
enum MusicActions {
    enum Kind: String { case anything, song, artist, album, playlist, favorites }

    struct Resolved {
        var songs: [Song]
        var title: String
        /// Keep going with similar songs (a single song was asked for).
        var mix = false
    }

    enum Failure: LocalizedError {
        case notFound(String)
        case notSignedIn
        var errorDescription: String? {
            switch self {
            case .notFound(let q): return "I couldn't find “\(q)” in your library."
            case .notSignedIn: return "Open Tidepool and sign in first."
            }
        }
    }

    static func normalized(_ s: String) -> String {
        s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            .replacingOccurrences(of: "&", with: "and")
            .components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// Exact name first, then names that start with, then contain the query.
    static func best<T>(_ items: [T], _ query: String, name: (T) -> String) -> T? {
        let q = normalized(query)
        guard !q.isEmpty else { return items.first }
        if let hit = items.first(where: { normalized(name($0)) == q }) { return hit }
        if let hit = items.first(where: { normalized(name($0)).hasPrefix(q) }) { return hit }
        if let hit = items.first(where: { normalized(name($0)).contains(q) || q.contains(normalized(name($0))) }) { return hit }
        return nil
    }

    static func resolve(_ query: String, kind: Kind, artist: String? = nil) async throws -> Resolved {
        guard AppSession.shared.isSignedIn else { throw Failure.notSignedIn }
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        switch kind {
        case .favorites:
            await Favorites.shared.refresh()
            let songs = Favorites.shared.songs
            if songs.isEmpty { throw Failure.notFound("your favorites") }
            return Resolved(songs: songs, title: "Favorites")
        case .playlist:
            if let r = try await playlist(q) { return r }
        case .album:
            if let r = try await album(q, artist: artist) { return r }
        case .artist:
            if let r = try await artistSongs(q) { return r }
        case .song:
            if let r = try await song(q, artist: artist) { return r }
        case .anything:
            if ["favorites", "my favorites", "favourites", "my favourites", "my likes"].contains(q.lowercased()) {
                return try await resolve(q, kind: .favorites)
            }
            if let r = try await playlist(q, exactOnly: true) { return r }
            let found = try await Library.search(q)
            if let a = found.artist?.first(where: { normalized($0.name) == normalized(q) }), let r = try await artistSongs(a.name, id: a.id) { return r }
            if let al = found.album?.first(where: { normalized($0.name) == normalized(q) }), let r = try await album(al.name, id: al.id) { return r }
            if let r = try await song(q, artist: artist) { return r }
            if let a = found.artist?.first, let r = try await artistSongs(a.name, id: a.id) { return r }
            if let al = found.album?.first, let r = try await album(al.name, id: al.id) { return r }
            if let r = try await playlist(q) { return r }
        }
        throw Failure.notFound(q)
    }

    private static func playlist(_ q: String, exactOnly: Bool = false) async throws -> Resolved? {
        let lists = try await Library.playlists().filter { !$0.name.hasPrefix("⏳") }
        let hit = exactOnly ? lists.first { normalized($0.name) == normalized(q) } : best(lists, q, name: \.name)
        guard let p = hit, let songs = try await Library.playlist(p.id).entry, !songs.isEmpty else { return nil }
        return Resolved(songs: songs, title: p.name)
    }

    private static func album(_ q: String, artist: String? = nil, id: String? = nil) async throws -> Resolved? {
        var albumID = id
        if albumID == nil {
            let albums = try await Library.search(artist.map { "\(q) \($0)" } ?? q).album ?? []
            let pool = artist.map { a in albums.filter { normalized($0.artist ?? "").contains(normalized(a)) } } ?? albums
            albumID = (best(pool.isEmpty ? albums : pool, q, name: \.name) ?? albums.first)?.id
        }
        guard let albumID else { return nil }
        let a = try await Library.album(albumID)
        let songs = (a.song ?? []).sorted { ($0.discNumber ?? 1, $0.track ?? 0) < ($1.discNumber ?? 1, $1.track ?? 0) }
        return songs.isEmpty ? nil : Resolved(songs: songs, title: a.name)
    }

    private static func artistSongs(_ q: String, id: String? = nil) async throws -> Resolved? {
        var artistID = id
        var name = q
        if artistID == nil {
            let artists = try await Library.search(q).artist ?? []
            guard let a = best(artists, q, name: \.name) ?? artists.first else { return nil }
            artistID = a.id
            name = a.name
        }
        guard let artistID else { return nil }
        let artist = try await Library.artist(artistID)
        var songs: [Song] = []
        var seen = Set<String>()
        for s in (try? await Library.topSongs(artist: artist.name)) ?? [] where seen.insert(s.id).inserted { songs.append(s) }
        for al in (artist.album ?? []).sorted(by: { ($0.year ?? 0) > ($1.year ?? 0) }).prefix(25) {
            for s in (try? await Library.album(al.id).song) ?? [] where seen.insert(s.id).inserted { songs.append(s) }
        }
        return songs.isEmpty ? nil : Resolved(songs: songs, title: artist.name.isEmpty ? name : artist.name)
    }

    private static func song(_ q: String, artist: String?) async throws -> Resolved? {
        let found = try await Library.search(artist.map { "\(q) \($0)" } ?? q).song ?? []
        let pool = artist.map { a in found.filter { normalized($0.artist ?? "").contains(normalized(a)) } } ?? found
        guard let s = best(pool.isEmpty ? found : pool, q, name: \.title) ?? found.first else { return nil }
        return Resolved(songs: [s], title: s.title, mix: true)
    }

    /// Resolves and starts playing. Returns what's playing, for Siri to say.
    @discardableResult
    static func play(_ query: String, kind: Kind, artist: String? = nil, shuffle: Bool) async throws -> String {
        let r = try await resolve(query, kind: kind, artist: artist)
        let player = Player.shared
        if r.mix && !shuffle {
            player.play(r.songs, context: "Mix · \(r.title)", force: true)
            if let first = r.songs.first, let more = try? await Library.similarSongs(first.id, count: 40) {
                player.append(more.filter { $0.id != first.id })
            }
        } else {
            // An artist without "shuffle" still plays mixed up, like a radio of their songs.
            let mix = shuffle || kind == .artist
            player.play(r.songs, shuffle: mix, context: r.title, force: true)
        }
        return r.title
    }

    static func shuffleFavorites() async throws {
        _ = try await play("", kind: .favorites, shuffle: true)
    }

    // MARK: Getting new music (Tidal through tidarr)

    struct Requested { var title: String; var already: Bool }

    /// "Get <album or song>": finds it on Tidal and asks Tidepool to fetch it.
    static func get(_ query: String) async throws -> Requested {
        guard AppSession.shared.isSignedIn else { throw Failure.notSignedIn }
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let r = try await AppSession.shared.api.send(TPSearchResults.self, "/api/search", query: ["q": q])
        let wantsAlbum = q.lowercased().contains("album")
        let cleaned = q.replacingOccurrences(of: "the album", with: "", options: .caseInsensitive).replacingOccurrences(of: "album", with: "", options: .caseInsensitive)
        let album = best(r.albums, cleaned) { $0.title }
        let track = best(r.tracks, cleaned) { $0.fullTitle } ?? r.tracks.first
        struct Body: Encodable { var kind: String; var id: String; var source = "manual" }
        if let album, wantsAlbum || normalized(album.title) == normalized(cleaned) || track == nil {
            let name = "\(album.title) by \(album.artistLine)"
            if album.lib?.state == "full" { return Requested(title: name, already: true) }
            _ = try await AppSession.shared.api.send(TPCreateRequestResult.self, "/api/requests", method: "POST", body: Body(kind: "album", id: album.id))
            return Requested(title: name, already: false)
        }
        guard let track else { throw Failure.notFound(q) }
        let name = "\(track.fullTitle) by \(track.artistLine)"
        if track.lib?.state == "full" { return Requested(title: name, already: true) }
        _ = try await AppSession.shared.api.send(TPCreateRequestResult.self, "/api/requests", method: "POST", body: Body(kind: "track", id: track.id))
        return Requested(title: name, already: false)
    }
}
