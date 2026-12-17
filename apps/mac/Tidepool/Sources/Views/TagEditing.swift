import Observation
import SwiftUI

// Editing songs' tags from the Mac: Get Info (one song or many at once) and Find and Replace.
// The server writes the files (library tools, admins only): every change is previewed first,
// logged, undoable from History, and Navidrome rescans afterwards so the new tags show up everywhere.

/// The tags Get Info can change, as they are in the file (server `EditableTags`).
struct FileTags: Codable, Equatable, Sendable {
    var title = ""
    var artists: [String] = []
    var album = ""
    var albumArtists: [String] = []
    var year = 0
    var genres: [String] = []
    var track = 0
    var trackCount = 0
    var disc = 0
    var discCount = 0
    var composers: [String] = []
    var comment = ""
    var bpm = 0
    var label = ""
}

/// One song's tags read from its file.
struct SongFileTags: Decodable, Sendable {
    var id: String
    var path: String
    var tags: FileTags?
    var error: String?
}

/// Only the fields to change; the ones left nil aren't sent.
struct TagPatch: Codable, Equatable, Sendable {
    var title: String?
    var artists: [String]?
    var album: String?
    var albumArtists: [String]?
    var year: Int?
    var genres: [String]?
    var track: Int?
    var trackCount: Int?
    var disc: Int?
    var discCount: Int?
    var composers: [String]?
    var comment: String?
    var bpm: Int?
    var label: String?

    var isEmpty: Bool { self == TagPatch() }
}

struct TagEditItem: Encodable, Sendable {
    var id: String
    var patch: TagPatch
}

/// What an edit would do, song by song (server `TagEditPlan`).
struct TagPlan: Decodable, Sendable {
    struct Change: Decodable, Sendable {
        var field: String
        var before: TagValue
        var after: TagValue
    }
    struct Item: Decodable, Identifiable, Sendable {
        var id: String
        var title: String
        var path: String
        var changes: [Change]
    }
    var songs: [Item]
    var unchanged: Int
    var problems: [String]
}

/// A tag value from the server: text, a number or a list.
enum TagValue: Decodable, Sendable, CustomStringConvertible {
    case text(String)
    case number(Int)
    case list([String])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let n = try? c.decode(Int.self) { self = .number(n) }
        else if let l = try? c.decode([String].self) { self = .list(l) }
        else { self = .text((try? c.decode(String.self)) ?? "") }
    }

    var description: String {
        switch self {
        case .text(let s): return s.isEmpty ? "(empty)" : s
        case .number(let n): return n == 0 ? "(empty)" : String(n)
        case .list(let l): return l.isEmpty ? "(empty)" : l.joined(separator: "; ")
        }
    }
}

/// A library tools change (server `LibOp`).
struct LibraryOp: Decodable, Sendable {
    var id: String
    var summary: String
    var status: String
    var files: Int
    var error: String?
    var canUndo: Bool
}

/// Bumped when songs' tags change, so open pages load again.
@Observable @MainActor
final class LibraryEvents {
    static let shared = LibraryEvents()
    private(set) var version = 0
    func changed() { version += 1 }
}

/// Talks to the server's library tools for tag editing, and remembers the last edit for Undo.
@Observable @MainActor
final class TagEditor {
    static let shared = TagEditor()
    private(set) var lastOp: LibraryOp?
    private(set) var saving = false

    /// Only Tidepool admins can change files.
    var canEdit: Bool { AppSession.shared.me?.isAdmin == true }

    private var api: API { AppSession.shared.api }

    func read(_ ids: [String]) async throws -> [SongFileTags] {
        struct Body: Encodable { var ids: [String] }
        return try await api.send([SongFileTags].self, "/api/libtools/tags/read", method: "POST", body: Body(ids: ids))
    }

    func preview(_ edits: [TagEditItem]) async throws -> TagPlan {
        struct Body: Encodable { var edits: [TagEditItem] }
        return try await api.send(TagPlan.self, "/api/libtools/tags/preview", method: "POST", body: Body(edits: edits))
    }

