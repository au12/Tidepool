import SwiftUI

struct AlbumDetailView: View {
    let id: String
    @Environment(Nav.self) private var nav
    @Environment(Player.self) private var player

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
                SongTable(songs: songs, context: "Album · \(album.name)", numbered: true, showAlbum: false, showArtist: hasGuests(album, songs))
            }
            .navigationTitle(album.name)
        }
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
                            SongRows(songs: page.top, context: "Top songs · \(page.artist.name)")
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

    var body: some View {
        Loader(load: { try await Library.playlist(id) }) { p in
            let songs = p.entry ?? []
            VStack(alignment: .leading, spacing: 0) {
                DetailHeader(
                    art: p.coverArt.map { .navidrome($0) },
                    kind: "Playlist",
                    title: p.name,
                    subtitle: p.comment.flatMap { $0.isEmpty ? nil : $0 },
                    detail: detail(p, songs)
                ) {
                    PlayShuffleButtons { shuffle in player.play(songs, shuffle: shuffle, context: "Playlist · \(p.name)") }
                }
                .padding(24)
                SongTable(songs: songs, context: "Playlist · \(p.name)")
            }
            .navigationTitle(p.name)
        }
    }

    private func detail(_ p: Playlist, _ songs: [Song]) -> String {
        var parts = [songs.count == 1 ? "1 song" : "\(songs.count) songs"]
        if let d = p.duration { parts.append(formatLongDuration(d)) }
        if let o = p.owner { parts.append("by \(o)") }
        return parts.joined(separator: " · ")
    }
}
