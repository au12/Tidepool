import SwiftUI
import UIKit

/// Household features: family playlists (everyone adds, you see who added what), Blend, and
/// what the others are playing (only for people who chose to share it).
@MainActor
enum Family {
    static var api: API { AppSession.shared.api }

    static func playlists() async throws -> [FamilyPlaylist] {
        try await api.send([FamilyPlaylist].self, "/api/household/playlists")
    }

    static func playlist(_ id: String) async throws -> FamilyPlaylistDetail {
        try await api.send(FamilyPlaylistDetail.self, "/api/household/playlists/\(id)")
    }

    static func people() async throws -> FamilyPeople {
        try await api.send(FamilyPeople.self, "/api/household/people")
    }

    static func now() async throws -> [NowPlayingEntry] {
        try await api.send([NowPlayingEntry].self, "/api/household/now")
    }

    static func blend(with ids: [String]) async throws -> BlendMix {
        try await api.send(BlendMix.self, "/api/household/blend", query: ["with": ids.joined(separator: ","), "size": "60"])
    }

    private struct NewPlaylist: Encodable { var name: String; var songIds: [String] }

    static func create(name: String, songs: [Song]) async throws -> FamilyPlaylist {
        try await api.send(FamilyPlaylist.self, "/api/household/playlists", method: "POST", body: NewPlaylist(name: name, songIds: songs.map(\.id)))
    }

    static func delete(_ playlistId: String) async throws {
        try await api.call("/api/household/playlists/\(playlistId)", method: "DELETE")
    }

    static func newPlaylistPrompt(with songs: [Song], done: (() -> Void)? = nil) {
        let alert = UIAlertController(title: "New family playlist", message: "Everyone in the family can add to it.", preferredStyle: .alert)
        alert.addTextField { $0.placeholder = "Name"; $0.autocapitalizationType = .words }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Create", style: .default) { _ in
            let name = alert.textFields?.first?.text?.trimmingCharacters(in: .whitespaces) ?? ""
            guard !name.isEmpty else { return }
            Task { @MainActor in
                do {
                    _ = try await create(name: name, songs: songs)
                    Haptics.success()
                    Toast.show("Created \(name)")
                    done?()
                } catch {
                    Toast.show(error.localizedDescription)
                }
            }
        })
        UIApplication.shared.topViewController?.present(alert, animated: true)
    }
}

struct FamilyView: View {
    @Environment(AppSession.self) private var session
    @Environment(Player.self) private var player
    @State private var playlists: [FamilyPlaylist] = []
    @State private var people: [FamilyMember] = []
    @State private var now: [NowPlayingEntry] = []
    @State private var blendWith: Set<String> = []
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        List {
            Section {
                Toggle(isOn: Binding(
                    get: { session.me?.prefs?.shareListening ?? false },
                    set: { v in Task { await session.setPref(Me.Prefs(shareListening: v)); await load() } }
                )) {
                    Label("Share what I'm playing", systemImage: "dot.radiowaves.up.forward")
                }
            } footer: {
                Text("When on, the family can see the song you're playing right now. Off by default.")
            }

            if !now.isEmpty {
                Section("Playing now") {
                    ForEach(now, id: \.self) { e in
                        Button { player.play(e.song, context: "\(e.member.name) is playing") } label: {
                            HStack(spacing: 12) {
                                ArtworkView(source: artSource(e.song), size: 44, radius: 7)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(e.song.title).foregroundStyle(Theme.ink).lineLimit(1)
                                    Text("\(e.member.name) · \(e.song.artistLine)").font(.subheadline).foregroundStyle(Theme.ink2).lineLimit(1)
                                }
                                Spacer()
                                Text(e.minutesAgo < 1 ? "now" : "\(e.minutesAgo) min").font(.caption).foregroundStyle(Theme.ink3)
                            }
                        }
                    }
                }
            }

            Section {
                if people.isEmpty {
                    Text(loading ? "Loading…" : "Blend needs someone else in the family on Tidepool.").font(.subheadline).foregroundStyle(Theme.ink3)
                }
                ForEach(people) { m in
                    Button {
                        if blendWith.contains(m.id) { blendWith.remove(m.id) } else { blendWith.insert(m.id) }
                    } label: {
                        HStack {
                            Text(m.name).foregroundStyle(Theme.ink)
                            Spacer()
                            if blendWith.contains(m.id) { Image(systemName: "checkmark").foregroundStyle(Theme.glass).fontWeight(.bold) }
                        }
                    }
                }
                if !people.isEmpty {
                    Button { playBlend() } label: { Label("Play Blend", systemImage: "circle.hexagongrid.fill") }
                        .disabled(blendWith.isEmpty)
                }
            } header: {
                Text("Blend")
            } footer: {
                Text("A mix of songs you and the people you pick love, with what you share in common first.")
            }

