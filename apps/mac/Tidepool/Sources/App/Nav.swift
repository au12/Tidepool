import Observation
import SwiftUI

/// The sidebar's places.
enum SidebarItem: Hashable {
    case home
    case search
    case albums
    case artists
    case songs
    case favorites
    case playlists
    case duplicates
    case playlist(String)

    var title: String {
        switch self {
        case .home: return "Home"
        case .search: return "Search"
        case .albums: return "Albums"
        case .artists: return "Artists"
        case .songs: return "Songs"
        case .favorites: return "Favorites"
        case .playlists: return "Playlists"
        case .duplicates: return "Duplicates"
        case .playlist: return "Playlist"
        }
    }

    var symbol: String {
        switch self {
        case .home: return "house"
        case .search: return "magnifyingglass"
        case .albums: return "square.stack"
        case .artists: return "music.mic"
        case .songs: return "music.note"
        case .favorites: return "heart"
        case .playlists: return "music.note.list"
        case .duplicates: return "square.on.square"
        case .playlist: return "music.note.list"
        }
    }
}

/// Pages that open on top of a sidebar place (Back goes to where you were).
enum Route: Hashable {
    case album(String)
    case artist(String)
    case playlist(String)
    /// A whole album as Tidal has it (the album's Full album side).
    case tidalAlbum(String)
}

/// Where the main window is. One per window.
@Observable @MainActor
final class Nav {
    static let shared = Nav()

    var selection: SidebarItem? = .home {
        didSet { if selection != oldValue { path = [] } }
    }
    var path: [Route] = []
    var searchText = ""
    var showQueue = UserDefaults.standard.object(forKey: "mac.showQueue") as? Bool ?? true {
        didSet { UserDefaults.standard.set(showQueue, forKey: "mac.showQueue") }
    }
    /// What the right-hand panel shows.
    var inspectorTab = InspectorTab(rawValue: UserDefaults.standard.string(forKey: "mac.inspectorTab") ?? "") ?? .queue {
        didSet { UserDefaults.standard.set(inspectorTab.rawValue, forKey: "mac.inspectorTab") }
    }

    /// Shows the right-hand panel on this tab, or hides it if it's already showing that tab.
    func togglePanel(_ tab: InspectorTab) {
        if showQueue && inspectorTab == tab { showQueue = false } else { inspectorTab = tab; showQueue = true }
    }

    /// Set to ask for a new playlist's name (with these songs in it).
    var newPlaylistSongs: [Song]?
    /// Set to open the Playlists sheet for these songs.
    var playlistSongs: [Song]?
    /// The song the playlist being opened should show, until its table has scrolled there.
    var findSong: (playlist: String, song: String)?
    /// Set to open Get Info (⌘I) for these songs.
    var getInfoSongs: [Song]?
    /// Set to open Find and Replace for these songs' tags.
    var findReplaceSongs: [Song]?
    /// The songs selected in the song list on screen (for ⌘I and the menus).
    var selectedSongs: [Song] = []
    /// Bumped by Find (⌘F) to put the cursor in the search field.
    var focusSearch = 0

    func open(_ route: Route) {
        if path.last != route { path.append(route) }
    }

    /// Opens a playlist at one of its songs.
    func open(playlist id: String, at song: String?) {
        findSong = song.map { (id, $0) }
        if path.isEmpty, selection == .playlist(id) { return }
        open(.playlist(id))
    }

    /// Swaps the page on top for another (the album's Library / Full album switch), so Back still goes where it did.
    func replaceTop(_ route: Route) {
        if !path.isEmpty { path.removeLast() }
        path.append(route)
    }

    func goToAlbum(of song: Song) {
        guard let id = song.albumId, !song.isPreview else { return }
        open(.album(id))
    }

    func goToArtist(of song: Song) {
        guard let id = song.artistId, !song.isPreview else { return }
        open(.artist(id))
    }
}