    /// Writes the edit, then waits (in the background) for the files and Navidrome's rescan.
    func apply(_ edits: [TagEditItem], summary: String? = nil) async throws {
        struct Body: Encodable { var edits: [TagEditItem]; var summary: String? }
        let op = try await api.send(LibraryOp.self, "/api/libtools/tags", method: "POST", body: Body(edits: edits, summary: summary))
        Toast.show("Saving tags… Navidrome will show them in a moment.")
        follow(op, done: edits.count == 1 ? "Saved the song's tags" : "Saved tags on \(edits.count) songs")
    }

    func undoLast() {
        guard let op = lastOp, op.canUndo else { return }
        Task {
            do {
                let undo = try await api.send(LibraryOp.self, "/api/libtools/ops/\(op.id)/undo", method: "POST")
                lastOp = nil
                Toast.show("Putting the tags back…")
                follow(undo, done: "Undid: \(op.summary)", remember: false)
            } catch {
                Toast.show(error.localizedDescription)
            }
        }
    }

    /// Waits for a library change to finish, then says so and reloads the pages (remembered for Undo).
    func follow(_ op: LibraryOp, done: String, remember: Bool = true) {
        saving = true
        Task {
            defer { saving = false }
            var cur = op
            let start = Date()
            while cur.status == "running", Date().timeIntervalSince(start) < 15 * 60 {
                try? await Task.sleep(for: .seconds(2))
                if let next = try? await api.send(LibraryOp.self, "/api/libtools/ops/\(op.id)") { cur = next }
            }
            switch cur.status {
            case "done":
                if remember { lastOp = cur }
                Toast.show(done)
            case "running":
                Toast.show("Still saving tags; Navidrome is taking a while.")
            default:
                Toast.show(cur.error ?? "Couldn't save the tags.")
            }
            LibraryEvents.shared.changed()
        }
    }
}

// MARK: - Get Info

/// The fields in Get Info, in order.
enum TagField: String, CaseIterable, Identifiable {
    case title, artists, album, albumArtists, composers, genres, year, track, disc, bpm, comment, label

    var id: String { rawValue }

    var label: String {
        switch self {
        case .title: return "Title"
        case .artists: return "Artist"
        case .album: return "Album"
        case .albumArtists: return "Album Artist"
        case .composers: return "Composer"
        case .genres: return "Genre"
        case .year: return "Year"
        case .track: return "Track"
        case .disc: return "Disc"
        case .bpm: return "BPM"
        case .comment: return "Comment"
        case .label: return "Label"
        }
    }

    /// Fields that hold several values, typed with semicolons between them.
    var isList: Bool { [.artists, .albumArtists, .composers, .genres].contains(self) }
}

/// What Get Info shows for each field: text for one song; for several, the shared value or nothing (Mixed).
struct TagForm: Equatable {
    var text: [TagField: String] = [:]
    var trackOf = ""
    var discOf = ""

    static func value(_ f: TagField, _ t: FileTags) -> String {
        func num(_ n: Int) -> String { n > 0 ? String(n) : "" }
        switch f {
        case .title: return t.title
        case .artists: return t.artists.joined(separator: "; ")
        case .album: return t.album
        case .albumArtists: return t.albumArtists.joined(separator: "; ")
        case .composers: return t.composers.joined(separator: "; ")
        case .genres: return t.genres.joined(separator: "; ")
        case .year: return num(t.year)
        case .track: return num(t.track)
        case .disc: return num(t.disc)
        case .bpm: return num(t.bpm)
        case .comment: return t.comment
        case .label: return t.label
        }
    }

    /// The form for these songs, and which fields differ between them.
    static func make(_ all: [FileTags]) -> (TagForm, Set<String>) {
        var form = TagForm()
        var mixed = Set<String>()
        func shared(_ key: String, _ values: [String]) -> String {
            let first = values.first ?? ""
            if values.contains(where: { $0 != first }) { mixed.insert(key); return "" }
            return first
        }
        for f in TagField.allCases { form.text[f] = shared(f.rawValue, all.map { value(f, $0) }) }
        form.trackOf = shared("trackOf", all.map { $0.trackCount > 0 ? String($0.trackCount) : "" })
        form.discOf = shared("discOf", all.map { $0.discCount > 0 ? String($0.discCount) : "" })
        return (form, mixed)
    }