            Section {
                ForEach(playlists) { p in
                    NavigationLink(value: Route.familyPlaylist(p.id)) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(p.name).foregroundStyle(Theme.ink)
                            Text(subtitle(p)).font(.caption).foregroundStyle(Theme.ink3).lineLimit(1)
                        }
                    }
                }
                Button { Family.newPlaylistPrompt(with: []) { Task { await load() } } } label: { Label("New family playlist", systemImage: "plus") }
            } header: {
                Text("Family playlists")
            } footer: {
                Text("Everyone can add songs. Each song shows who added it.")
            }

            if let error { Section { Text(error).font(.footnote).foregroundStyle(Theme.coral) } }
        }
        .scrollContentBackground(.hidden)
        .background(PoolBackground(tint: Theme.glass, strength: 0.1))
        .navigationTitle("Family")
        .refreshable { await load() }
        .task { await load() }
    }

    private func subtitle(_ p: FamilyPlaylist) -> String {
        let names = (p.contributors ?? []).map(\.name)
        return "\(p.songCount) song\(p.songCount == 1 ? "" : "s")" + (names.isEmpty ? "" : " · " + names.joined(separator: ", "))
    }

    private func playBlend() {
        let ids = Array(blendWith)
        Task {
            do {
                let mix = try await Family.blend(with: ids)
                if mix.songs.isEmpty { Toast.show("Not enough favorites yet to blend."); return }
                player.play(mix.songs.map(\.song), context: "Blend · " + mix.members.map(\.name).joined(separator: " + "))
            } catch {
                Toast.show(error.localizedDescription)
            }
        }
    }

    private func load() async {
        defer { loading = false }
        do {
            async let pl = Family.playlists()
            async let pp = Family.people()
            async let nw = Family.now()
            playlists = try await pl
            people = (try? await pp)?.others ?? []
            now = (try? await nw) ?? []
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct FamilyPlaylistView: View {
    let playlistID: String
    /// Opens scrolled to this song.
    var song: String?
    @Environment(Player.self) private var player
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var detail: FamilyPlaylistDetail?
    @State private var who: String?
    @State private var error: String?
    @State private var selection = SelectionState()
    /// Rows taken out go at once; the server follows. By their place in the whole playlist.
    @State private var gone = Set<Int>()
    @State private var removing = 0
    @State private var lit: Int?

    private var places: [Int] {
        let all = detail?.songs ?? []
        return all.indices.filter { !gone.contains($0) && (who == nil || all[$0].addedBy?.id == who) }
    }

    private var rows: [FamilySong] {
        let all = detail?.songs ?? []
        return places.map { all[$0] }
    }

    private var adders: [FamilyMember] {
        var seen = Set<String>()
        return (detail?.songs ?? []).compactMap(\.addedBy).filter { seen.insert($0.id).inserted }
    }

    var body: some View {
        ScrollViewReader { proxy in
        List {
            Section {
                HStack(spacing: 18) {
                    Spacer()
                    CircleIcon(systemImage: "shuffle") { play(shuffle: true) }
                    BigPlayButton(isPlaying: false, size: 64) { play(shuffle: false) }
                    Spacer()
                }
                .listRowBackground(Color.clear)
                if adders.count > 1 {
                    Picker("Added by", selection: $who) {
                        Text("Everyone").tag(String?.none)
                        ForEach(adders) { Text($0.name).tag(String?.some($0.id)) }
                    }
                }
            }
            Section {
                ForEach(Array(rows.enumerated()), id: \.offset) { i, r in
                    SongRow(song: r.song, subtitle: r.addedBy.map { "Added by \($0.name)" }, selecting: selection.on, selected: selection.picked.contains(i),
                            onHold: { selection.hold(i) }, removeHere: { remove([i]) }, lit: lit == i) {
                        if selection.on { selection.toggle(i) } else { player.play(rows.map(\.song), startAt: i, context: detail?.name) }
                    }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                    .swipeActions {
                        Button(role: .destructive) { remove([i]) } label: { Label("Remove", systemImage: "trash") }
                    }
                }
            }
            if detail == nil { StateView(loading: error == nil, error: error) { Task { await load() } }.listRowBackground(Color.clear) }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(PoolBackground(tint: Theme.glass, strength: 0.12))
        .navigationTitle(detail?.name ?? "Family playlist")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button(role: .destructive) { deletePlaylist() } label: { Label("Delete playlist", systemImage: "trash") }
                } label: { Image(systemName: "ellipsis.circle") }
            }
        }
        .selectionBar($selection, all: rows.map(\.song), onRemove: remove)
        .refreshable { await load() }
        .task {
            let first = detail == nil
            await load()
            if first { await PlaylistOpener.show(song, in: rows.map(\.song), proxy) { lit = $0 } }
        }
        .onChange(of: SongPlaylists.shared.changes) { _, _ in if removing == 0 { Task { await load() } } }
        }
    }

    private func play(shuffle: Bool) {
        let songs = rows.map(\.song)
        guard !songs.isEmpty else { return }
        player.play(songs, shuffle: shuffle, context: detail?.name)
    }

    private func remove(_ picked: [Int]) {
        guard let detail else { return }
        let now = places
        let out = picked.compactMap { now.indices.contains($0) ? now[$0] : nil }
        gone.formUnion(out)
        removing += 1
        Task {
            let items = out.map { (index: $0, songID: detail.songs[$0].song.id) }
            let done = await SongPlaylists.shared.removeAt(playlistID, name: detail.name, items: items)
            if !done { gone.subtract(out) }
            removing -= 1
            if removing == 0 { await load() }
        }
    }

    private func deletePlaylist() {
        Task {
            do { try await Family.delete(playlistID); Toast.show("Deleted"); dismiss() } catch { Toast.show(error.localizedDescription) }
        }
    }

    private func load() async {
        do {
            let new = try await Family.playlist(playlistID)
            guard removing == 0 else { return }
            detail = new
            gone = []
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}
