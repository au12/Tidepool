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
    /// Every artist on the song (OpenSubsonic), for songs with more than one.
    var artists: [ArtistRef]?
    /// 1-5 stars; 0 or nil for none.
    var userRating: Int?
    var genre: String?
    var playCount: Int?
    /// When the song was added to the library (ISO 8601).
    var created: String?
    /// When it was last played (OpenSubsonic, ISO 8601).
    var played: String?
    var bpm: Int?
    var comment: String?
    /// OpenSubsonic display names.
    var displayComposer: String?
    var displayAlbumArtist: String?
    /// Where Navidrome says the file is (often made up from the tags, not the real path).
    var path: String?

    var isPreview: Bool { externalURL != nil && !isRadio }
    /// An internet radio station, played through Tidepool's relay.
    var isRadio: Bool { id.hasPrefix("radio:") }
    /// The artists to link to: every credited artist when Navidrome lists them, else the main one.
    var linkedArtists: [ArtistRef] {
        if let artists, artists.count > 1 { return artists }
        return [ArtistRef(id: artistId, name: artist ?? "Unknown artist")]
    }

    static func radio(_ station: RadioStation) -> Song {
        Song(id: "radio:\(station.id)", title: station.name, artist: [station.country, station.codec?.uppercased()].compactMap { $0 }.joined(separator: " · ").nilIfEmpty ?? "Internet radio",
             duration: 0, externalURL: "/api/radio/\(station.id)/stream")
    }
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
    /// OpenSubsonic: "album", "ep", "single", "compilation", "live"...
    var releaseTypes: [String]?
    var artists: [ArtistRef]?
    var userRating: Int?
    var playCount: Int?
}

struct ArtistRef: Codable, Hashable, Sendable {
    var id: String?
    var name: String
}

extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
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
    var `public`: Bool?
    var readonly: Bool?
    /// Set on smart playlists (Navidrome refills them).
    var validUntil: String?

    var isSmart: Bool { validUntil != nil }
    func editable(by username: String?) -> Bool {
        (owner == nil || owner?.lowercased() == username?.lowercased()) && readonly != true && !isSmart
    }
}

struct ArtistIndex: Codable, Hashable, Sendable {
    var name: String
    var artist: [Artist]?
}

struct LyricLine: Codable, Hashable, Sendable {
    var start: Int?
    var value: String
}

/// One word (or syllable) of a word-synced line (OpenSubsonic songLyrics v2), times in ms.
struct LyricCue: Codable, Hashable, Sendable {
    var start: Int?
    var end: Int?
    var value: String
}

struct LyricCueLine: Codable, Hashable, Sendable {
    var index: Int?
    var start: Int?
    var end: Int?
    var value: String
    var cue: [LyricCue]?
}

struct StructuredLyrics: Codable, Hashable, Sendable {
    var synced: Bool
    var line: [LyricLine]?
    var offset: Int?
    var cueLine: [LyricCueLine]?
    var kind: String?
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
struct SimilarSongsBody: Decodable { var similarSongs: Wrapper?; var similarSongs2: Wrapper?; struct Wrapper: Decodable { var song: [Song]? } }
struct BookmarksBody: Decodable { var bookmarks: Wrapper?; struct Wrapper: Decodable { var bookmark: [Bookmark]? } }
struct Bookmark: Decodable { var position: Int64; var entry: Song }
struct LyricsListBody: Decodable { var lyricsList: Wrapper?; struct Wrapper: Decodable { var structuredLyrics: [StructuredLyrics]? } }
struct LyricsBody: Decodable { var lyrics: Plain?; struct Plain: Decodable { var value: String? } }
struct EmptyBody: Decodable {}

// MARK: - Tidepool API models (Discover)

struct Me: Codable, Hashable, Sendable {
    var id: String
    var username: String
    var name: String
    var isAdmin: Bool
    /// The server's home (LAN) and away addresses; the app uses home when it answers.
    var addresses: Addresses?
    var prefs: Prefs?

