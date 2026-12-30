import SwiftUI
import Observation

enum Route: Hashable {
    case album(String)
    case artist(String)
    /// Opened at one of its songs, if given.
    case playlist(String, song: String? = nil)
    case albumList(type: String, title: String)
    case artists
    case songs
    case playlists
    case favorites
    case downloads
    case downloadedAlbum(String)
    case downloadedPlaylist(String)
    case settings
    case discoverAlbum(String)
    case discoverBrowse
    case genres
    case genre(String)
    case requests
    case radio
    case family
    case familyPlaylist(String, song: String? = nil)
    case equalizer
    /// The swipe deck; nil source means "For you".
    case deck(String?)
    case browse(path: String, title: String)
    case tidalPlaylist(String)
    case tidalMix(String)
    case tidalArtist(String)
}

enum Tab: Hashable { case home, search, library, discover }

@Observable @MainActor
final class Router {
    static let shared = Router()
    var tab: Tab = .home
    var home: [Route] = []
    var search: [Route] = []
    var library: [Route] = []
    var discover: [Route] = []
    var showPlayer = false
    var showQueue = false

    /// Swaps the page on top for another (the album's Library / Full album switch), so Back still goes where it did.
    func replaceTop(_ route: Route) {
        func swap(_ path: inout [Route]) { if !path.isEmpty { path.removeLast() }; path.append(route) }
        switch tab {
        case .home: swap(&home)
        case .search: swap(&search)
        case .library: swap(&library)
        case .discover: swap(&discover)
        }
    }

    private var top: Route? {
        switch tab {
        case .home: return home.last
        case .search: return search.last
        case .library: return library.last
        case .discover: return discover.last
        }
    }

    func go(_ route: Route) {
        showPlayer = false
        // Already on that page (Show in Playlist picked the one on screen).
        guard top != route else { return }
        // The playlist on screen, now at one of its songs.
        switch (top, route) {
        case (.playlist(let a, _), .playlist(let b, _)) where a == b: return replaceTop(route)
        case (.familyPlaylist(let a, _), .familyPlaylist(let b, _)) where a == b: return replaceTop(route)
        default: break
        }
        switch tab {
        case .home: home.append(route)
        case .search: search.append(route)
        case .library: library.append(route)
        case .discover: discover.append(route)
        }
    }
}

extension View {
    func routes() -> some View {
        navigationDestination(for: Route.self) { route in
            switch route {
            case .album(let id): AlbumView(albumID: id)
            case .artist(let id): ArtistView(artistID: id)
            case .playlist(let id, let song): PlaylistView(playlistID: id, song: song).id(route)
            case .albumList(let type, let title): AlbumGridView(type: type, title: title)
            case .artists: ArtistsView()
            case .songs: SongsView()
            case .playlists: PlaylistsView()
            case .favorites: FavoritesView()
            case .downloads: DownloadsView()
            case .downloadedAlbum(let id): AlbumView(albumID: id)
            case .downloadedPlaylist(let id): PlaylistView(playlistID: id)
            case .settings: SettingsView()
            case .discoverAlbum(let id): DiscoverAlbumView(albumID: id)
            case .discoverBrowse: DiscoverBrowseView()
            case .genres: GenresView()
            case .genre(let name): GenreView(name: name)
            case .requests: RequestsView()
            case .radio: RadioView()
            case .family: FamilyView()
            case .familyPlaylist(let id, let song): FamilyPlaylistView(playlistID: id, song: song).id(route)
            case .equalizer: EqualizerView()
            case .deck(let source): DeckPage(source: source)
            case .browse(let path, let title): BrowseView(path: path, title: title)
            case .tidalPlaylist(let id): TidalTracksView(kind: .playlist, id: id)
            case .tidalMix(let id): TidalTracksView(kind: .mix, id: id)
            case .tidalArtist(let id): TidalArtistView(artistID: id)
            }
        }
    }
}
