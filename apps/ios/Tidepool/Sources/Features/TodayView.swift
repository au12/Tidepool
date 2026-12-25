import SwiftUI

/// The greeting the web uses: "Up late, Sarah", "Good morning, Sarah"…
func webGreeting(_ name: String?) -> String {
    let h = Calendar.current.component(.hour, from: Date())
    let part = h < 5 ? "Up late" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"
    let first = name?.split(separator: " ").first.map(String.init) ?? name ?? ""
    return first.isEmpty ? part : "\(part), \(first)"
}

/// The Discover tab, the same as the web's: today's finds with a way into the swipe deck, new releases,
/// "Because you like…" rails, moods and genres, and editors' picks.
struct TodayView: View {
    @Environment(AppSession.self) private var session
    @Environment(NetworkMonitor.self) private var net
    @State private var forYou: TPForYou?
    @State private var explore: TPBrowsePage?
    @State private var active: [TPDownloadRequest] = []
    @State private var error: String?
    @State private var loaded = false
    @State private var tint = Theme.art

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 30) {
                OfflineBanner()
                if net.offline {
                    StateView(emptyTitle: "Discover needs a connection.", emptySystemImage: "wifi.slash")
                } else if let error, forYou == nil {
                    StateView(error: error) { Task { await load() } }
                } else {
                    hero
                    content
                }
            }
            .padding(.top, 4)
            .padding(.bottom, 24)
        }
        .background(PoolBackground(tint: tint, strength: 0.4))
        .tidepoolBar()
        .refreshable { await load() }
        .task { if !loaded { await load() } }
        .task(id: forYou?.finds.first?.track.album?.cover) {
            guard let c = forYou?.finds.first?.track.album?.cover, let ui = await ImagePipeline.shared.color(.tidepool(c)) else { return }
            withAnimation(.easeInOut(duration: 0.5)) { tint = Color(uiColor: ui) }
        }
    }

    // MARK: Hero

    private var finds: [TPFindItem] { forYou?.finds ?? [] }
    private var warming: Bool { !loaded || forYou?.warming == true }

    private var hero: some View {
        let lead = finds.first
        return VStack(alignment: .leading, spacing: 0) {
            Text(webGreeting(session.me?.name ?? forYou?.greetingName))
                .font(Theme.display(34, .heavy)).foregroundStyle(Theme.ink).lineLimit(2)
            Text(subtitle).font(.title3).foregroundStyle(Theme.ink2).padding(.top, 6)
            StackedArt(covers: finds.prefix(3).map { $0.track.album?.cover })
                .frame(maxWidth: .infinity)
                .padding(.top, 22)
            if let lead {
                VStack(alignment: .leading, spacing: 4) {
                    Text(lead.reason.text).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.glass).lineLimit(1)
                    Text(lead.track.fullTitle).font(Theme.display(26, .bold)).foregroundStyle(Theme.ink).lineLimit(2)
                    Text(lead.track.artistLine).foregroundStyle(Theme.ink2).lineLimit(1)
                }
                .padding(.top, 18)
                HStack(spacing: 12) {
                    WebPill(title: "Dive in", systemImage: "square.stack.3d.down.right", style: .glass, height: 48) {
                        Router.shared.go(.deck(nil))
                    }
                    Button {
                        Haptics.tap()
                        DiscoverActions.play(lead.track, queue: finds.map(\.track), catchy: true)
                    } label: {
                        Image(systemName: "play.fill").font(.system(size: 18, weight: .bold)).foregroundStyle(Theme.ink)
                            .frame(width: 48, height: 48).background(Theme.surface2, in: Circle())
                    }
                    .buttonStyle(SquishStyle())
                    .accessibilityLabel("Play \(lead.track.title)")
                }
                .padding(.top, 18)
            } else if !warming {
                WebPill(title: "Find something to play", systemImage: "magnifyingglass", style: .glass, height: 48) {
                    Router.shared.tab = .search
                }
                .padding(.top, 18)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 24)
        .background(
            RoundedRectangle(cornerRadius: 28, style: .continuous)
                .fill(LinearGradient(colors: [tint.opacity(Theme.isLight ? 0.35 : 0.6), Theme.bg.opacity(0.2)], startPoint: .top, endPoint: .bottom))
        )
        .padding(.horizontal, 12)
    }

    private var subtitle: String {
        if warming && finds.isEmpty { return "Combing the shore for songs you’ll like…" }
        if finds.isEmpty { return "Play a few things and your finds will start washing up here." }
        return "\(finds.count) song\(finds.count == 1 ? "" : "s") washed up for you today."
    }

    // MARK: Shelves

    @ViewBuilder private var content: some View {
        if finds.count > 3 {
            Shelf(title: "Today’s finds", action: "Swipe through", onAction: { Router.shared.go(.deck(nil)) }) {
                ForEach(finds, id: \.track.id) { f in TPSongTile(track: f.track, queue: finds.map(\.track), note: f.reason.text) }
            }
        }
        if !active.isEmpty { OnItsWay(items: active) }
        if let releases = forYou?.newReleases, !releases.isEmpty {
            Shelf(title: "New from your artists") {
                ForEach(releases) { TPAlbumCard(album: $0) }
            }
        }
        ForEach(forYou?.rails ?? [], id: \.title) { rail in
            if let seed = rail.seed {
                Shelf(title: rail.title, action: "More like this", onAction: { Router.shared.go(.deck("radio:artist:\(seed.id)")) }) {
                    ForEach(rail.tracks) { TPSongTile(track: $0, queue: rail.tracks) }
                }
            } else {
                Shelf(title: rail.title) {
                    ForEach(rail.tracks) { TPSongTile(track: $0, queue: rail.tracks) }
                }
            }
        }
        if let links = explore?.links, !links.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                ShelfHeader(title: "Moods and genres")
                GenreGrid(links: Array(links.prefix(8)))
            }
        }
        if let picks = explore?.playlists, !picks.items.isEmpty {
            Shelf(title: picks.title.isEmpty ? "Playlists to explore" : picks.title) {
                ForEach(picks.items) { TPPlaylistTile(playlist: $0) }
            }
        }
        if loaded && finds.isEmpty && forYou?.warming != true {
            VStack(alignment: .leading, spacing: 10) {
                Text("Help Tidepool learn your taste").font(Theme.display(20, .bold)).foregroundStyle(Theme.ink)
                Text("Swipe through a few songs, or add your ListenBrainz or Last.fm name in Settings on the web. Your finds get better every day.")
                    .foregroundStyle(Theme.ink2)
                WebPill(title: "Start swiping", style: .glass) { Router.shared.go(.deck(nil)) }.padding(.top, 4)
            }
            .padding(20)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
            .padding(.horizontal, 16)
        }
    }

    private func load() async {
        let api = session.api
        async let fy = api.send(TPForYou.self, "/api/foryou")
        async let ex = api.send(TPBrowsePage.self, "/api/browse", query: ["path": "explore"])
        do {
            forYou = try await fy
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
        explore = (try? await ex) ?? explore
        active = (try? await api.send([TPDownloadRequest].self, "/api/requests", query: ["status": "pending_approval,queued,downloading,processing,importing"])) ?? []
        loaded = true
    }
}

