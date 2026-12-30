import SwiftUI

/// A list of songs as a Mac table, like iTunes: click to select (⌘ and ⇧ for more), double-click or
/// Return to play, right-click for the rest. Playing starts the whole list, in the order shown, at that song.
///
/// Columns can be shown and hidden (right-click the header, or the Columns button in the toolbar),
/// dragged into another order and resized; clicking a header sorts by it. Each kind of list remembers
/// its own columns and sort, so albums, playlists and Songs can be set up differently.
struct SongTable: View {
    let songs: [Song]
    /// Shown in the player as where the music came from ("Album · Blue").
    var context: String?
    var kind: SongTableKind = .songs
    /// For a short list inside a scrolling page (Search, an artist's top songs): as tall as its rows, no scrolling of its own.
    var fitsRows = false
    /// Columns to show on this list unless the person has hidden them (an album's Artist when it has guests).
    var alsoShow: Set<SongColumn> = []

    /// In a playlist you can change: takes the songs at these places in `songs` out of it.
    var removeHere: (([Int]) -> Void)?
    /// A song to select and scroll to (a playlist opened from the Playlists sheet).
    var find: String?

    @Environment(Player.self) private var player
    @State private var selection = Set<Int>()
    @State private var sortOrder: [KeyPathComparator<SongRow>]
    @State private var columns: TableColumnCustomization<SongRow>
    /// Ratings set here, shown at once (the songs are values from the page that loaded them).
    @State private var ratings: [String: Int] = [:]

    init(songs: [Song], context: String? = nil, kind: SongTableKind = .songs, fitsRows: Bool = false, alsoShow: Set<SongColumn> = [], removeHere: (([Int]) -> Void)? = nil, find: String? = nil) {
        self.songs = songs
        self.find = find
        self.removeHere = removeHere
        self.context = context
        self.kind = kind
        self.fitsRows = fitsRows
        self.alsoShow = alsoShow
        _sortOrder = State(initialValue: SongColumnStore.sortOrder(for: kind))
        _columns = State(initialValue: SongColumnStore.columns(for: kind))
    }

    /// Sorting a whole library takes a moment, so the sorted rows are kept until the songs or the sort change.
    @State private var memo = RowsMemo()

    private var rows: [SongRow] { memo.rows(songs, sortOrder, numberIsTrack: kind.numberIsTrack) }

    var body: some View {
        let rows = rows
        ScrollViewReader { proxy in
            table(rows)
                .task(id: find) {
                    guard let find, let row = rows.first(where: { $0.song.id == find }) else { return }
                    selection = [row.id]
                    // Once the table has laid itself out.
                    try? await Task.sleep(for: .milliseconds(150))
                    proxy.scrollTo(row.id, anchor: .center)
                    Nav.shared.findSong = nil
                }
        }
    }

    private func table(_ rows: [SongRow]) -> some View {
        Table(rows, selection: $selection, sortOrder: $sortOrder, columnCustomization: $columns) {
            nameColumns
            numberColumns
            fileColumns
        }
        .contextMenu(forSelectionType: Int.self) { ids in
            let picked = picked(ids, in: rows)
            if !picked.isEmpty {
                SongMenuItems(songs: picked, play: { play(ids, in: rows) }, removeHere: removal(of: ids))
            }
        } primaryAction: { ids in
            play(ids, in: rows)
        }
        .onChange(of: selection) { _, ids in Nav.shared.selectedSongs = picked(ids, in: rows) }
        .onDisappear { Nav.shared.selectedSongs = [] }
        .onChange(of: columns) { _, c in SongColumnStore.save(c, for: kind) }
        .onChange(of: sortOrder) { _, s in SongColumnStore.save(s, for: kind) }
        .toolbar {
            ToolbarItem {
                SongColumnsMenu(kind: kind, alsoShow: alsoShow, columns: $columns, sortOrder: $sortOrder)
            }
        }
        .modifier(FitRows(count: rows.count, on: fitsRows))
    }

    // The columns are in three groups so the compiler can check them quickly (one big Table body times out).

