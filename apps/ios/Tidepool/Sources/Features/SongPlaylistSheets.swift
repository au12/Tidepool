import SwiftUI
import UIKit

/// A song menu's playlist entries. They all open the Playlists sheet; Show says where the song
/// already is. Inside a playlist you can change, `removeHere` takes the song straight out of it
/// instead of Remove from Playlist, which only shows when there's something to remove.
struct SongPlaylistItems: View {
    let song: Song
    var removeHere: (() -> Void)?
    @State private var store = SongPlaylists.shared

    var body: some View {
        let _ = trace("menu items body \(song.title)")
        let open = { PlaylistActions.pick([song]) }
        Button(action: open) { Label("Add to a Playlist", systemImage: "text.badge.plus") }
        Button(action: open) {
            Text("Show in Playlist")
            if let hint = store.hint(for: song.id) { Text(hint) }
            Image(systemName: "music.note.list")
        }
        .onAppear { trace("menu items appear \(song.title)"); store.refreshIfStale(after: 60) }
        .onDisappear { trace("menu items disappear \(song.title)") }
        if let removeHere {
            Button(role: .destructive, action: removeHere) { Label("Remove from This Playlist", systemImage: "text.badge.minus") }
        } else if !store.containing([song.id], removable: true).isEmpty {
            Button(action: open) { Label("Remove from Playlist", systemImage: "text.badge.minus") }
        }
    }
}

/// Everything about these songs and your playlists in one place: the playlists they're on (tap one
/// to open it at the song), the ones they could go on, and a check that adds or removes right away.
struct PlaylistsSheet: View {
    let songs: [Song]
    let dismiss: () -> Void
    @State private var store = SongPlaylists.shared
    @State private var editor: PlaylistEditor
    @State private var failed: String?
    @State private var find = ""
    @State private var making = false

    init(songs: [Song], dismiss: @escaping () -> Void) {
        self.songs = songs
        self.dismiss = dismiss
        _editor = State(initialValue: PlaylistEditor(songs: songs.map(\.id)))
    }

    private var one: Bool { editor.songs.count == 1 }

    var body: some View {
        NavigationStack {
            List {
                if let failed { problem(failed) }
                if let lists = store.lists {
                    if lists.count > 8 { finder }
                    playlists(lists)
                } else if failed == nil {
                    HStack { Spacer(); ProgressView(); Spacer() }.listRowBackground(Color.clear)
                }
            }
            .listSectionSpacing(.compact)
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.bg)
            .navigationTitle("Playlists")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 1) {
                        Text("Playlists").font(.headline).foregroundStyle(Theme.ink)
                        Text(one ? songs[0].title : "\(editor.songs.count) songs").font(.caption).foregroundStyle(Theme.ink2).lineLimit(1)
                    }
                }
                ToolbarItem(placement: .confirmationAction) { Button("Done", action: dismiss).fontWeight(.semibold) }
            }
        }
        .task { await load() }
    }

    private func load() async {
        failed = nil
        do { try await store.refresh() } catch is CancellationError {} catch { failed = SongPlaylists.explain(error) }
    }

    private func problem(_ why: String) -> some View {
        HStack {
            Text(store.lists == nil ? "Couldn't load your playlists. \(why)" : why).font(.footnote).foregroundStyle(Theme.coral)
            Spacer()
            Button("Try Again") { Task { await load() } }.font(.footnote.weight(.semibold)).buttonStyle(.borderless)
        }
        .listRowBackground(Theme.surface)
    }

    private var finder: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(Theme.ink3)
            TextField("Find a playlist", text: $find).autocorrectionDisabled().submitLabel(.done)
            if !find.isEmpty {
                Button { find = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.ink3) }
                    .buttonStyle(.borderless).accessibilityLabel("Clear")
            }
        }
        .listRowBackground(Theme.surface)
    }

    @ViewBuilder private func playlists(_ lists: [SongPlaylist]) -> some View {
        let g = editor.groups(lists, find: find)
        if !g.on.isEmpty {
            Section { ForEach(g.on) { row($0) } } header: { heading(one ? "On these playlists" : "Some are on these playlists") }
        }
        Section {
            if making {
                NewPlaylistForm(songs: songs, onMade: { editor.made += 1; making = false }, onCancel: { making = false })
                    .listRowBackground(Theme.surface)
            } else if find.isEmpty {
                Button { making = true } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "plus").font(.title3.weight(.semibold)).foregroundStyle(Theme.glass).frame(width: 32)
                        Text("New Playlist").fontWeight(.semibold).foregroundStyle(Theme.ink)
                        Spacer()
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .listRowBackground(Theme.surface)
            }
            ForEach(g.others) { row($0) }
            if !find.isEmpty && g.on.isEmpty && g.others.isEmpty {
                Text("No playlist called “\(find)”.").foregroundStyle(Theme.ink2).listRowBackground(Color.clear)
            }
        } header: {
            VStack(alignment: .leading, spacing: 8) {
                if !g.anyOn && find.isEmpty {
                    Text(editor.noneYet(lists)).font(.subheadline).foregroundStyle(Theme.ink2).textCase(nil)
                }
                heading(g.anyOn ? "Add to another playlist" : "Add to a playlist")
            }
        }
    }

    private func heading(_ text: String) -> some View {
        Text(text).font(.footnote.weight(.bold)).foregroundStyle(Theme.ink3).textCase(nil)
    }

    private func row(_ p: SongPlaylist) -> some View {
        PlaylistCheckRow(playlist: p, held: editor.held(p), note: editor.note(p), problem: editor.problems[p.id]) {
            Haptics.tap()
            editor.toggle(p)
        } open: {
            open(p)
        }
        .listRowInsets(EdgeInsets(top: 4, leading: 8, bottom: 4, trailing: 14))
        .listRowBackground(Theme.surface)
    }

    private func open(_ p: SongPlaylist) {
        let at = editor.place(in: p)
        let route: Route = p.kind == .family ? .familyPlaylist(p.id, song: at) : .playlist(p.id, song: at)
        // Once this sheet is gone: opening a page also closes Now Playing, which can't happen under a closing sheet.
        UIApplication.shared.topViewController?.dismiss(animated: true) { Router.shared.go(route) }
    }
}

