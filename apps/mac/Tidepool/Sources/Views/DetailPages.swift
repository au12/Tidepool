import SwiftUI

struct AlbumDetailView: View {
    let id: String
    @Environment(Nav.self) private var nav
    @Environment(Player.self) private var player
    @State private var tidal: AlbumLink?

    var body: some View {
        Loader(load: { try await Library.album(id) }) { album in
            let songs = album.song ?? []
            VStack(alignment: .leading, spacing: 0) {
                DetailHeader(
                    art: album.coverArt.map { .navidrome($0) },
                    kind: "Album",
                    title: album.name,
                    subtitle: album.artist,
                    detail: detail(album, songs),
                    subtitleAction: artistAction(album)
                ) {
                    PlayShuffleButtons { shuffle in player.play(songs, shuffle: shuffle, context: "Album · \(album.name)") }
                    HeartButton(id: album.id, kind: .album).controlSize(.large)
                    Menu {
                        AlbumMenuItems(album: album)
                    } label: {
                        Image(systemName: "ellipsis")
                    }
                    .menuIndicator(.hidden)
                    .fixedSize()
                }
                .padding(24)
                if let t = tidal, t.tidalId != nil, t.total > songs.count {
                    Text("You have \(songs.count) of \(t.total) songs. Switch to Full album to get the rest.")
                        .font(.callout).foregroundStyle(.secondary).padding(.horizontal, 24).padding(.bottom, 10)
                }
                SongTable(songs: songs, context: "Album · \(album.name)", kind: .album, alsoShow: hasGuests(album, songs) ? [.artist] : [])
            }
            .navigationTitle(album.name)
        }
        .toolbar {
            ToolbarItem(placement: .principal) { AlbumSourceSwitch(current: .library, libraryID: id, tidalID: tidal?.tidalId) }
        }
        .task { tidal = try? await Playlists.tidalAlbum(id) }
    }

    private func artistAction(_ a: Album) -> (() -> Void)? {
        guard let aid = a.artistId else { return nil }
        return { nav.open(.artist(aid)) }
    }

    private func detail(_ a: Album, _ songs: [Song]) -> String {
        var parts: [String] = []
        if let y = a.year, y > 0 { parts.append(String(y)) }
        if let g = a.genre, !g.isEmpty { parts.append(g) }
        parts.append(songs.count == 1 ? "1 song" : "\(songs.count) songs")
        if let d = a.duration { parts.append(formatLongDuration(d)) }
        if let q = songs.first?.qualityLabel { parts.append(q) }
        return parts.joined(separator: " · ")
    }

    /// Show the Artist column only when some songs aren't by the album's artist.
    private func hasGuests(_ a: Album, _ songs: [Song]) -> Bool {
        songs.contains { $0.artist != nil && $0.artist != a.artist }
    }
}

struct ArtistDetailView: View {
    let id: String
    @Environment(Player.self) private var player

    private struct Page {
        var artist: Artist
        var top: [Song]
    }

    var body: some View {
        Loader(load: load) { page in
            let albums = (page.artist.album ?? []).sorted { ($0.year ?? 0) > ($1.year ?? 0) }
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    DetailHeader(
                        art: .navidrome(page.artist.coverArt ?? page.artist.id),
                        round: true,
                        kind: "Artist",
                        title: page.artist.name,
                        subtitle: nil,
                        detail: albums.count == 1 ? "1 album" : "\(albums.count) albums"
                    ) {
                        Button { playAll(albums, shuffle: false) } label: { Label("Play", systemImage: "play.fill").padding(.horizontal, 6) }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.large)
                        Button { playAll(albums, shuffle: true) } label: { Label("Shuffle", systemImage: "shuffle").padding(.horizontal, 6) }
                            .controlSize(.large)
                        if let first = page.top.first {
                            Button { player.startRadio(from: first) } label: { Label("Radio", systemImage: "dot.radiowaves.left.and.right") }
                                .controlSize(.large)
                                .help("Play this artist and similar music")
                        }
                        HeartButton(id: page.artist.id, kind: .artist).controlSize(.large)
                    }
                    if !page.top.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Top Songs").font(.title2.weight(.semibold))
                            SongTable(songs: page.top, context: "Top songs · \(page.artist.name)", kind: .artistTop, fitsRows: true)
                        }
                    }
                    if !albums.isEmpty {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Albums").font(.title2.weight(.semibold))
                            AlbumGrid(albums: albums)
                        }
                    }
                }
                .padding(24)
            }
            .navigationTitle(page.artist.name)
        }
    }

    private func load() async throws -> Page {
        let artist = try await Library.artist(id)
        let top = (try? await Library.topSongs(artist: artist.name)) ?? []
        return Page(artist: artist, top: top)
    }

    private func playAll(_ albums: [Album], shuffle: Bool) {
        Task {
            var songs: [Song] = []
            for a in albums { songs += await AlbumActions.songs(a.id) }
            player.play(songs, shuffle: shuffle, context: "Artist · \(albums.first?.artist ?? "")")
        }
    }
}

