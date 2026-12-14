import SwiftUI

/// A list of songs as a Mac table: click to select (⌘ and ⇧ for more), double-click or Return
/// to play, right-click for the rest. Playing starts the whole list at that song.
struct SongTable: View {
    let songs: [Song]
    /// Shown in the player as where the music came from ("Album · Blue").
    var context: String?
    var numbered = false
    var showAlbum = true
    var showArtist = true

    @Environment(Player.self) private var player
    @State private var selection = Set<Int>()

    private struct Row: Identifiable {
        let id: Int
        let song: Song
    }

    private var firstTitle: String { numbered ? "#" : "" }

    private var rows: [Row] { songs.enumerated().map { Row(id: $0.offset, song: $0.element) } }

    var body: some View {
        Table(rows, selection: $selection) {
            TableColumn(firstTitle) { row in
                if player.current?.id == row.song.id {
                    PlayingIndicator(playing: player.isPlaying)
                } else if numbered {
                    Text(row.song.track.map(String.init) ?? "").foregroundStyle(.secondary).monospacedDigit()
                } else {
                    ArtworkView(coverArt: row.song.coverArt, size: 24, radius: 3)
                }
            }
            .width(28)

            TableColumn("Title") { row in
                Text(row.song.title).fontWeight(player.current?.id == row.song.id ? .semibold : .regular)
            }
            .width(min: 140, ideal: 280)

            if showArtist {
                TableColumn("Artist") { row in Text(row.song.artistLine).foregroundStyle(.secondary) }
                    .width(min: 100, ideal: 180)
            }

            if showAlbum {
                TableColumn("Album") { row in Text(row.song.album ?? "").foregroundStyle(.secondary) }
                    .width(min: 100, ideal: 200)
            }

            TableColumn("Time") { row in
                Text(formatDuration(row.song.durationSeconds)).foregroundStyle(.secondary).monospacedDigit()
            }
            .width(48)

            TableColumn("") { row in HeartButton(id: row.song.id, song: row.song) }
                .width(22)
        }
        .contextMenu(forSelectionType: Int.self) { ids in
            let picked = picked(ids)
            if !picked.isEmpty {
                SongMenuItems(songs: picked) { play(ids) }
            }
        } primaryAction: { ids in
            play(ids)
        }
    }

    private func picked(_ ids: Set<Int>) -> [Song] {
        ids.sorted().compactMap { songs.indices.contains($0) ? songs[$0] : nil }
    }

    /// Double-clicking one song plays the list from there; with several selected, just those.
    private func play(_ ids: Set<Int>) {
        if ids.count == 1, let i = ids.first {
            player.play(songs, startAt: i, context: context)
        } else {
            player.play(picked(ids), context: context)
        }
    }
}

/// A short list of songs (Search, an artist's top songs) that sits inside a scrolling page.
struct SongRows: View {
    let songs: [Song]
    var context: String?
    @Environment(Player.self) private var player
    @State private var hovered: Int?

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(songs.enumerated()), id: \.offset) { i, s in
                HStack(spacing: 10) {
                    ZStack {
                        ArtworkView(coverArt: s.coverArt, size: 34, radius: 4)
                        if player.current?.id == s.id {
                            Color.black.opacity(0.35).clipShape(RoundedRectangle(cornerRadius: 4))
                            PlayingIndicator(playing: player.isPlaying).foregroundStyle(.white)
                        }
                    }
                    .frame(width: 34, height: 34)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(s.title).lineLimit(1)
                        Text([s.artistLine, s.album].compactMap { $0 }.joined(separator: " · "))
                            .font(.callout).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer()
                    HeartButton(id: s.id, song: s).opacity(hovered == i || Favorites.shared.contains(s.id) ? 1 : 0)
                    Text(formatDuration(s.durationSeconds)).foregroundStyle(.secondary).monospacedDigit()
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
                .background(hovered == i ? Color.primary.opacity(0.06) : .clear, in: RoundedRectangle(cornerRadius: 6))
                .contentShape(Rectangle())
                .onHover { hovered = $0 ? i : (hovered == i ? nil : hovered) }
                .onTapGesture(count: 2) { player.play(songs, startAt: i, context: context) }
                .contextMenu { SongMenuItems(songs: [s]) { player.play(songs, startAt: i, context: context) } }
            }
        }
    }
}