    private static func list(_ s: String) -> [String] {
        s.split(whereSeparator: { $0 == ";" || $0 == "\n" }).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    private static func int(_ s: String) -> Int { Int(s.trimmingCharacters(in: .whitespaces)) ?? 0 }

    /// A patch with just these fields ("trackOf" and "discOf" are the totals).
    func patch(_ keys: Set<String>) -> TagPatch {
        var p = TagPatch()
        for k in keys {
            let s = k == "trackOf" ? trackOf : k == "discOf" ? discOf : (TagField(rawValue: k).flatMap { text[$0] } ?? "")
            switch k {
            case "title": p.title = s.trimmingCharacters(in: .whitespaces)
            case "artists": p.artists = Self.list(s)
            case "album": p.album = s.trimmingCharacters(in: .whitespaces)
            case "albumArtists": p.albumArtists = Self.list(s)
            case "composers": p.composers = Self.list(s)
            case "genres": p.genres = Self.list(s)
            case "year": p.year = Self.int(s)
            case "track": p.track = Self.int(s)
            case "trackOf": p.trackCount = Self.int(s)
            case "disc": p.disc = Self.int(s)
            case "discOf": p.discCount = Self.int(s)
            case "bpm": p.bpm = Self.int(s)
            case "comment": p.comment = s
            case "label": p.label = s.trimmingCharacters(in: .whitespaces)
            default: break
            }
        }
        return p
    }
}

/// Get Info for one or more songs: Details (the tags, editable by admins) and File.
/// With several songs, a field that differs between them shows Mixed; only fields you change
/// (ticked on the left) are written, so the rest keep their own values.
struct GetInfoSheet: View {
    let songs: [Song]
    @Environment(\.dismiss) private var dismiss
    @State private var editor = TagEditor.shared

    private enum Phase { case loading, editing, reviewing(TagPlan), saving }
    @State private var phase = Phase.loading
    @State private var files: [SongFileTags] = []
    @State private var problem: String?
    @State private var original = TagForm()
    @State private var form = TagForm()
    @State private var mixed = Set<String>()
    /// Fields to write (for several songs; for one, whatever differs from the file).
    @State private var ticked = Set<String>()
    @State private var tab = "details"

    private var many: Bool { songs.count > 1 }
    private var editable: Bool { editor.canEdit && problem == nil && !files.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header.padding(20)
            Divider()
            switch phase {
            case .loading:
                ProgressView().frame(maxWidth: .infinity, minHeight: 320)
            case .reviewing(let plan):
                PlanList(plan: plan).frame(minHeight: 320)
            default:
                TabView(selection: $tab) {
                    details.tabItem { Text("Details") }.tag("details")
                    FileInfo(songs: songs, files: files).tabItem { Text("File") }.tag("file")
                }
                .padding(16)
            }
            Divider()
            buttons.padding(16)
        }
        .frame(width: 560)
        .task { await load() }
    }

    private var header: some View {
        HStack(spacing: 14) {
            ArtworkView(coverArt: songs.first?.coverArt, size: 64, radius: 6)
            VStack(alignment: .leading, spacing: 3) {
                Text(many ? "\(songs.count) songs" : (songs.first?.title ?? "")).font(.title3.weight(.semibold)).lineLimit(1)
                Text(many ? Set(songs.compactMap(\.album)).sorted().prefix(3).joined(separator: ", ") : [songs.first?.artist, songs.first?.album].compactMap { $0 }.joined(separator: " · "))
                    .foregroundStyle(.secondary).lineLimit(1)
                if let problem {
                    Text(problem).font(.callout).foregroundStyle(.orange).lineLimit(3)
                } else if !editor.canEdit {
                    Text("Only Tidepool admins can change tags.").font(.callout).foregroundStyle(.secondary)
                }
            }
        }
    }