struct PlaylistDetailView: View {
    let id: String
    @Environment(Player.self) private var player
    @Environment(AppSession.self) private var session
    @State private var reload = 0
    @State private var nav = Nav.shared
    /// Songs taken out go at once; the server follows. By their place in the playlist as it was.
    @State private var gone = Gone()
    @State private var removing = 0
    @State private var version = 0

    private struct Gone { var from: [String] = []; var places = Set<Int>() }

    var body: some View {
        Loader(load: { try await Library.playlist(id) }, version: version) { p in
            let songs = left(of: p).map { (p.entry ?? [])[$0] }
            let editable = p.editable(by: session.me?.username)
            let removable = SongPlaylists.shared.canRemove(from: p)
            let dupes = songs.count - Set(songs.map(\.id)).count
            VStack(alignment: .leading, spacing: 0) {
                DetailHeader(
                    art: p.coverArt.map { .navidrome($0) },
                    kind: p.isSmart ? "Smart playlist" : "Playlist",
                    title: p.name,
                    subtitle: p.comment.flatMap { $0.isEmpty ? nil : $0 },
                    detail: detail(p, songs)
                ) {
                    PlayShuffleButtons { shuffle in player.play(songs, shuffle: shuffle, context: "Playlist · \(p.name)") }
                    if editable {
                        Button("Check for Duplicates") { Task { await removeDuplicates() } }
                            .controlSize(.large)
                    }
                    Menu {
                        PlaylistExportItems(playlistID: id)
                    } label: {
                        Image(systemName: "ellipsis")
                    }
                    .menuIndicator(.hidden)
                    .fixedSize()
                    .help("Export")
                }
                .padding(24)
                if session.me?.prefs?.carPlaylistId == id {
                    Label("Songs you add from the car land here. Add one to another playlist and it leaves this one.", systemImage: "car")
                        .font(.callout).foregroundStyle(.secondary).padding(.horizontal, 24).padding(.bottom, 10)
                }
                if editable && dupes > 0 {
                    HStack {
                        Text("\(dupes == 1 ? "1 song is" : "\(dupes) songs are") in here more than once.")
                        Button("Remove the Extra Copies") { Task { await removeDuplicates() } }
                    }
                    .font(.callout).padding(.horizontal, 24).padding(.bottom, 10)
                }
                SongTable(songs: songs, context: "Playlist · \(p.name)", kind: .playlist, removeHere: removable ? { remove($0, from: p) } : nil,
                          find: nav.findSong.flatMap { $0.playlist == id ? $0.song : nil })
            }
            .navigationTitle(p.name)
        }
        .id(reload)
        .onChange(of: SongPlaylists.shared.changes) { _, new in if removing == 0 { version = new } }
    }

    /// The places in the playlist of the songs still shown.
    private func left(of p: Playlist) -> [Int] {
        let all = p.entry ?? []
        guard !gone.places.isEmpty, gone.from == all.map(\.id) else { return Array(all.indices) }
        return all.indices.filter { !gone.places.contains($0) }
    }

    private func remove(_ rows: [Int], from p: Playlist) {
        let all = p.entry ?? []
        let now = left(of: p)
        let out = rows.compactMap { now.indices.contains($0) ? now[$0] : nil }
        let ids = all.map(\.id)
        gone = Gone(from: ids, places: (gone.from == ids ? gone.places : []).union(out))
        removing += 1
        Task {
            let done = await SongPlaylists.shared.removeAt(p.id, name: p.name, items: out.map { (index: $0, songID: ids[$0]) })
            if !done { gone.places.subtract(out) }
            removing -= 1
            if removing == 0 { version = SongPlaylists.shared.changes }
        }
    }

    private func removeDuplicates() async {
        do {
            let n = try await Playlists.removeDuplicates(id)
            Toast.show(n == 0 ? "No duplicates here" : "Removed \(n) extra cop\(n == 1 ? "y" : "ies")")
            if n > 0 { reload += 1 }
        } catch {
            Toast.show(error.localizedDescription)
        }
    }

    private func detail(_ p: Playlist, _ songs: [Song]) -> String {
        var parts = [songs.count == 1 ? "1 song" : "\(songs.count) songs"]
        if let d = p.duration { parts.append(formatLongDuration(d)) }
        if let o = p.owner { parts.append("by \(o)") }
        return parts.joined(separator: " · ")
    }
}
