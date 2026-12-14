import Foundation

/// One of your playlists and which of the asked-about songs it already has.
struct PlaylistMembership: Decodable, Identifiable, Hashable, Sendable {
    var id: String
    var name: String
    var songCount: Int
    var coverArt: String?
    var changed: String?
    var contains: [String]
}

/// The Tidal release matching a library album (the In my library / Full album switch).
struct AlbumLink: Decodable, Sendable { var tidalId: String?; var total: Int }
struct ArtistLink: Decodable, Sendable { var tidalId: String? }

struct Genre: Codable, Hashable, Sendable, Identifiable {
    var value: String
    var songCount: Int?
    var albumCount: Int?
    var id: String { value }
}
struct GenresBody: Decodable { struct List: Decodable { var genre: [Genre]? }; var genres: List? }
struct SongsByGenreBody: Decodable { struct List: Decodable { var song: [Song]? }; var songsByGenre: List? }

/// Adding songs to playlists. A playlist never holds a song twice: pickers show where a song
/// already is, and the server drops repeats from every add anyway.
@MainActor
enum Playlists {
    static func membership(_ songIDs: [String]) async throws -> [PlaylistMembership] {
        var seen = Set<String>()
        let ids = songIDs.filter { seen.insert($0).inserted }
        return try await AppSession.shared.api.send([PlaylistMembership].self, "/api/playlists/membership", query: ["ids": ids.joined(separator: ",")])
    }

    /// Adds the songs the playlist doesn't have yet, in one call. Returns a sentence for a toast.
    static func add(_ songs: [Song], to id: String, name: String, have: Set<String>? = nil) async -> String {
        var seen = Set<String>()
        let ids = songs.filter { !$0.isPreview && !$0.isRadio }.map(\.id).filter { seen.insert($0).inserted }
        var already = have ?? []
        if have == nil, let m = try? await membership(ids).first(where: { $0.id == id }) { already = Set(m.contains) }
        let fresh = ids.filter { !already.contains($0) }
        if fresh.isEmpty { return ids.count == 1 ? "Already in \(name)" : "All of these are already in \(name)" }
        let items = [URLQueryItem(name: "playlistId", value: id)] + fresh.map { URLQueryItem(name: "songIdToAdd", value: $0) }
        do {
            _ = try await AppSession.shared.api.subsonic(EmptyBody.self, "updatePlaylist", items: items)
        } catch {
            return "Couldn't add to \(name)."
        }
        let skipped = ids.count - fresh.count
        if ids.count == 1 { return "Added to \(name)" }
        return skipped > 0 ? "Added \(fresh.count) songs to \(name) (\(skipped) already there)" : "Added \(fresh.count) songs to \(name)"
    }

    /// CarPlay's one-tap button: the song goes into the car playlist, made on first use as "From the car".
    static func addToCar(_ song: Song) async -> String {
        if let car = AppSession.shared.me?.prefs?.carPlaylistId,
           let name = (try? await Library.playlists())?.first(where: { $0.id == car })?.name {
            return await add([song], to: car, name: name)
        }
        let items = [URLQueryItem(name: "name", value: "From the car"), URLQueryItem(name: "songId", value: song.id)]
        guard let made = try? await AppSession.shared.api.subsonic(PlaylistBody.self, "createPlaylist", items: items).playlist else {
            return "Couldn't make the car playlist."
        }
        await AppSession.shared.setCarPlaylist(made.id)
        return "Added to From the car"
    }

    struct Removed: Decodable { var removed: Int }
    static func removeDuplicates(_ id: String) async throws -> Int {
        try await AppSession.shared.api.send(Removed.self, "/api/playlists/\(id)/dedupe", method: "POST", body: [String: String]()).removed
    }

    static func tidalAlbum(_ libraryAlbumID: String) async throws -> AlbumLink {
        try await AppSession.shared.api.send(AlbumLink.self, "/api/library/album/\(libraryAlbumID)/tidal")
    }

    static func tidalArtist(_ libraryArtistID: String) async throws -> ArtistLink {
        try await AppSession.shared.api.send(ArtistLink.self, "/api/library/artist/\(libraryArtistID)/tidal")
    }

    static func genres() async throws -> [Genre] {
        let all = try await Library.fetch(GenresBody.self, "getGenres").genres?.genre ?? []
        return all.filter { !$0.value.isEmpty }.sorted { $0.value.localizedCaseInsensitiveCompare($1.value) == .orderedAscending }
    }

    static func albums(genre: String) async throws -> [Album] {
        try await Library.fetch(AlbumListBody.self, "getAlbumList2", ["type": "byGenre", "genre": genre, "size": "200"]).albumList2?.album ?? []
    }

    static func songs(genre: String, count: Int = 200) async throws -> [Song] {
        try await Library.fetch(SongsByGenreBody.self, "getSongsByGenre", ["genre": genre, "count": String(count)]).songsByGenre?.song ?? []
    }
}