    private var details: some View {
        ScrollView {
            Grid(alignment: .leading, horizontalSpacing: 8, verticalSpacing: 8) {
                ForEach(TagField.allCases.filter { !(many && $0 == .title) }) { f in
                    GridRow {
                        tick(f.rawValue)
                        Text(f.label).foregroundStyle(.secondary).gridColumnAlignment(.trailing)
                        fieldEditor(f)
                    }
                }
            }
            .padding(.vertical, 6)
            .disabled(!editable)
            if editable {
                Text(many ? "Change a field to set it on every song; Mixed means the songs differ. Separate several artists or genres with semicolons." : "Separate several artists or genres with semicolons.")
                    .font(.caption).foregroundStyle(.secondary).padding(.top, 4)
            }
        }
    }

    @ViewBuilder
    private func tick(_ key: String) -> some View {
        if many && editable {
            Toggle("", isOn: Binding(get: { ticked.contains(key) || ticked.contains(siblingKey(key)) }, set: { on in
                if on { ticked.insert(key) } else { ticked.remove(key); ticked.remove(siblingKey(key)) }
            }))
            .labelsHidden()
            .toggleStyle(.checkbox)
            .help("Set this on every song")
        }
    }

    /// Track and Disc rows also hold their "of" totals.
    private func siblingKey(_ key: String) -> String { key == "track" ? "trackOf" : key == "disc" ? "discOf" : key }

    @ViewBuilder
    private func fieldEditor(_ f: TagField) -> some View {
        switch f {
        case .track, .disc:
            let ofKey = f == .track ? "trackOf" : "discOf"
            HStack(spacing: 6) {
                textField(f.rawValue, binding(f.rawValue)).frame(width: 56)
                Text("of").foregroundStyle(.secondary)
                textField(ofKey, binding(ofKey)).frame(width: 56)
                Spacer()
            }
        case .year, .bpm:
            HStack { textField(f.rawValue, binding(f.rawValue)).frame(width: 70); Spacer() }
        case .comment:
            TextField("", text: binding(f.rawValue), prompt: mixed.contains(f.rawValue) ? Text("Mixed") : nil, axis: .vertical)
                .lineLimit(2...4)
                .textFieldStyle(.roundedBorder)
        default:
            textField(f.rawValue, binding(f.rawValue))
        }
    }

    private func textField(_ key: String, _ text: Binding<String>) -> some View {
        TextField("", text: text, prompt: mixed.contains(key) ? Text("Mixed") : nil)
            .textFieldStyle(.roundedBorder)
    }

    private func binding(_ key: String) -> Binding<String> {
        Binding(
            get: {
                switch key {
                case "trackOf": return form.trackOf
                case "discOf": return form.discOf
                default: return TagField(rawValue: key).flatMap { form.text[$0] } ?? ""
                }
            },
            set: { v in
                switch key {
                case "trackOf": form.trackOf = v
                case "discOf": form.discOf = v
                default: if let f = TagField(rawValue: key) { form.text[f] = v }
                }
                ticked.insert(key)
            }
        )
    }

    private var changedKeys: Set<String> {
        if many { return ticked }
        var keys = Set<String>()
        for f in TagField.allCases where form.text[f] != original.text[f] { keys.insert(f.rawValue) }
        if form.trackOf != original.trackOf { keys.insert("trackOf") }
        if form.discOf != original.discOf { keys.insert("discOf") }
        return keys
    }

    private var edits: [TagEditItem] {
        let patch = form.patch(changedKeys)
        guard !patch.isEmpty else { return [] }
        return files.filter { $0.tags != nil }.map { TagEditItem(id: $0.id, patch: patch) }
    }

