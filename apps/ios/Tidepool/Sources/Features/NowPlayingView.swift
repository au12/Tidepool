import AVKit
import SwiftUI

struct NowPlayingView: View {
    @Environment(Player.self) private var player
    @Environment(Favorites.self) private var favorites
    @Environment(Downloads.self) private var downloads
    @Environment(Router.self) private var router
    @Environment(AppSettings.self) private var settings
    @Environment(\.dismiss) private var dismiss

    @State private var tint = Theme.art
    @State private var panel: Panel?
    @State private var showQuality = false
    enum Panel { case queue, lyrics }

    var body: some View {
        let song = player.current
        ZStack {
            background
            VStack(spacing: 0) {
                topBar(song)
                if let panel {
                    Group {
                        switch panel {
                        case .queue: QueueView()
                        case .lyrics: LyricsView(song: song, tint: tint)
                        }
                    }
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
                    compactInfo(song)
                } else {
                    Spacer(minLength: 12)
                    artwork(song)
                    Spacer(minLength: 20)
                    info(song)
                }
                controls
                if player.remote != nil {
                    CastCard(onDark: true)
                        .padding(.top, 14)
                        .transition(.opacity.combined(with: .move(edge: .bottom)))
                }
                bottomBar(song)
            }
            .padding(.horizontal, 24)
            .padding(.bottom, 8)
        }
        .animation(.spring(response: 0.45, dampingFraction: 0.85), value: panel)
        .animation(.easeInOut(duration: 0.25), value: player.remote == nil)
        .sheet(isPresented: $showQuality) {
            if let song { QualitySheet(song: song).presentationDetents([.medium]) }
        }
        .task(id: song?.coverArt ?? song?.imageRef) {
            guard let s = song, let src = artSource(s), let c = await ImagePipeline.shared.color(src) else { return }
            withAnimation(.easeInOut(duration: 0.6)) { tint = Color(uiColor: c) }
        }
    }

    private var background: some View {
        ZStack {
            Theme.bgDeep
            LinearGradient(colors: [tint.opacity(0.85), tint.opacity(0.35), Theme.bgDeep], startPoint: .top, endPoint: .bottom)
            RadialGradient(colors: [tint.opacity(0.5), .clear], center: .init(x: 0.5, y: 0.3), startRadius: 10, endRadius: 400)
        }
        .ignoresSafeArea()
    }

    private func topBar(_ song: Song?) -> some View {
        HStack {
            Button { dismiss() } label: {
                Image(systemName: "chevron.down").font(.system(size: 18, weight: .bold)).foregroundStyle(Theme.ink.opacity(0.9))
                    .frame(width: 44, height: 44)
            }
            Spacer()
            VStack(spacing: 2) {
                Text("PLAYING FROM").font(.system(size: 10, weight: .bold)).tracking(1.2).foregroundStyle(Theme.ink.opacity(0.6))
                Text(player.contextTitle ?? song?.album ?? "Tidepool").font(.footnote.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
            }
            Spacer()
            if let song {
                Menu { SongMenuItems(song: song) } label: {
                    Image(systemName: "ellipsis").font(.system(size: 18, weight: .bold)).foregroundStyle(Theme.ink.opacity(0.9))
                        .frame(width: 44, height: 44)
                }
            } else {
                Color.clear.frame(width: 44, height: 44)
            }
        }
        .padding(.top, 8)
    }

    private func artwork(_ song: Song?) -> some View {
        GeometryReader { g in
            let side = min(g.size.width, g.size.height)
            ArtworkView(source: song.flatMap(artSource), size: side, radius: 20, shadow: true)
                .scaleEffect(player.isPlaying ? 1 : 0.86)
                .animation(.spring(response: 0.5, dampingFraction: 0.7), value: player.isPlaying)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .gesture(DragGesture(minimumDistance: 30).onEnded { v in
                    if v.translation.width < -50 { player.next() } else if v.translation.width > 50 { player.previous() }
                })
        }
        .aspectRatio(1, contentMode: .fit)
    }

    private func info(_ song: Song?) -> some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(song?.title ?? "Not playing").font(Theme.display(24, .bold)).foregroundStyle(Theme.ink).lineLimit(1)
                if let song, song.isRadio {
                    RadioNowLine(song: song)
                } else if let song {
                    ArtistLinks(song: song, font: .title3, color: Theme.ink.opacity(0.7))
                }
                Button { if song?.isRadio == false && song?.isPreview == false { showQuality = true } } label: {
                    HStack(spacing: 6) {
                        if song?.isRadio == true { Badge(text: "LIVE", color: Theme.coral) }
                        if song?.isPreview == true { Badge(text: "PREVIEW", color: Theme.sand) }
                        if let q = song?.qualityLabel { Badge(text: q, color: song?.isHiRes == true ? Theme.sand : Theme.glass) }
                        if let s = song, downloads.localFile(for: s.id) != nil {
                            Badge(text: downloads.state(of: s.id) == .done && downloads.doneRecords.contains(where: { $0.id == s.id }) ? "DOWNLOADED" : "SAVED AHEAD", color: Theme.glass)
                        } else if let s = song, !s.isPreview, !s.isRadio, settings.streamingQuality.transcodes(s) {
                            Badge(text: "STREAMING \(settings.streamingQuality.label.uppercased())", color: Theme.ink2)
                        }
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Audio quality details")
            }
            Spacer()
            if let s = song, !s.isPreview, !s.isRadio {
                Button { favorites.toggle(s.id, song: s) } label: {
                    Image(systemName: favorites.contains(s.id) ? "heart.fill" : "heart")
                        .font(.system(size: 24, weight: .semibold))
                        .foregroundStyle(favorites.contains(s.id) ? Theme.coral : Theme.ink.opacity(0.85))
                        .symbolEffect(.bounce, value: favorites.contains(s.id))
                        .frame(width: 44, height: 44)
                }
            }
        }
    }