    /// Title, artist, album and the other names.
    @TableColumnBuilder<SongRow, KeyPathComparator<SongRow>>
    private var nameColumns: some TableColumnContent<SongRow, KeyPathComparator<SongRow>> {
        TableColumn("#", value: \SongRow.id) { row in
            if player.current?.id == row.song.id {
                PlayingIndicator(playing: player.isPlaying)
            } else {
                Text(row.number).foregroundStyle(.secondary).monospacedDigit()
            }
        }
        .width(min: 24, ideal: 30, max: 60)
        .customizationID(SongColumn.number.rawValue)
        .defaultVisibility(shows(.number))

        TableColumn(Text(Image(systemName: "photo")), value: \SongRow.album) { row in
            ZStack {
                ArtworkView(coverArt: row.song.coverArt, size: 22, radius: 3)
                if player.current?.id == row.song.id && !numberShown {
                    Color.black.opacity(0.35).clipShape(RoundedRectangle(cornerRadius: 3))
                    PlayingIndicator(playing: player.isPlaying).foregroundStyle(.white).font(.caption)
                }
            }
            .frame(width: 22, height: 22)
        }
        .width(26)
        .customizationID(SongColumn.artwork.rawValue)
        .defaultVisibility(shows(.artwork))

        TableColumn("Title", value: \SongRow.title) { row in
            Text(row.song.title).fontWeight(player.current?.id == row.song.id ? .semibold : .regular)
        }
        .width(min: 120, ideal: 260)
        .customizationID(SongColumn.title.rawValue)
        .defaultVisibility(shows(.title))

        TableColumn("Artist", value: \SongRow.artist) { row in Text(row.artist) }
            .width(min: 80, ideal: 170)
            .customizationID(SongColumn.artist.rawValue)
            .defaultVisibility(shows(.artist))

        TableColumn("Album", value: \SongRow.album) { row in Text(row.album) }
            .width(min: 80, ideal: 190)
            .customizationID(SongColumn.album.rawValue)
            .defaultVisibility(shows(.album))

        TableColumn("Album Artist", value: \SongRow.albumArtist) { row in Text(row.albumArtist) }
            .width(min: 80, ideal: 150)
            .customizationID(SongColumn.albumArtist.rawValue)
            .defaultVisibility(shows(.albumArtist))

        TableColumn("Composer", value: \SongRow.composer) { row in Text(row.composer) }
            .width(min: 80, ideal: 150)
            .customizationID(SongColumn.composer.rawValue)
            .defaultVisibility(shows(.composer))

        TableColumn("Genre", value: \SongRow.genre) { row in Text(row.genre) }
            .width(min: 60, ideal: 110)
            .customizationID(SongColumn.genre.rawValue)
            .defaultVisibility(shows(.genre))
    }

    /// Year, time, numbers, plays, dates and rating.
    @TableColumnBuilder<SongRow, KeyPathComparator<SongRow>>
    private var numberColumns: some TableColumnContent<SongRow, KeyPathComparator<SongRow>> {
        TableColumn("Year", value: \SongRow.year) { row in Text(row.year > 0 ? String(row.year) : "").monospacedDigit() }
            .width(min: 36, ideal: 44, max: 70)
            .customizationID(SongColumn.year.rawValue)
            .defaultVisibility(shows(.year))

        TableColumn("Time", value: \SongRow.duration) { row in
            Text(formatDuration(Double(row.duration))).monospacedDigit()
        }
        .width(min: 40, ideal: 48, max: 80)
        .customizationID(SongColumn.time.rawValue)
        .defaultVisibility(shows(.time))

        TableColumn("Track", value: \SongRow.track) { row in Text(row.track > 0 ? String(row.track) : "").monospacedDigit() }
            .width(min: 30, ideal: 40, max: 70)
            .customizationID(SongColumn.track.rawValue)
            .defaultVisibility(shows(.track))

        TableColumn("Disc", value: \SongRow.disc) { row in Text(row.disc > 0 ? String(row.disc) : "").monospacedDigit() }
            .width(min: 30, ideal: 36, max: 70)
            .customizationID(SongColumn.disc.rawValue)
            .defaultVisibility(shows(.disc))

        TableColumn("Plays", value: \SongRow.plays) { row in Text(row.plays > 0 ? String(row.plays) : "").monospacedDigit() }
            .width(min: 34, ideal: 44, max: 80)
            .customizationID(SongColumn.plays.rawValue)
            .defaultVisibility(shows(.plays))

        TableColumn("Last Played", value: \SongRow.lastPlayed) { row in Text(SongRow.shortDate(row.lastPlayed)) }
            .width(min: 70, ideal: 90)
            .customizationID(SongColumn.lastPlayed.rawValue)
            .defaultVisibility(shows(.lastPlayed))

        TableColumn("Date Added", value: \SongRow.added) { row in Text(SongRow.shortDate(row.added)) }
            .width(min: 70, ideal: 90)
            .customizationID(SongColumn.added.rawValue)
            .defaultVisibility(shows(.added))

        TableColumn("Rating", value: \SongRow.rating) { row in
            RatingStars(rating: ratings[row.song.id] ?? row.rating) { stars in rate(row.song, stars) }
                .disabled(row.song.isPreview || row.song.isRadio)
        }
        .width(min: 66, ideal: 70, max: 90)
        .customizationID(SongColumn.rating.rawValue)
        .defaultVisibility(shows(.rating))
    }