/// Three album covers fanned out, the newest find on top.
private struct StackedArt: View {
    let covers: [String?]
    var body: some View {
        let shown: [String?] = covers.isEmpty ? [nil, nil, nil] : covers
        ZStack(alignment: .topLeading) {
            ForEach(Array(shown.enumerated()), id: \.offset) { i, c in
                let rot: [Double] = [-9, 7, 0]
                let x: [CGFloat] = [0, 90, 46]
                ArtworkView(source: c.map { .tidepool($0) }, size: 150, radius: 14, shadow: true)
                    .rotationEffect(.degrees(rot[i % 3]))
                    .offset(x: x[i % 3], y: i == 2 ? 16 : 0)
                    .zIndex(i == 2 ? 3 : Double(i))
            }
        }
        .frame(width: 240, height: 190, alignment: .topLeading)
    }
}

/// Requests still on their way, with a progress line each.
private struct OnItsWay: View {
    let items: [TPDownloadRequest]
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ShelfHeader(title: "On its way", onAction: { Router.shared.go(.requests) })
            VStack(spacing: 8) {
                ForEach(items.prefix(4)) { r in
                    let pct: Double = {
                        if let p = r.progress, p.total > 0 { return Double(p.current) / Double(p.total) }
                        return ["importing", "processing"].contains(r.status) ? 1 : 0.06
                    }()
                    HStack(spacing: 12) {
                        ArtworkView(source: r.image.map { .tidepool($0) }, size: 48, radius: 8)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(r.title).font(.body.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                            Text(statusLine(r, pct)).font(.subheadline).foregroundStyle(Theme.ink2).lineLimit(1)
                            ProgressView(value: r.status == "pending_approval" ? 0 : pct).tint(Theme.glass)
                        }
                    }
                    .padding(10)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
            }
            .padding(.horizontal, 16)
        }
    }

    private func statusLine(_ r: TPDownloadRequest, _ pct: Double) -> String {
        switch r.status {
        case "pending_approval": return "Waiting for an OK"
        case "queued": return "Waiting its turn"
        case "downloading": return "Getting it, \(Int(pct * 100))%"
        default: return "Almost there"
        }
    }
}