    private func compactInfo(_ song: Song?) -> some View {
        HStack(spacing: 12) {
            ArtworkView(source: song.flatMap(artSource), size: 48, radius: 8)
            VStack(alignment: .leading, spacing: 2) {
                Text(song?.title ?? "").font(.headline).foregroundStyle(Theme.ink).lineLimit(1)
                Text(song?.artistLine ?? "").font(.subheadline).foregroundStyle(Theme.ink.opacity(0.7)).lineLimit(1)
                CastLine()
            }
            Spacer()
        }
        .padding(.top, 12)
    }

    private var controls: some View {
        VStack(spacing: 14) {
            if player.current?.isRadio == true {
                HStack(spacing: 8) {
                    Circle().fill(Theme.coral).frame(width: 8, height: 8)
                    Text("Live radio").font(.footnote.weight(.semibold)).foregroundStyle(Theme.ink.opacity(0.75))
                    Spacer()
                    Text(formatDuration(player.currentTime)).font(.footnote.monospacedDigit()).foregroundStyle(Theme.ink.opacity(0.5))
                }
                .frame(height: 44)
                .padding(.top, 18)
            } else {
                TideScrubber(current: player.currentTime, duration: player.duration, tint: Theme.ink, onScrub: { player.setScrubbing($0) }, onSeek: { player.seek(to: $0) })
                    .padding(.top, 18)
            }
            HStack {
                Button { player.toggleShuffle() } label: {
                    Image(systemName: "shuffle").font(.system(size: 19, weight: .semibold))
                        .foregroundStyle(player.shuffle ? Theme.glass : Theme.ink.opacity(0.6)).frame(width: 44, height: 44)
                }
                Spacer()
                Button { Haptics.tap(); player.previous() } label: {
                    Image(systemName: "backward.fill").font(.system(size: 30)).foregroundStyle(Theme.ink).frame(width: 56, height: 56)
                }
                .buttonStyle(SquishStyle())
                Spacer()
                BigPlayButton(isPlaying: player.isPlaying, isBuffering: player.isBuffering, size: 88) { player.togglePlayPause() }
                Spacer()
                Button { Haptics.tap(); player.next() } label: {
                    Image(systemName: "forward.fill").font(.system(size: 30)).foregroundStyle(Theme.ink).frame(width: 56, height: 56)
                }
                .buttonStyle(SquishStyle())
                Spacer()
                Button { player.cycleRepeat() } label: {
                    Image(systemName: player.repeatMode == .one ? "repeat.1" : "repeat").font(.system(size: 19, weight: .semibold))
                        .foregroundStyle(player.repeatMode == .off ? Theme.ink.opacity(0.6) : Theme.glass).frame(width: 44, height: 44)
                }
            }
        }
    }

