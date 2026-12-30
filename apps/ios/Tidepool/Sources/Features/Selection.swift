import SwiftUI

/// Multi-select for song lists: hold a song to start, tap others to add them, then play, queue, add,
/// favorite or download them together. Unpicking the last song ends it.
struct SelectionState {
    var on = false
    var picked: Set<Int> = []

    /// Press and hold on row `i`.
    mutating func hold(_ i: Int) {
        if on { toggle(i); return }
        on = true
        picked = [i]
    }

    mutating func toggle(_ i: Int) {
        Haptics.tap()
        if picked.contains(i) { picked.remove(i) } else { picked.insert(i) }
        if picked.isEmpty { on = false }
    }

    mutating func end() {
        on = false
        picked = []
    }

    func songs(from all: [Song]) -> [Song] {
        picked.sorted().compactMap { all.indices.contains($0) ? all[$0] : nil }
    }
}

extension View {
    /// Shows the selection bar along the bottom while songs are picked.
    func selectionBar(_ state: Binding<SelectionState>, all: [Song], onRemove: (([Int]) -> Void)? = nil) -> some View {
        safeAreaInset(edge: .bottom) {
            if state.wrappedValue.on { SelectionBar(state: state, all: all, onRemove: onRemove) }
        }
        .animation(.snappy, value: state.wrappedValue.on)
    }
}

/// The bar along the bottom while songs are selected.
struct SelectionBar: View {
    @Binding var state: SelectionState
    let all: [Song]
    /// In a playlist you can change: takes the picked rows out of it.
    var onRemove: (([Int]) -> Void)?
    @Environment(Player.self) private var player
    @Environment(Favorites.self) private var favorites
    @Environment(Downloads.self) private var downloads

    var body: some View {
        let songs = state.songs(from: all)
        VStack(spacing: 8) {
            HStack(spacing: 10) {
                Button { withAnimation(.snappy) { state.end() } } label: {
                    Image(systemName: "xmark").font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.ink)
                        .frame(width: 30, height: 30).background(Theme.surface2, in: Circle())
                }
                .accessibilityLabel("Stop selecting")
                Text("\(songs.count) selected").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink)
                Spacer()
                if state.picked.count < all.count {
                    Button("Select all") { state.picked = Set(all.indices) }.font(.subheadline)
                }
            }
            HStack(spacing: 0) {
                action("Play", "play.fill") { player.play(songs, force: true); state.end() }
                action("Next", "text.line.first.and.arrowtriangle.forward") { player.playNext(songs); state.end() }
                action("Queue", "text.line.last.and.arrowtriangle.forward") { player.append(songs, announce: true); state.end() }
                action("Playlists", "music.note.list") { PlaylistActions.pick(songs); state.end() }
                if let onRemove {
                    action("Remove", "text.badge.minus") { let rows = state.picked.sorted(); state.end(); onRemove(rows) }
                }
                action("Favorite", "heart") {
                    for s in songs where !favorites.contains(s.id) { favorites.toggle(s.id, song: s) }
                    Toast.show(songs.count == 1 ? "Added to Favorites" : "Added \(songs.count) songs to Favorites")
                    state.end()
                }
                action("Download", "arrow.down.circle") { downloads.download(songs); state.end() }
            }
            .disabled(songs.isEmpty)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.line, lineWidth: 0.5))
        .padding(.horizontal, 10)
        .padding(.bottom, 6)
        .transition(.move(edge: .bottom).combined(with: .opacity))
    }

    private func action(_ title: String, _ icon: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { label(title, icon) }
            .buttonStyle(.plain)
            .frame(maxWidth: .infinity)
    }

    private func label(_ title: String, _ icon: String) -> some View {
        VStack(spacing: 4) {
            Image(systemName: icon).font(.system(size: 18, weight: .semibold))
            Text(title).font(.caption2.weight(.medium))
        }
        .foregroundStyle(Theme.ink)
        .frame(minWidth: 44, minHeight: 44)
    }
}
