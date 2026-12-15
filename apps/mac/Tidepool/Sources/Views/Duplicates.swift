import SwiftUI

/// A copy of a song that's in the library more than once (server `DupSongCopy`).
struct DupSongCopy: Decodable, Identifiable, Hashable, Sendable {
    var id: String
    var title: String
    var artist: String
    var album: String
    var albumId: String
    var path: String
    var quality: String
    var duration: Int
    var size: Int64
    var track: Int
}

/// The same song more than once in one library (server `DupSongGroup`).
struct DupSongGroup: Decodable, Identifiable, Hashable, Sendable {
    var key: String
    var libraryId: Int
    var libraryName: String
    var title: String
    var artist: String
    var copies: [DupSongCopy]
    var keepId: String
    var id: String { key }
}

/// Swinsian's duplicate finder: songs that are in a library more than once (same title, artist
/// and length). Pick the copy to keep; the others go to the library's trash (undoable for 30 days
/// from Edit → Undo or Fix library), and stars, ratings and playlist spots move to the one you keep.
/// Admins only, like the rest of the library tools.
struct DuplicatesView: View {
    @State private var groups: [DupSongGroup]?
    @State private var keep: [String: String] = [:]
    @State private var error: String?
    @State private var tolerance = 3
    @State private var sameAlbumOnly = false
    @State private var confirmAll = false
    @State private var busy = false
    @State private var library = LibraryEvents.shared

    var body: some View {
        Group {
            if let groups {
                if groups.isEmpty {
                    ContentUnavailableView("No duplicate songs", systemImage: "checkmark.circle", description: Text("Every song is in each library once."))
                } else {
                    List {
                        ForEach(groups) { g in
                            Section {
                                ForEach(g.copies) { c in copyRow(g, c) }
                            } header: {
                                HStack {
                                    Text("\(g.title) — \(g.artist)").font(.headline)
                                    if !g.libraryName.isEmpty { Text(g.libraryName).foregroundStyle(.secondary) }
                                    Spacer()
                                    Button("Remove Extra \(g.copies.count == 2 ? "Copy" : "Copies")") {
                                        Task { await remove([g]) }
                                    }
                                    .disabled(busy)
                                }
                            }
                        }
                    }
                    .listStyle(.inset)
                }
            } else if let error {
                ContentUnavailableView("Couldn't look for duplicates", systemImage: "exclamationmark.triangle", description: Text(error))
            } else {
                ProgressView("Looking through your library…").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle("Duplicates")
        .navigationSubtitle(groups.map { $0.isEmpty ? "" : "\($0.count) songs with more than one copy" } ?? "")
        .toolbar {
            ToolbarItemGroup {
                Picker("Lengths within", selection: $tolerance) {
                    Text("Same length (±1 s)").tag(1)
                    Text("Within 3 seconds").tag(3)
                    Text("Within 10 seconds").tag(10)
                }
                .help("How close the songs' lengths must be to count as the same song")
                Toggle("Same album name only", isOn: $sameAlbumOnly)
                    .help("Only count copies on albums with the same name (an album split in two)")
                Button("Remove All Extra Copies") { confirmAll = true }
                    .disabled(busy || (groups ?? []).isEmpty)
            }
        }
        .confirmationDialog("Remove the extra copies of \(groups?.count ?? 0) songs?", isPresented: $confirmAll) {
            Button("Move \(extraCount) Files to the Trash", role: .destructive) { Task { await remove(groups ?? []) } }
        } message: {
            Text("The copy marked Keep stays. The others go to the library's trash folder, and you can undo this for 30 days. Stars, ratings and playlist spots move to the copy that stays.")
        }
        .task(id: "\(tolerance)-\(sameAlbumOnly)-\(library.version)") { await load() }
    }

    private var extraCount: Int { (groups ?? []).reduce(0) { $0 + $1.copies.count - 1 } }

    private func copyRow(_ g: DupSongGroup, _ c: DupSongCopy) -> some View {
        let kept = (keep[g.key] ?? g.keepId) == c.id
        return HStack(spacing: 10) {
            Button { keep[g.key] = c.id } label: {
                Image(systemName: kept ? "largecircle.fill.circle" : "circle")
                    .foregroundStyle(kept ? Color.accentColor : Color.secondary)
            }
            .buttonStyle(.borderless)
            .help(kept ? "This copy stays" : "Keep this copy instead")
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(c.album.isEmpty ? "Unknown album" : c.album).fontWeight(kept ? .semibold : .regular)
                    if c.track > 0 { Text("track \(c.track)").foregroundStyle(.secondary) }
                    if c.id == g.keepId { Text("BEST").font(.caption2.weight(.bold)).foregroundStyle(.secondary) }
                }
                Text(c.path).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
            }
            Spacer()
            Text(c.quality).font(.callout).foregroundStyle(.secondary)
            Text(formatDuration(Double(c.duration))).font(.callout.monospacedDigit()).foregroundStyle(.secondary).frame(width: 44, alignment: .trailing)
            Text(ByteCountFormatter.string(fromByteCount: c.size, countStyle: .file)).font(.callout.monospacedDigit()).foregroundStyle(.secondary).frame(width: 64, alignment: .trailing)
            Text(kept ? "Keep" : "Remove").font(.callout).foregroundStyle(kept ? Color.primary : Color.orange).frame(width: 56, alignment: .trailing)
        }
        .contentShape(Rectangle())
        .onTapGesture(count: 2) { Task { await play(c.id) } }
        .contextMenu {
            Button("Play") { Task { await play(c.id) } }
            Button("Keep This Copy") { keep[g.key] = c.id }
            Button("Go to Album") { Nav.shared.open(.album(c.albumId)) }
        }
    }

    private func load() async {
        do {
            groups = try await AppSession.shared.api.send([DupSongGroup].self, "/api/libtools/song-duplicates",
                                                          query: ["seconds": String(tolerance), "byAlbum": sameAlbumOnly ? "1" : "0"])
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func play(_ id: String) async {
        if let s = try? await AppSession.shared.api.subsonic(SongBody.self, "getSong", ["id": id]).song {
            Player.shared.play([s], context: "Duplicates")
        }
    }

    private func remove(_ list: [DupSongGroup]) async {
        struct Group: Encodable { var keepId: String; var removeIds: [String] }
        struct Body: Encodable { var groups: [Group] }
        let body = Body(groups: list.map { g in
            let k = keep[g.key] ?? g.keepId
            return Group(keepId: k, removeIds: g.copies.map(\.id).filter { $0 != k })
        })
        busy = true
        defer { busy = false }
        do {
            let op = try await AppSession.shared.api.send(LibraryOp.self, "/api/libtools/song-duplicates/remove", method: "POST", body: body)
            let gone = Set(list.map(\.key))
            groups?.removeAll { gone.contains($0.key) }
            TagEditor.shared.follow(op, done: list.count == 1 ? "Removed the extra copy" : "Removed the extra copies of \(list.count) songs")
        } catch {
            Toast.show(error.localizedDescription)
        }
    }
}
