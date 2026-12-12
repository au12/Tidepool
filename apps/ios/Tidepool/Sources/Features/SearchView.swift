import SwiftUI

struct SearchView: View {
    @Environment(Player.self) private var player
    @Environment(Downloads.self) private var downloads
    @Environment(NetworkMonitor.self) private var net
    @State private var query = ""
    @State private var results = SearchBody.Result()
    @State private var loading = false
    @State private var error: String?
    @AppStorage("recentSearches") private var recentRaw = ""

    private var recents: [String] { recentRaw.split(separator: "\n").map(String.init) }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 22) {
                OfflineBanner()
                if query.trimmingCharacters(in: .whitespaces).isEmpty {
                    recentList
                } else if loading && isEmpty {
                    StateView(loading: true)
                } else if let error, isEmpty {
                    StateView(error: error)
                } else if isEmpty {
                    StateView(emptyTitle: "No matches for “\(query)” in your library.\nTry Discover to find it on Tidal.", emptySystemImage: "magnifyingglass")
                } else {
                    resultsList
                }
            }
            .padding(.vertical, 12)
        }
        .background(PoolBackground(tint: Theme.glass, strength: 0.1))
        .navigationTitle("Search")
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Artists, albums, songs")
        .onSubmit(of: .search) { remember(query) }
        .task(id: query) {
            let q = query.trimmingCharacters(in: .whitespaces)
            guard !q.isEmpty else { results = SearchBody.Result(); return }
            try? await Task.sleep(for: .milliseconds(280))
            guard !Task.isCancelled else { return }
            await search(q)
        }
    }

    private var isEmpty: Bool { (results.song ?? []).isEmpty && (results.album ?? []).isEmpty && (results.artist ?? []).isEmpty }

    @ViewBuilder private var recentList: some View {
        if !recents.isEmpty {
            HStack {
                Text("Recent searches").font(Theme.display(20)).foregroundStyle(Theme.ink)
                Spacer()
                Button("Clear") { recentRaw = "" }.font(.subheadline).foregroundStyle(Theme.glass)
            }
            .padding(.horizontal, 20)
            VStack(spacing: 0) {
                ForEach(recents, id: \.self) { r in
                    Button { query = r } label: {
                        HStack {
                            Image(systemName: "clock.arrow.circlepath").foregroundStyle(Theme.ink3)
                            Text(r).foregroundStyle(Theme.ink)
                            Spacer()
                        }
                        .padding(.horizontal, 20)
                        .padding(.vertical, 12)
                    }
                    .buttonStyle(RowStyle())
                }
            }
        } else {
            StateView(emptyTitle: "Search your whole library.", emptySystemImage: "magnifyingglass")
        }
    }

    @ViewBuilder private var resultsList: some View {
        if let artists = results.artist, !artists.isEmpty {
            Text("Artists").font(Theme.display(20)).foregroundStyle(Theme.ink).padding(.horizontal, 20)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 16) {
                    ForEach(artists) { ArtistCircle(artist: $0, size: 96) }
                }
                .padding(.horizontal, 20)
            }
            .simultaneousGesture(TapGesture().onEnded { remember(query) })
        }
        if let albums = results.album, !albums.isEmpty {
            Text("Albums").font(Theme.display(20)).foregroundStyle(Theme.ink).padding(.horizontal, 20)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 14) {
                    ForEach(albums) { AlbumCard(album: $0, width: 140) }
                }
                .padding(.horizontal, 20)
            }
            .simultaneousGesture(TapGesture().onEnded { remember(query) })
        }
        if let songs = results.song, !songs.isEmpty {
            Text("Songs").font(Theme.display(20)).foregroundStyle(Theme.ink).padding(.horizontal, 20)
            VStack(spacing: 0) {
                ForEach(Array(songs.enumerated()), id: \.element.id) { i, s in
                    SongRow(song: s) {
                        remember(query)
                        player.play(songs, startAt: i, context: "Search")
                    }
                }
            }
        }
    }

    private func search(_ q: String) async {
        loading = true
        defer { loading = false }
        if net.offline {
            let ql = q.lowercased()
            let songs = downloads.allSongs.filter { $0.title.lowercased().contains(ql) || ($0.artist ?? "").lowercased().contains(ql) || ($0.album ?? "").lowercased().contains(ql) }
            results = SearchBody.Result(song: songs, album: nil, artist: nil)
            return
        }
        do {
            results = try await Library.search(q)
            error = nil
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func remember(_ q: String) {
        let t = q.trimmingCharacters(in: .whitespaces)
        guard !t.isEmpty else { return }
        var list = recents.filter { $0.caseInsensitiveCompare(t) != .orderedSame }
        list.insert(t, at: 0)
        recentRaw = list.prefix(8).joined(separator: "\n")
    }
}
