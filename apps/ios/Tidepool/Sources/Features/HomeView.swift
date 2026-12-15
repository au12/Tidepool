import SwiftUI

/// Home, laid out like the web's: a greeting, "Jump back in", then shelves of albums, playlists and finds.
/// The shelves can be reordered and hidden in Settings → Home.
struct HomeView: View {
    @Environment(AppSession.self) private var session
    @Environment(Player.self) private var player
    @Environment(Downloads.self) private var downloads
    @Environment(NetworkMonitor.self) private var net
    @Environment(AppSettings.self) private var settings

    @State private var recent: [Album] = []
    @State private var newest: [Album] = []
    @State private var frequent: [Album] = []
    @State private var starred: [Album] = []
    @State private var rediscover: [Album] = []
    @State private var playlists: [Playlist] = []
    @State private var finds: [TPFindItem] = []
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                VStack(alignment: .leading, spacing: 18) {
                    Text(webGreeting(session.me?.name))
                        .font(Theme.display(34, .heavy)).foregroundStyle(Theme.ink).lineLimit(2)
                        .padding(.horizontal, 16)
                    OfflineBanner()
                    if loading && lead == nil {
                        RoundedRectangle(cornerRadius: 28, style: .continuous).fill(Theme.surface.opacity(0.6)).frame(height: 230).padding(.horizontal, 12)
                    } else if let lead {
                        JumpBackIn(album: lead, fresh: recent.isEmpty)
                    } else if let error {
                        StateView(error: error) { Task { await load() } }
                    } else if !net.offline {
                        StateView(emptyTitle: "Your library is empty. Once Navidrome has scanned some music, it shows up here.", emptySystemImage: "music.note.house")
                    }
                }
                if net.offline {
                    if !downloads.albums.isEmpty { downloadedShelf }
                } else {
                    ForEach(visibleSections) { section in sectionView(section) }
                    if lead != nil { findSomethingNew }
                }
            }
            .padding(.top, 4)
            .padding(.bottom, 24)
        }
        .background(PoolBackground(tint: Theme.glass, strength: 0.14))
        .tidepoolBar()
        .refreshable { await load() }
        .task { if recent.isEmpty && newest.isEmpty { await load() } }
        .onChange(of: net.offline) { _, off in if !off { Task { await load() } } }
    }

    private var lead: Album? { recent.first ?? newest.first }

    private var visibleSections: [HomeSection] {
        let all: [HomeSection] = settings.homeOrder.compactMap { HomeSection(rawValue: $0) }
        return all.filter { !settings.homeHidden.contains($0.rawValue) }
    }

    @ViewBuilder
    private func sectionView(_ section: HomeSection) -> some View {
        switch section {
        case .newest: albumShelf(section.title, newest, type: "newest")
        case .recent: albumShelf(section.title, recent, type: "recent")
        case .playlists: if !playlists.isEmpty { playlistShelf }
        case .frequent: albumShelf(section.title, frequent, type: "frequent")
        case .starred: albumShelf(section.title, starred, type: "starred")
        case .finds: if !finds.isEmpty { findsShelf }
        case .random: albumShelf(section.title, rediscover, type: "random")
        case .downloaded: if !downloads.albums.isEmpty { downloadedShelf }
        }
    }

    @ViewBuilder
    private func albumShelf(_ title: String, _ albums: [Album], type: String) -> some View {
        if !albums.isEmpty {
            Shelf(title: title, onAction: { Router.shared.go(.albumList(type: type, title: title)) }) {
                ForEach(albums) { AlbumCard(album: $0) }
            }
        }
    }

    private var playlistShelf: some View {
        Shelf(title: "Your playlists", onAction: { Router.shared.go(.playlists) }) {
            ForEach(playlists.prefix(18)) { PlaylistCard(playlist: $0) }
        }
    }

    private var findsShelf: some View {
        Shelf(title: "Today’s finds", onAction: { Router.shared.tab = .discover }) {
            ForEach(finds.prefix(12), id: \.track.id) { f in TPSongTile(track: f.track, queue: finds.map(\.track)) }
        }
    }

    private var downloadedShelf: some View {
        Shelf(title: "Downloaded", onAction: { Router.shared.go(.downloads) }) {
            ForEach(downloads.albums.prefix(20)) { c in
                NavigationLink(value: Route.album(c.id)) {
                    VStack(alignment: .leading, spacing: 6) {
                        ArtworkView(coverArt: c.coverArt, size: 150, radius: 12)
                        Text(c.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                        Text(c.artist ?? "").font(.caption).foregroundStyle(Theme.ink2).lineLimit(1)
                    }
                    .frame(width: 150, alignment: .leading)
                }
                .buttonStyle(SquishStyle())
            }
        }
    }

    /// The card at the bottom that leads into the swipe deck.
    private var findSomethingNew: some View {
        Button { Router.shared.go(.deck(nil)) } label: {
            HStack(spacing: 16) {
                Image(systemName: "square.stack.3d.down.right").font(.system(size: 28, weight: .semibold))
                VStack(alignment: .leading, spacing: 3) {
                    Text("Find something new").font(Theme.display(20, .bold))
                    Text("Swipe through songs picked from what you play, and get the ones you like.")
                        .font(.subheadline).foregroundStyle(.white.opacity(0.8)).multilineTextAlignment(.leading)
                }
                Spacer(minLength: 0)
            }
            .foregroundStyle(.white)
            .padding(20)
            .background(DialBackground())
        }
        .buttonStyle(SquishStyle())
        .padding(.horizontal, 12)
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            async let r = Library.albums("recent", size: 18)
            async let n = Library.albums("newest", size: 18)
            async let f = Library.albums("frequent", size: 18)
            async let st = Library.albums("starred", size: 18)
            async let x = Library.albums("random", size: 18)
            async let p = Library.playlists()
            recent = try await r
            newest = try await n
            frequent = (try? await f) ?? []
            starred = (try? await st) ?? []
            rediscover = (try? await x) ?? []
            playlists = (try? await p) ?? []
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
        if !net.offline {
            finds = (try? await session.api.send(TPForYou.self, "/api/foryou"))?.finds ?? finds
        }
    }
}