    @ViewBuilder
    private var buttons: some View {
        HStack {
            if case .reviewing(let plan) = phase {
                Text(plan.songs.isEmpty ? "Nothing would change." : "\(plan.songs.count == 1 ? "1 song" : "\(plan.songs.count) songs") will change. You can undo this from History.")
                    .font(.callout).foregroundStyle(.secondary)
                Spacer()
                Button("Back") { phase = .editing }
                Button("Save Changes") { Task { await save() } }
                    .keyboardShortcut(.defaultAction)
                    .disabled(plan.songs.isEmpty)
            } else {
                if editable && many {
                    Button("Find and Replace…") {
                        dismiss()
                        Nav.shared.findReplaceSongs = songs
                    }
                }
                Spacer()
                Button(editable ? "Cancel" : "Done") { dismiss() }
                    .keyboardShortcut(.cancelAction)
                if editable {
                    Button("Review Changes…") { Task { await review() } }
                        .keyboardShortcut(.defaultAction)
                        .disabled(edits.isEmpty)
                }
            }
        }
        .disabled({ if case .saving = phase { return true }; return false }())
    }

    private func load() async {
        defer { if case .loading = phase { phase = .editing } }
        let fallback = songs.map(FileTags.init(song:))
        guard editor.canEdit, !songs.contains(where: { $0.isPreview || $0.isRadio }) else {
            (original, mixed) = TagForm.make(fallback)
            form = original
            if songs.contains(where: { $0.isPreview || $0.isRadio }) { problem = "Only songs in your library have tags to edit." }
            return
        }
        do {
            files = try await editor.read(songs.map(\.id))
            let read = files.compactMap(\.tags)
            if read.isEmpty { problem = files.first?.error ?? "Couldn't read these files." }
            else if read.count < files.count { problem = "\(files.count - read.count) of these files couldn't be read and will be left alone." }
            (original, mixed) = TagForm.make(read.isEmpty ? fallback : read)
        } catch {
            problem = error.localizedDescription
            (original, mixed) = TagForm.make(fallback)
        }
        form = original
    }

    private func review() async {
        do {
            phase = .reviewing(try await editor.preview(edits))
        } catch {
            problem = error.localizedDescription
        }
    }

    private func save() async {
        let e = edits
        phase = .saving
        do {
            try await editor.apply(e, summary: many ? nil : songs.first.map { "Edited “\($0.title)”" })
            dismiss()
        } catch {
            problem = error.localizedDescription
            phase = .editing
        }
    }
}

extension FileTags {
    /// What the library knows about a song, for when the file can't be read (or you can't edit).
    init(song s: Song) {
        self.init(
            title: s.title,
            artists: s.artist.map { [$0] } ?? [],
            album: s.album ?? "",
            albumArtists: s.displayAlbumArtist.map { [$0] } ?? [],
            year: s.year ?? 0,
            genres: s.genre.map { [$0] } ?? [],
            track: s.track ?? 0,
            disc: s.discNumber ?? 0,
            composers: s.displayComposer.map { [$0] } ?? [],
            comment: s.comment ?? "",
            bpm: s.bpm ?? 0
        )
    }
}

/// The File tab: what the song is, where it lives, how often it's played.
private struct FileInfo: View {
    let songs: [Song]
    let files: [SongFileTags]

    var body: some View {
        ScrollView {
            if songs.count == 1, let s = songs.first {
                Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 7) {
                    row("Kind", s.suffix?.uppercased())
                    row("Quality", s.qualityLabel)
                    row("Bit Rate", s.bitRate.map { "\($0) kbps" })
                    row("Sample Rate", SongRow.sampleRateText(s.samplingRate ?? 0, bits: s.bitDepth).nilIfEmpty)
                    row("Time", formatDuration(s.durationSeconds))
                    row("Size", s.size.map { ByteCountFormatter.string(fromByteCount: $0, countStyle: .file) })
                    row("Plays", s.playCount.map(String.init))
                    row("Last Played", SongRow.shortDate(s.played ?? "").nilIfEmpty)
                    row("Date Added", SongRow.shortDate(s.created ?? "").nilIfEmpty)
                    row("ReplayGain", s.replayGain?.trackGain.map { String(format: "%+.1f dB", $0) })
                    row("File", files.first?.path.nilIfEmpty)
                }
                .padding(.vertical, 6)
            } else {
                let size = songs.compactMap(\.size).reduce(0, +)
                let time = songs.compactMap(\.duration).reduce(0, +)
                Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 7) {
                    row("Songs", String(songs.count))
                    row("Total Time", formatLongDuration(time))
                    row("Total Size", size > 0 ? ByteCountFormatter.string(fromByteCount: size, countStyle: .file) : nil)
                    row("Kinds", Set(songs.compactMap { $0.suffix?.uppercased() }).sorted().joined(separator: ", ").nilIfEmpty)
                }
                .padding(.vertical, 6)
            }
        }
    }

    @ViewBuilder
    private func row(_ label: String, _ value: String?) -> some View {
        if let value, !value.isEmpty {
            GridRow {
                Text(label).foregroundStyle(.secondary).gridColumnAlignment(.trailing)
                Text(value).textSelection(.enabled).lineLimit(3)
            }
        }
    }
}

