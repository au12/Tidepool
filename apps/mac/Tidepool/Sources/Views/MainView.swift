import SwiftUI

/// The main window: sidebar, the page, Up Next on the right, and the player bar along the bottom.
struct MainView: View {
    @Environment(Nav.self) private var nav
    @State private var playlists = PlaylistStore.shared
    @FocusState private var searchFocused: Bool

    var body: some View {
        @Bindable var nav = nav
        VStack(spacing: 0) {
            NavigationSplitView {
                Sidebar()
                    .navigationSplitViewColumnWidth(min: 180, ideal: 210, max: 300)
            } detail: {
                NavigationStack(path: $nav.path) {
                    page(nav.selection ?? .home)
                        .id(nav.selection ?? .home)
                        .navigationDestination(for: Route.self) { destination($0) }
                }
            }
            .searchable(text: $nav.searchText, placement: .sidebar, prompt: "Search")
            .searchFocused($searchFocused)
            .inspector(isPresented: $nav.showQueue) {
                RightPanel()
                    .inspectorColumnWidth(min: 260, ideal: 300, max: 440)
            }
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    Button { nav.togglePanel(.info) } label: {
                        Label("Info", systemImage: "info.circle")
                    }
                    .help("Show or hide the selected song's details (⌥⌘I)")
                    Button { nav.togglePanel(.queue) } label: {
                        Label("Up Next", systemImage: "list.bullet")
                    }
                    .help("Show or hide Up Next (⌥⌘U)")
                }
            }
            ExportProgressBar()
            Divider()
            PlayerBar()
        }
        .onChange(of: nav.searchText) { _, text in
            if !text.isEmpty, nav.selection != .search { nav.selection = .search }
        }
        .onChange(of: nav.focusSearch) { _, _ in searchFocused = true }
        .newPlaylistAlert(songs: $nav.newPlaylistSongs)
        .sheet(item: Binding(get: { nav.addToPlaylistSongs.map(SongBatch.init) }, set: { nav.addToPlaylistSongs = $0?.songs })) { batch in
            AddToPlaylistSheet(songs: batch.songs).environment(nav)
        }
        .sheet(item: $nav.showInPlaylistSong) { song in
            ShowInPlaylistSheet(song: song).environment(nav)
        }
        .sheet(item: Binding(get: { nav.removeFromPlaylistSongs.map(SongBatch.init) }, set: { nav.removeFromPlaylistSongs = $0?.songs })) { batch in
            RemoveFromPlaylistSheet(songs: batch.songs)
        }
        .sheet(item: Binding(get: { nav.getInfoSongs.map(SongBatch.init) }, set: { nav.getInfoSongs = $0?.songs })) { batch in
            GetInfoSheet(songs: batch.songs).environment(nav)
        }
        .sheet(item: Binding(get: { nav.findReplaceSongs.map(SongBatch.init) }, set: { nav.findReplaceSongs = $0?.songs })) { batch in
            FindReplaceSheet(songs: batch.songs).environment(nav)
        }
        .task { await playlists.refresh(); SongPlaylists.shared.refreshIfStale() }
        .onChange(of: SongPlaylists.shared.changes) { _, _ in Task { await playlists.refresh() } }
    }

    @ViewBuilder
    private func page(_ item: SidebarItem) -> some View {
        switch item {
        case .home: HomeView()
        case .search: SearchView()
        case .albums: AlbumsView()
        case .artists: ArtistsView()
        case .songs: SongsView()
        case .favorites: FavoritesView()
        case .playlists: PlaylistsView()
        case .duplicates: DuplicatesView()
        case .playlist(let id): PlaylistDetailView(id: id).id(id)
        }
    }

    @ViewBuilder
    private func destination(_ route: Route) -> some View {
        switch route {
        case .album(let id): AlbumDetailView(id: id).id(id)
        case .artist(let id): ArtistDetailView(id: id).id(id)
        case .playlist(let id): PlaylistDetailView(id: id).id(id)
        case .tidalAlbum(let id): TidalAlbumView(id: id).id("tidal-\(id)")
        }
    }
}

/// Songs waiting for the Add to Playlist sheet.
struct SongBatch: Identifiable {
    let songs: [Song]
    var id: String { songs.map(\.id).joined(separator: ",") }
}

struct Sidebar: View {
    @Environment(Nav.self) private var nav
    @State private var playlists = PlaylistStore.shared
    @AppStorage("mac.sidebar.playlistsOpen") private var playlistsOpen = true
    @State private var editor = TagEditor.shared

    var body: some View {
        @Bindable var nav = nav
        // The selection is `SidebarItem?`, so List's selection type is `SidebarItem` and every row
        // must be tagged with a plain `SidebarItem`. (Tagging with `Optional(...)` gives the rows a
        // different type from the List's, and clicking them then does nothing.)
        List(selection: $nav.selection) {
            Section {
                row(.home)
                row(.search)
            }
            Section("Library") {
                row(.albums)
                row(.artists)
                row(.songs)
                row(.favorites)
                row(.playlists)
            }
            if editor.canEdit {
                Section("Tools") {
                    row(.duplicates)
                }
            }
            Section("Playlists", isExpanded: $playlistsOpen) {
                ForEach(playlists.items) { p in
                    Label(p.name, systemImage: p.isSmart ? "gearshape" : "music.note.list")
                        .lineLimit(1)
                        .tag(SidebarItem.playlist(p.id))
                        .contextMenu {
                            Button("Play") { Task { await PlaylistStore.play(p.id) } }
                            Button("Shuffle") { Task { await PlaylistStore.play(p.id, shuffle: true) } }
                            Divider()
                            PlaylistExportItems(playlistID: p.id)
                        }
                }
            }
        }
        .listStyle(.sidebar)
        // New Playlist sits along the bottom of the sidebar, like Music and iTunes, instead of
        // squeezed into the Playlists heading.
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 0) {
                Divider()
                Button { nav.newPlaylistSongs = [] } label: {
                    Label("New Playlist", systemImage: "plus")
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .foregroundStyle(.secondary)
                .help("New Playlist (⌘N)")
                .padding(.horizontal, 16)
                .padding(.vertical, 9)
            }
        }
    }

    private func row(_ item: SidebarItem) -> some View {
        Label(item.title, systemImage: item.symbol).tag(item)
    }
}
