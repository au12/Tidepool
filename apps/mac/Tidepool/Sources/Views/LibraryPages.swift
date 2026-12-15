import SwiftUI

struct HomeView: View {
    @Environment(AppSession.self) private var session
    @Environment(Nav.self) private var nav
    @Environment(Player.self) private var player

    private struct Shelves {
        var recent: [Album]
        var newest: [Album]
        var frequent: [Album]
        var random: [Album]
        var isEmpty: Bool { recent.isEmpty && newest.isEmpty && frequent.isEmpty && random.isEmpty }
    }

    var body: some View {
        Loader(load: load, isEmpty: { $0.isEmpty }, emptyText: "Your library is empty.") { s in
            ScrollView {
                VStack(alignment: .leading, spacing: 30) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(greeting).font(.largeTitle.weight(.bold))
                        Spacer()
                        Button { player.shuffleAll() } label: { Label("Shuffle All", systemImage: "shuffle") }
                            .controlSize(.large)
                    }
                    if !s.recent.isEmpty { AlbumShelf(title: "Recently Played", albums: s.recent) }
                    if !s.newest.isEmpty { AlbumShelf(title: "Recently Added", albums: s.newest) { nav.selection = .albums } }
                    if !s.frequent.isEmpty { AlbumShelf(title: "Most Played", albums: s.frequent) }
                    if !s.random.isEmpty { AlbumShelf(title: "Rediscover", albums: s.random) }
                }
                .padding(24)
            }
        }
        .navigationTitle("Home")
    }

    private var greeting: String {
        let h = Calendar.current.component(.hour, from: Date())
        let part = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"
        if let name = session.me?.name.split(separator: " ").first { return "\(part), \(name)" }
        return part
    }

    private func load() async throws -> Shelves {
        async let recent = Library.albums("recent", size: 20)
        async let newest = Library.albums("newest", size: 20)
        async let frequent = Library.albums("frequent", size: 20)
        async let random = Library.albums("random", size: 20)
        return Shelves(recent: try await recent, newest: try await newest, frequent: try await frequent, random: try await random)
    }
}

struct AlbumsView: View {
    enum Sort: String, CaseIterable, Identifiable {
        case newest, alphabeticalByName, alphabeticalByArtist, recent, frequent, random
        var id: String { rawValue }
        var label: String {
            switch self {
            case .newest: return "Recently Added"
            case .alphabeticalByName: return "Title"
            case .alphabeticalByArtist: return "Artist"
            case .recent: return "Recently Played"
            case .frequent: return "Most Played"
            case .random: return "Random"
            }
        }
    }

    @AppStorage("mac.albums.sort") private var sort: Sort = .newest
    @State private var albums: [Album] = []
    @State private var loading = false
    @State private var done = false
    @State private var error: String?

    var body: some View {
        ScrollView {
            AlbumGrid(albums: albums) { Task { await more() } }
                .padding(24)
            if loading { ProgressView().padding() }
            if let error, albums.isEmpty {
                ContentUnavailableView("Couldn't load albums", systemImage: "exclamationmark.triangle", description: Text(error))
            }
        }
        .navigationTitle("Albums")
        .toolbar {
            ToolbarItem {
                Picker("Sort", selection: $sort) {
                    ForEach(Sort.allCases) { Text($0.label).tag($0) }
                }
                .pickerStyle(.menu)
                .help("Sort albums")
            }
        }
        .task(id: sort) {
            albums = []
            done = false
            await more()
        }
    }

    private func more() async {
        guard !loading, !done else { return }
        loading = true
        defer { loading = false }
        do {
            let page = try await Library.albums(sort.rawValue, size: 60, offset: albums.count)
            let known = Set(albums.map(\.id))
            albums += page.filter { !known.contains($0.id) }
            done = page.count < 60 || sort == .random
            error = nil
        } catch {
            self.error = error.localizedDescription
            done = true
        }
    }
}

struct ArtistsView: View {
    @Environment(Nav.self) private var nav

