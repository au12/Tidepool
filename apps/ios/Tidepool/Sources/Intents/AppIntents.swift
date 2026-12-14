import AppIntents
import Foundation
import Intents

// Siri and Shortcuts. "Play <playlist> in Tidepool", "Shuffle my favorites in Tidepool" and
// "Ask Tidepool to get music" work as App Shortcuts with no setup. "Play <anything> on Tidepool"
// goes through SiriKit's media intent (SiriMediaHandler below), which needs the Siri capability,
// so it works once the app is signed with Adam's developer account.

enum MusicKindParam: String, AppEnum {
    case anything, song, artist, album, playlist

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Kind of music"
    static var caseDisplayRepresentations: [MusicKindParam: DisplayRepresentation] = [
        .anything: "Anything",
        .song: "Song",
        .artist: "Artist",
        .album: "Album",
        .playlist: "Playlist",
    ]

    var kind: MusicActions.Kind {
        switch self {
        case .anything: return .anything
        case .song: return .song
        case .artist: return .artist
        case .album: return .album
        case .playlist: return .playlist
        }
    }
}

struct PlayMusicIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Play Music"
    static var description = IntentDescription("Plays a song, an artist, an album (start to finish) or a playlist from your library.")

    @Parameter(title: "Music", requestValueDialog: "What would you like to hear?")
    var query: String

    @Parameter(title: "Kind", default: .anything)
    var kind: MusicKindParam

    @Parameter(title: "Shuffle", default: false)
    var shuffle: Bool

    static var parameterSummary: some ParameterSummary {
        Summary("Play \(\.$query)") {
            \.$kind
            \.$shuffle
        }
    }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let title = try await MusicActions.play(query, kind: kind.kind, shuffle: shuffle)
        return .result(dialog: "\(shuffle ? "Shuffling" : "Playing") \(title).")
    }
}

struct PlaylistEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Playlist"
    static var defaultQuery = PlaylistQuery()
    var id: String
    var name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct PlaylistQuery: EntityStringQuery {
    private func all() async throws -> [PlaylistEntity] {
        try await Library.playlists().filter { !$0.name.hasPrefix("⏳") }.map { PlaylistEntity(id: $0.id, name: $0.name) }
    }

    func entities(for identifiers: [String]) async throws -> [PlaylistEntity] {
        try await all().filter { identifiers.contains($0.id) }
    }

    func entities(matching string: String) async throws -> [PlaylistEntity] {
        let q = await MusicActions.normalized(string)
        var out: [PlaylistEntity] = []
        for p in try await all() {
            let n = await MusicActions.normalized(p.name)
            if n.contains(q) || q.contains(n) { out.append(p) }
        }
        return out
    }

    func suggestedEntities() async throws -> [PlaylistEntity] {
        try await all()
    }
}

struct PlayPlaylistIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Play Playlist"
    static var description = IntentDescription("Plays one of your playlists in order.")

    @Parameter(title: "Playlist")
    var playlist: PlaylistEntity

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let title = try await MusicActions.play(playlist.name, kind: .playlist, shuffle: false)
        return .result(dialog: "Playing \(title).")
    }
}

struct ShufflePlaylistIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Shuffle Playlist"
    static var description = IntentDescription("Shuffles one of your playlists.")

    @Parameter(title: "Playlist")
    var playlist: PlaylistEntity

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let title = try await MusicActions.play(playlist.name, kind: .playlist, shuffle: true)
        return .result(dialog: "Shuffling \(title).")
    }
}

/// "Ask Tidepool to get music": finds a song or album on Tidal and fetches it into the library.
struct GetMusicIntent: AppIntent {
    static var title: LocalizedStringResource = "Get Music"
    static var description = IntentDescription("Finds a song or album on Tidal and adds it to your library. Say “album” to get the whole album.")
    static var openAppWhenRun = false

    @Parameter(title: "Song or album", requestValueDialog: "What should I get?")
    var query: String

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let r = try await MusicActions.get(query)
        if r.already { return .result(dialog: "\(r.title) is already in your library.") }
        return .result(dialog: "Getting \(r.title). It'll be in your library in a few minutes.")
    }
}