/// "Jump back in": the last album you played, on the hero gradient, with Play and Shuffle my library.
struct JumpBackIn: View {
    let album: Album
    let fresh: Bool
    @Environment(Player.self) private var player

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            NavigationLink(value: Route.album(album.id)) {
                ArtworkView(coverArt: album.coverArt, size: 144, radius: 14, shadow: true)
            }
            .buttonStyle(SquishStyle())
            VStack(alignment: .leading, spacing: 4) {
                Text(fresh ? "NEW IN YOUR LIBRARY" : "JUMP BACK IN").font(.caption.weight(.bold)).tracking(1).foregroundStyle(.white.opacity(0.8))
                NavigationLink(value: Route.album(album.id)) {
                    Text(album.name).font(Theme.display(30, .heavy)).foregroundStyle(.white).lineLimit(2).multilineTextAlignment(.leading)
                }
                Text([album.artist, album.year.map { String($0) }].compactMap { $0 }.joined(separator: " · "))
                    .foregroundStyle(.white.opacity(0.85)).lineLimit(1)
            }
            HStack(spacing: 8) {
                WebPill(title: "Play", systemImage: "play.fill", style: .lume) { playAlbum() }
                WebPill(title: "Shuffle my library", systemImage: "shuffle", style: .onHero) { player.shuffleAll() }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .background(DialBackground())
        .padding(.horizontal, 12)
    }

    private func playAlbum() {
        Task {
            do { player.play(try await Library.album(album.id).song ?? [], context: album.name) } catch { Toast.show(error.localizedDescription) }
        }
    }
}

/// A playlist on a shelf: its art, name and how many songs.
struct PlaylistCard: View {
    let playlist: Playlist
    var body: some View {
        NavigationLink(value: Route.playlist(playlist.id)) {
            VStack(alignment: .leading, spacing: 6) {
                ArtworkView(coverArt: playlist.coverArt, size: 150, radius: 12)
                Text(playlist.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                Text([playlist.songCount.map { "\($0) songs" }, playlist.owner].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(Theme.ink2).lineLimit(1)
            }
            .frame(width: 150, alignment: .leading)
        }
        .buttonStyle(SquishStyle())
    }
}

struct QuickTile: View {
    let title: String
    let systemImage: String
    let tint: Color
    let action: () -> Void
    var body: some View {
        Button(action: { Haptics.tap(); action() }) { QuickTileLabel(title: title, systemImage: systemImage, tint: tint) }
            .buttonStyle(SquishStyle())
    }
}

struct QuickTileLabel: View {
    let title: String
    let systemImage: String
    let tint: Color
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Image(systemName: systemImage).font(.system(size: 20, weight: .semibold)).foregroundStyle(tint)
            Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1).minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Theme.surface.opacity(0.75), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.line, lineWidth: 0.5))
    }
}
