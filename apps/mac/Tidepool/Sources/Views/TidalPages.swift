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

/// Getting and previewing Tidal music, the same calls the phones use.
@MainActor
enum TidalActions {
    static func song(for track: TPTrack) async -> Song? {
        let api = AppSession.shared.api
        if let nd = track.lib?.navidromeId, track.lib?.state == "full",
           let song = try? await api.subsonic(SongBody.self, "getSong", ["id": nd]).song {
            return song
        }
        guard track.streamable else { Toast.show("This song can't be previewed."); return nil }
        do {
            let signed = try await api.send(TPSignedURL.self, "/api/preview/sign/\(track.id)")
            var s = Song(id: "tidal-\(track.id)", title: track.fullTitle)
            s.album = track.album?.title
            s.artist = track.artistLine
            s.duration = track.duration
            s.externalURL = signed.url
            s.imageRef = track.album?.cover
            return s
        } catch {
            Toast.show(error.localizedDescription)
            return nil
        }
    }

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
                        Task { if let tracks = Optional(d.tracks), let first = tracks.first, let s = await TidalActions.song(for: first) { Player.shared.play([s], context: "Tidal · \(d.album.title)") } }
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
                    TidalTrackRow(number: i + 1, track: t)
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
        .contextMenu { Button("Play") { play() } }
    }

    private func play() {
        Task { if let s = await TidalActions.song(for: track) { Player.shared.play([s], context: "Tidal preview") } }
    }
}

/// Add to Playlist: your playlists, with the ones that already have the song(s) checked, so nothing lands anywhere twice.
struct AddToPlaylistSheet: View {
    let songs: [Song]
    @Environment(\.dismiss) private var dismiss
    @Environment(Nav.self) private var nav
    @State private var rows: [PlaylistMembership]?
    @State private var failed: String?

    private var ids: [String] { Array(Set(songs.map(\.id))) }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(songs.count == 1 ? "Add “\(songs[0].title)” to a playlist" : "Add \(songs.count) songs to a playlist").font(.headline)
            if songs.count == 1, let rows {
                let inside = rows.filter { $0.contains.contains(songs[0].id) }.map(\.name)
                if !inside.isEmpty {
                    Text("Already in \(ListFormatter.localizedString(byJoining: inside)).").font(.callout).foregroundStyle(.secondary)
                }
            }
            Group {
                if let rows {
                    List(rows) { r in row(r) }.listStyle(.inset)
                } else if let failed {
                    ContentUnavailableView("Couldn't load your playlists", systemImage: "exclamationmark.triangle", description: Text(failed))
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .frame(minHeight: 260)
            HStack {
                Button("New Playlist…") { let s = songs; dismiss(); nav.newPlaylistSongs = s }
                Spacer()
                Button("Cancel", role: .cancel) { dismiss() }.keyboardShortcut(.cancelAction)
            }
        }
        .padding(20)
        .frame(width: 420, height: 440)
        .task {
            do { rows = try await Playlists.membership(ids) } catch { failed = error.localizedDescription }
        }
    }

    private func row(_ r: PlaylistMembership) -> some View {
        let have = Set(r.contains)
        let all = ids.allSatisfy { have.contains($0) }
        let some = ids.filter { have.contains($0) }.count
        return Button {
            Task {
                Toast.show(await Playlists.add(songs, to: r.id, name: r.name, have: have))
                await PlaylistStore.shared.refresh()
                dismiss()
            }
        } label: {
            HStack(spacing: 10) {
                ArtworkView(coverArt: r.coverArt, size: 34, radius: 4)
                VStack(alignment: .leading, spacing: 1) {
                    Text(r.name).lineLimit(1)
                    Text(all ? (songs.count == 1 ? "Already here" : "All already here")
                         : some > 0 ? "\(some) of \(ids.count) already here"
                         : (r.songCount == 1 ? "1 song" : "\(r.songCount) songs"))
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if all { Image(systemName: "checkmark.circle.fill").foregroundStyle(.tint) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(all)
        .opacity(all ? 0.6 : 1)
    }
}
