import SwiftUI

/// The right-hand panel: Up Next, or Info about the selected songs (or the one playing).
struct RightPanel: View {
    @Environment(Nav.self) private var nav

    var body: some View {
        @Bindable var nav = nav
        VStack(spacing: 0) {
            Picker("", selection: $nav.inspectorTab) {
                Text("Up Next").tag(InspectorTab.queue)
                Text("Info").tag(InspectorTab.info)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            Divider()
            switch nav.inspectorTab {
            case .queue: QueueInspector()
            case .info: TrackInspector()
            }
        }
    }
}

enum InspectorTab: String {
    case queue, info
}

/// Swinsian's track inspector: what the selected song is, at a glance, with Get Info to change it.
/// Shows the song playing when nothing is selected.
struct TrackInspector: View {
    @Environment(Nav.self) private var nav
    @Environment(Player.self) private var player

    var body: some View {
        let picked = nav.selectedSongs
        let songs = picked.isEmpty ? (player.current.map { [$0] } ?? []) : picked
        Group {
            if songs.isEmpty {
                ContentUnavailableView("No song selected", systemImage: "info.circle", description: Text("Click a song to see its details here."))
            } else if songs.count == 1, let s = songs.first {
                one(s, playing: picked.isEmpty)
            } else {
                many(songs)
            }
        }
    }

    private func one(_ s: Song, playing: Bool) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                FlexibleArtwork(source: artSource(s), radius: 8)
                    .frame(maxWidth: 260)
                    .frame(maxWidth: .infinity)
                VStack(alignment: .leading, spacing: 3) {
                    if playing { Text("NOW PLAYING").font(.caption2.weight(.semibold)).foregroundStyle(.secondary) }
                    Text(s.title).font(.title3.weight(.semibold)).textSelection(.enabled)
                    Button(s.artistLine) { nav.goToArtist(of: s) }
                        .buttonStyle(.link)
                        .disabled(s.artistId == nil)
                    if let album = s.album {
                        Button(album) { nav.goToAlbum(of: s) }
                            .buttonStyle(.link)
                            .foregroundStyle(.secondary)
                            .disabled(s.albumId == nil)
                    }
                }
                Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 6) {
                    row("Album Artist", s.displayAlbumArtist)
                    row("Composer", s.displayComposer)
                    row("Genre", s.genre)
                    row("Year", s.year.map(String.init))
                    row("Track", s.track.map { t in s.discNumber.map { "\(t) (disc \($0))" } ?? String(t) })
                    row("Time", formatDuration(s.durationSeconds))
                    row("Rating", (s.userRating ?? 0) > 0 ? String(repeating: "★", count: s.userRating ?? 0) : nil)
                    row("Plays", s.playCount.map(String.init))
                    row("Last Played", SongRow.shortDate(s.played ?? "").nilIfEmpty)
                    row("Date Added", SongRow.shortDate(s.created ?? "").nilIfEmpty)
                    row("Quality", s.qualityLabel)
                    row("Bit Rate", s.bitRate.map { "\($0) kbps" })
                    row("Sample Rate", SongRow.sampleRateText(s.samplingRate ?? 0, bits: s.bitDepth).nilIfEmpty)
                    row("Size", s.size.map { ByteCountFormatter.string(fromByteCount: $0, countStyle: .file) })
                    row("BPM", (s.bpm ?? 0) > 0 ? s.bpm.map(String.init) : nil)
                    row("Comment", s.comment)
                    row("ReplayGain", s.replayGain?.trackGain.map { String(format: "%+.1f dB", $0) })
                }
                .font(.callout)
                if !s.isPreview && !s.isRadio {
                    Button("Get Info…") { nav.getInfoSongs = [s] }
                }
            }
            .padding(16)
        }
    }

    private func many(_ songs: [Song]) -> some View {
        let time = songs.compactMap(\.duration).reduce(0, +)
        let size = songs.compactMap(\.size).reduce(0, +)
        let albums = Set(songs.compactMap(\.album)).count
        let artists = Set(songs.compactMap(\.artist)).count
        return VStack(alignment: .leading, spacing: 12) {
            Text("\(songs.count) songs selected").font(.title3.weight(.semibold))
            Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 6) {
                row("Time", formatLongDuration(time))
                row("Size", size > 0 ? ByteCountFormatter.string(fromByteCount: size, countStyle: .file) : nil)
                row("Albums", String(albums))
                row("Artists", String(artists))
                row("Kinds", Set(songs.compactMap { $0.suffix?.uppercased() }).sorted().joined(separator: ", ").nilIfEmpty)
            }
            .font(.callout)
            Button("Get Info for \(songs.count) Songs…") { nav.getInfoSongs = songs }
            Spacer()
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private func row(_ label: String, _ value: String?) -> some View {
        if let value, !value.isEmpty {
            GridRow {
                Text(label).foregroundStyle(.secondary).gridColumnAlignment(.trailing)
                Text(value).textSelection(.enabled).lineLimit(4)
            }
        }
    }
}
