import SwiftUI

/// The Library tab, like the web's: a list of places, then what was added lately.
struct LibraryView: View {
    @Environment(Downloads.self) private var downloads
    @Environment(Favorites.self) private var favorites

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                PageTitle(text: "Library").padding(.bottom, 14)
                VStack(spacing: 0) {
                    row("Playlists", "music.note.list", .playlists)
                    row("Albums", "square.stack", .albumList(type: "alphabeticalByName", title: "Albums"))
                    row("Artists", "music.mic", .artists)
                    row("Songs", "music.note", .songs)
                    row("Genres", "guitars", .genres)
                    row("Favorites", "heart", .favorites, detail: favorites.songs.isEmpty ? nil : "\(favorites.songs.count)")
                    row("Family", "person.2", .family)
                    row("Radio", "dot.radiowaves.left.and.right", .radio)
                    row("Downloads", "arrow.down.circle", .downloads, detail: downloads.activeCount > 0 ? "\(downloads.activeCount) in progress" : nil, last: true)
                }
                .padding(.horizontal, 16)
                RecentlyAddedGrid().padding(.top, 34)
            }
            .padding(.top, 4)
            .padding(.bottom, 24)
        }
        .background(PoolBackground(tint: Theme.glass, strength: 0.1))
        .tidepoolBar()
    }

    private func row(_ title: String, _ icon: String, _ route: Route, detail: String? = nil, last: Bool = false) -> some View {
        NavigationLink(value: route) {
            HStack(spacing: 16) {
                Image(systemName: icon).font(.system(size: 19, weight: .regular)).foregroundStyle(Theme.ink).frame(width: 28)
                Text(title).font(.title3.weight(.semibold)).foregroundStyle(Theme.ink)
                Spacer()
                if let detail { Text(detail).font(.subheadline).foregroundStyle(Theme.ink3) }
                Image(systemName: "chevron.right").font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.ink3)
            }
            .frame(height: 56)
            .contentShape(Rectangle())
            .overlay(alignment: .bottom) { if !last { Rectangle().fill(Theme.line).frame(height: 1) } }
        }
        .buttonStyle(RowStyle())
    }
}

private struct RecentlyAddedGrid: View {
    @State private var albums: [Album] = []
    private let cols = [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)]
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !albums.isEmpty {
                ShelfHeader(title: "Recently added", onAction: { Router.shared.go(.albumList(type: "newest", title: "Recently added")) })
            }
            LazyVGrid(columns: cols, spacing: 18) {
                ForEach(albums) { AlbumCard(album: $0, width: nil) }
            }
            .padding(.horizontal, 16)
        }
        .task { albums = (try? await Library.albums("newest", size: 12)) ?? [] }
    }
}

/// Every song in the library, A to Z by title, with the A–Z bar to jump. Navidrome hands songs out
/// in the order they were added, so the whole list is loaded (500 at a time) and sorted here; it's
/// kept for the session so coming back is instant.
@MainActor
final class AllSongsCache {
    static let shared = AllSongsCache()
    var songs: [Song] = []
    var done = false
    var loadedAt = Date.distantPast
}