    var body: some View {
        Loader(load: { try await Library.artists() }, isEmpty: { $0.isEmpty }) { index in
            List {
                ForEach(index, id: \.name) { group in
                    Section(group.name) {
                        ForEach(group.artist ?? []) { a in
                            Button { nav.open(.artist(a.id)) } label: {
                                HStack(spacing: 10) {
                                    ArtworkView(coverArt: a.coverArt ?? a.id, size: 32, radius: 16)
                                    Text(a.name)
                                    Spacer()
                                    if let n = a.albumCount {
                                        Text(n == 1 ? "1 album" : "\(n) albums").foregroundStyle(.secondary)
                                    }
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .listStyle(.inset)
        }
        .navigationTitle("Artists")
    }
}

/// Every song. Navidrome returns them all for an empty search, a page at a time.
struct SongsView: View {
    @State private var songs: [Song] = []
    @State private var loading = false
    @State private var done = false
    @State private var library = LibraryEvents.shared

    var body: some View {
        VStack(spacing: 0) {
            if songs.isEmpty && loading {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                SongTable(songs: songs, context: "Songs")
                if !done {
                    HStack {
                        Text("\(songs.count) songs loaded").foregroundStyle(.secondary)
                        Spacer()
                        Button("Load More") { Task { await more() } }.disabled(loading)
                    }
                    .padding(8)
                }
            }
        }
        .navigationTitle("Songs")
        .task { if songs.isEmpty { await more() } }
        .onChange(of: library.version) { _, _ in
            // Tags changed: load the same number of songs again.
            let count = max(songs.count, 500)
            Task { await reload(count) }
        }
    }

    private func reload(_ count: Int) async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        var all: [Song] = []
        while all.count < count {
            let page = (try? await AppSession.shared.api.subsonic(SearchBody.self, "search3", [
                "query": "", "songCount": "500", "songOffset": String(all.count), "albumCount": "0", "artistCount": "0",
            ]).searchResult3?.song) ?? []
            all += page
            if page.count < 500 { done = true; break }
        }
        songs = all
    }

    private func more() async {
        guard !loading, !done else { return }
        loading = true
        defer { loading = false }
        let page = (try? await AppSession.shared.api.subsonic(SearchBody.self, "search3", [
            "query": "", "songCount": "500", "songOffset": String(songs.count), "albumCount": "0", "artistCount": "0",
        ]).searchResult3?.song) ?? []
        songs += page
        done = page.count < 500
    }
}

struct FavoritesView: View {
    @Environment(Favorites.self) private var favorites

    var body: some View {
        Loader(load: { try await Library.starred() }) { starred in
            VStack(alignment: .leading, spacing: 0) {
                if let albums = starred.album, !albums.isEmpty {
                    AlbumShelf(title: "Albums", albums: albums).padding([.horizontal, .top], 20).padding(.bottom, 12)
                    Divider()
                }
                let songs = starred.song ?? []
                if songs.isEmpty {
                    ContentUnavailableView("No favorite songs yet", systemImage: "heart", description: Text("Click the heart beside a song to add it here."))
                } else {
                    SongTable(songs: songs, context: "Favorites", kind: .favorites)
                }
            }
        }
        .navigationTitle("Favorites")
    }
}

struct PlaylistsView: View {
    @Environment(Nav.self) private var nav
    @State private var store = PlaylistStore.shared

    var body: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150, maximum: 220), spacing: 20, alignment: .top)], alignment: .leading, spacing: 22) {
                ForEach(store.items) { p in
                    VStack(alignment: .leading, spacing: 6) {
                        FlexibleArtwork(source: p.coverArt.map { .navidrome($0) }, radius: 6)
                        Text(p.name).font(.callout.weight(.medium)).lineLimit(1)
                        Text("\(p.songCount ?? 0) songs").font(.callout).foregroundStyle(.secondary)
                    }
                    .contentShape(Rectangle())
                    .onTapGesture { nav.selection = .playlist(p.id) }
                    .contextMenu {
                        Button("Play") { Task { await PlaylistStore.play(p.id) } }
                        Button("Shuffle") { Task { await PlaylistStore.play(p.id, shuffle: true) } }
                    }
                }
            }
            .padding(24)
        }
        .overlay {
            if store.items.isEmpty {
                ContentUnavailableView("No playlists yet", systemImage: "music.note.list", description: Text("Click New Playlist at the bottom of the sidebar, or press ⌘N."))
            }
        }
        .navigationTitle("Playlists")
        .toolbar {
            ToolbarItem {
                Button { nav.newPlaylistSongs = [] } label: { Label("New Playlist", systemImage: "plus") }
                    .help("New Playlist (⌘N)")
            }
        }
        .task { await store.refresh() }
    }
}

struct SearchView: View {
    @Environment(Nav.self) private var nav

    var body: some View {
        let q = nav.searchText.trimmingCharacters(in: .whitespaces)
        Group {
            if q.isEmpty {
                ContentUnavailableView("Search your library", systemImage: "magnifyingglass", description: Text("Type in the search field in the sidebar (⌘F)."))
            } else {
                SearchResults(query: q).id(q)
            }
        }
        .navigationTitle("Search")
    }
}

private struct SearchResults: View {
    let query: String
    @State private var result: SearchBody.Result?
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                if let r = result {
                    let artists = r.artist ?? [], albums = r.album ?? [], songs = r.song ?? []
                    if artists.isEmpty && albums.isEmpty && songs.isEmpty {
                        ContentUnavailableView.search(text: query)
                    }
                    if !songs.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Songs").font(.title2.weight(.semibold))
                            SongTable(songs: songs, context: "Search · \(query)", kind: .search, fitsRows: true)
                        }
                    }
                    if !artists.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Artists").font(.title2.weight(.semibold))
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(alignment: .top, spacing: 16) { ForEach(artists) { ArtistTile(artist: $0) } }
                            }
                        }
                    }
                    if !albums.isEmpty { AlbumShelf(title: "Albums", albums: albums) }
                } else if let error {
                    ContentUnavailableView("Search failed", systemImage: "exclamationmark.triangle", description: Text(error))
                } else {
                    ProgressView().frame(maxWidth: .infinity)
                }
            }
            .padding(24)
        }
        .task {
            // Wait for typing to pause before asking the server.
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled else { return }
            do { result = try await Library.search(query) } catch is CancellationError {} catch { self.error = error.localizedDescription }
        }
    }
}
