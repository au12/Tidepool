import SwiftUI

/// The right-click menu's playlist entries. Inside a playlist you can change, `removeHere` takes the
/// songs straight out of it; anywhere else Remove opens the list of playlists they're on, and only
/// shows when there are any.
struct SongPlaylistItems: View {
    let songs: [Song]
    var removeHere: (() -> Void)?
    private var nav: Nav { Nav.shared }
    @State private var store = SongPlaylists.shared

    var body: some View {
        Button("Add to Playlist…") { nav.addToPlaylistSongs = songs }
        if songs.count == 1 {
            Button("Show in Playlist…") { nav.showInPlaylistSong = songs.first }
                .onAppear { store.refreshIfStale() }
        }
        if let removeHere {
            Button("Remove from This Playlist", action: removeHere)
        } else if !store.containing(songs.map(\.id), removable: true).isEmpty {
            Button("Remove from Playlist…") { nav.removeFromPlaylistSongs = songs }
        }
    }
}

/// The playlists a song is on. Click one to open it, or go on to add the
/// song to another or remove it.
struct ShowInPlaylistSheet: View {
    private enum Step { case show, add, remove }
    let song: Song
    @Environment(\.dismiss) private var dismiss
    @State private var step = Step.show
    @State private var store = SongPlaylists.shared
    @State private var failed: String?

    var body: some View {
        switch step {
        case .show: list
        case .add: AddToPlaylistSheet(songs: [song])
        case .remove: RemoveFromPlaylistSheet(songs: [song])
        }
    }

    private var list: some View {
        let rows = store.containing([song.id])
        let removable = rows.contains(where: \.removable)
        return VStack(alignment: .leading, spacing: 12) {
            Text("Playlists with “\(song.title)”").font(.headline)
            SongPlaylistList(rows: rows, loaded: store.lists != nil, failed: failed, empty: "This song isn't on any playlist yet.") { p in
                Button { open(p) } label: {
                    HStack(spacing: 10) {
                        SongPlaylistLabel(playlist: p, note: p.about)
                        Spacer()
                        Image(systemName: "chevron.right").foregroundStyle(.tertiary)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            HStack {
                Button(rows.isEmpty ? "Add to a Playlist…" : "Add to Another Playlist…") { step = .add }
                if removable {
                    Button("Remove from a Playlist…") { step = .remove }
                }
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.cancelAction)
            }
        }
        .padding(20)
        .frame(width: 480, height: 440)
        .task { do { try await store.refresh() } catch { failed = error.localizedDescription } }
    }

    private func open(_ p: SongPlaylist) {
        dismiss()
        Nav.shared.open(.playlist(p.id))
    }
}

/// Your playlists with these songs, all checked. Uncheck the ones they should leave.
struct RemoveFromPlaylistSheet: View {
    let songs: [Song]
    @Environment(\.dismiss) private var dismiss
    @State private var store = SongPlaylists.shared
    @State private var unchecked = Set<String>()
    @State private var busy = false
    @State private var failed: String?

    private var ids: [String] { Array(Set(songs.map(\.id))) }

    var body: some View {
        let rows = store.containing(ids, removable: true)
        let chosen = rows.filter { unchecked.contains($0.id) }
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(songs.count == 1 ? "Remove “\(songs[0].title)” from playlists" : "Remove \(songs.count) songs from playlists").font(.headline)
                Text(songs.count == 1 ? "Uncheck the playlists it should leave." : "Uncheck the playlists they should leave.")
                    .font(.callout).foregroundStyle(.secondary)
            }
            SongPlaylistList(rows: rows, loaded: store.lists != nil, failed: failed, empty: "Not on any of your playlists.") { p in
                Toggle(isOn: checked(p.id)) {
                    HStack(spacing: 10) {
                        SongPlaylistLabel(playlist: p, note: note(p))
                        Spacer()
                    }
                }
                .toggleStyle(.checkbox)
            }
            HStack {
                Spacer()
                Button("Cancel", role: .cancel) { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Remove") { remove(chosen) }
                    .keyboardShortcut(.defaultAction)
                    .disabled(chosen.isEmpty || busy)
            }
        }
        .padding(20)
        .frame(width: 480, height: 440)
        .task { do { try await store.refresh() } catch { failed = error.localizedDescription } }
    }

    private func checked(_ id: String) -> Binding<Bool> {
        Binding(get: { !unchecked.contains(id) }, set: { on in
            if on { unchecked.remove(id) } else { unchecked.insert(id) }
        })
    }

    private func note(_ p: SongPlaylist) -> String {
        if unchecked.contains(p.id) { return "Will be removed" }
        if ids.count == 1 { return p.about }
        return "Has \(ids.filter { p.songIds.contains($0) }.count) of these \(ids.count) songs"
    }

    private func remove(_ chosen: [SongPlaylist]) {
        busy = true
        Task {
            Toast.show(await store.remove(ids, from: chosen.map { ($0.id, $0.name) }))
            dismiss()
        }
    }
}

/// The list both sheets show, with its loading, failed and empty states.
private struct SongPlaylistList<Row: View>: View {
    let rows: [SongPlaylist]
    let loaded: Bool
    let failed: String?
    let empty: String
    @ViewBuilder let row: (SongPlaylist) -> Row

    var body: some View {
        Group {
            if loaded && rows.isEmpty {
                ContentUnavailableView(empty, systemImage: "music.note.list")
            } else if loaded {
                List(rows) { p in row(p) }.listStyle(.inset)
            } else if let failed {
                ContentUnavailableView("Couldn't load your playlists", systemImage: "exclamationmark.triangle", description: Text(failed))
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(minHeight: 260)
    }
}

private struct SongPlaylistLabel: View {
    let playlist: SongPlaylist
    let note: String

    var body: some View {
        ArtworkView(coverArt: playlist.coverArt, size: 34, radius: 4)
        VStack(alignment: .leading, spacing: 1) {
            Text(playlist.name).lineLimit(1)
            Text(note).font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
    }
}