    /// Quality, format, size and the rest, and the heart.
    @TableColumnBuilder<SongRow, KeyPathComparator<SongRow>>
    private var fileColumns: some TableColumnContent<SongRow, KeyPathComparator<SongRow>> {
        TableColumn("Quality", value: \SongRow.quality) { row in Text(row.song.qualityLabel ?? "") }
            .width(min: 50, ideal: 84)
            .customizationID(SongColumn.quality.rawValue)
            .defaultVisibility(shows(.quality))

        TableColumn("Kind", value: \SongRow.format) { row in Text(row.format) }
            .width(min: 36, ideal: 50, max: 90)
            .customizationID(SongColumn.format.rawValue)
            .defaultVisibility(shows(.format))

        TableColumn("Bit Rate", value: \SongRow.bitRate) { row in Text(row.bitRate > 0 ? "\(row.bitRate) kbps" : "").monospacedDigit() }
            .width(min: 56, ideal: 72, max: 100)
            .customizationID(SongColumn.bitRate.rawValue)
            .defaultVisibility(shows(.bitRate))

        TableColumn("Sample Rate", value: \SongRow.sampleRate) { row in Text(SongRow.sampleRateText(row.sampleRate, bits: row.song.bitDepth)).monospacedDigit() }
            .width(min: 60, ideal: 84, max: 120)
            .customizationID(SongColumn.sampleRate.rawValue)
            .defaultVisibility(shows(.sampleRate))

        TableColumn("Size", value: \SongRow.size) { row in
            Text(row.size > 0 ? ByteCountFormatter.string(fromByteCount: row.size, countStyle: .file) : "").monospacedDigit()
        }
        .width(min: 50, ideal: 66, max: 100)
        .customizationID(SongColumn.size.rawValue)
        .defaultVisibility(shows(.size))

        TableColumn("BPM", value: \SongRow.bpm) { row in Text(row.bpm > 0 ? String(row.bpm) : "").monospacedDigit() }
            .width(min: 30, ideal: 40, max: 70)
            .customizationID(SongColumn.bpm.rawValue)
            .defaultVisibility(shows(.bpm))

        TableColumn("Comment", value: \SongRow.comment) { row in Text(row.comment) }
            .width(min: 80, ideal: 160)
            .customizationID(SongColumn.comment.rawValue)
            .defaultVisibility(shows(.comment))

        TableColumn(Text(Image(systemName: "heart")), value: \SongRow.favorite) { row in HeartButton(id: row.song.id, song: row.song) }
            .width(22)
            .customizationID(SongColumn.favorite.rawValue)
            .defaultVisibility(shows(.favorite))
    }

    private var defaults: Set<SongColumn> { kind.visible.union(alsoShow) }
    private func shows(_ c: SongColumn) -> Visibility { defaults.contains(c) ? .visible : .hidden }
    private var numberShown: Bool { SongColumnStore.isShown(.number, columns, defaults: defaults) }

    /// The selected songs in the order shown.
    private func removal(of ids: Set<Int>) -> (() -> Void)? {
        removeHere.map { remove in { remove(ids.sorted()) } }
    }

    private func picked(_ ids: Set<Int>, in rows: [SongRow]) -> [Song] {
        rows.filter { ids.contains($0.id) }.map(\.song)
    }

