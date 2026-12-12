import Foundation

// MARK: - Subsonic (Navidrome) models

struct ReplayGain: Codable, Hashable, Sendable {
    var trackGain: Double?
    var albumGain: Double?
    var trackPeak: Double?
    var albumPeak: Double?
}

struct Song: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var title: String
    var album: String?
    var albumId: String?
    var artist: String?
    var artistId: String?
    var track: Int?
    var discNumber: Int?
    var year: Int?
    var duration: Int?
    var coverArt: String?
    var suffix: String?
    var contentType: String?
    var bitRate: Int?
    var size: Int64?
    var starred: String?
    var samplingRate: Int?
    var bitDepth: Int?
    var replayGain: ReplayGain?
    /// Set for Discover previews that play from a signed Tidepool URL instead of Navidrome.
    var externalURL: String?
    /// Tidepool image reference for Discover items (served from /img).
    var imageRef: String?

    var isPreview: Bool { externalURL != nil }
    var artistLine: String { artist ?? "Unknown artist" }
    var durationSeconds: Double { Double(duration ?? 0) }

    /// "FLAC 24/96", "MP3 320" and so on.
    var qualityLabel: String? {
        guard let suffix else { return nil }
        let fmt = suffix.uppercased()
        if let bd = bitDepth, bd > 0, let sr = samplingRate, sr > 0 {
            let khz = Double(sr) / 1000
            let k = khz.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(khz)) : String(format: "%.1f", khz)
            return "\(fmt) \(bd)/\(k)"
        }
        if let br = bitRate, br > 0, !["FLAC", "ALAC", "WAV", "AIFF"].contains(fmt) { return "\(fmt) \(br)" }
        return fmt
    }

    var isHiRes: Bool { (bitDepth ?? 0) > 16 || (samplingRate ?? 0) > 48000 }
}

struct Album: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var name: String
    var artist: String?
    var artistId: String?
    var coverArt: String?
    var songCount: Int?
    var duration: Int?
    var year: Int?
    var starred: String?
    var genre: String?
    var created: String?
    var song: [Song]?
}

struct Artist: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var name: String
    var coverArt: String?
    var albumCount: Int?
    var starred: String?
    var artistImageUrl: String?
    var album: [Album]?
}

struct Playlist: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var name: String
    var songCount: Int?
    var duration: Int?
    var coverArt: String?
    var owner: String?
    var comment: String?
    var entry: [Song]?
}

struct ArtistIndex: Codable, Hashable, Sendable {
    var name: String
    var artist: [Artist]?
}

struct LyricLine: Codable, Hashable, Sendable {
    var start: Int?
    var value: String
}

struct StructuredLyrics: Codable, Hashable, Sendable {
    var synced: Bool
    var line: [LyricLine]?
    var offset: Int?
}

// MARK: - Response bodies (the part inside "subsonic-response")

struct AlbumListBody: Decodable { var albumList2: Wrapper?; struct Wrapper: Decodable { var album: [Album]? } }
struct AlbumBody: Decodable { var album: Album? }
struct ArtistBody: Decodable { var artist: Artist? }
struct ArtistsBody: Decodable { var artists: Wrapper?; struct Wrapper: Decodable { var index: [ArtistIndex]? } }
struct PlaylistsBody: Decodable { var playlists: Wrapper?; struct Wrapper: Decodable { var playlist: [Playlist]? } }
struct PlaylistBody: Decodable { var playlist: Playlist? }
struct StarredBody: Decodable { var starred2: Starred?; struct Starred: Decodable { var song: [Song]?; var album: [Album]?; var artist: [Artist]? } }
struct SearchBody: Decodable { var searchResult3: Result?; struct Result: Decodable { var song: [Song]?; var album: [Album]?; var artist: [Artist]? } }
struct RandomSongsBody: Decodable { var randomSongs: Wrapper?; struct Wrapper: Decodable { var song: [Song]? } }
struct TopSongsBody: Decodable { var topSongs: Wrapper?; struct Wrapper: Decodable { var song: [Song]? } }
struct SimilarSongsBody: Decodable { var similarSongs2: Wrapper?; struct Wrapper: Decodable { var song: [Song]? } }
struct LyricsListBody: Decodable { var lyricsList: Wrapper?; struct Wrapper: Decodable { var structuredLyrics: [StructuredLyrics]? } }
struct LyricsBody: Decodable { var lyrics: Plain?; struct Plain: Decodable { var value: String? } }
struct EmptyBody: Decodable {}