/// The preview: each song that would change, with each field's old and new value.
private struct PlanList: View {
    let plan: TagPlan

    var body: some View {
        List {
            if !plan.problems.isEmpty {
                Section("Left alone") {
                    ForEach(plan.problems, id: \.self) { Text($0).font(.callout).foregroundStyle(.orange) }
                }
            }
            Section(plan.unchanged > 0 ? "Changes (\(plan.unchanged) song\(plan.unchanged == 1 ? " is" : "s are") already like this)" : "Changes") {
                ForEach(plan.songs) { s in
                    VStack(alignment: .leading, spacing: 3) {
                        Text(s.title).fontWeight(.medium)
                        ForEach(Array(s.changes.enumerated()), id: \.offset) { _, c in
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text(TagPlanFieldName.name(c.field)).foregroundStyle(.secondary).frame(width: 92, alignment: .trailing)
                                Text(c.before.description).strikethrough().foregroundStyle(.secondary)
                                Image(systemName: "arrow.right").font(.caption).foregroundStyle(.secondary)
                                Text(c.after.description)
                            }
                            .font(.callout)
                        }
                    }
                    .padding(.vertical, 2)
                }
            }
        }
        .listStyle(.inset)
    }
}

enum TagPlanFieldName {
    static func name(_ field: String) -> String {
        switch field {
        case "trackCount": return "Track total"
        case "discCount": return "Disc total"
        default: return TagField(rawValue: field)?.label ?? field.capitalized
        }
    }
}

// MARK: - Find and Replace

/// Find and replace in one tag across the songs, with a live preview; regular expressions
/// (with $1 for groups) for bigger clean-ups.
struct FindReplaceSheet: View {
    let songs: [Song]
    @Environment(\.dismiss) private var dismiss
    @State private var files: [SongFileTags] = []
    @State private var problem: String?
    @State private var loading = true
    @State private var saving = false
    @State private var field = TagField.title
    @State private var find = ""
    @State private var replace = ""
    @State private var regex = false
    @State private var matchCase = false

    private static let fields: [TagField] = [.title, .artists, .album, .albumArtists, .composers, .genres, .comment, .label]

