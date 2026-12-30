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

/// "In my library" / "Full album": flips between your copy of an album and the whole release on Tidal.
/// Shown in the title bar only when both exist.
struct AlbumSourceSwitch: View {
    enum Side: Hashable { case library, tidal }
    let current: Side
    let libraryID: String?
    let tidalID: String?
    @Environment(Router.self) private var router

    var body: some View {
        if let libraryID, let tidalID {
            Picker("Album", selection: Binding(get: { current }, set: { side in
                guard side != current else { return }
                Haptics.tap()
                router.replaceTop(side == .library ? .album(libraryID) : .discoverAlbum(tidalID))
            })) {
                Text("In my library").tag(Side.library)
                Text("Full album").tag(Side.tidal)
            }
            .pickerStyle(.segmented)
            .frame(width: 230)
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
    @State private var tidal: AlbumLink?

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
                WebDetailHeader(
                    art: source,
                    kind: kindLabel,
                    chips: [songs.first?.qualityLabel, album?.genre].compactMap { $0?.nilIfEmpty },
                    title: album?.name ?? songs.first?.album ?? "",
                    subtitle: album?.artist ?? songs.first?.artist,
                    subtitleRoute: (album?.artistId).map { Route.artist($0) },
                    meta: meta
                ) {
                    VStack(spacing: 14) {
                        HStack(spacing: 10) {
                            WebPill(title: isPlayingThis ? "Pause" : "Play", systemImage: isPlayingThis ? "pause.fill" : "play.fill", style: .lume) {
                                if isPlayingThis { player.togglePlayPause() } else { player.play(songs, context: album?.name) }
                            }
                            WebPill(title: "Shuffle", systemImage: "shuffle") { player.play(songs, shuffle: true, context: album?.name) }
                            if album != nil, !net.offline {
                                WebPill(title: "Mix", systemImage: "wand.and.stars") { player.playMix(seed: albumID, title: album?.name ?? "Album") }
                            }
                        }
                        HStack(spacing: 14) {
                            let loved = favorites.contains(albumID)
                            RoundAction(systemImage: loved ? "heart.fill" : "heart", label: loved ? "Remove from Favorites" : "Favorite", tint: loved ? Theme.coral : Theme.ink) {
                                favorites.toggle(albumID, kind: .album)
                            }
                            RoundAction(systemImage: "text.line.first.and.arrowtriangle.forward", label: "Play next") { player.playNext(songs) }
                            RoundAction(systemImage: "text.line.last.and.arrowtriangle.forward", label: "Add to queue") { player.append(songs, announce: true) }
                            RoundAction(systemImage: "music.note.list", label: "Add to a playlist") { PlaylistActions.pick(songs) }
                            TideDownloadButton(progress: downloads.groupProgress(album?.song ?? []), size: 44) { toggleDownload() }
                        }
                    }
                }
                if let t = tidal, t.tidalId != nil, let a = album, t.total > (a.songCount ?? songs.count) {
                    Text("You have \(a.songCount ?? songs.count) of \(t.total) songs. Switch to Full album to get the rest.")
                        .font(.footnote).foregroundStyle(Theme.ink2).multilineTextAlignment(.center).padding(.horizontal, 24)
                }
                trackList
                if let error, album == nil, songs.isEmpty { StateView(error: error) { Task { await load() } } }
            }
            .padding(.bottom, 30)
        }
        .modifier(ArtTint(source: source))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) { AlbumSourceSwitch(current: .library, libraryID: albumID, tidalID: tidal?.tidalId) }
        }
        .selectionBar($selection, all: songs)
        .task { await load() }
        .task { if !net.offline { tidal = try? await Playlists.tidalAlbum(albumID) } }
    }

    private var isPlayingThis: Bool {
        player.isPlaying && player.current?.albumId == albumID && player.contextTitle == album?.name
    }

    private var kindLabel: String {
        switch (album?.releaseTypes?.first ?? "album").lowercased() {
        case "ep": return "EP"
        case "single": return "Single"
        case "compilation": return "Compilation"
        case "live": return "Live album"
        default: return "Album"
        }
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
                SongRow(song: s, showArt: false, number: s.track ?? (i + 1), selecting: selection.on, selected: selection.picked.contains(i), onHold: { selection.hold(i) }) {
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

/// Opens a list at one song: scrolls to it, and marks its row for a moment.
@MainActor
enum PlaylistOpener {
    static func show(_ song: String?, in songs: [Song], _ proxy: ScrollViewProxy, lit: @escaping (Int?) -> Void) async {
        guard let song, let i = songs.firstIndex(where: { $0.id == song }) else { return }
        // Twice: the first jump over rows not drawn yet lands near it, the second on it.
        for _ in 0..<2 {
            try? await Task.sleep(for: .milliseconds(120))
            proxy.scrollTo(i, anchor: .center)
        }
        lit(i)
        try? await Task.sleep(for: .seconds(2.2))
        lit(nil)
    }
}

struct PlaylistView: View {
    let playlistID: String
    /// Opens scrolled to this song.
    var song: String?
    @Environment(Player.self) private var player
    @Environment(Downloads.self) private var downloads
    @Environment(NetworkMonitor.self) private var net
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var playlist: Playlist?
    @State private var error: String?
    @State private var selection = SelectionState()
    @State private var editing = false
    @State private var confirmDelete = false
    /// Rows taken out go at once; the server follows. By their place in the whole playlist.
    @State private var gone = Set<Int>()
    @State private var removing = 0
    @State private var lit: Int?

    private var editable: Bool { playlist?.editable(by: session.me?.username) == true }
    private var dupes: Int {
        let ids = (playlist?.entry ?? []).map(\.id)
        return ids.count - Set(ids).count
    }
    private var isCar: Bool { session.me?.prefs?.carPlaylistId == playlistID }

    private var places: [Int] {
        let all = playlist?.entry ?? []
        return all.indices.filter { !gone.contains($0) && (!net.offline || downloads.state(of: all[$0].id) == .done) }
    }

    private var songs: [Song] {
        let all = playlist?.entry ?? []
        return places.map { all[$0] }
    }

    var body: some View {
        ScrollViewReader { proxy in
            page
                .task {
                    let first = playlist == nil
                    await load()
                    if first { await PlaylistOpener.show(song, in: songs, proxy) { lit = $0 } }
                }
        }
    }

    private var page: some View {
        let songs = self.songs
        let source: ImagePipeline.Source? = playlist?.coverArt.map { .navidrome($0) }
        return ScrollView {
            VStack(spacing: 22) {
                WebDetailHeader(art: source, kind: playlist?.isSmart == true ? "Smart playlist" : "Playlist",
                                lockChip: playlist?.public == false ? "Private" : nil,
                                title: playlist?.name ?? "", subtitle: nil, meta: meta) {
                    HStack(spacing: 10) {
                        let playing = player.isPlaying && player.contextTitle == playlist?.name
                        WebPill(title: playing ? "Pause" : "Play", systemImage: playing ? "pause.fill" : "play.fill", style: .lume) {
                            if playing { player.togglePlayPause() } else { player.play(songs, context: playlist?.name) }
                        }
                        WebPill(title: "Shuffle", systemImage: "shuffle") { player.play(songs, shuffle: true, context: playlist?.name) }
                        if editable {
                            RoundAction(systemImage: "pencil", label: "Edit playlist") { editing = true }
                        }
                        TideDownloadButton(progress: downloads.groupProgress(playlist?.entry ?? []), size: 44) { toggleDownload() }
                    }
                }
                if let c = playlist?.comment, !c.isEmpty {
                    Text(c).font(.callout).foregroundStyle(Theme.ink2).padding(.horizontal, 24).multilineTextAlignment(.center)
                }
                if playlist?.isSmart == true {
                    Label("Smart playlist. Navidrome fills it from its rules; change them in Tidepool on the web.", systemImage: "sparkles")
                        .font(.footnote).foregroundStyle(Theme.ink2).padding(.horizontal, 24)
                }
                if isCar {
                    Label("Songs you add from the car land here. Add one to another playlist and it leaves this one.", systemImage: "car")
                        .font(.footnote).foregroundStyle(Theme.ink2).padding(.horizontal, 24)
                }
                if editable && dupes > 0 {
                    HStack(spacing: 10) {
                        Text("\(dupes == 1 ? "1 song is" : "\(dupes) songs are") in here more than once.").font(.subheadline).foregroundStyle(Theme.ink)
                        Spacer(minLength: 4)
                        Button("Remove extras") { Task { await removeDuplicates() } }
                            .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.glass)
                    }
                    .padding(14)
                    .background(Theme.surface.opacity(0.8), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .padding(.horizontal, 20)
                }
                LazyVStack(spacing: 0) {
                    ForEach(Array(songs.enumerated()), id: \.offset) { i, s in
                        SongRow(song: s, selecting: selection.on, selected: selection.picked.contains(i), onHold: { selection.hold(i) }, removeHere: removable ? { remove([i]) } : nil, lit: lit == i) {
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
        .toolbar {
            if editable {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button { editing = true } label: { Label("Edit Playlist", systemImage: "pencil") }
                        Button { Task { await removeDuplicates() } } label: { Label("Check for Duplicates", systemImage: "rectangle.on.rectangle.slash") }
                        Button(role: .destructive) { confirmDelete = true } label: { Label("Delete Playlist", systemImage: "trash") }
                    } label: { Image(systemName: "ellipsis.circle") }
                }
            }
        }
        .selectionBar($selection, all: songs, onRemove: removable ? { remove($0) } : nil)
        .refreshable { await load() }
        .onChange(of: SongPlaylists.shared.changes) { _, _ in if removing == 0 { Task { await load() } } }
        .sheet(isPresented: $editing) {
            if let playlist { PlaylistEditSheet(playlist: playlist) { Task { await load() } } }
        }
        .confirmationDialog("Delete \(playlist?.name ?? "this playlist")?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete Playlist", role: .destructive) {
                Task {
                    if await Library.action("deletePlaylist", ["id": playlistID]) {
                        Toast.show("Deleted \(playlist?.name ?? "playlist")")
                        dismiss()
                    } else {
                        Toast.show("Couldn't delete the playlist.")
                    }
                }
            }
        } message: {
            Text("The songs stay in your library.")
        }
    }

    private var removable: Bool { playlist.map { SongPlaylists.shared.canRemove(from: $0) } ?? false }

    /// Takes the songs at these rows out of this playlist.
    private func remove(_ rows: [Int]) {
        guard let playlist, let all = playlist.entry else { return }
        let now = places
        let out = rows.compactMap { now.indices.contains($0) ? now[$0] : nil }
        gone.formUnion(out)
        removing += 1
        Haptics.success()
        Task {
            let items = out.map { (index: $0, songID: all[$0].id) }
            let done = await SongPlaylists.shared.removeAt(playlist.id, name: playlist.name, items: items)
            if !done { gone.subtract(out) }
            removing -= 1
            if removing == 0 { await load() }
        }
    }

    private func removeDuplicates() async {
        do {
            let n = try await Playlists.removeDuplicates(playlistID)
            Toast.show(n == 0 ? "No duplicates here" : "Removed \(n) extra cop\(n == 1 ? "y" : "ies")")
            if n > 0 { await load() }
        } catch {
            Toast.show(error.localizedDescription)
        }
    }

    private var meta: String? {
        guard let p = playlist else { return nil }
        var parts: [String] = []
        if let o = p.owner, o.lowercased() != session.me?.username.lowercased() { parts.append("By \(o)") }
        parts.append("\((p.songCount ?? songs.count) - gone.count) songs")
        if let d = p.duration { parts.append(formatLongDuration(d)) }
        return parts.joined(separator: " · ")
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
        do {
            let new = try await Library.playlist(playlistID)
            guard removing == 0 else { return }
            playlist = new
            gone = []
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct ArtistView: View {
    let artistID: String
    @Environment(Player.self) private var player
    @Environment(Favorites.self) private var favorites
    @State private var artist: Artist?
    @State private var top: [Song] = []
    @State private var fans: [TPArtist] = []
    @State private var error: String?
    @State private var selection = SelectionState()
    private let cols = [GridItem(.adaptive(minimum: 150), spacing: 16)]

    var body: some View {
        let source: ImagePipeline.Source? = artist?.coverArt.map { .navidrome($0) }
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                WebDetailHeader(art: source, round: true, kind: "Artist", title: artist?.name ?? "",
                                meta: artist?.albumCount.map { "\($0) album\($0 == 1 ? "" : "s")" }) {
                    VStack(spacing: 14) {
                        HStack(spacing: 10) {
                            WebPill(title: "Play", systemImage: "play.fill", style: .lume) { playAll(shuffle: false) }
                            WebPill(title: "Shuffle", systemImage: "shuffle") { playAll(shuffle: true) }
                            WebPill(title: "Mix", systemImage: "wand.and.stars") { player.playMix(seed: artistID, title: artist?.name ?? "Artist") }
                        }
                        let loved = favorites.contains(artistID)
                        RoundAction(systemImage: loved ? "heart.fill" : "heart", label: loved ? "Remove from Favorites" : "Favorite", tint: loved ? Theme.coral : Theme.ink) {
                            favorites.toggle(artistID, kind: .artist)
                        }
                    }
                }
                .frame(maxWidth: .infinity)
                if !top.isEmpty {
                    ShelfHeader(title: "Top songs")
                    VStack(spacing: 0) {
                        ForEach(Array(top.prefix(10).enumerated()), id: \.element.id) { i, s in
                            SongRow(song: s, selecting: selection.on, selected: selection.picked.contains(i), onHold: { selection.hold(i) }) {
                                if selection.on { selection.toggle(i) } else { player.play(top, startAt: i, context: artist?.name) }
                            }
                        }
                    }
                }
                if let albums = artist?.album, !albums.isEmpty {
                    ForEach(ReleaseGroup.group(albums, artistID: artistID), id: \.title) { g in
                        Shelf(title: g.title) {
                            ForEach(g.albums) { AlbumCard(album: $0) }
                        }
                    }
                }
                if !fans.isEmpty {
                    Shelf(title: "Fans also like") { ForEach(fans) { TPArtistTile(artist: $0) } }
                }
                if artist == nil { StateView(loading: error == nil, error: error) { Task { await load() } } }
            }
            .padding(.bottom, 30)
        }
        .modifier(ArtTint(source: source))
        .navigationBarTitleDisplayMode(.inline)
        .selectionBar($selection, all: Array(top.prefix(10)))
        .task { await load() }
    }

    private struct FansBody: Decodable { var similar: [TPArtist] }

    /// Tidal's similar artists (Navidrome 0.65 no longer has Last.fm's by default).
    private static func fansAlsoLike(_ name: String) async -> [TPArtist] {
        (try? await AppSession.shared.api.send(FansBody.self, "/api/library/fans-also-like", query: ["name": name]))?.similar ?? []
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
            fans = await Self.fansAlsoLike(a.name)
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

/// Rename a playlist, drag songs into a new order, swipe songs out. Saved in one go.
struct PlaylistEditSheet: View {
    let playlist: Playlist
    var saved: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var rows: [Row] = []
    @State private var saving = false

    struct Row: Identifiable { let id = UUID(); let song: Song }

    var body: some View {
        NavigationStack {
            List {
                Section { TextField("Name", text: $name).textInputAutocapitalization(.words) }
                Section {
                    ForEach(rows) { r in
                        HStack(spacing: 12) {
                            ArtworkView(coverArt: r.song.coverArt, size: 40, radius: 6)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(r.song.title).foregroundStyle(Theme.ink).lineLimit(1)
                                Text(r.song.artistLine).font(.caption).foregroundStyle(Theme.ink2).lineLimit(1)
                            }
                        }
                    }
                    .onMove { rows.move(fromOffsets: $0, toOffset: $1) }
                    .onDelete { rows.remove(atOffsets: $0) }
                } footer: {
                    Text("Drag the handles to reorder. Swipe a song left to take it out.")
                }
            }
            .environment(\.editMode, .constant(.active))
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle("Edit Playlist")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }.disabled(saving || name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
        .onAppear {
            name = playlist.name
            rows = (playlist.entry ?? []).map { Row(song: $0) }
        }
    }

    private func save() async {
        saving = true
        defer { saving = false }
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        let api = AppSession.shared.api
        do {
            if trimmed != playlist.name {
                _ = try await api.subsonic(EmptyBody.self, "updatePlaylist", ["playlistId": playlist.id, "name": trimmed])
            }
            let ids = rows.map(\.song.id)
            if ids != (playlist.entry ?? []).map(\.id) {
                // createPlaylist with an id replaces the songs, in this order.
                let items = [URLQueryItem(name: "playlistId", value: playlist.id)] + ids.map { URLQueryItem(name: "songId", value: $0) }
                _ = try await api.subsonic(EmptyBody.self, "createPlaylist", items: items)
            }
            Haptics.success()
            saved()
            dismiss()
        } catch {
            Toast.show(error.localizedDescription)
        }
    }
}