/// The swipe deck as its own page ("Dive in", "Swipe through", "More like this").
struct DeckPage: View {
    let source: String?
    @State private var tint: Color = Theme.coral
    var body: some View {
        DeckView(tint: $tint, initialSource: source)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(PoolBackground(tint: tint, strength: 0.6))
            .navigationBarTitleDisplayMode(.inline)
    }
}

// MARK: - Tiles

/// A Tidal song as a square tile with a play button, like the web's song tiles.
struct TPSongTile: View {
    let track: TPTrack
    var queue: [TPTrack] = []
    var note: String?
    var width: CGFloat = 150

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { DiscoverActions.play(track, queue: queue) } label: {
                ArtworkView(source: track.album?.cover.map { .tidepool($0) }, size: width, radius: 12)
                    .overlay(alignment: .bottomTrailing) {
                        Image(systemName: "play.fill").font(.system(size: 15, weight: .bold)).foregroundStyle(Theme.glassInk)
                            .frame(width: 40, height: 40).background(Theme.glass, in: Circle()).shadow(radius: 6).padding(8)
                    }
            }
            .buttonStyle(SquishStyle())
            .accessibilityLabel("Play \(track.title)")
            .contextMenu { TPTrackMenu(track: track) }
            Text(track.fullTitle).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
            Text(track.artistLine).font(.caption).foregroundStyle(Theme.ink2).lineLimit(1)
            if let note, !note.isEmpty { Text(note).font(.caption2).foregroundStyle(Theme.ink3).lineLimit(1) }
        }
        .frame(width: width, alignment: .leading)
    }
}

/// Holding a Tidal song: get it, or go to its album or artist.
struct TPTrackMenu: View {
    let track: TPTrack
    var body: some View {
        Button { DiscoverActions.play(track, queue: []) } label: { Label("Play", systemImage: "play") }
        if track.lib?.state != "full" {
            Button { Task { _ = await DiscoverActions.get(kind: "track", id: track.id) } } label: { Label("Get This Song", systemImage: "arrow.down") }
        }
        if let copy = TidalQueue.libraryCopy(track) { SongPlaylistItems(song: copy) }
        if let a = track.album { Button { Router.shared.go(.discoverAlbum(a.id)) } label: { Label("Go to Album", systemImage: "square.stack") } }
        if let artist = track.artists.first { Button { Router.shared.go(.tidalArtist(artist.id)) } label: { Label("Go to Artist", systemImage: "music.mic") } }
    }
}