    private func bottomBar(_ song: Song?) -> some View {
        HStack {
            panelButton(.lyrics, icon: "quote.bubble")
            Spacer()
            SleepMenu()
            Spacer()
            PlayOnButton()
            Spacer()
            if let s = song, !s.isPreview, !s.isRadio {
                let p: Double? = downloads.state(of: s.id) == .done ? 1 : downloads.state(of: s.id) != nil ? (downloads.progress[s.id] ?? 0.05) : nil
                TideDownloadButton(progress: p, size: 34) {
                    if p == nil { downloads.download([s]) } else if p == 1 { downloads.remove([s.id]); Toast.show("Removed download") }
                }
                .frame(width: 44, height: 44)
            } else {
                Color.clear.frame(width: 44, height: 44)
            }
            Spacer()
            panelButton(.queue, icon: "list.bullet")
        }
        .padding(.top, 14)
    }

    private func panelButton(_ p: Panel, icon: String) -> some View {
        Button { Haptics.tap(); panel = panel == p ? nil : p } label: {
            Image(systemName: icon).font(.system(size: 19, weight: .semibold))
                .foregroundStyle(panel == p ? Theme.glassInk : Theme.ink.opacity(0.8))
                .frame(width: 44, height: 44)
                .background(panel == p ? Theme.glass : .clear, in: Circle())
        }
    }
}

struct SleepMenu: View {
    @Environment(Player.self) private var player
    var body: some View {
        Menu {
            if player.sleepAt != nil || player.sleepAtEndOfTrack {
                Button("Turn off sleep timer", role: .destructive) { player.sleep(minutes: nil) }
            }
            Button("End of this song") { player.sleepAfterThisSong() }
            ForEach([5, 15, 30, 45, 60, 90], id: \.self) { m in
                Button("\(m) minutes") { player.sleep(minutes: m) }
            }
        } label: {
            Group {
                if let at = player.sleepAt {
                    Text(timerInterval: Date()...max(Date(), at), countsDown: true)
                        .font(.caption.monospacedDigit().weight(.bold))
                        .foregroundStyle(Theme.glass)
                        .frame(minWidth: 44)
                } else {
                    Image(systemName: player.sleepAtEndOfTrack ? "moon.fill" : "moon.zzz")
                        .font(.system(size: 19, weight: .semibold))
                        .foregroundStyle(player.sleepAtEndOfTrack ? Theme.glass : Theme.ink.opacity(0.8))
                }
            }
            .frame(height: 44)
        }
    }
}

/// AirPlay / Bluetooth output picker.
struct RoutePicker: UIViewRepresentable {
    func makeUIView(context: Context) -> AVRoutePickerView {
        let v = AVRoutePickerView()
        v.tintColor = UIColor(Theme.ink).withAlphaComponent(0.8)
        v.activeTintColor = UIColor(Theme.glass)
        v.prioritizesVideoDevices = false
        return v
    }
    func updateUIView(_ uiView: AVRoutePickerView, context: Context) {}
}

struct QueueView: View {
    @Environment(Player.self) private var player

