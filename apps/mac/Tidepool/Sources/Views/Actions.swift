import Observation
import SwiftUI

/// The signed-in person's playlists, for the sidebar and the Add to Playlist menus.
@Observable @MainActor
final class PlaylistStore {
    static let shared = PlaylistStore()
    private(set) var items: [Playlist] = []

    func refresh() async {
        if let all = try? await Library.playlists() { items = all }
    }

    static func play(_ id: String, shuffle: Bool = false) async {
        do {
            let p = try await Library.playlist(id)
            Player.shared.play(p.entry ?? [], shuffle: shuffle, context: "Playlist · \(p.name)")
        } catch {
            Toast.show(error.localizedDescription)
        }
    }

    /// Adds only the songs the playlist doesn't have yet (a playlist never holds a song twice).
    func add(_ songs: [Song], to p: Playlist) {
        Task {
            Toast.show(await Playlists.add(songs, to: p.id, name: p.name))
            await refresh()
        }
    }

    func create(_ name: String, with songs: [Song]) {
        Task {
            var q = ["name": name]
            if let first = songs.first { q["songId"] = first.id }
            guard let created = try? await AppSession.shared.api.subsonic(PlaylistBody.self, "createPlaylist", q).playlist else {
                Toast.show("Couldn't create the playlist.")
                return
            }
            if songs.count > 1 { add(Array(songs.dropFirst()), to: created) } else { Toast.show("Created \(name)") }
            await refresh()
        }
    }
}

/// Plays an album by id (from a tile, where the songs aren't loaded yet).
@MainActor
enum AlbumActions {
    static func songs(_ id: String) async -> [Song] {
        do { return try await Library.album(id).song ?? [] } catch { Toast.show(error.localizedDescription); return [] }
    }

    static func play(_ album: Album, shuffle: Bool = false) {
        Task { Player.shared.play(await songs(album.id), shuffle: shuffle, context: "Album · \(album.name)") }
    }

    static func playNext(_ album: Album) {
        Task { Player.shared.playNext(await songs(album.id)) }
    }

    static func addToQueue(_ album: Album) {
        Task { Player.shared.append(await songs(album.id), announce: true) }
    }
}

/// The right-click menu for one or more songs.
struct SongMenuItems: View {
    let songs: [Song]
    /// Called for Play; defaults to playing just these songs.
    var play: (() -> Void)?
    /// In a playlist you can change: takes these songs out of it.
    var removeHere: (() -> Void)?
    private var nav: Nav { Nav.shared }
    @State private var playlists = PlaylistStore.shared
    @State private var favorites = Favorites.shared

    var body: some View {
        Button("Play") { if let play { play() } else { Player.shared.play(songs) } }
        Button("Play Next") { Player.shared.playNext(songs) }
        Button("Add to Up Next") { Player.shared.append(songs, announce: true) }
        if songs.count == 1, let s = songs.first, !s.isPreview {
            Button("Start Radio") { Player.shared.startRadio(from: s) }
        }
        Divider()
        if songs.count == 1, let s = songs.first, !s.isPreview {
            Button(favorites.contains(s.id) ? "Remove from Favorites" : "Add to Favorites") {
                favorites.toggle(s.id, song: s)
            }
        }
        if songs.contains(where: { $0.isPreview || $0.isRadio }) {
            Button("Add to Playlist…") {}.disabled(true)
        } else {
            SongPlaylistItems(songs: songs, removeHere: removeHere)
        }
        Divider()
        Button(songs.count == 1 ? "Get Info" : "Get Info for \(songs.count) Songs") { nav.getInfoSongs = songs }
        if TagEditor.shared.canEdit && !songs.contains(where: { $0.isPreview || $0.isRadio }) {
            Button("Find and Replace in Tags…") { nav.findReplaceSongs = songs }
        }
        if songs.count == 1, let s = songs.first, !s.isPreview {
            Divider()
            Button("Go to Album") { nav.goToAlbum(of: s) }.disabled(s.albumId == nil)
            Button("Go to Artist") { nav.goToArtist(of: s) }.disabled(s.artistId == nil)
        }
    }
}

/// The right-click menu for an album.
struct AlbumMenuItems: View {
    let album: Album
    private var nav: Nav { Nav.shared }
    @State private var favorites = Favorites.shared

    var body: some View {
        Button("Play") { AlbumActions.play(album) }
        Button("Shuffle") { AlbumActions.play(album, shuffle: true) }
        Button("Play Next") { AlbumActions.playNext(album) }
        Button("Add to Up Next") { AlbumActions.addToQueue(album) }
        Divider()
        Button(favorites.contains(album.id) ? "Remove from Favorites" : "Add to Favorites") {
            favorites.toggle(album.id, kind: .album)
        }
        if let artistId = album.artistId {
            Divider()
            Button("Go to Artist") { nav.open(.artist(artistId)) }
        }
    }
}

extension View {
    /// Asks for a name and creates a playlist with these songs (shown while `songs` isn't nil).
    func newPlaylistAlert(songs: Binding<[Song]?>) -> some View {
        modifier(NewPlaylistAlert(songs: songs))
    }
}

private struct NewPlaylistAlert: ViewModifier {
    @Binding var songs: [Song]?
    @State private var name = ""

    func body(content: Content) -> some View {
        content.alert("New Playlist", isPresented: Binding(get: { songs != nil }, set: { if !$0 { songs = nil } })) {
            TextField("Name", text: $name)
            Button("Cancel", role: .cancel) { name = "" }
            Button("Create") {
                let n = name.trimmingCharacters(in: .whitespaces)
                let list = songs ?? []
                name = ""
                if !n.isEmpty { PlaylistStore.shared.create(n, with: list) }
            }
        }
    }
}
