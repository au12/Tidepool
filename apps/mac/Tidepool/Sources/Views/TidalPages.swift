import SwiftUI

/// "In my library" / "Full album" in the toolbar: flips between your copy of an album and the whole release on Tidal.
struct AlbumSourceSwitch: View {
    enum Side: Hashable { case library, tidal }
    let current: Side
    let libraryID: String?
    let tidalID: String?
    @Environment(Nav.self) private var nav

    var body: some View {
        if let libraryID, let tidalID {
            Picker("Album", selection: Binding(get: { current }, set: { side in
                guard side != current else { return }
                nav.replaceTop(side == .library ? .album(libraryID) : .tidalAlbum(tidalID))
            })) {
                Text("In my library").tag(Side.library)
                Text("Full album").tag(Side.tidal)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .fixedSize()
            .help("Switch between the songs you have and the whole album on Tidal")
        }
    }
}

/// Getting Tidal music, the same calls the phones use. Previews play through `TidalQueue` (shared with the iPhone app).
@MainActor
enum TidalActions {
    static func get(kind: String, id: String) async -> TPDownloadRequest? {
        struct Body: Encodable { var kind: String; var id: String; var source = "manual" }
        do {
            let r = try await AppSession.shared.api.send(TPCreateRequestResult.self, "/api/requests", method: "POST", body: Body(kind: kind, id: id))
            Toast.show(r.deduped ? "Already on its way" : (r.request.status == "pending_approval" ? "Sent for approval" : "Getting it for you"))
            return r.request
        } catch {
            Toast.show(error.localizedDescription)
            return nil
        }
    }
}

/// A whole album as Tidal has it, with the songs you're missing ready to get.
struct TidalAlbumView: View {
    let id: String
    @State private var status: String?

    var body: some View {
        Loader(load: { try await AppSession.shared.api.send(TPAlbumDetail.self, "/api/album/\(id)") }) { d in
            let lib = d.album.lib
            VStack(alignment: .leading, spacing: 0) {
                DetailHeader(
                    art: d.album.cover.map { .tidepool($0) },
                    kind: "Album on Tidal",
                    title: d.album.title,
                    subtitle: d.album.artistLine,
                    detail: [d.album.releaseDate.map { String($0.prefix(4)) }, "\(d.album.numberOfTracks) songs", d.album.quality?.uppercased()].compactMap { $0 }.joined(separator: " · ")
                ) {
                    Button {
                        if let first = d.tracks.first(where: { $0.streamable || $0.lib?.state == "full" }) {
                            TidalQueue.play(first, queue: d.tracks, context: "Tidal · \(d.album.title)")
                        }
                    } label: { Label("Preview", systemImage: "play.fill") }
                    .controlSize(.large)
                    if lib?.state != "full" {
                        let s = status ?? d.album.req?.status
                        Button {
                            Task { if let r = await TidalActions.get(kind: "album", id: d.album.id) { status = r.status } }
                        } label: {
                            Label(s != nil ? "On its way" : (lib?.state == "partial" ? "Get the rest" : "Get album"), systemImage: s != nil ? "water.waves" : "arrow.down")
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.large)
                        .disabled(s != nil)
                    }
                }
                .padding(24)
                List(Array(d.tracks.enumerated()), id: \.element.id) { i, t in
                    TidalTrackRow(number: i + 1, track: t, queue: d.tracks, context: "Tidal · \(d.album.title)")
                }
                .listStyle(.inset(alternatesRowBackgrounds: true))
            }
            .navigationTitle(d.album.title)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    AlbumSourceSwitch(current: .tidal, libraryID: lib?.state == "none" ? nil : lib?.navidromeId, tidalID: id)
                }
            }
        }
    }
}

private struct TidalTrackRow: View {
    let number: Int
    let track: TPTrack
    /// The whole album, so the songs after this one play on when it ends.
    let queue: [TPTrack]
    let context: String
    @State private var status: String?

    var body: some View {
        let have = track.lib?.state == "full"
        HStack(spacing: 12) {
            Text("\(number)").monospacedDigit().foregroundStyle(.secondary).frame(width: 24, alignment: .trailing)
            VStack(alignment: .leading, spacing: 1) {
                Text(track.fullTitle).lineLimit(1)
                Text(track.artistLine).font(.callout).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer()
            Text(formatDuration(Double(track.duration))).monospacedDigit().foregroundStyle(.secondary)
            Group {
                if have {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(.tint).help("In your library")
                } else if let s = status ?? track.req?.status, s != "failed", s != "denied", s != "canceled" {
                    Image(systemName: "water.waves").foregroundStyle(.secondary).help("On its way")
                } else {
                    Button("Get") { Task { if let r = await TidalActions.get(kind: "track", id: track.id) { status = r.status } } }
                        .controlSize(.small)
                }
            }
            .frame(width: 44)
        }
        .contentShape(Rectangle())
        .onTapGesture(count: 2) { play() }
        .contextMenu {
            Button("Play") { play() }
            if let copy = TidalQueue.libraryCopy(track) {
                Divider()
                SongPlaylistItems(songs: [copy])
            }
        }
    }

    private func play() {
        TidalQueue.play(track, queue: queue, context: context)
    }
}