    struct Addresses: Codable, Hashable, Sendable { var home: String?; var away: String? }
    /// The server-side preferences the apps use (shared with the web player).
    struct Prefs: Codable, Hashable, Sendable {
        var autoplay: Bool?
        /// How shuffle mixes songs: classic (the original iPod's) or modern.
        var shuffleStyle: String?
        var shareListening: Bool?
        /// samurai, midnight, steel, classic or system.
        var theme: String?
        /// Start Discover songs at their catchy part.
        var skipIntro: Bool?
        var downloadOnLove: Bool?
        /// Android Auto's (and CarPlay's) Add to playlist puts songs here; adding one elsewhere takes it out.
        var carPlaylistId: String?
    }
}

// MARK: - Tidepool 3.0: radio, family, Connect, EQ

struct RadioStation: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var name: String
    var homePageUrl: String?
    var favicon: String?
    var tags: [String]?
    var country: String?
    var codec: String?
    var bitrate: Int?
}

struct RadioSearchResult: Codable, Identifiable, Hashable, Sendable {
    var uuid: String
    var name: String
    var streamUrl: String
    var homePageUrl: String?
    var favicon: String?
    var tags: [String]?
    var country: String?
    var codec: String?
    var bitrate: Int?
    var id: String { uuid }
}

struct FamilyMember: Codable, Identifiable, Hashable, Sendable { var id: String; var name: String }

struct FamilyPlaylist: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var name: String
    var songCount: Int
    var createdBy: FamilyMember?
    var contributors: [FamilyMember]?
}

/// A song in a family playlist or a Blend, with who brought it.
struct FamilySong: Codable, Hashable, Sendable {
    var song: Song
    var addedBy: FamilyMember?
    var from: FamilyMember?

    private enum Keys: String, CodingKey { case addedBy, from }
    init(from decoder: Decoder) throws {
        song = try Song(from: decoder)
        let c = try decoder.container(keyedBy: Keys.self)
        addedBy = try c.decodeIfPresent(FamilyMember.self, forKey: .addedBy)
        from = try c.decodeIfPresent(FamilyMember.self, forKey: .from)
    }
    func encode(to encoder: Encoder) throws { try song.encode(to: encoder) }
}

struct FamilyPlaylistDetail: Decodable {
    var id: String
    var name: String
    var songs: [FamilySong]
}

struct BlendMix: Decodable { var members: [FamilyMember]; var songs: [FamilySong] }
struct FamilyPeople: Decodable { var sharing: Bool; var others: [FamilyMember] }
struct NowPlayingEntry: Decodable, Hashable { var member: FamilyMember; var song: Song; var minutesAgo: Int; var player: String? }

struct ConnectStateBody: Codable, Hashable, Sendable {
    var playing: Bool
    var song: Song?
    var positionMs: Double
    var durationMs: Double
    var volume: Double
    var index: Int
    var shuffle: Bool
    var `repeat`: String
    var queueVersion: Int
    var at: Double?
}

struct ConnectDevice: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var name: String
    var kind: String
    var online: Bool
    var state: ConnectStateBody?
    var queueLength: Int
}

struct ConnectCommand: Codable, Hashable, Sendable {
    var id: String?
    var from: String?
    var action: String
    var positionMs: Double?
    var volume: Double?
    var index: Int?
    var queue: [Song]?
    var autoplay: Bool?
    var shuffle: Bool?
    var `repeat`: String?
}

struct EqFilter: Codable, Hashable, Sendable, Identifiable {
    /// "peak", "lowshelf" or "highshelf".
    var type: String
    /// Hz
    var freq: Double
    /// dB
    var gain: Double
    var q: Double
    var id: String { "\(type)-\(freq)-\(q)" }
}

struct EqProfile: Codable, Hashable, Sendable {
    var name: String
    var source: String?
    var preamp: Double
    var filters: [EqFilter]
}

struct EqSearchResult: Codable, Hashable, Sendable, Identifiable {
    var name: String
    var source: String
    var path: String
    var id: String { path }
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
    var lib: TPLibraryStatus?
}

