import SwiftUI

/// Big art, title and actions, washed with the art's color.
struct DetailHeader<Actions: View>: View {
    let art: ImagePipeline.Source?
    let title: String
    var subtitle: String?
    var subtitleRoute: Route?
    var meta: String?
    var badge: String?
    var round = false
    @ViewBuilder var actions: () -> Actions

    var body: some View {
        VStack(spacing: 16) {
            ArtworkView(source: art, size: 250, radius: round ? 125 : 18, shadow: true)
                .padding(.top, 8)
            VStack(spacing: 6) {
                Text(title).font(Theme.display(26, .heavy)).foregroundStyle(Theme.ink).multilineTextAlignment(.center).lineLimit(3)
                if let subtitle {
                    if let subtitleRoute {
                        NavigationLink(value: subtitleRoute) {
                            Text(subtitle).font(.title3.weight(.semibold)).foregroundStyle(Theme.glass)
                        }
                    } else {
                        Text(subtitle).font(.title3.weight(.semibold)).foregroundStyle(Theme.ink2)
                    }
                }
                HStack(spacing: 8) {
                    if let meta { Text(meta).font(.footnote).foregroundStyle(Theme.ink3) }
                    if let badge { Badge(text: badge) }
                }
            }
            .padding(.horizontal, 24)
            actions()
        }
    }
}

/// Tint for a page, pulled from its art.
struct ArtTint: ViewModifier {
    let source: ImagePipeline.Source?
    @State private var color = Theme.art
    func body(content: Content) -> some View {
        content
            .background(PoolBackground(tint: color, strength: 0.7))
            .task(id: source) {
                guard let source, let c = await ImagePipeline.shared.color(source) else { return }
                withAnimation(.easeInOut(duration: 0.5)) { color = Color(uiColor: c) }
            }
    }
}

struct AlbumView: View {
    let albumID: String
    @Environment(Player.self) private var player
    @Environment(Downloads.self) private var downloads
    @Environment(Favorites.self) private var favorites
    @Environment(NetworkMonitor.self) private var net
    @State private var album: Album?
    @State private var error: String?
    @State private var selection = SelectionState()

    private var songs: [Song] {
        let all = album?.song ?? offlineSongs
        return net.offline ? all.filter { downloads.state(of: $0.id) == .done } : all
    }

    private var offlineSongs: [Song] {
        downloads.doneRecords.map(\.song).filter { $0.albumId == albumID }
            .sorted { ($0.discNumber ?? 1, $0.track ?? 0) < ($1.discNumber ?? 1, $1.track ?? 0) }
    }

    var body: some View {
        let source: ImagePipeline.Source? = (album?.coverArt ?? songs.first?.coverArt).map { .navidrome($0) }
        ScrollView {
            VStack(spacing: 22) {
                DetailHeader(
                    art: source,
                    title: album?.name ?? songs.first?.album ?? "",
                    subtitle: album?.artist ?? songs.first?.artist,
                    subtitleRoute: (album?.artistId).map { Route.artist($0) },
                    meta: meta,
                    badge: songs.first?.qualityLabel
                ) {
                    HStack(spacing: 18) {
                        CircleIcon(systemImage: favorites.contains(albumID) ? "heart.fill" : "heart", tint: favorites.contains(albumID) ? Theme.coral : Theme.ink) {
                            favorites.toggle(albumID, kind: .album)
                        }
                        CircleIcon(systemImage: "shuffle") { player.play(songs, shuffle: true, context: album?.name) }
                        BigPlayButton(isPlaying: isPlayingThis, size: 76) {
                            if isPlayingThis { player.togglePlayPause() } else { player.play(songs, context: album?.name) }
                        }
                        TideDownloadButton(progress: downloads.groupProgress(album?.song ?? []), size: 44) { toggleDownload() }
                        Menu {
                            if let album {
                                Button { player.playMix(seed: album.id, title: album.name) } label: { Label("Album Mix", systemImage: "wand.and.stars") }
                                AlbumMenuItems(album: album)
                            }
                        } label: {
                            Image(systemName: "ellipsis").font(.system(size: 17, weight: .bold)).foregroundStyle(Theme.ink)
                                .frame(width: 44, height: 44).background(Theme.surface2.opacity(0.9), in: Circle())
                        }
                    }
                }
                trackList
                if let error, album == nil, songs.isEmpty { StateView(error: error) { Task { await load() } } }
            }
            .padding(.bottom, 30)
        }
        .modifier(ArtTint(source: source))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarTrailing) { SelectButton(state: $selection) } }
        .safeAreaInset(edge: .bottom) { if selection.on { SelectionBar(state: $selection, all: songs) } }
        .task { await load() }
    }

    private var isPlayingThis: Bool {
        player.isPlaying && player.current?.albumId == albumID && player.contextTitle == album?.name
    }

    private var meta: String? {
        var parts: [String] = []
        if let y = album?.year, y > 0 { parts.append(String(y)) }
        let n = album?.songCount ?? songs.count
        if n > 0 { parts.append("\(n) song\(n == 1 ? "" : "s")") }
        if let d = album?.duration { parts.append(formatLongDuration(d)) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    @ViewBuilder private var trackList: some View {
        let discs = Set(songs.compactMap(\.discNumber))
        LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(Array(songs.enumerated()), id: \.element.id) { i, s in
                if discs.count > 1, i == 0 || songs[i - 1].discNumber != s.discNumber {
                    Text("Disc \(s.discNumber ?? 1)").font(.footnote.weight(.bold)).foregroundStyle(Theme.ink3)
                        .padding(.horizontal, 20).padding(.top, i == 0 ? 0 : 16).padding(.bottom, 6)
                }
                SongRow(song: s, showArt: false, number: s.track ?? (i + 1), selecting: selection.on, selected: selection.picked.contains(i)) {
                    if selection.on { selection.toggle(i) } else { player.play(songs, startAt: i, context: album?.name) }
                }
            }
        }
    }

    private func toggleDownload() {
        guard let album, let s = album.song else { return }
        if downloads.groupProgress(s) == 1 {
            downloads.removeAlbum(album.id)
            Toast.show("Removed download")
        } else {
            downloads.download(s, collection: DownloadedCollection(id: album.id, kind: .album, name: album.name, artist: album.artist, coverArt: album.coverArt, songIDs: s.map(\.id)))
        }
    }

    private func load() async {
        do { album = try await Library.album(albumID); error = nil } catch { self.error = error.localizedDescription }
    }
}