    /// Double-clicking one song plays the list, as shown, from there; with several selected, just those.
    private func play(_ ids: Set<Int>, in rows: [SongRow]) {
        if ids.count == 1, let id = ids.first, let at = rows.firstIndex(where: { $0.id == id }) {
            player.play(rows.map(\.song), startAt: at, context: context)
        } else {
            player.play(picked(ids, in: rows), context: context)
        }
    }

    private func rate(_ song: Song, _ stars: Int) {
        let old = ratings[song.id] ?? song.userRating ?? 0
        ratings[song.id] = stars
        Task {
            if !(await Library.action("setRating", ["id": song.id, "rating": String(stars)])) {
                ratings[song.id] = old
                Toast.show("Couldn't save the rating.")
            }
        }
    }
}

/// The rows in the order shown, worked out again only when the songs or the sort change.
@MainActor
final class RowsMemo {
    private var songs: [Song] = []
    private var sort: [KeyPathComparator<SongRow>] = []
    private var cached: [SongRow]?

    func rows(_ songs: [Song], _ sort: [KeyPathComparator<SongRow>], numberIsTrack: Bool) -> [SongRow] {
        if let cached, sort == self.sort, songs == self.songs { return cached }
        let favorites = Favorites.shared
        let all = songs.enumerated().map {
            SongRow(id: $0.offset, song: $0.element, numberIsTrack: numberIsTrack, favorite: favorites.contains($0.element.id) ? 1 : 0)
        }
        let out = sort.isEmpty ? all : all.sorted(using: sort)
        self.songs = songs
        self.sort = sort
        cached = out
        return out
    }
}

/// Makes a table exactly as tall as its rows, for a short list inside a page that scrolls.
private struct FitRows: ViewModifier {
    let count: Int
    let on: Bool

    func body(content: Content) -> some View {
        if on {
            content
                .scrollDisabled(true)
                .frame(height: CGFloat(count) * 32 + 30)
        } else {
            content
        }
    }
}

/// Five clickable stars; clicking the lit last star clears the rating.
struct RatingStars: View {
    let rating: Int
    let set: (Int) -> Void

    var body: some View {
        HStack(spacing: 1) {
            ForEach(1...5, id: \.self) { n in
                Image(systemName: n <= rating ? "star.fill" : "star")
                    .font(.system(size: 9))
                    .foregroundStyle(n <= rating ? Color.primary : Color.secondary.opacity(0.35))
                    .contentShape(Rectangle())
                    .onTapGesture { set(n == rating ? 0 : n) }
            }
        }
        .help(rating == 0 ? "Not rated" : "\(rating) star\(rating == 1 ? "" : "s")")
    }
}

/// The toolbar's Columns menu: tick columns to show them, put the list back in its own order, or start over.
struct SongColumnsMenu: View {
    let kind: SongTableKind
    var alsoShow: Set<SongColumn> = []
    @Binding var columns: TableColumnCustomization<SongRow>
    @Binding var sortOrder: [KeyPathComparator<SongRow>]

    var body: some View {
        Menu {
            Section("Show Columns") {
                ForEach(SongColumn.allCases.filter { $0 != .title }) { c in
                    Toggle(c.menuTitle, isOn: Binding(
                        get: { SongColumnStore.isShown(c, columns, defaults: kind.visible.union(alsoShow)) },
                        set: { columns[visibility: c.rawValue] = $0 ? .visible : .hidden }
                    ))
                }
            }
            Divider()
            Button(kind.originalOrderTitle) { sortOrder = [] }
                .disabled(sortOrder.isEmpty)
            Button("Reset Columns") {
                columns = TableColumnCustomization()
                sortOrder = []
            }
        } label: {
            Label("Columns", systemImage: "tablecells")
        }
        .help("Choose which columns to show")
    }

}

/// Which list a table is: each remembers its own columns and sort, and starts with its own columns.
enum SongTableKind: String {
    case songs, favorites, album, playlist, search, artistTop

    var visible: Set<SongColumn> {
        switch self {
        case .album: return [.number, .title, .time, .favorite]
        case .playlist: return [.number, .artwork, .title, .artist, .album, .time, .favorite]
        case .artistTop: return [.artwork, .title, .album, .time, .favorite]
        case .songs, .favorites, .search: return [.artwork, .title, .artist, .album, .time, .favorite]
        }
    }

    /// On an album "#" is the track number; elsewhere it's the place in the list.
    var numberIsTrack: Bool { self == .album }