    var body: some View {
        List {
            if let cur = player.currentEntry {
                Section {
                    HStack(spacing: 12) {
                        ArtworkView(source: artSource(cur.song), size: 44, radius: 7)
                        VStack(alignment: .leading) {
                            Text(cur.song.title).font(.body.weight(.semibold)).foregroundStyle(Theme.glass).lineLimit(1)
                            Text(cur.song.artistLine).font(.subheadline).foregroundStyle(Theme.ink2).lineLimit(1)
                        }
                        Spacer()
                        EqualizerBars().opacity(player.isPlaying ? 1 : 0.3)
                    }
                } header: { Text("Now playing").foregroundStyle(Theme.ink2) }
                .listRowBackground(Color.clear)
            }
            Section {
                ForEach(Array(player.upNext)) { e in
                    Button { player.jump(to: e) } label: {
                        HStack(spacing: 12) {
                            ArtworkView(source: artSource(e.song), size: 44, radius: 7)
                            VStack(alignment: .leading) {
                                Text(e.song.title).foregroundStyle(Theme.ink).lineLimit(1)
                                Text(e.song.artistLine).font(.subheadline).foregroundStyle(Theme.ink2).lineLimit(1)
                            }
                            Spacer()
                            if player.autoplayIDs.contains(e.id) {
                                Image(systemName: "infinity").font(.caption.weight(.bold)).foregroundStyle(Theme.ink3)
                                    .accessibilityLabel("Added by autoplay")
                            }
                            DownloadDot(songID: e.song.id)
                        }
                    }
                }
                .onMove { player.moveUpNext(from: $0, to: $1) }
                .onDelete { idx in
                    let items = Array(player.upNext)
                    player.remove(idx.map { items[$0] })
                }
            } header: {
                HStack {
                    Text("Up next").foregroundStyle(Theme.ink2)
                    Spacer()
                    if player.queue.count > 1 {
                        Button("Save as playlist") { PlaylistActions.saveQueue(player.queue.map(\.song)) }
                            .font(.caption.weight(.semibold)).foregroundStyle(Theme.glass)
                    }
                    if !player.upNext.isEmpty {
                        Button("Clear") { player.clearUpNext() }.font(.caption.weight(.semibold)).foregroundStyle(Theme.glass).padding(.leading, 10)
                    }
                }
            }
            .listRowBackground(Color.clear)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .environment(\.editMode, .constant(.active))
        .padding(.horizontal, -20)
    }
}

struct LyricsView: View {
    let song: Song?
    var tint: Color
    @Environment(Player.self) private var player
    @State private var lyrics: StructuredLyrics?
    @State private var plain: String?
    @State private var loading = true

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 18) {
                    if let cues = lyrics?.cueLine, !cues.isEmpty {
                        let active = currentCueLine
                        let ms = Int(player.currentTime * 1000) - (lyrics?.offset ?? 0)
                        ForEach(Array(cues.enumerated()), id: \.offset) { i, l in
                            WordLine(line: l, ms: ms, active: i == active)
                                .scaleEffect(i == active ? 1.0 : 0.97, anchor: .leading)
                                .animation(.easeOut(duration: 0.3), value: active)
                                .id(i)
                                .onTapGesture { if let s = l.start { player.seek(to: Double(s + (lyrics?.offset ?? 0)) / 1000) } }
                        }
                    } else if let lines = lyrics?.line, lyrics?.synced == true {
                        let active = currentLine
                        ForEach(Array(lines.enumerated()), id: \.offset) { i, l in
                            Text(l.value.isEmpty ? "♪" : l.value)
                                .font(Theme.display(26, .bold))
                                .foregroundStyle(i == active ? Theme.ink : Theme.ink.opacity(0.35))
                                .scaleEffect(i == active ? 1.0 : 0.97, anchor: .leading)
                                .animation(.easeOut(duration: 0.3), value: active)
                                .id(i)
                                .onTapGesture { if let s = l.start { player.seek(to: Double(s + (lyrics?.offset ?? 0)) / 1000) } }
                        }
                    } else if let lines = lyrics?.line {
                        Text(lines.map(\.value).joined(separator: "\n")).font(Theme.display(22, .semibold)).foregroundStyle(Theme.ink.opacity(0.9))
                    } else if let plain {
                        Text(plain).font(Theme.display(22, .semibold)).foregroundStyle(Theme.ink.opacity(0.9))
                    } else if loading {
                        ProgressView().tint(Theme.ink).frame(maxWidth: .infinity).padding(.top, 60)
                    } else {
                        Text("No lyrics for this song.").font(.title3).foregroundStyle(Theme.ink.opacity(0.6)).frame(maxWidth: .infinity).padding(.top, 60)
                    }
                }
                .padding(.vertical, 24)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .onChange(of: currentLine) { _, a in withAnimation(.easeInOut(duration: 0.5)) { proxy.scrollTo(a, anchor: .center) } }
            .onChange(of: currentCueLine) { _, a in withAnimation(.easeInOut(duration: 0.5)) { proxy.scrollTo(a, anchor: .center) } }
        }
        .task(id: song?.id) { await load() }
    }

    private var currentLine: Int {
        guard let lines = lyrics?.line, lyrics?.synced == true else { return 0 }
        let ms = Int(player.currentTime * 1000) - (lyrics?.offset ?? 0)
        var idx = 0
        for (i, l) in lines.enumerated() where (l.start ?? 0) <= ms { idx = i }
        return idx
    }

    private var currentCueLine: Int {
        guard let cues = lyrics?.cueLine, !cues.isEmpty else { return 0 }
        let ms = Int(player.currentTime * 1000) - (lyrics?.offset ?? 0)
        var idx = 0
        for (i, l) in cues.enumerated() where (l.start ?? 0) <= ms { idx = i }
        return idx
    }

    private func load() async {
        lyrics = nil
        plain = nil
        loading = true
        defer { loading = false }
        guard let s = song, !s.isPreview, !s.isRadio else { return }
        if let list = try? await Library.lyrics(s.id), !list.isEmpty {
            // Main lyrics (not translations or backing vocals), word-synced first.
            let main = list.filter { $0.kind == nil || $0.kind == "main" }
            let pool = main.isEmpty ? list : main
            lyrics = pool.first { $0.cueLine?.isEmpty == false } ?? pool.first { $0.synced } ?? pool.first
            return
        }
        if let p = try? await Library.fetch(LyricsBody.self, "getLyrics", ["artist": s.artist ?? "", "title": s.title]).lyrics?.value, !p.isEmpty {
            plain = p
        }
    }
}