struct CircleIcon: View {
    let systemImage: String
    var tint: Color = Theme.ink
    let action: () -> Void
    var body: some View {
        Button(action: { Haptics.tap(); action() }) {
            Image(systemName: systemImage).font(.system(size: 17, weight: .bold)).foregroundStyle(tint)
                .frame(width: 44, height: 44).background(Theme.surface2.opacity(0.9), in: Circle())
                .contentTransition(.symbolEffect(.replace))
        }
        .buttonStyle(SquishStyle())
    }
}

struct PlaylistView: View {
    let playlistID: String
    @Environment(Player.self) private var player
    @Environment(Downloads.self) private var downloads
    @Environment(NetworkMonitor.self) private var net
    @State private var playlist: Playlist?
    @State private var error: String?
    @State private var selection = SelectionState()

    private var songs: [Song] {
        let all = playlist?.entry ?? []
        return net.offline ? all.filter { downloads.state(of: $0.id) == .done } : all
    }

    var body: some View {
        let source: ImagePipeline.Source? = playlist?.coverArt.map { .navidrome($0) }
        ScrollView {
            VStack(spacing: 22) {
                DetailHeader(art: source, title: playlist?.name ?? "", subtitle: playlist?.owner, meta: meta) {
                    HStack(spacing: 18) {
                        CircleIcon(systemImage: "shuffle") { player.play(songs, shuffle: true, context: playlist?.name) }
                        BigPlayButton(isPlaying: player.isPlaying && player.contextTitle == playlist?.name, size: 76) {
                            if player.isPlaying && player.contextTitle == playlist?.name { player.togglePlayPause() } else { player.play(songs, context: playlist?.name) }
                        }
                        TideDownloadButton(progress: downloads.groupProgress(playlist?.entry ?? []), size: 44) { toggleDownload() }
                    }
                }
                if let c = playlist?.comment, !c.isEmpty {
                    Text(c).font(.callout).foregroundStyle(Theme.ink2).padding(.horizontal, 24).multilineTextAlignment(.center)
                }
                LazyVStack(spacing: 0) {
                    ForEach(Array(songs.enumerated()), id: \.offset) { i, s in
                        SongRow(song: s, selecting: selection.on, selected: selection.picked.contains(i)) {
                            if selection.on { selection.toggle(i) } else { player.play(songs, startAt: i, context: playlist?.name) }
                        }
                    }
                }
                if playlist == nil { StateView(loading: error == nil, error: error) { Task { await load() } } }
            }
            .padding(.bottom, 30)
        }
        .modifier(ArtTint(source: source))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarTrailing) { SelectButton(state: $selection) } }
        .safeAreaInset(edge: .bottom) { if selection.on { SelectionBar(state: $selection, all: songs) } }
        .refreshable { await load() }
        .task { await load() }
    }

    private var meta: String? {
        guard let p = playlist else { return nil }
        return "\(p.songCount ?? songs.count) songs" + (p.duration.map { " · \(formatLongDuration($0))" } ?? "")
    }

    private func toggleDownload() {
        guard let p = playlist, let s = p.entry else { return }
        if downloads.isCollectionSaved(p.id) && downloads.groupProgress(s) == 1 {
            downloads.removeCollection(p.id)
            Toast.show("Removed download")
        } else {
            downloads.download(s, collection: DownloadedCollection(id: p.id, kind: .playlist, name: p.name, artist: p.owner, coverArt: p.coverArt, songIDs: s.map(\.id)))
        }
    }

    private func load() async {
        do { playlist = try await Library.playlist(playlistID); error = nil } catch { self.error = error.localizedDescription }
    }
}

