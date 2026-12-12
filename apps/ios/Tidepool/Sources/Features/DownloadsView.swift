import SwiftUI

struct DownloadsView: View {
    @Environment(Downloads.self) private var downloads
    @Environment(Player.self) private var player
    @Environment(AppSettings.self) private var settings
    @State private var confirmClear = false

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text(formatBytes(downloads.totalBytes)).font(Theme.display(28, .heavy)).foregroundStyle(Theme.ink)
                        Spacer()
                        Text("\(downloads.doneRecords.count) songs").foregroundStyle(Theme.ink2)
                    }
                    if settings.storageLimitGB > 0 {
                        let frac = min(1, Double(downloads.totalBytes) / Double(Int64(settings.storageLimitGB) * 1_073_741_824))
                        GeometryReader { g in
                            ZStack(alignment: .leading) {
                                Capsule().fill(Theme.ink.opacity(0.12))
                                Capsule().fill(frac > 0.9 ? Theme.coral : Theme.glass).frame(width: g.size.width * frac)
                            }
                        }
                        .frame(height: 6)
                        Text("of \(settings.storageLimitGB) GB limit").font(.caption).foregroundStyle(Theme.ink3)
                    }
                    Text("Downloads use \(settings.downloadQuality.label). Change it in Settings.").font(.caption).foregroundStyle(Theme.ink3)
                }
                .padding(.vertical, 6)
                if !downloads.allSongs.isEmpty {
                    HStack(spacing: 12) {
                        PillButton(title: "Play", systemImage: "play.fill", filled: true) { player.play(downloads.allSongs, context: "Downloads") }
                        PillButton(title: "Shuffle", systemImage: "shuffle") { player.play(downloads.allSongs, shuffle: true, context: "Downloads") }
                    }
                    .listRowSeparator(.hidden)
                }
            }
            .listRowBackground(Color.clear)

            let active = downloads.records.values.filter { $0.state != .done }.sorted { $0.addedAt < $1.addedAt }
            if !active.isEmpty {
                Section {
                    ForEach(active) { r in
                        HStack(spacing: 12) {
                            ArtworkView(coverArt: r.song.coverArt, size: 40, radius: 7)
                            VStack(alignment: .leading, spacing: 4) {
                                Text(r.song.title).foregroundStyle(Theme.ink).lineLimit(1)
                                if r.state == .failed {
                                    Text(r.error ?? "Failed").font(.caption).foregroundStyle(Theme.coral).lineLimit(1)
                                } else {
                                    ProgressView(value: downloads.progress[r.id] ?? 0).tint(Theme.glass)
                                }
                            }
                        }
                        .swipeActions { Button("Cancel", role: .destructive) { downloads.remove([r.id]) } }
                    }
                } header: {
                    HStack {
                        Text("In progress")
                        Spacer()
                        if active.contains(where: { $0.state == .failed }) { Button("Retry failed") { downloads.retryFailed() }.font(.caption.weight(.semibold)) }
                    }
                }
                .listRowBackground(Color.clear)
            }

            if !downloads.playlists.isEmpty {
                Section("Playlists") {
                    ForEach(downloads.playlists) { c in
                        NavigationLink(value: Route.playlist(c.id)) { collectionRow(c, count: c.songIDs.count) }
                            .swipeActions { Button("Remove", role: .destructive) { downloads.removeCollection(c.id) } }
                    }
                }
                .listRowBackground(Color.clear)
            }

            if !downloads.albums.isEmpty {
                Section("Albums") {
                    ForEach(downloads.albums) { c in
                        NavigationLink(value: Route.album(c.id)) { collectionRow(c, count: c.songIDs.count) }
                            .swipeActions { Button("Remove", role: .destructive) { downloads.removeAlbum(c.id) } }
                    }
                }
                .listRowBackground(Color.clear)
            }

            if downloads.records.isEmpty {
                StateView(emptyTitle: "Tap the download button on any album, playlist or song to keep it on this iPhone.", emptySystemImage: "arrow.down.circle")
                    .listRowBackground(Color.clear)
            } else {
                Button("Remove all downloads", role: .destructive) { confirmClear = true }
                    .listRowBackground(Color.clear)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(PoolBackground(tint: Theme.glass, strength: 0.12))
        .navigationTitle("Downloads")
        .confirmationDialog("Remove all downloads?", isPresented: $confirmClear, titleVisibility: .visible) {
            Button("Remove all", role: .destructive) { downloads.removeAll() }
        } message: {
            Text("This frees \(formatBytes(downloads.totalBytes)). Your music stays on the server.")
        }
    }

    private func collectionRow(_ c: DownloadedCollection, count: Int) -> some View {
        HStack(spacing: 12) {
            ArtworkView(coverArt: c.coverArt, size: 52, radius: 8)
            VStack(alignment: .leading, spacing: 2) {
                Text(c.name).foregroundStyle(Theme.ink).lineLimit(1)
                Text([c.artist, "\(count) song\(count == 1 ? "" : "s")"].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.ink3).lineLimit(1)
            }
        }
    }
}