/// A word-synced lyric line: words light up as they're sung.
struct WordLine: View {
    let line: LyricCueLine
    let ms: Int
    let active: Bool

    var body: some View {
        Group {
            if active, let cues = line.cue, !cues.isEmpty {
                cues.reduce(Text("")) { text, c in
                    let sung = (c.start ?? 0) <= ms
                    return text + Text(c.value).foregroundColor(sung ? Theme.ink : Theme.ink.opacity(0.45))
                }
            } else {
                Text(line.value.isEmpty ? "♪" : line.value)
                    .foregroundColor(active ? Theme.ink : Theme.ink.opacity(0.35))
            }
        }
        .font(Theme.display(26, .bold))
    }
}

/// Artist names under a title, each one a link (a menu when a song has several).
struct ArtistLinks: View {
    let song: Song
    var font: Font = .subheadline
    var color: Color = Theme.ink2
    @Environment(Router.self) private var router

    var body: some View {
        let artists = song.linkedArtists
        if artists.count > 1 {
            Menu {
                ForEach(Array(artists.enumerated()), id: \.offset) { _, a in
                    Button(a.name) { if let id = a.id { router.go(.artist(id)) } }.disabled(a.id == nil)
                }
            } label: {
                Text(artists.map(\.name).joined(separator: ", ")).font(font).foregroundStyle(color).lineLimit(1)
            }
        } else {
            Button { if let id = artists.first?.id { router.go(.artist(id)) } } label: {
                Text(song.artistLine).font(font).foregroundStyle(color).lineLimit(1)
            }
            .disabled(artists.first?.id == nil)
        }
    }
}

/// What a radio station is playing right now (from the stream's own titles).
struct RadioNowLine: View {
    let song: Song
    @State private var now: String?

    var body: some View {
        Text(now ?? song.artistLine).font(.title3).foregroundStyle(Theme.ink.opacity(0.7)).lineLimit(2)
            .task(id: song.id) {
                struct Now: Decodable { var title: String? }
                let id = song.id.dropFirst(6)
                while !Task.isCancelled {
                    now = (try? await AppSession.shared.api.send(Now.self, "/api/radio/\(id)/now"))?.title
                    try? await Task.sleep(for: .seconds(20))
                }
            }
    }
}

/// Everything about the file that's playing and how it reaches you.
struct QualitySheet: View {
    let song: Song
    @Environment(Downloads.self) private var downloads
    @Environment(AppSettings.self) private var settings
    @Environment(Player.self) private var player

    var body: some View {
        NavigationStack {
            List {
                Section("The file") {
                    row("Format", song.suffix?.uppercased())
                    row("Bit depth", song.bitDepth.flatMap { $0 > 0 ? "\($0)-bit" : nil })
                    row("Sample rate", song.samplingRate.flatMap { $0 > 0 ? String(format: "%.1f kHz", Double($0) / 1000).replacingOccurrences(of: ".0 kHz", with: " kHz") : nil })
                    row("Bitrate", song.bitRate.flatMap { $0 > 0 ? "\($0) kbps" : nil })
                    row("Size", song.size.map { formatBytes($0) })
                }
                Section("Playing as") {
                    if let r = player.remote {
                        row("Where", r.name)
                    }
                    if downloads.localFile(for: song.id) != nil {
                        row("Source", "Saved on this iPhone")
                        row("Quality", downloads.records[song.id]?.quality.label)
                    } else {
                        row("Source", "Streaming from Navidrome")
                        row("Quality", settings.streamingQuality.transcodes(song) ? settings.streamingQuality.label : "Original (untouched)")
                    }
                    row("Volume leveling", settings.replayGain.label)
                    if let rg = song.replayGain, let g = rg.trackGain ?? rg.albumGain { row("ReplayGain", String(format: "%+.1f dB", g)) }
                    row("Equalizer", Equalizer.shared.enabled ? Equalizer.shared.profileName : "Off")
                }
            }
            .navigationTitle("Audio quality")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    @ViewBuilder private func row(_ label: String, _ value: String?) -> some View {
        if let value {
            HStack {
                Text(label).foregroundStyle(Theme.ink2)
                Spacer()
                Text(value).foregroundStyle(Theme.ink)
            }
        }
    }
}
