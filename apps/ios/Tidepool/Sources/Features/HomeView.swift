import SwiftUI

struct HomeView: View {
    @Environment(AppSession.self) private var session
    @Environment(Player.self) private var player
    @Environment(Downloads.self) private var downloads
    @Environment(NetworkMonitor.self) private var net
    @Environment(AppSettings.self) private var settings

    @State private var recent: [Album] = []
    @State private var newest: [Album] = []
    @State private var frequent: [Album] = []
    @State private var rediscover: [Album] = []
    @State private var playlists: [Playlist] = []
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                header
                OfflineBanner()
                quickActions
                if loading && recent.isEmpty && newest.isEmpty {
                    StateView(loading: true).frame(height: 240)
                } else if let error, recent.isEmpty, newest.isEmpty {
                    StateView(error: error) { Task { await load() } }
                }
                if net.offline {
                    if !downloads.albums.isEmpty { downloadedRail }
                } else {
                    ForEach(visibleSections) { section in sectionView(section) }
                }
            }
            .padding(.vertical, 12)
            .padding(.bottom, 20)
        }
        .background(PoolBackground(tint: Theme.glass, strength: 0.16))
        .navigationTitle("")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink(value: Route.settings) {
                    Image(systemName: "gearshape").foregroundStyle(Theme.ink2)
                }
                .accessibilityLabel("Settings")
            }
        }
        .refreshable { await load() }
        .task { if recent.isEmpty { await load() } }
        .onChange(of: net.offline) { _, off in if !off { Task { await load() } } }
    }

    private var visibleSections: [HomeSection] {
        let all: [HomeSection] = settings.homeOrder.compactMap { HomeSection(rawValue: $0) }
        return all.filter { !settings.homeHidden.contains($0.rawValue) }
    }

    @ViewBuilder
    private func sectionView(_ section: HomeSection) -> some View {
        switch section {
        case .recent: rail(section.title, recent, type: "recent")
        case .newest: rail(section.title, newest, type: "newest")
        case .playlists: if !playlists.isEmpty { playlistRail }
        case .frequent: rail(section.title, frequent, type: "frequent")
        case .random: rail(section.title, rediscover, type: "random")
        case .downloaded: if !downloads.albums.isEmpty { downloadedRail }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(greeting).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.glass).textCase(.uppercase).tracking(1)
            Text(session.me.map { "Hi, \($0.name.split(separator: " ").first.map(String.init) ?? $0.name)" } ?? "Welcome back")
                .font(Theme.display(34, .heavy)).foregroundStyle(Theme.ink)
        }
        .padding(.horizontal, 20)
    }

    private var greeting: String {
        let h = Calendar.current.component(.hour, from: Date())
        switch h {
        case 5..<12: return "Good morning"
        case 12..<17: return "Good afternoon"
        case 17..<22: return "Good evening"
        default: return "Late night listening"
        }
    }

    private var quickActions: some View {
        HStack(spacing: 12) {
            QuickTile(title: "Shuffle all", systemImage: "shuffle", tint: Theme.coral) { player.shuffleAll() }
            NavigationLink(value: Route.favorites) {
                QuickTileLabel(title: "Favorites", systemImage: "heart.fill", tint: Theme.coral)
            }
            .buttonStyle(SquishStyle())
            NavigationLink(value: Route.downloads) {
                QuickTileLabel(title: "Downloads", systemImage: "arrow.down.circle.fill", tint: Theme.glass)
            }
            .buttonStyle(SquishStyle())
        }
        .padding(.horizontal, 20)
    }

    @ViewBuilder
    private func rail(_ title: String, _ albums: [Album], type: String) -> some View {
        if !albums.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                SectionHeader(title: title) { Router.shared.go(.albumList(type: type, title: title)) }
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: 14) {
                        ForEach(albums) { AlbumCard(album: $0) }
                    }
                    .padding(.horizontal, 20)
                }
            }
        }
    }

    private var playlistRail: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionHeader(title: "Your playlists") { Router.shared.go(.playlists) }
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 14) {
                    ForEach(playlists) { p in
                        NavigationLink(value: Route.playlist(p.id)) {
                            VStack(alignment: .leading, spacing: 6) {
                                ArtworkView(coverArt: p.coverArt, size: 150, radius: 12)
                                Text(p.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                                Text("\(p.songCount ?? 0) songs").font(.caption).foregroundStyle(Theme.ink2)
                            }
                            .frame(width: 150)
                        }
                        .buttonStyle(SquishStyle())
                    }
                }
                .padding(.horizontal, 20)
            }
        }
    }

    private var downloadedRail: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionHeader(title: "Downloaded") { Router.shared.go(.downloads) }
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 14) {
                    ForEach(downloads.albums.prefix(20)) { c in
                        NavigationLink(value: Route.album(c.id)) {
                            VStack(alignment: .leading, spacing: 6) {
                                ArtworkView(coverArt: c.coverArt, size: 150, radius: 12)
                                Text(c.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                                Text(c.artist ?? "").font(.caption).foregroundStyle(Theme.ink2).lineLimit(1)
                            }
                            .frame(width: 150)
                        }
                        .buttonStyle(SquishStyle())
                    }
                }
                .padding(.horizontal, 20)
            }
        }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            async let r = Library.albums("recent", size: 20)
            async let n = Library.albums("newest", size: 20)
            async let f = Library.albums("frequent", size: 20)
            async let x = Library.albums("random", size: 20)
            async let p = Library.playlists()
            recent = try await r
            newest = try await n
            frequent = (try? await f) ?? []
            rediscover = (try? await x) ?? []
            playlists = (try? await p) ?? []
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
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