// MARK: - Tidepool API models (Discover)

struct Me: Codable, Hashable, Sendable {
    var id: String
    var username: String
    var name: String
    var isAdmin: Bool
}

struct LoginResponse: Decodable {
    var status: String
    var me: Me?
    var token: String?
    var mfaToken: String?
}

struct TPArtistRef: Codable, Hashable, Sendable { var id: String; var name: String }
struct TPLibraryStatus: Codable, Hashable, Sendable { var state: String; var have: Int?; var total: Int?; var navidromeId: String? }
struct TPRequestRef: Codable, Hashable, Sendable { var id: String; var status: String; var progress: TPProgress? }
struct TPProgress: Codable, Hashable, Sendable { var current: Int; var total: Int }

struct TPTrack: Codable, Identifiable, Hashable, Sendable {
    struct AlbumRef: Codable, Hashable, Sendable { var id: String; var title: String; var cover: String? }
    var id: String
    var title: String
    var version: String?
    var duration: Int
    var explicit: Bool
    var artists: [TPArtistRef]
    var album: AlbumRef?
    var quality: String?
    var streamable: Bool
    var lib: TPLibraryStatus?
    var req: TPRequestRef?

    var artistLine: String { artists.map(\.name).joined(separator: ", ") }
    var fullTitle: String { version.map { "\(title) (\($0))" } ?? title }
}

struct TPAlbum: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var title: String
    var cover: String?
    var artists: [TPArtistRef]
    var releaseDate: String?
    var type: String
    var numberOfTracks: Int
    var quality: String?
    var lib: TPLibraryStatus?
    var req: TPRequestRef?
    var artistLine: String { artists.map(\.name).joined(separator: ", ") }
}

struct TPArtist: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var name: String
    var picture: String?
}

struct TPSearchResults: Decodable {
    var tracks: [TPTrack]
    var albums: [TPAlbum]
    var artists: [TPArtist]
}

struct TPAlbumDetail: Decodable {
    var album: TPAlbum
    var tracks: [TPTrack]
}

struct TPFindReason: Codable, Hashable, Sendable {
    var type: String
    var seed: String?
    var text: String {
        switch type {
        case "similar-artist": return "Because you like \(seed ?? "similar artists")"
        case "radio": return "Sounds like \(seed ?? "your favorites")"
        case "listenbrainz": return "From your listening"
        case "lastfm": return "Fans of \(seed ?? "your artists") love this"
        case "loved": return "Because you loved \(seed ?? "a song")"
        case "new-release": return "New from \(seed ?? "an artist you like")"
        case "trending": return "Trending now"
        default: return ""
        }
    }
}

struct TPFindItem: Decodable, Hashable { var track: TPTrack; var reason: TPFindReason }

struct TPForYou: Decodable {
    var greetingName: String
    var finds: [TPFindItem]
    var newReleases: [TPAlbum]
    var warming: Bool
}

struct TPDownloadRequest: Decodable, Identifiable, Hashable {
    var id: String
    var kind: String
    var title: String
    var subtitle: String?
    var image: String?
    var status: String
    var progress: TPProgress?
    var error: String?
    var createdAt: String
}


struct TPCreateRequestResult: Decodable { var request: TPDownloadRequest; var deduped: Bool }
struct TPSignedURL: Decodable { var url: String }
struct SongBody: Decodable { var song: Song? }
