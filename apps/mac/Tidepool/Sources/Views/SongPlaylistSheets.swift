import SwiftUI

/// The right-click menu's playlist entries. They all open the Playlists sheet; Show says where the
/// song already is. Inside a playlist you can change, `removeHere` takes the songs straight out of it
/// instead of Remove from Playlist, which only shows when there's something to remove.
struct SongPlaylistItems: View {
    let songs: [Song]
    var removeHere: (() -> Void)?
    private var nav: Nav { Nav.shared }
    @State private var store = SongPlaylists.shared

    var body: some View {
        let open = { nav.playlistSongs = songs }
        Button("Add to a Playlist…", action: open)
        Button(showTitle, action: open)
            .onAppear { store.refreshIfStale(after: 60) }
        if let removeHere {
            Button("Remove from This Playlist", action: removeHere)
        } else if !store.containing(songs.map(\.id), removable: true).isEmpty {
            Button("Remove from Playlist…", action: open)
        }
    }

    private var showTitle: String {
        guard songs.count == 1, let hint = store.hint(for: songs[0].id) else { return "Show in Playlist…" }
        return "Show in Playlist (\(hint))…"
    }
}

/// Everything about these songs and your playlists in one place: the playlists they're on (click one
/// to open it at the song), the ones they could go on, and a check that adds or removes right away.
struct PlaylistsSheet: View {
    let songs: [Song]
    @Environment(\.dismiss) private var dismiss
    @State private var store = SongPlaylists.shared
    @State private var editor: PlaylistEditor
    @State private var failed: String?
    @State private var find = ""
    @State private var making = false

    init(songs: [Song]) {
        self.songs = songs
        _editor = State(initialValue: PlaylistEditor(songs: songs.map(\.id)))
    }

    private var one: Bool { editor.songs.count == 1 }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Playlists").font(.headline)
                Text(one ? songs[0].title : "\(editor.songs.count) songs").foregroundStyle(.secondary).lineLimit(1)
            }
            if (store.lists?.count ?? 0) > 8 {
                TextField("Find a playlist", text: $find).textFieldStyle(.roundedBorder)
            }
            if let failed {
                HStack {
                    Text(failed).font(.callout).foregroundStyle(.red)
                    Spacer()
                    Button("Try Again") { Task { await load() } }
                }
            }
            if let lists = store.lists {
                playlists(lists)
            } else if failed == nil {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                Spacer()
            }
            if making {
                NewPlaylistForm(songs: songs, onMade: { editor.made += 1; making = false }, onCancel: { making = false })
            }
            HStack {
                Button("New Playlist…") { making = true }.disabled(making)
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(making ? .cancelAction : .defaultAction)
            }
        }
        .padding(20)
        .frame(width: 480, height: 540)
        .task { await load() }
    }

    private func load() async {
        failed = nil
        do { try await store.refresh() } catch is CancellationError {} catch { failed = SongPlaylists.explain(error) }
    }

    private func playlists(_ lists: [SongPlaylist]) -> some View {
        let g = editor.groups(lists, find: find)
        return List {
            if !g.on.isEmpty {
                Section(one ? "On these playlists" : "Some are on these playlists") { ForEach(g.on) { row($0) } }
            } else if find.isEmpty {
                Text(one ? "Not on any playlist yet." : "None of these are on a playlist yet.").foregroundStyle(.secondary)
            }
            Section(g.anyOn ? "Add to another playlist" : "Add to a playlist") {
                ForEach(g.others) { row($0) }
                if !find.isEmpty && g.on.isEmpty && g.others.isEmpty {
                    Text("No playlist called “\(find)”.").foregroundStyle(.secondary)
                }
            }
        }
        .listStyle(.inset)
    }

    private func row(_ p: SongPlaylist) -> some View {
        let held = editor.held(p)
        let opens = held != .none || !p.removable
        return HStack(spacing: 10) {
            if p.removable {
                Button { editor.toggle(p) } label: {
                    Image(systemName: held == .all ? "checkmark.circle.fill" : held == .some ? "minus.circle.fill" : "circle")
                        .font(.system(size: 18))
                        .foregroundStyle(held == .none ? AnyShapeStyle(.secondary) : AnyShapeStyle(.tint))
                        .frame(width: 26, height: 34)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help(held == .all ? "Remove from \(p.name)" : "Add to \(p.name)")
                .accessibilityLabel(held == .all ? "Remove from \(p.name)" : "Add to \(p.name)")
            } else {
                Image(systemName: p.kind == .smart ? "gearshape" : "lock.fill")
                    .foregroundStyle(.secondary)
                    .frame(width: 26, height: 34)
                    .help(p.kind == .smart ? "Fills itself from rules" : "Only its owner can change it")
            }
            Button { if opens { open(p) } else { editor.toggle(p) } } label: {
                HStack(spacing: 10) {
                    ArtworkView(coverArt: p.coverArt, size: 34, radius: 4)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(p.name).lineLimit(1)
                        Text(editor.problems[p.id] ?? editor.note(p)).font(.caption)
                            .foregroundStyle(editor.problems[p.id] == nil ? AnyShapeStyle(.secondary) : AnyShapeStyle(.red)).lineLimit(2)
                    }
                    Spacer()
                    if opens { Image(systemName: "chevron.right").foregroundStyle(.tertiary) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(opens ? "Open \(p.name)" : "Add to \(p.name)")
        }
    }

    private func open(_ p: SongPlaylist) {
        dismiss()
        Nav.shared.open(playlist: p.id, at: editor.place(in: p))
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
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                TextField("Name the new playlist", text: $name).textFieldStyle(.roundedBorder).focused($focused).onSubmit(make)
                Button("Cancel", action: onCancel)
                Button("Make", action: make).keyboardShortcut(.defaultAction).disabled(trimmed.isEmpty || busy)
            }
            Toggle("Family playlist: everyone can play it and add songs", isOn: $family)
            if let problem { Text(problem).font(.callout).foregroundStyle(.red) }
        }
        .onAppear { focused = true }
    }

    private func make() {
        guard !trimmed.isEmpty, !busy else { return }
        busy = true
        problem = nil
        Task {
            do {
                try await SongPlaylists.shared.make(trimmed, family: family, songs: songs)
                onMade()
            } catch {
                problem = SongPlaylists.explain(error)
                busy = false
            }
        }
    }
}