    var originalOrderTitle: String {
        switch self {
        case .album: return "Sort by Album Order"
        case .playlist: return "Sort by Playlist Order"
        default: return "Sort by Original Order"
        }
    }
}

/// Every column a song table has. The raw values are saved, so don't rename them.
enum SongColumn: String, CaseIterable, Identifiable {
    case number, artwork, title, artist, album, albumArtist, composer, genre
    case year, time, track, disc, plays, lastPlayed, added, rating
    case quality, format, bitRate, sampleRate, size, bpm, comment, favorite

    var id: String { rawValue }

    var menuTitle: String {
        switch self {
        case .number: return "# (Position)"
        case .artwork: return "Artwork"
        case .title: return "Title"
        case .artist: return "Artist"
        case .album: return "Album"
        case .albumArtist: return "Album Artist"
        case .composer: return "Composer"
        case .genre: return "Genre"
        case .year: return "Year"
        case .time: return "Time"
        case .track: return "Track Number"
        case .disc: return "Disc Number"
        case .plays: return "Plays"
        case .lastPlayed: return "Last Played"
        case .added: return "Date Added"
        case .rating: return "Rating"
        case .quality: return "Quality"
        case .format: return "Kind"
        case .bitRate: return "Bit Rate"
        case .sampleRate: return "Sample Rate"
        case .size: return "Size"
        case .bpm: return "BPM"
        case .comment: return "Comment"
        case .favorite: return "Favorite"
        }
    }
}

/// One song in a table, with plain values to sort by (empty and zero for what's missing).
struct SongRow: Identifiable {
    /// The song's place in the list as loaded, so "#" sorts back to album or playlist order.
    let id: Int
    let song: Song
    var numberIsTrack = false
    /// 1 for a favorite, so favorites sort first (descending).
    var favorite = 0

    var number: String {
        if numberIsTrack { return song.track.map(String.init) ?? "" }
        return String(id + 1)
    }
    var title: String { song.title }
    var artist: String { song.artist ?? "" }
    var album: String { song.album ?? "" }
    var albumArtist: String { song.displayAlbumArtist ?? "" }
    var composer: String { song.displayComposer ?? "" }
    var genre: String { song.genre ?? "" }
    var year: Int { song.year ?? 0 }
    var duration: Int { song.duration ?? 0 }
    var track: Int { song.track ?? 0 }
    var disc: Int { song.discNumber ?? 0 }
    var plays: Int { song.playCount ?? 0 }
    var lastPlayed: String { song.played ?? "" }
    var added: String { song.created ?? "" }
    var rating: Int { song.userRating ?? 0 }
    var format: String { song.suffix?.uppercased() ?? "" }
    var bitRate: Int { song.bitRate ?? 0 }
    var sampleRate: Int { song.samplingRate ?? 0 }
    var size: Int64 { song.size ?? 0 }
    var bpm: Int { song.bpm ?? 0 }
    var comment: String { song.comment ?? "" }
    /// Lossless and higher resolution sort above lossy and lower.
    var quality: Int {
        let lossless = ["FLAC", "ALAC", "WAV", "AIFF", "APE", "WV", "DSF"].contains(format)
        return (lossless ? 1_000_000 : 0) + (song.bitDepth ?? 0) * 10_000 + sampleRate / 100 + bitRate / 100
    }

    static func shortDate(_ iso: String) -> String {
        guard !iso.isEmpty else { return "" }
        let date = isoFractional.date(from: iso) ?? isoPlain.date(from: iso)
        return date.map { $0.formatted(date: .numeric, time: .omitted) } ?? ""
    }

    static func sampleRateText(_ rate: Int, bits: Int?) -> String {
        guard rate > 0 else { return "" }
        let khz = Double(rate) / 1000
        let k = khz.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(khz)) : String(format: "%.1f", khz)
        if let bits, bits > 0 { return "\(bits)-bit \(k) kHz" }
        return "\(k) kHz"
    }

    nonisolated(unsafe) private static let isoFractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    nonisolated(unsafe) private static let isoPlain = ISO8601DateFormatter()
}