    private struct Change: Identifiable {
        let id: String
        let title: String
        let before: String
        let after: String
        let patch: TagPatch
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Find and Replace").font(.title3.weight(.semibold))
            Text("In the tags of \(songs.count == 1 ? "1 song" : "\(songs.count) songs"). You can undo this from History.")
                .foregroundStyle(.secondary)
            Grid(alignment: .leading, horizontalSpacing: 8, verticalSpacing: 8) {
                GridRow {
                    Text("In").foregroundStyle(.secondary).gridColumnAlignment(.trailing)
                    Picker("", selection: $field) {
                        ForEach(Self.fields) { Text($0.label).tag($0) }
                    }
                    .labelsHidden()
                    .fixedSize()
                }
                GridRow {
                    Text("Find").foregroundStyle(.secondary)
                    TextField("", text: $find).textFieldStyle(.roundedBorder)
                }
                GridRow {
                    Text("Replace with").foregroundStyle(.secondary)
                    TextField("", text: $replace).textFieldStyle(.roundedBorder)
                }
                GridRow {
                    Color.clear.frame(width: 1, height: 1)
                    HStack(spacing: 16) {
                        Toggle("Match case", isOn: $matchCase)
                        Toggle("Regular expression", isOn: $regex)
                            .help("Use a regular expression; $1, $2 in Replace with put back what the groups matched")
                    }
                    .toggleStyle(.checkbox)
                }
            }
            let (changes, error) = compute()
            Group {
                if loading {
                    ProgressView().frame(maxWidth: .infinity, minHeight: 200)
                } else if let message = problem ?? error {
                    Text(message).foregroundStyle(.orange).frame(maxWidth: .infinity, minHeight: 200, alignment: .topLeading)
                } else if find.isEmpty {
                    Text("Type what to find to see the changes here.").foregroundStyle(.secondary).frame(maxWidth: .infinity, minHeight: 200)
                } else if changes.isEmpty {
                    Text("No matches.").foregroundStyle(.secondary).frame(maxWidth: .infinity, minHeight: 200)
                } else {
                    List(changes.prefix(500)) { c in
                        VStack(alignment: .leading, spacing: 2) {
                            if field != .title { Text(c.title).font(.caption).foregroundStyle(.secondary) }
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text(c.before).strikethrough().foregroundStyle(.secondary)
                                Image(systemName: "arrow.right").font(.caption).foregroundStyle(.secondary)
                                Text(c.after)
                            }
                        }
                    }
                    .listStyle(.inset)
                    .frame(minHeight: 200)
                }
            }
            HStack {
                if !changes.isEmpty { Text("\(changes.count == 1 ? "1 song" : "\(changes.count) songs") will change.").foregroundStyle(.secondary) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Replace") { Task { await save(changes) } }
                    .keyboardShortcut(.defaultAction)
                    .disabled(changes.isEmpty || saving)
            }
        }
        .padding(20)
        .frame(width: 600, height: 520)
        .task {
            defer { loading = false }
            do {
                files = try await TagEditor.shared.read(songs.map(\.id))
                if files.allSatisfy({ $0.tags == nil }) { problem = files.first?.error ?? "Couldn't read these files." }
            } catch {
                problem = error.localizedDescription
            }
        }
    }

    private func compute() -> ([Change], String?) {
        guard !find.isEmpty else { return ([], nil) }
        let re: NSRegularExpression?
        if regex {
            do { re = try NSRegularExpression(pattern: find, options: matchCase ? [] : [.caseInsensitive]) } catch { return ([], "That regular expression isn't valid.") }
        } else {
            re = nil
        }
        func swap(_ s: String) -> String {
            if let re { return re.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: replace) }
            return s.replacingOccurrences(of: find, with: replace, options: matchCase ? [] : [.caseInsensitive])
        }
        var out: [Change] = []
        for f in files {
            guard let t = f.tags else { continue }
            var p = TagPatch()
            let before: String, after: String
            switch field {
            case .title: before = t.title; after = swap(before); p.title = after
            case .album: before = t.album; after = swap(before); p.album = after
            case .comment: before = t.comment; after = swap(before); p.comment = after
            case .label: before = t.label; after = swap(before); p.label = after
            case .artists, .albumArtists, .composers, .genres:
                let list = field == .artists ? t.artists : field == .albumArtists ? t.albumArtists : field == .composers ? t.composers : t.genres
                let next = list.map(swap).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                before = list.joined(separator: "; ")
                after = next.joined(separator: "; ")
                switch field {
                case .artists: p.artists = next
                case .albumArtists: p.albumArtists = next
                case .composers: p.composers = next
                default: p.genres = next
                }
            default: continue
            }
            if before != after { out.append(Change(id: f.id, title: t.title, before: before.isEmpty ? "(empty)" : before, after: after.isEmpty ? "(empty)" : after, patch: p)) }
        }
        return (out, nil)
    }

    private func save(_ changes: [Change]) async {
        saving = true
        defer { saving = false }
        do {
            try await TagEditor.shared.apply(changes.map { TagEditItem(id: $0.id, patch: $0.patch) },
                                             summary: "Replaced “\(find)” with “\(replace)” in \(field.label) on \(changes.count) song\(changes.count == 1 ? "" : "s")")
            dismiss()
        } catch {
            problem = error.localizedDescription
        }
    }
}