/// The check adds or removes. The rest of the row opens a playlist the song is on, or adds it to one it isn't.
private struct PlaylistCheckRow: View {
    let playlist: SongPlaylist
    let held: PlaylistEditor.Held
    let note: String
    let problem: String?
    let toggle: () -> Void
    let open: () -> Void

    var body: some View {
        let opens = held != .none || !playlist.removable
        HStack(spacing: 4) {
            if playlist.removable {
                Button(action: toggle) {
                    Image(systemName: held == .all ? "checkmark.circle.fill" : held == .some ? "minus.circle.fill" : "circle")
                        .font(.system(size: 25))
                        .foregroundStyle(held == .none ? Theme.ink3 : Theme.glass)
                        .contentTransition(.symbolEffect(.replace))
                        .frame(width: 44, height: 48)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(held == .all ? "Remove from \(playlist.name)" : "Add to \(playlist.name)")
                .accessibilityAddTraits(held == .none ? [] : .isSelected)
            } else {
                Image(systemName: playlist.kind == .smart ? "sparkles" : "lock.fill")
                    .foregroundStyle(Theme.ink3)
                    .frame(width: 44, height: 48)
                    .accessibilityLabel(playlist.kind == .smart ? "Fills itself from rules" : "Only its owner can change it")
            }
            Button(action: opens ? open : toggle) {
                HStack(spacing: 12) {
                    if playlist.coverArt == nil && playlist.kind == .family {
                        Image(systemName: "person.2.fill").foregroundStyle(Theme.glass)
                            .frame(width: 44, height: 44).background(Theme.glass.opacity(0.15), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    } else {
                        ArtworkView(coverArt: playlist.coverArt, size: 44, radius: 8)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(playlist.name).fontWeight(.semibold).foregroundStyle(Theme.ink).lineLimit(1)
                        Text(problem ?? note).font(.caption).foregroundStyle(problem == nil ? Theme.ink2 : Theme.coral).lineLimit(problem == nil ? 1 : 3)
                    }
                    Spacer(minLength: 4)
                    if opens { Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.ink3) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(opens ? "Open \(playlist.name), \(note)" : "Add to \(playlist.name), \(note)")
        }
    }
}

private struct NewPlaylistForm: View {
    let songs: [Song]
    let onMade: () -> Void
    let onCancel: () -> Void
    @State private var name = ""
    @State private var family = false
    @State private var busy = false
    @State private var problem: String?
    @FocusState private var focused: Bool

    private var trimmed: String { name.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            TextField("Name the new playlist", text: $name)
                .focused($focused)
                .textInputAutocapitalization(.words)
                .submitLabel(.done)
                .onSubmit(make)
                .padding(.horizontal, 12).padding(.vertical, 10)
                .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            Toggle(isOn: $family) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Family playlist").foregroundStyle(Theme.ink)
                    Text("Everyone in the family can play it and add songs.").font(.caption).foregroundStyle(Theme.ink2)
                }
            }
            .tint(Theme.glass)
            if let problem { Text(problem).font(.footnote).foregroundStyle(Theme.coral) }
            HStack(spacing: 18) {
                Button("Make", action: make).buttonStyle(.borderedProminent).foregroundStyle(Theme.glassInk).disabled(trimmed.isEmpty || busy)
                Button("Cancel", action: onCancel).buttonStyle(.borderless).foregroundStyle(Theme.ink2)
                if busy { ProgressView() }
            }
        }
        .padding(.vertical, 6)
        .onAppear { focused = true }
    }

    private func make() {
        guard !trimmed.isEmpty, !busy else { return }
        busy = true
        problem = nil
        Task {
            do {
                try await SongPlaylists.shared.make(trimmed, family: family, songs: songs)
                Haptics.success()
                onMade()
            } catch {
                problem = SongPlaylists.explain(error)
                busy = false
            }
        }
    }
}
