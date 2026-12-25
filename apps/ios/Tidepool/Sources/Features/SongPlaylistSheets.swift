import SwiftUI
import UIKit

/// A song menu's playlist entries. Inside a playlist you can change, `removeHere` takes the song
/// straight out of it; anywhere else Remove opens the list of playlists it's on, and only shows
/// when there are any.
struct SongPlaylistItems: View {
    let song: Song
    var removeHere: (() -> Void)?
    @State private var store = SongPlaylists.shared

    var body: some View {
        Button { PlaylistActions.pick([song]) } label: { Label("Add to Playlist…", systemImage: "music.note.list") }
        Button { PlaylistActions.showPlaylists(of: song) } label: { Label("Show in Playlist…", systemImage: "text.magnifyingglass") }
            .onAppear { store.refreshIfStale() }
        if let removeHere {
            Button(role: .destructive, action: removeHere) { Label("Remove from This Playlist", systemImage: "text.badge.minus") }
        } else if !store.containing([song.id], removable: true).isEmpty {
            Button { PlaylistActions.removeFromPlaylists(song) } label: { Label("Remove from Playlist…", systemImage: "text.badge.minus") }
        }
    }
}

extension PlaylistActions {
    static func showPlaylists(of song: Song) {
        present { ShowInPlaylistSheet(song: song, dismiss: $0) }
    }

    static func removeFromPlaylists(_ song: Song) {
        present { RemoveFromPlaylistSheet(song: song, dismiss: $0) }
    }
}

/// The playlists a song is on. Tap one to open it, or go on to add it to another or remove it.
struct ShowInPlaylistSheet: View {
    private enum Step { case show, add, remove }
    let song: Song
    let dismiss: () -> Void
    @State private var step = Step.show
    @State private var store = SongPlaylists.shared
    @State private var failed = false

    var body: some View {
        switch step {
        case .show: list
        case .add: PlaylistPickerSheet(songs: [song], dismiss: dismiss)
        case .remove: RemoveFromPlaylistSheet(song: song, dismiss: dismiss)
        }
    }

    private var list: some View {
        let rows = store.containing([song.id])
        let removable = rows.contains(where: \.removable)
        return NavigationStack {
            List {
                Section {
                    if store.lists == nil {
                        SongPlaylistsWaiting(failed: failed)
                    } else if rows.isEmpty {
                        Text("“\(song.title)” isn't on any playlist yet.").foregroundStyle(Theme.ink2)
                    }
                    ForEach(rows) { p in
                        Button { open(p) } label: {
                            HStack(spacing: 12) {
                                SongPlaylistLabel(playlist: p, note: p.about)
                                Spacer()
                                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.ink3)
                            }
                        }
                    }
                }
                Section {
                    Button { step = .add } label: { Label(rows.isEmpty ? "Add to a Playlist" : "Add to Another Playlist", systemImage: "text.badge.plus") }
                    if removable {
                        Button { step = .remove } label: { Label("Remove from a Playlist", systemImage: "text.badge.minus") }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle("Show in Playlist")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done", action: dismiss) } }
        }
        .task { do { try await store.refresh() } catch { failed = true } }
    }

    private func open(_ p: SongPlaylist) {
        let route: Route = p.kind == .family ? .familyPlaylist(p.id) : .playlist(p.id)
        // Once this sheet is gone: opening a page also closes Now Playing, which can't happen under a closing sheet.
        UIApplication.shared.topViewController?.dismiss(animated: true) { Router.shared.go(route) }
    }
}

/// Your playlists with this song, all checked. Uncheck the ones it should leave.
struct RemoveFromPlaylistSheet: View {
    let song: Song
    let dismiss: () -> Void
    @State private var store = SongPlaylists.shared
    @State private var unchecked = Set<String>()
    @State private var busy = false
    @State private var failed = false

    var body: some View {
        let rows = store.containing([song.id], removable: true)
        let chosen = rows.filter { unchecked.contains($0.id) }
        NavigationStack {
            List {
                Section {
                    if store.lists == nil {
                        SongPlaylistsWaiting(failed: failed)
                    } else if rows.isEmpty {
                        Text("“\(song.title)” isn't on any of your playlists.").foregroundStyle(Theme.ink2)
                    }
                    ForEach(rows) { p in row(p) }
                } header: {
                    if !rows.isEmpty {
                        Text("Uncheck the playlists “\(song.title)” should leave.")
                            .font(.subheadline).foregroundStyle(Theme.ink2).textCase(nil)
                    }
                }
            }
            .disabled(busy)
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle("Remove from Playlist")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: dismiss) }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else {
                        Button("Remove") { remove(chosen) }.disabled(chosen.isEmpty)
                    }
                }
            }
        }
        .task { do { try await store.refresh() } catch { failed = true } }
    }

    private func row(_ p: SongPlaylist) -> some View {
        let on = !unchecked.contains(p.id)
        return Button {
            Haptics.tap()
            if on { unchecked.insert(p.id) } else { unchecked.remove(p.id) }
        } label: {
            HStack(spacing: 12) {
                SongPlaylistLabel(playlist: p, note: on ? p.about : "Will be removed", dimmed: !on)
                Spacer()
                Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.title3).foregroundStyle(on ? Theme.glass : Theme.ink3)
            }
        }
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func remove(_ chosen: [SongPlaylist]) {
        busy = true
        Task {
            Toast.show(await store.remove([song.id], from: chosen.map { ($0.id, $0.name) }))
            dismiss()
        }
    }
}

private struct SongPlaylistLabel: View {
    let playlist: SongPlaylist
    let note: String
    var dimmed = false

    var body: some View {
        ArtworkView(coverArt: playlist.coverArt, size: 44, radius: 8)
        VStack(alignment: .leading, spacing: 2) {
            Text(playlist.name).foregroundStyle(dimmed ? Theme.ink3 : Theme.ink).strikethrough(dimmed).lineLimit(1)
            Text(note).font(.caption).foregroundStyle(Theme.ink3).lineLimit(1)
        }
    }
}

private struct SongPlaylistsWaiting: View {
    let failed: Bool
    var body: some View {
        if failed {
            Text("Couldn't load your playlists.").foregroundStyle(Theme.ink3)
        } else {
            HStack { Spacer(); ProgressView(); Spacer() }
        }
    }
}
