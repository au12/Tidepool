import SwiftUI

/// Up Next, on the right of the window. Drag songs to change the order (never Move Up and
/// Move Down buttons); Delete removes the selected ones; double-click jumps to a song.
struct QueueInspector: View {
    @Environment(Player.self) private var player
    @State private var selection = Set<UUID>()

    var body: some View {
        let upNext = Array(player.upNext)
        List(selection: $selection) {
            if let current = player.currentEntry {
                Section("Now Playing") {
                    QueueRow(song: current.song, isCurrent: true, playing: player.isPlaying)
                        .selectionDisabled()
                }
            }
            Section {
                ForEach(upNext) { entry in
                    QueueRow(song: entry.song, isCurrent: false, playing: false)
                        .tag(entry.id)
                }
                .onMove { from, to in player.moveUpNext(from: from, to: to) }
            } header: {
                HStack {
                    Text("Up Next")
                    if !upNext.isEmpty {
                        Text("\(upNext.count) songs · \(formatLongDuration(upNext.reduce(0) { $0 + ($1.song.duration ?? 0) }))")
                            .foregroundStyle(.tertiary)
                    }
                    Spacer()
                    if !upNext.isEmpty {
                        Button("Clear") { player.clearUpNext() }.buttonStyle(.link)
                    }
                }
            }
        }
        .listStyle(.inset)
        .contextMenu(forSelectionType: UUID.self) { ids in
            let entries = upNext.filter { ids.contains($0.id) }
            if let first = entries.first {
                Button("Play Now") { player.jump(to: first) }
                Button("Remove from Up Next") { remove(ids: ids) }
                Divider()
                SongMenuItems(songs: entries.map(\.song))
            }
        } primaryAction: { ids in
            if let entry = upNext.first(where: { ids.contains($0.id) }) { player.jump(to: entry) }
        }
        .onDeleteCommand { remove(ids: selection) }
        .overlay {
            if player.currentEntry == nil {
                ContentUnavailableView("Nothing in Up Next", systemImage: "list.bullet", description: Text("Double-click a song to start playing."))
            } else if upNext.isEmpty {
                VStack(spacing: 6) {
                    Text("Nothing after this song.").foregroundStyle(.secondary)
                    Text("Right-click a song or album and choose Play Next or Add to Up Next.")
                        .font(.callout)
                        .foregroundStyle(.tertiary)
                        .multilineTextAlignment(.center)
                }
                .padding()
                .frame(maxHeight: .infinity, alignment: .center)
                .allowsHitTesting(false)
            }
        }
    }

    private func remove(ids: Set<UUID>) {
        let entries = player.upNext.filter { ids.contains($0.id) }
        player.remove(Array(entries))
        selection.subtract(ids)
    }
}

private struct QueueRow: View {
    let song: Song
    let isCurrent: Bool
    let playing: Bool

    var body: some View {
        HStack(spacing: 10) {
            ArtworkView(source: artSource(song), size: 36, radius: 4)
            VStack(alignment: .leading, spacing: 1) {
                Text(song.title).fontWeight(isCurrent ? .semibold : .regular).lineLimit(1)
                Text(song.artistLine).font(.callout).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 4)
            if isCurrent {
                PlayingIndicator(playing: playing)
            } else {
                Text(formatDuration(song.durationSeconds)).font(.callout.monospacedDigit()).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
    }
}