struct TPSearchResults: Decodable {
    var tracks: [TPTrack]
    var albums: [TPAlbum]
    var artists: [TPArtist]
    var playlists: [TPPlaylist]?
    var top: [TPCatalogItem]?
}

/// The best match at the top of search results: a song, album or artist.
enum TPCatalogItem: Decodable, Hashable {
    case track(TPTrack), album(TPAlbum), artist(TPArtist), other

    private enum K: String, CodingKey { case kind, item }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "track": self = .track(try c.decode(TPTrack.self, forKey: .item))
        case "album": self = .album(try c.decode(TPAlbum.self, forKey: .item))
        case "artist": self = .artist(try c.decode(TPArtist.self, forKey: .item))
        default: self = .other
        }
    }
}

/// A Tidal playlist (editors' picks and the like).
struct TPPlaylist: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var title: String
    var description: String?
    var image: String?
    var numberOfTracks: Int
    var creator: String?
    var editorial: Bool?
    var byLine: String { creator.map { "By \($0)" } ?? (editorial == true ? "By TIDAL" : "\(numberOfTracks) songs") }
}

struct TPMix: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var title: String
    var subtitle: String?
    var image: String?
}

/// A genre or mood to browse.
struct TPBrowseLink: Codable, Hashable, Sendable {
    var title: String
    var path: String
    var image: String?
}

/// One shelf of a Tidal browse page (genre, mood, explore).
enum TPBrowseSection: Decodable, Identifiable {
    case albums(String, String, [TPAlbum])
    case tracks(String, String, [TPTrack])
    case playlists(String, String, [TPPlaylist])
    case artists(String, String, [TPArtist])
    case mixes(String, String, [TPMix])
    case links(String, String, [TPBrowseLink])
    case other(String)

    var id: String {
        switch self {
        case .albums(let i, _, _), .tracks(let i, _, _), .playlists(let i, _, _), .artists(let i, _, _), .mixes(let i, _, _), .links(let i, _, _): return i
        case .other(let i): return i
        }
    }

    private enum K: String, CodingKey { case id, title, kind, items }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        let id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        let title = (try? c.decode(String.self, forKey: .title)) ?? ""
        switch try c.decode(String.self, forKey: .kind) {
        case "albums": self = .albums(id, title, try c.decode([TPAlbum].self, forKey: .items))
        case "tracks": self = .tracks(id, title, try c.decode([TPTrack].self, forKey: .items))
        case "playlists": self = .playlists(id, title, try c.decode([TPPlaylist].self, forKey: .items))
        case "artists": self = .artists(id, title, try c.decode([TPArtist].self, forKey: .items))
        case "mixes": self = .mixes(id, title, try c.decode([TPMix].self, forKey: .items))
        case "links": self = .links(id, title, try c.decode([TPBrowseLink].self, forKey: .items))
        default: self = .other(id)
        }
    }
}

struct TPBrowsePage: Decodable {
    var path: String
    var title: String
    var sections: [TPBrowseSection]
    var links: [TPBrowseLink] {
        for s in sections { if case .links(_, _, let l) = s { return l } }
        return []
    }
    var playlists: (title: String, items: [TPPlaylist])? {
        for s in sections { if case .playlists(_, let t, let l) = s { return (t, l) } }
        return nil
    }
}

struct TPArtistDetail: Decodable {
    var artist: TPArtist
    var bio: String?
    var topTracks: [TPTrack]
    var albums: [TPAlbum]
    var singles: [TPAlbum]
    var appearsOn: [TPAlbum]
    var similar: [TPArtist]
}

struct TPPlaylistDetail: Decodable { var playlist: TPPlaylist; var tracks: [TPTrack] }
struct TPMixDetail: Decodable { var mix: TPMix; var tracks: [TPTrack] }

/// What a pasted link turned out to be.
struct TPResolveResult: Decodable {
    var kind: String
    var id: String?
    var query: String?
    var url: String?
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
    struct Rail: Decodable, Hashable { var title: String; var seed: TPArtist?; var tracks: [TPTrack] }
    var greetingName: String
    var finds: [TPFindItem]
    var newReleases: [TPAlbum]
    var rails: [Rail]?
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
