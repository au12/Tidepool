import SwiftUI

struct LibraryView: View {
    @Environment(Downloads.self) private var downloads
    @Environment(Favorites.self) private var favorites

    var body: some View {
        List {
            Section {
                row("Playlists", "music.note.list", .playlists)
                row("Artists", "music.mic", .artists)
                row("Albums", "square.stack", .albumList(type: "alphabeticalByName", title: "Albums"))
                row("Genres", "guitars", .genres)
                row("Favorites", "heart", .favorites, detail: favorites.songs.isEmpty ? nil : "\(favorites.songs.count)")
                row("Family", "person.2", .family)
                row("Radio", "dot.radiowaves.left.and.right", .radio)
                row("Downloads", "arrow.down.circle", .downloads, detail: downloads.activeCount > 0 ? "\(downloads.activeCount) in progress" : nil)
            }
            .listRowBackground(Theme.surface.opacity(0.6))
            Section("Recently added") {
                RecentlyAddedGrid()
                    .listRowInsets(EdgeInsets(top: 12, leading: 0, bottom: 12, trailing: 0))
                    .listRowBackground(Color.clear)
            }
        }
        .scrollContentBackground(.hidden)
        .background(PoolBackground(tint: Theme.glass, strength: 0.1))
        .navigationTitle("Library")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink(value: Route.settings) { Image(systemName: "gearshape").foregroundStyle(Theme.ink2) }
            }
        }
    }

    private func row(_ title: String, _ icon: String, _ route: Route, detail: String? = nil) -> some View {
        NavigationLink(value: route) {
            HStack(spacing: 14) {
                Image(systemName: icon).font(.system(size: 18, weight: .semibold)).foregroundStyle(Theme.glass).frame(width: 28)
                Text(title).font(.body.weight(.medium)).foregroundStyle(Theme.ink)
                Spacer()
                if let detail { Text(detail).font(.subheadline).foregroundStyle(Theme.ink3) }
            }
            .padding(.vertical, 6)
        }
    }
}

private struct RecentlyAddedGrid: View {
    @State private var albums: [Album] = []
    private let cols = [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)]
    var body: some View {
        LazyVGrid(columns: cols, spacing: 18) {
            ForEach(albums) { AlbumCard(album: $0, width: nil) }
        }
        .padding(.horizontal, 4)
        .task { albums = (try? await Library.albums("newest", size: 12)) ?? [] }
    }
}

/// A paged album grid with sorting.
struct AlbumGridView: View {
    let type: String
    let title: String
    @State private var sort: String
    @State private var albums: [Album] = []
    @State private var loading = false
    @State private var done = false
    @State private var error: String?
    private let cols = [GridItem(.adaptive(minimum: 150), spacing: 16)]

    init(type: String, title: String) {
        self.type = type
        self.title = title
        _sort = State(initialValue: type)
    }

    private let sorts: [(String, String)] = [
        ("alphabeticalByName", "Title"), ("alphabeticalByArtist", "Artist"), ("newest", "Recently added"),
        ("recent", "Recently played"), ("frequent", "Most played"), ("random", "Random"),
    ]

    var body: some View {
        ScrollView {
            LazyVGrid(columns: cols, spacing: 20) {
                ForEach(albums) { a in
                    AlbumCard(album: a, width: nil)
                        .onAppear { if a.id == albums.last?.id { Task { await more() } } }
                }
            }
            .padding(20)
            if loading { ProgressView().tint(Theme.glass).padding() }
            if let error, albums.isEmpty { StateView(error: error) { Task { await reload() } } }
        }
        .background(PoolBackground(tint: Theme.glass, strength: 0.08))
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.large)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Picker("Sort", selection: $sort) {
                        ForEach(sorts, id: \.0) { Text($0.1).tag($0.0) }
                    }
                } label: { Image(systemName: "arrow.up.arrow.down") }
            }
        }
        .task(id: sort) { await reload() }
    }

    private func reload() async {
        albums = []
        done = false
        await more()
    }

    private func more() async {
        guard !loading, !done else { return }
        loading = true
        defer { loading = false }
        do {
            let page = try await Library.albums(sort, size: 60, offset: albums.count)
            albums += page.filter { a in !albums.contains { $0.id == a.id } }
            done = page.count < 60 || sort == "random"
            error = nil
        } catch {
            self.error = error.localizedDescription
            done = true
        }
    }
}

struct ArtistsView: View {
    @State private var index: [ArtistIndex] = []
    @State private var error: String?
    @State private var filter = ""