struct TPPlaylistTile: View {
    let playlist: TPPlaylist
    var body: some View {
        NavigationLink(value: Route.tidalPlaylist(playlist.id)) {
            VStack(alignment: .leading, spacing: 6) {
                ArtworkView(source: playlist.image.map { .tidepool($0) }, size: 150, radius: 12)
                Text(playlist.title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                Text(playlist.byLine).font(.caption).foregroundStyle(Theme.ink2).lineLimit(1)
            }
            .frame(width: 150, alignment: .leading)
        }
        .buttonStyle(SquishStyle())
    }
}

struct TPMixTile: View {
    let mix: TPMix
    var body: some View {
        NavigationLink(value: Route.tidalMix(mix.id)) {
            VStack(alignment: .leading, spacing: 6) {
                ArtworkView(source: mix.image.map { .tidepool($0) }, size: 150, radius: 12)
                Text(mix.title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                Text(mix.subtitle ?? "Mix").font(.caption).foregroundStyle(Theme.ink2).lineLimit(1)
            }
            .frame(width: 150, alignment: .leading)
        }
        .buttonStyle(SquishStyle())
    }
}

struct TPArtistTile: View {
    let artist: TPArtist
    var size: CGFloat = 120
    var body: some View {
        NavigationLink(value: Route.tidalArtist(artist.id)) {
            VStack(spacing: 8) {
                ArtworkView(source: artist.picture.map { .tidepool($0) }, size: size, radius: size / 2)
                Text(artist.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
            }
            .frame(width: size)
        }
        .buttonStyle(SquishStyle())
    }
}

// MARK: - Tidal pages

/// A genre, mood or other Tidal browse page.
struct BrowseView: View {
    let path: String
    let title: String
    @State private var page: TPBrowsePage?
    @State private var error: String?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 30) {
                PageTitle(text: page?.title.isEmpty == false ? page!.title : title)
                if let page {
                    ForEach(page.sections) { BrowseSectionView(section: $0) }
                } else {
                    StateView(loading: error == nil, error: error) { Task { await load() } }
                }
            }
            .padding(.vertical, 12)
        }
        .background(PoolBackground(tint: Theme.glass, strength: 0.14))
        .navigationBarTitleDisplayMode(.inline)
        .task { if page == nil { await load() } }
    }

    private func load() async {
        do { page = try await AppSession.shared.api.send(TPBrowsePage.self, "/api/browse", query: ["path": path]); error = nil } catch { self.error = error.localizedDescription }
    }
}

struct BrowseSectionView: View {
    let section: TPBrowseSection
    var body: some View {
        switch section {
        case .albums(_, let t, let items):
            Shelf(title: t.isEmpty ? "Albums" : t) { ForEach(items) { TPAlbumCard(album: $0) } }
        case .tracks(_, let t, let items):
            VStack(alignment: .leading, spacing: 8) {
                ShelfHeader(title: t.isEmpty ? "Songs" : t)
                VStack(spacing: 0) { ForEach(items.prefix(10)) { TPTrackRow(track: $0, queue: items) } }
            }
        case .playlists(_, let t, let items):
            Shelf(title: t.isEmpty ? "Playlists" : t) { ForEach(items) { TPPlaylistTile(playlist: $0) } }
        case .artists(_, let t, let items):
            Shelf(title: t.isEmpty ? "Artists" : t) { ForEach(items) { TPArtistTile(artist: $0) } }
        case .mixes(_, let t, let items):
            Shelf(title: t.isEmpty ? "Mixes" : t) { ForEach(items) { TPMixTile(mix: $0) } }
        case .links(_, let t, let items):
            VStack(alignment: .leading, spacing: 12) {
                ShelfHeader(title: t.isEmpty ? "More to explore" : t)
                GenreGrid(links: items)
            }
        case .other:
            EmptyView()
        }
    }
}

/// A Tidal playlist or mix: play it, get songs from it.
struct TidalTracksView: View {
    enum Kind { case playlist, mix }
    let kind: Kind
    let id: String
    @State private var title = ""
    @State private var byLine: String?
    @State private var image: String?
    @State private var text: String?
    @State private var tracks: [TPTrack] = []
    @State private var loaded = false
    @State private var error: String?