/// Saves each kind of table's columns (shown, order, widths) and sort in UserDefaults.
enum SongColumnStore {
    static func isShown(_ c: SongColumn, _ columns: TableColumnCustomization<SongRow>, defaults: Set<SongColumn>) -> Bool {
        switch columns[visibility: c.rawValue] {
        case .visible: return true
        case .hidden: return false
        default: return defaults.contains(c)
        }
    }

    private static func key(_ kind: SongTableKind, _ what: String) -> String { "mac.table.\(kind.rawValue).\(what)" }

    static func columns(for kind: SongTableKind) -> TableColumnCustomization<SongRow> {
        guard let data = UserDefaults.standard.data(forKey: key(kind, "columns")),
              let c = try? JSONDecoder().decode(TableColumnCustomization<SongRow>.self, from: data)
        else { return TableColumnCustomization() }
        return c
    }

    static func save(_ c: TableColumnCustomization<SongRow>, for kind: SongTableKind) {
        if let data = try? JSONEncoder().encode(c) { UserDefaults.standard.set(data, forKey: key(kind, "columns")) }
    }

    /// Sorts are saved as "<column>:asc" or "<column>:desc".
    static func sortOrder(for kind: SongTableKind) -> [KeyPathComparator<SongRow>] {
        guard let saved = UserDefaults.standard.string(forKey: key(kind, "sort")) else { return [] }
        let parts = saved.split(separator: ":").map(String.init)
        guard parts.count == 2, let c = SongColumn(rawValue: parts[0]) else { return [] }
        let order: SortOrder = parts[1] == "desc" ? .reverse : .forward
        return comparator(c, order).map { [$0] } ?? []
    }

    static func save(_ sort: [KeyPathComparator<SongRow>], for kind: SongTableKind) {
        guard let first = sort.first,
              let c = SongColumn.allCases.first(where: { comparator($0, .forward)?.keyPath == first.keyPath })
        else {
            UserDefaults.standard.removeObject(forKey: key(kind, "sort"))
            return
        }
        UserDefaults.standard.set("\(c.rawValue):\(first.order == .reverse ? "desc" : "asc")", forKey: key(kind, "sort"))
    }

    /// The same comparators the table's headers make (strings compare like Finder does).
    private static func comparator(_ c: SongColumn, _ order: SortOrder) -> KeyPathComparator<SongRow>? {
        switch c {
        case .number: return KeyPathComparator(\SongRow.id, order: order)
        case .title: return KeyPathComparator(\SongRow.title, comparator: .localizedStandard, order: order)
        case .artist: return KeyPathComparator(\SongRow.artist, comparator: .localizedStandard, order: order)
        case .album: return KeyPathComparator(\SongRow.album, comparator: .localizedStandard, order: order)
        case .albumArtist: return KeyPathComparator(\SongRow.albumArtist, comparator: .localizedStandard, order: order)
        case .composer: return KeyPathComparator(\SongRow.composer, comparator: .localizedStandard, order: order)
        case .genre: return KeyPathComparator(\SongRow.genre, comparator: .localizedStandard, order: order)
        case .year: return KeyPathComparator(\SongRow.year, order: order)
        case .time: return KeyPathComparator(\SongRow.duration, order: order)
        case .track: return KeyPathComparator(\SongRow.track, order: order)
        case .disc: return KeyPathComparator(\SongRow.disc, order: order)
        case .plays: return KeyPathComparator(\SongRow.plays, order: order)
        case .lastPlayed: return KeyPathComparator(\SongRow.lastPlayed, comparator: .localizedStandard, order: order)
        case .added: return KeyPathComparator(\SongRow.added, comparator: .localizedStandard, order: order)
        case .rating: return KeyPathComparator(\SongRow.rating, order: order)
        case .quality: return KeyPathComparator(\SongRow.quality, order: order)
        case .format: return KeyPathComparator(\SongRow.format, comparator: .localizedStandard, order: order)
        case .bitRate: return KeyPathComparator(\SongRow.bitRate, order: order)
        case .sampleRate: return KeyPathComparator(\SongRow.sampleRate, order: order)
        case .size: return KeyPathComparator(\SongRow.size, order: order)
        case .bpm: return KeyPathComparator(\SongRow.bpm, order: order)
        case .comment: return KeyPathComparator(\SongRow.comment, comparator: .localizedStandard, order: order)
        case .favorite: return KeyPathComparator(\SongRow.favorite, order: order)
        case .artwork: return nil
        }
    }
}