    var body: some View {
        List {
            ForEach(filtered, id: \.name) { section in
                Section(section.name) {
                    ForEach(section.artist ?? []) { a in
                        NavigationLink(value: Route.artist(a.id)) {
                            HStack(spacing: 12) {
                                ArtworkView(coverArt: a.coverArt, size: 44, radius: 22)
                                VStack(alignment: .leading) {
                                    Text(a.name).foregroundStyle(Theme.ink)
                                    if let c = a.albumCount { Text("\(c) album\(c == 1 ? "" : "s")").font(.caption).foregroundStyle(Theme.ink3) }
                                }
                            }
                        }
                        .listRowBackground(Color.clear)
                    }
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(PoolBackground(tint: Theme.glass, strength: 0.08))
        .overlay { if index.isEmpty { StateView(loading: error == nil, error: error) } }
        .searchable(text: $filter, prompt: "Filter artists")
        .navigationTitle("Artists")
        .task {
            do { index = try await Library.artists() } catch { self.error = error.localizedDescription }
        }
    }

    private var filtered: [ArtistIndex] {
        guard !filter.isEmpty else { return index }
        return index.compactMap { s in
            let a = (s.artist ?? []).filter { $0.name.localizedCaseInsensitiveContains(filter) }
            return a.isEmpty ? nil : ArtistIndex(name: s.name, artist: a)
        }
    }
}

struct PlaylistsView: View {
    @State private var playlists: [Playlist] = []
    @State private var error: String?
    @State private var loaded = false

    var body: some View {
        List {
            Button { PlaylistActions.createWith([]); Task { try? await Task.sleep(for: .seconds(2)); await load() } } label: {
                Label("New Playlist", systemImage: "plus.circle.fill").foregroundStyle(Theme.glass)
            }
            .listRowBackground(Color.clear)
            ForEach(playlists) { p in
                NavigationLink(value: Route.playlist(p.id)) {
                    HStack(spacing: 12) {
                        ArtworkView(coverArt: p.coverArt, size: 56, radius: 9)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(p.name).foregroundStyle(Theme.ink)
                            Text("\(p.songCount ?? 0) songs" + (p.duration.map { " · \(formatLongDuration($0))" } ?? "")).font(.caption).foregroundStyle(Theme.ink3)
                        }
                    }
                }
                .listRowBackground(Color.clear)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(PoolBackground(tint: Theme.glass, strength: 0.08))
        .overlay { if playlists.isEmpty { StateView(loading: !loaded, error: error, emptyTitle: loaded ? "No playlists yet." : nil) } }
        .navigationTitle("Playlists")
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        do { playlists = try await Library.playlists(); error = nil } catch { self.error = error.localizedDescription }
        loaded = true
    }
}

struct FavoritesView: View {
    @Environment(Favorites.self) private var favorites
    @Environment(Player.self) private var player
    @Environment(Downloads.self) private var downloads

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 12) {
                    PillButton(title: "Play", systemImage: "play.fill", filled: true) { player.play(favorites.songs, context: "Favorites") }
                    PillButton(title: "Shuffle", systemImage: "shuffle") { player.play(favorites.songs, shuffle: true, context: "Favorites") }
                    Spacer()
                    TideDownloadButton(progress: downloads.groupProgress(favorites.songs), size: 40) {
                        downloads.download(favorites.songs)
                    }
                }
                .padding(.horizontal, 20)
                .disabled(favorites.songs.isEmpty)
                LazyVStack(spacing: 0) {
                    ForEach(Array(favorites.songs.enumerated()), id: \.element.id) { i, s in
                        SongRow(song: s) { player.play(favorites.songs, startAt: i, context: "Favorites") }
                    }
                }
                if favorites.songs.isEmpty {
                    StateView(emptyTitle: "Tap the heart on any song to keep it here.", emptySystemImage: "heart")
                }
            }
            .padding(.vertical, 12)
        }
        .background(PoolBackground(tint: Theme.coral, strength: 0.22))
        .navigationTitle("Favorites")
        .refreshable { await favorites.refresh() }
    }
}

struct PillButton: View {
    let title: String
    let systemImage: String
    var filled = false
    let action: () -> Void
    var body: some View {
        Button(action: { Haptics.tap(); action() }) {
            Label(title, systemImage: systemImage)
                .font(.subheadline.weight(.bold))
                .padding(.horizontal, 18)
                .frame(height: 40)
                .foregroundStyle(filled ? Theme.glassInk : Theme.ink)
                .background(filled ? Theme.glass : Theme.surface2, in: Capsule())
        }
        .buttonStyle(SquishStyle())
    }
}
