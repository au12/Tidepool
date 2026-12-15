import SwiftUI

/// Every song in the library, with the column browser above it (like iTunes and Swinsian):
/// pick genres, then artists, then albums, and the list below shows just those songs.
/// Navidrome returns all songs for an empty search, a page at a time; they load in the background.
struct SongsView: View {
    @State private var songs: [Song] = []
    @State private var loading = false
    @State private var done = false
    @State private var failed: String?
    @State private var library = LibraryEvents.shared
    @AppStorage("mac.songs.columnBrowser") private var showBrowser = true
    @State private var genres = Set<String>()
    @State private var artists = Set<String>()
    @State private var albums = Set<String>()

    var body: some View {
        Group {
            if songs.isEmpty && loading {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if songs.isEmpty, let failed {
                ContentUnavailableView("Couldn't load your songs", systemImage: "exclamationmark.triangle", description: Text(failed))
            } else {
                let b = BrowserLists(songs: songs, genres: genres, artists: artists, albums: albums)
                VSplitView {
                    if showBrowser {
                        HStack(spacing: 0) {
                            BrowserColumn(title: "Genres", items: b.genreItems, selection: $genres)
                            Divider()
                            BrowserColumn(title: "Artists", items: b.artistItems, selection: $artists)
                            Divider()
                            BrowserColumn(title: "Albums", items: b.albumItems, selection: $albums)
                        }
                        .frame(minHeight: 110, idealHeight: 190, maxHeight: 420)
                    }
                    VStack(spacing: 0) {
                        SongTable(songs: b.songs, context: "Songs")
                        if !done || b.songs.count != songs.count {
                            HStack {
                                Text(status(b.songs.count)).foregroundStyle(.secondary)
                                if loading { ProgressView().controlSize(.small) }
                                Spacer()
                            }
                            .font(.callout)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                        }
                    }
                    .frame(minHeight: 200)
                }
                // Picking a genre or artist drops picks further right that no longer fit.
                .onChange(of: genres) { _, _ in prune() }
                .onChange(of: artists) { _, _ in prune() }
            }
        }
        .navigationTitle("Songs")
        .toolbar {
            ToolbarItem {
                Toggle(isOn: $showBrowser) { Label("Column Browser", systemImage: "rectangle.split.3x1") }
                    .help(showBrowser ? "Hide the Column Browser (⌘B)" : "Show the Column Browser (⌘B)")
            }
        }
        .task { if songs.isEmpty { await loadAll() } }
        .onChange(of: library.version) { _, _ in Task { await loadAll() } }
    }

    private func status(_ shown: Int) -> String {
        let total = done ? "\(songs.count) songs" : "\(songs.count) songs loaded so far"
        return shown == songs.count ? total : "\(shown) of \(total)"
    }

    private func prune() {
        let b = BrowserLists(songs: songs, genres: genres, artists: [], albums: [])
        let a = artists.intersection(b.artistItems.map(\.key))
        if a != artists { artists = a }
        let c = BrowserLists(songs: songs, genres: genres, artists: artists, albums: [])
        let al = albums.intersection(c.albumItems.map(\.key))
        if al != albums { albums = al }
    }

    /// Loads every song, 500 at a time, showing them as they come.
    private func loadAll() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        var all: [Song] = []
        let first = songs.isEmpty
        while true {
            do {
                let page = try await AppSession.shared.api.subsonic(SearchBody.self, "search3", [
                    "query": "", "songCount": "500", "songOffset": String(all.count), "albumCount": "0", "artistCount": "0",
                ]).searchResult3?.song ?? []
                all += page
                if first { songs = all }
                if page.count < 500 { break }
            } catch {
                failed = error.localizedDescription
                break
            }
        }
        songs = all
        done = failed == nil
    }
}

/// The browser's three lists and the songs that fit the picks.
private struct BrowserLists {
    struct Item: Identifiable, Hashable {
        let key: String
        let name: String
        var id: String { key }
    }

    let genreItems: [Item]
    let artistItems: [Item]
    let albumItems: [Item]
    let songs: [Song]

    static func genre(_ s: Song) -> String { s.genre ?? "" }
    static func artist(_ s: Song) -> String { s.displayAlbumArtist?.nilIfEmpty ?? s.artist ?? "" }
    static func album(_ s: Song) -> String { s.album ?? "" }

    init(songs all: [Song], genres: Set<String>, artists: Set<String>, albums: Set<String>) {
        func items(_ list: [Song], _ key: (Song) -> String, unknown: String) -> [Item] {
            var seen = Set<String>()
            var out: [Item] = []
            for s in list {
                let k = key(s)
                if seen.insert(k).inserted { out.append(Item(key: k, name: k.isEmpty ? unknown : k)) }
            }
            return out.sorted { $0.key.isEmpty != $1.key.isEmpty ? !$0.key.isEmpty : $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        }
        let byGenre = genres.isEmpty ? all : all.filter { genres.contains(Self.genre($0)) }
        let byArtist = artists.isEmpty ? byGenre : byGenre.filter { artists.contains(Self.artist($0)) }
        genreItems = items(all, Self.genre, unknown: "No Genre")
        artistItems = items(byGenre, Self.artist, unknown: "Unknown Artist")
        albumItems = items(byArtist, Self.album, unknown: "Unknown Album")
        songs = albums.isEmpty ? byArtist : byArtist.filter { albums.contains(Self.album($0)) }
    }
}

/// One list in the browser, with "All" on top. Click to pick one, ⌘-click for more.
private struct BrowserColumn: View {
    let title: String
    let items: [BrowserLists.Item]
    @Binding var selection: Set<String>

    /// "All" is a row too; picking it clears the picks.
    private static let all = "\u{1}all"

    var body: some View {
        List(selection: Binding(
            get: { selection.isEmpty ? [Self.all] : selection },
            set: { new in
                // Clicking All clears the picks; ⌘-clicking a name while All is lit picks just that name.
                if new.contains(Self.all) { selection = selection.isEmpty ? new.subtracting([Self.all]) : [] }
                else { selection = new }
            }
        )) {
            Text("All (\(items.count) \(items.count == 1 ? String(title.dropLast()) : title))").tag(Self.all)
            ForEach(items) { item in
                Text(item.name)
                    .foregroundStyle(item.key.isEmpty ? .secondary : .primary)
                    .lineLimit(1)
                    .tag(item.key)
            }
        }
        .listStyle(.inset)
        .frame(minWidth: 120, maxWidth: .infinity)
    }
}