struct SongsView: View {
    @Environment(Player.self) private var player
    @State private var songs: [Song] = AllSongsCache.shared.songs
    @State private var loaded = AllSongsCache.shared.songs.count
    @State private var loading = false
    @State private var error: String?
    @State private var selection = SelectionState()

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    PageTitle(text: "Songs").padding(.bottom, 12)
                    HStack(spacing: 10) {
                        WebPill(title: "Shuffle all", systemImage: "shuffle", style: .lume) { player.shuffleAll() }
                        if loading {
                            ProgressView().tint(Theme.glass)
                            Text("Loading \(loaded) songs…").font(.caption).foregroundStyle(Theme.ink3)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 12)
                    ForEach(Array(songs.enumerated()), id: \.element.id) { i, s in
                        SongRow(song: s, selecting: selection.on, selected: selection.picked.contains(i), onHold: { selection.hold(i) }) {
                            if selection.on { selection.toggle(i) } else { player.play(songs, startAt: i, context: "Songs") }
                        }
                        .id(s.id)
                        .padding(.trailing, 18)
                    }
                    if let error, songs.isEmpty { StateView(error: error) { Task { await loadAll(force: true) } } }
                }
                .padding(.vertical, 8)
            }
            .overlay(alignment: .trailing) {
                if songs.count > 30 {
                    AlphaScrubber(available: Set(songs.map { AlphaIndex.letter($0.title) })) { l in
                        if let i = AlphaIndex.firstIndex(of: l, in: songs, name: { $0.title }) { proxy.scrollTo(songs[i].id, anchor: .top) }
                    }
                    .padding(.vertical, 40)
                }
            }
        }
        .background(PoolBackground(tint: Theme.glass, strength: 0.08))
        .navigationBarTitleDisplayMode(.inline)
        .selectionBar($selection, all: songs)
        .task { await loadAll(force: false) }
        .refreshable { await loadAll(force: true) }
    }

    private func sorted(_ list: [Song]) -> [Song] {
        list.map { (AlphaIndex.sortKey($0.title), $0) }
            .sorted { $0.0.localizedStandardCompare($1.0) == .orderedAscending }
            .map(\.1)
    }

    private func loadAll(force: Bool) async {
        let cache = AllSongsCache.shared
        if !force, cache.done, Date().timeIntervalSince(cache.loadedAt) < 3600 { songs = cache.songs; return }
        guard !loading else { return }
        loading = true
        defer { loading = false }
        var all: [Song] = []
        var seen = Set<String>()
        var offset = 0
        do {
            while true {
                let page = try await Library.allSongs(offset: offset, size: 500)
                offset += page.count
                for s in page where seen.insert(s.id).inserted { all.append(s) }
                loaded = all.count
                // Show the first pages straight away; afterwards update every few pages.
                if all.count <= 1000 || all.count % 2500 < 500 { songs = sorted(all) }
                if page.count < 500 { break }
            }
            trace("songs set")
            songs = sorted(all)
            cache.songs = songs
            cache.done = true
            cache.loadedAt = Date()
            error = nil
        } catch {
            if !all.isEmpty { songs = sorted(all) }
            self.error = error.localizedDescription
        }
    }
}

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

    /// What the A–Z bar goes by (nil when the order isn't alphabetical).
    private var scrubName: ((Album) -> String)? {
        switch sort {
        case "alphabeticalByName": return { $0.name }
        case "alphabeticalByArtist": return { $0.artist ?? "" }
        default: return nil
        }
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVGrid(columns: cols, spacing: 20) {
                    ForEach(albums) { a in
                        AlbumCard(album: a, width: nil)
                            .id(a.id)
                            .onAppear { if a.id == albums.last?.id { Task { await more() } } }
                    }
                }
                .padding(.leading, 20)
                .padding(.trailing, scrubName == nil ? 20 : 30)
                .padding(.vertical, 20)
                if loading { ProgressView().tint(Theme.glass).padding() }
                if let error, albums.isEmpty { StateView(error: error) { Task { await reload() } } }
            }
            .overlay(alignment: .trailing) {
                if let name = scrubName, albums.count > 12 {
                    AlphaScrubber(available: Set(albums.map { AlphaIndex.letter(name($0)) }).union(done ? [] : Set(AlphaIndex.letters))) { l in
                        Task { await jump(to: l, name: name, proxy: proxy) }
                    }
                    .padding(.vertical, 40)
                }
            }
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

    /// Loads further pages until the letter shows up (the list comes sorted from Navidrome), then scrolls there.
    private func jump(to letter: String, name: @escaping (Album) -> String, proxy: ScrollViewProxy) async {
        let r = AlphaIndex.rank(letter)
        var guardPages = 0
        while !done, guardPages < 60, (albums.last.map { AlphaIndex.rank(AlphaIndex.letter(name($0))) } ?? -1) < r {
            await more(size: 300)
            guardPages += 1
        }
        if let i = AlphaIndex.firstIndex(of: letter, in: albums, name: name) {
            withAnimation(.none) { proxy.scrollTo(albums[i].id, anchor: .top) }
        }
    }

    private func reload() async {
        albums = []
        done = false
        await more()
    }

    private func more(size: Int = 60) async {
        guard !loading, !done else { return }
        loading = true
        defer { loading = false }
        do {
            let page = try await Library.albums(sort, size: size, offset: albums.count)
            albums += page.filter { a in !albums.contains { $0.id == a.id } }
            done = page.count < size || sort == "random"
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
        ScrollViewReader { proxy in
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
                        .id(a.id)
                        .listRowBackground(Color.clear)
                    }
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .overlay(alignment: .trailing) {
            if filter.isEmpty, index.count > 3 {
                AlphaScrubber(available: Set(index.map { AlphaIndex.letter($0.name) })) { l in
                    let r = AlphaIndex.rank(l)
                    if let s = index.first(where: { AlphaIndex.rank(AlphaIndex.letter($0.name)) >= r }), let first = s.artist?.first {
                        proxy.scrollTo(first.id, anchor: .top)
                    }
                }
                .padding(.vertical, 30)
            }
        }
        }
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
    @State private var selection = SelectionState()
    @AppStorage("favorites.sort") private var sort = "recent"

    /// Newest first as Navidrome keeps them, or A to Z by title or artist (with the A–Z bar).
    private var songs: [Song] {
        switch sort {
        case "title": return favorites.songs.sorted { AlphaIndex.sortKey($0.title).localizedStandardCompare(AlphaIndex.sortKey($1.title)) == .orderedAscending }
        case "artist": return favorites.songs.sorted { AlphaIndex.sortKey($0.artistLine).localizedStandardCompare(AlphaIndex.sortKey($1.artistLine)) == .orderedAscending }
        default: return favorites.songs
        }
    }

    var body: some View {
        let songs = self.songs
        ScrollViewReader { proxy in
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 12) {
                    PillButton(title: "Play", systemImage: "play.fill", filled: true) { player.play(songs, context: "Favorites") }
                    PillButton(title: "Shuffle", systemImage: "shuffle") { player.play(songs, shuffle: true, context: "Favorites") }
                    Spacer()
                    TideDownloadButton(progress: downloads.groupProgress(favorites.songs), size: 40) {
                        downloads.download(favorites.songs)
                    }
                }
                .padding(.horizontal, 20)
                .disabled(favorites.songs.isEmpty)
                LazyVStack(spacing: 0) {
                    ForEach(Array(songs.enumerated()), id: \.element.id) { i, s in
                        SongRow(song: s, selecting: selection.on, selected: selection.picked.contains(i), onHold: { selection.hold(i) }) {
                            if selection.on { selection.toggle(i) } else { player.play(songs, startAt: i, context: "Favorites") }
                        }
                        .id(s.id)
                        .padding(.trailing, sort == "recent" ? 0 : 18)
                    }
                }
                if favorites.songs.isEmpty {
                    StateView(emptyTitle: "Tap the heart on any song to keep it here.", emptySystemImage: "heart")
                }
            }
            .padding(.vertical, 12)
        }
        .overlay(alignment: .trailing) {
            if sort != "recent", songs.count > 20 {
                let name: (Song) -> String = sort == "title" ? { $0.title } : { $0.artistLine }
                AlphaScrubber(available: Set(songs.map { AlphaIndex.letter(name($0)) })) { l in
                    if let i = AlphaIndex.firstIndex(of: l, in: songs, name: name) { proxy.scrollTo(songs[i].id, anchor: .top) }
                }
                .padding(.vertical, 40)
            }
        }
        }
        .background(PoolBackground(tint: Theme.coral, strength: 0.22))
        .navigationTitle("Favorites")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Picker("Sort", selection: $sort) {
                        Text("Recently added").tag("recent")
                        Text("Title").tag("title")
                        Text("Artist").tag("artist")
                    }
                } label: { Image(systemName: "arrow.up.arrow.down") }
            }
        }
        .selectionBar($selection, all: songs)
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