struct ArtistView: View {
    let artistID: String
    @Environment(Player.self) private var player
    @Environment(Favorites.self) private var favorites
    @State private var artist: Artist?
    @State private var top: [Song] = []
    @State private var error: String?
    private let cols = [GridItem(.adaptive(minimum: 150), spacing: 16)]

    var body: some View {
        let source: ImagePipeline.Source? = artist?.coverArt.map { .navidrome($0) }
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                DetailHeader(art: source, title: artist?.name ?? "", meta: artist?.albumCount.map { "\($0) album\($0 == 1 ? "" : "s")" }, round: true) {
                    HStack(spacing: 18) {
                        CircleIcon(systemImage: favorites.contains(artistID) ? "heart.fill" : "heart", tint: favorites.contains(artistID) ? Theme.coral : Theme.ink) {
                            favorites.toggle(artistID, kind: .artist)
                        }
                        BigPlayButton(isPlaying: false, size: 76) { playAll(shuffle: false) }
                        CircleIcon(systemImage: "shuffle") { playAll(shuffle: true) }
                        CircleIcon(systemImage: "wand.and.stars") { player.playMix(seed: artistID, title: artist?.name ?? "Artist") }
                            .accessibilityLabel("Artist mix")
                    }
                }
                .frame(maxWidth: .infinity)
                if !top.isEmpty {
                    Text("Top songs").font(Theme.display(22)).foregroundStyle(Theme.ink).padding(.horizontal, 20)
                    VStack(spacing: 0) {
                        ForEach(Array(top.prefix(5).enumerated()), id: \.element.id) { i, s in
                            SongRow(song: s) { player.play(top, startAt: i, context: artist?.name) }
                        }
                    }
                }
                if let albums = artist?.album, !albums.isEmpty {
                    ForEach(ReleaseGroup.group(albums, artistID: artistID), id: \.title) { g in
                        Text(g.title).font(Theme.display(22)).foregroundStyle(Theme.ink).padding(.horizontal, 20)
                        LazyVGrid(columns: cols, spacing: 20) {
                            ForEach(g.albums) { AlbumCard(album: $0, width: nil) }
                        }
                        .padding(.horizontal, 20)
                    }
                }
                if artist == nil { StateView(loading: error == nil, error: error) { Task { await load() } } }
            }
            .padding(.bottom, 30)
        }
        .modifier(ArtTint(source: source))
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func playAll(shuffle: Bool) {
        guard let albums = artist?.album else { return }
        Task {
            var songs: [Song] = []
            for a in albums.sorted(by: { ($0.year ?? 0) < ($1.year ?? 0) }) {
                if let s = try? await Library.album(a.id).song { songs += s }
            }
            player.play(songs, shuffle: shuffle, context: artist?.name)
        }
    }

    private func load() async {
        do {
            let a = try await Library.artist(artistID)
            artist = a
            error = nil
            top = (try? await Library.topSongs(artist: a.name)) ?? []
        } catch {
            self.error = error.localizedDescription
        }
    }
}


/// Albums, EPs, singles, live and compilations under their own headings on an artist page
/// (OpenSubsonic release types; anything untagged counts as an album).
struct ReleaseGroup {
    let title: String
    let albums: [Album]

    static func group(_ albums: [Album], artistID: String) -> [ReleaseGroup] {
        let order: [(String, String)] = [("album", "Albums"), ("ep", "EPs"), ("single", "Singles"), ("live", "Live"), ("compilation", "Compilations"), ("soundtrack", "Soundtracks"), ("other", "Other releases"), ("appears", "Appears on")]
        var buckets: [String: [Album]] = [:]
        for a in albums {
            let types = (a.releaseTypes ?? []).map { $0.lowercased() }
            let key: String
            if let aid = a.artistId, aid != artistID, a.artists?.contains(where: { $0.id == artistID }) != true { key = "appears" }
            else if types.contains("compilation") { key = "compilation" }
            else if types.contains("live") { key = "live" }
            else if types.contains("soundtrack") { key = "soundtrack" }
            else if types.contains("ep") { key = "ep" }
            else if types.contains("single") { key = "single" }
            else if types.isEmpty || types.contains("album") { key = "album" }
            else { key = "other" }
            buckets[key, default: []].append(a)
        }
        let groups = order.compactMap { k, t in buckets[k].map { ReleaseGroup(title: t, albums: $0.sorted { ($0.year ?? 0) > ($1.year ?? 0) }) } }
        // One kind only: keep the familiar "Albums" heading.
        if groups.count == 1 { return [ReleaseGroup(title: "Albums", albums: groups[0].albums)] }
        return groups
    }
}