    var body: some View {
        let source: ImagePipeline.Source? = image.map { .tidepool($0) }
        ScrollView {
            VStack(spacing: 20) {
                if loaded {
                    WebDetailHeader(art: source, kind: kind == .playlist ? "Playlist" : "Mix", title: title, subtitle: byLine, meta: "\(tracks.count) songs") {
                        HStack(spacing: 10) {
                            WebPill(title: "Play", systemImage: "play.fill", style: .lume) {
                                if let first = tracks.first { DiscoverActions.play(first, queue: tracks) }
                            }
                        }
                    }
                    if let text, !text.isEmpty {
                        Text(text).font(.callout).foregroundStyle(Theme.ink2).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20)
                    }
                    VStack(spacing: 0) { ForEach(tracks) { TPTrackRow(track: $0, queue: tracks) } }
                } else {
                    StateView(loading: error == nil, error: error) { Task { await load() } }
                }
            }
            .padding(.bottom, 30)
        }
        .modifier(ArtTint(source: source))
        .navigationBarTitleDisplayMode(.inline)
        .task { if !loaded { await load() } }
    }

    private func load() async {
        let api = AppSession.shared.api
        do {
            switch kind {
            case .playlist:
                let d = try await api.send(TPPlaylistDetail.self, "/api/playlist/\(id)")
                title = d.playlist.title; byLine = d.playlist.byLine; image = d.playlist.image; text = d.playlist.description; tracks = d.tracks
            case .mix:
                let d = try await api.send(TPMixDetail.self, "/api/mix/\(id)")
                title = d.mix.title; byLine = d.mix.subtitle; image = d.mix.image; tracks = d.tracks
            }
            loaded = true
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// An artist on Tidal: top songs, albums, singles and similar artists.
struct TidalArtistView: View {
    let artistID: String
    @State private var detail: TPArtistDetail?
    @State private var error: String?

    var body: some View {
        let source: ImagePipeline.Source? = detail?.artist.picture.map { .tidepool($0) }
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 26) {
                if let d = detail {
                    WebDetailHeader(art: source, round: true, kind: "Artist", title: d.artist.name, subtitle: nil,
                                    meta: d.artist.lib?.state == "full" ? "In your library" : nil) {
                        HStack(spacing: 10) {
                            WebPill(title: "Play", systemImage: "play.fill", style: .lume) {
                                if let first = d.topTracks.first { DiscoverActions.play(first, queue: d.topTracks) }
                            }
                            WebPill(title: "More like this", systemImage: "square.stack.3d.down.right") {
                                Router.shared.go(.deck("radio:artist:\(d.artist.id)"))
                            }
                        }
                    }
                    if let bio = d.bio, !bio.isEmpty {
                        Text(bio).font(.callout).foregroundStyle(Theme.ink2).lineLimit(6).padding(.horizontal, 16)
                    }
                    if !d.topTracks.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            ShelfHeader(title: "Top songs")
                            VStack(spacing: 0) { ForEach(d.topTracks.prefix(10)) { TPTrackRow(track: $0, queue: d.topTracks) } }
                        }
                    }
                    if !d.albums.isEmpty { Shelf(title: "Albums") { ForEach(d.albums) { TPAlbumCard(album: $0) } } }
                    if !d.singles.isEmpty { Shelf(title: "Singles and EPs") { ForEach(d.singles) { TPAlbumCard(album: $0) } } }
                    if !d.appearsOn.isEmpty { Shelf(title: "Appears on") { ForEach(d.appearsOn) { TPAlbumCard(album: $0) } } }
                    if !d.similar.isEmpty { Shelf(title: "Fans also like") { ForEach(d.similar) { TPArtistTile(artist: $0) } } }
                } else {
                    StateView(loading: error == nil, error: error) { Task { await load() } }
                }
            }
            .padding(.bottom, 30)
        }
        .modifier(ArtTint(source: source))
        .navigationBarTitleDisplayMode(.inline)
        .task { if detail == nil { await load() } }
    }

    private func load() async {
        do { detail = try await AppSession.shared.api.send(TPArtistDetail.self, "/api/artist/\(artistID)"); error = nil } catch { self.error = error.localizedDescription }
    }
}