struct TidepoolShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: PlayPlaylistIntent(),
            phrases: ["Play \(\.$playlist) in \(.applicationName)", "Play my \(\.$playlist) playlist in \(.applicationName)"],
            shortTitle: "Play a Playlist",
            systemImageName: "music.note.list"
        )
        AppShortcut(
            intent: ShufflePlaylistIntent(),
            phrases: ["Shuffle \(\.$playlist) in \(.applicationName)", "Shuffle my \(\.$playlist) playlist in \(.applicationName)"],
            shortTitle: "Shuffle a Playlist",
            systemImageName: "shuffle"
        )
        AppShortcut(
            intent: ShuffleFavoritesIntent(),
            phrases: ["Shuffle my favorites in \(.applicationName)", "Play my favorites in \(.applicationName)"],
            shortTitle: "Shuffle Favorites",
            systemImageName: "heart"
        )
        AppShortcut(
            intent: ShuffleAllIntent(),
            phrases: ["Shuffle all my music in \(.applicationName)", "Shuffle \(.applicationName)"],
            shortTitle: "Shuffle All",
            systemImageName: "shuffle.circle"
        )
        AppShortcut(
            intent: PlayMusicIntent(),
            phrases: ["Play music in \(.applicationName)", "Play something in \(.applicationName)"],
            shortTitle: "Play Music",
            systemImageName: "play.circle"
        )
        AppShortcut(
            intent: GetMusicIntent(),
            phrases: ["Ask \(.applicationName) to get music", "Get music with \(.applicationName)", "Download music with \(.applicationName)"],
            shortTitle: "Get Music",
            systemImageName: "arrow.down.circle"
        )
    }
}

/// SiriKit media requests: "Play Rumours by Fleetwood Mac on Tidepool", "Shuffle Taylor Swift on Tidepool",
/// "Play my Road Trip playlist on Tidepool". Resolved here, played by the app in the background.
final class SiriMediaHandler: NSObject, INPlayMediaIntentHandling {
    func resolveMediaItems(for intent: INPlayMediaIntent) async -> [INPlayMediaMediaItemResolutionResult] {
        guard let search = intent.mediaSearch else { return [.success(with: INMediaItem(identifier: "shuffle-all", title: "Shuffle all", type: .music, artwork: nil))] }
        let title = search.mediaName ?? search.albumName ?? search.artistName ?? "Music"
        return [.success(with: INMediaItem(identifier: "q", title: title, type: search.mediaType, artwork: nil))]
    }

    func handle(intent: INPlayMediaIntent) async -> INPlayMediaIntentResponse {
        // Handled inside the app (started in the background if needed), so play right here.
        let ok = await SiriMediaHandler.play(intent)
        return INPlayMediaIntentResponse(code: ok ? .success : .failureUnknownMediaType, userActivity: nil)
    }

    /// Plays what the intent asked for.
    @MainActor
    static func play(_ intent: INPlayMediaIntent) async -> Bool {
        AudioSession.activate()
        let shuffle = intent.playShuffled ?? false
        guard let s = intent.mediaSearch else {
            Player.shared.shuffleAll()
            return true
        }
        let kind: MusicActions.Kind
        switch s.mediaType {
        case .song: kind = .song
        case .album: kind = .album
        case .artist: kind = .artist
        case .playlist: kind = .playlist
        default: kind = .anything
        }
        let query: String
        switch kind {
        case .album: query = s.albumName ?? s.mediaName ?? ""
        case .artist: query = s.artistName ?? s.mediaName ?? ""
        default: query = s.mediaName ?? s.albumName ?? s.artistName ?? ""
        }
        if query.isEmpty {
            if s.reference == .currentlyPlaying || intent.resumePlayback == true { Player.shared.resume(); return true }
            Player.shared.shuffleAll()
            return true
        }
        let artist = kind == .artist ? nil : s.artistName
        do {
            try await MusicActions.play(query, kind: kind, artist: artist, shuffle: shuffle)
            return true
        } catch {
            return false
        }
    }
}
