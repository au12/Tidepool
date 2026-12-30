import SwiftUI

struct SettingsView: View {
    @Environment(AppSession.self) private var session
    @Environment(AppSettings.self) private var settings
    @Environment(Downloads.self) private var downloads
    @Environment(Equalizer.self) private var eq
    @State private var confirmSignOut = false
    @State private var warnReplace = Player.warnsBeforeReplacing
    @State private var cacheCleared = false
    @State private var streamed: Int64 = 0

    var body: some View {
        @Bindable var settings = settings
        Form {
            Section {
                HStack(spacing: 14) {
                    ZStack {
                        Circle().fill(Theme.coral.opacity(0.2))
                        Text(String((session.me?.name ?? "?").prefix(1)).uppercased()).font(Theme.display(22, .heavy)).foregroundStyle(Theme.coral)
                    }
                    .frame(width: 52, height: 52)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(session.me?.name ?? "Signed in").font(.headline).foregroundStyle(Theme.ink)
                        Text(session.api.base.host ?? "").font(.subheadline).foregroundStyle(Theme.ink2)
                        if session.usingHomeAddress {
                            Label("On your home network", systemImage: "house.fill").font(.caption).foregroundStyle(Theme.glass)
                        }
                    }
                }
                .padding(.vertical, 4)
            }

            Section {
                ThemePicker()
                    .listRowInsets(EdgeInsets(top: 12, leading: 0, bottom: 12, trailing: 0))
                NavigationLink {
                    HomeSectionsView()
                } label: { Label("Home sections", systemImage: "rectangle.grid.1x2") }
            } header: {
                Text("Appearance")
            } footer: {
                Text("The same themes as Tidepool on the web, and your choice follows you there. Match phone uses Samurai at night and Steel by day.")
            }

            Section {
                Toggle(isOn: $settings.discoverAutoplay) { Label("Play each song as it comes up", systemImage: "play.circle") }
                Toggle(isOn: Binding(get: { session.me?.prefs?.skipIntro ?? true }, set: { v in Task { await session.setPref(Me.Prefs(skipIntro: v)) } })) {
                    Label("Start at the catchy part", systemImage: "forward")
                }
                Toggle(isOn: Binding(get: { session.me?.prefs?.downloadOnLove ?? false }, set: { v in Task { await session.setPref(Me.Prefs(downloadOnLove: v)) } })) {
                    Label("Get songs I love", systemImage: "heart.circle")
                }
            } header: {
                Text("Discover")
            } footer: {
                Text("Swipe right to love a song, left to skip. With the catchy part on, songs start about a third of the way in instead of at the intro. Get songs I love fetches a loved song into your library straight away.")
            }

            Section {
                QualityPicker(title: "On Wi-Fi", systemImage: "wifi", selection: $settings.wifiQuality)
                QualityPicker(title: "On cellular", systemImage: "antenna.radiowaves.left.and.right", selection: $settings.cellularQuality)
            } header: {
                Text("Streaming quality")
            } footer: {
                Text("Original plays your files exactly as stored, including hi-res FLAC. Lower settings use less data. Downloaded songs always play from the download.")
            }

            Section {
                Picker(selection: $settings.aheadWifi) {
                    ForEach(AppSettings.aheadChoices, id: \.self) { Text(AppSettings.aheadLabel($0)).tag($0) }
                } label: { Label("On Wi-Fi", systemImage: "wifi") }
                Picker(selection: $settings.aheadCellular) {
                    ForEach(AppSettings.aheadChoices, id: \.self) { Text(AppSettings.aheadLabel($0)).tag($0) }
                } label: { Label("On cellular", systemImage: "antenna.radiowaves.left.and.right") }
                Picker(selection: $settings.streamCacheMB) {
                    ForEach(AppSettings.cacheChoices, id: \.self) { Text(AppSettings.cacheLabel($0)).tag($0) }
                } label: { Label("Space for streamed songs", systemImage: "internaldrive") }
                Button {
                    SongStreams.shared.cache.clear()
                    streamed = SongStreams.shared.cache.bytes
                } label: {
                    HStack {
                        Label("Clear streamed songs", systemImage: "trash")
                        Spacer()
                        Text(formatBytes(streamed)).foregroundStyle(Theme.ink3)
                    }
                }
                .task {
                    while !Task.isCancelled {
                        streamed = SongStreams.shared.cache.bytes
                        try? await Task.sleep(for: .seconds(2))
                    }
                }
            } header: {
                Text("Songs ready ahead")
            } footer: {
                Text("While a song plays, the next ones in your queue are saved on this iPhone, so the music goes on where there's no signal and skipping starts right away. Songs still start as soon as the first moment of them is here. More songs use more data: about 10 MB each at MP3 320 kbps, 30 MB or more at Original.")
            }

            Section {
                QualityPicker(title: "Download quality", systemImage: "arrow.down.circle", selection: $settings.downloadQuality)
                Toggle(isOn: $settings.downloadOverCellular) { Label("Download over cellular", systemImage: "antenna.radiowaves.left.and.right") }
                Toggle(isOn: $settings.autoDownloadFavorites) { Label("Auto-download Favorites", systemImage: "heart") }
                    .onChange(of: settings.autoDownloadFavorites) { _, on in if on { Downloads.shared.syncFavorites(Favorites.shared.songs) } }
                Picker(selection: $settings.storageLimitGB) {
                    Text("No limit").tag(0)
                    ForEach([2, 5, 10, 20, 50, 100], id: \.self) { Text("\($0) GB").tag($0) }
                } label: { Label("Storage limit", systemImage: "internaldrive") }
                NavigationLink(value: Route.downloads) {
                    HStack {
                        Label("Manage downloads", systemImage: "folder")
                        Spacer()
                        Text(formatBytes(downloads.totalBytes)).foregroundStyle(Theme.ink3)
                    }
                }
            } header: {
                Text("Downloads")
            } footer: {
                Text("Downloaded playlists stay in step with the playlist. Changing quality applies to new downloads. FLAC conversion needs a FLAC transcoding entry in Navidrome; Original never needs one.")
            }

            Section {
                Toggle(isOn: $settings.offlineOnly) { Label("Offline mode", systemImage: "airplane") }
                Picker(selection: $settings.replayGain) {
                    ForEach(ReplayGainMode.allCases) { Text($0.label).tag($0) }
                } label: { Label("Volume leveling", systemImage: "speaker.wave.2") }
                Toggle(isOn: $settings.scrobble) { Label("Share what I play", systemImage: "chart.bar") }
                Toggle(isOn: Binding(get: { session.me?.prefs?.autoplay ?? true }, set: { v in Task { await session.setPref(Me.Prefs(autoplay: v)) } })) {
                    Label("Autoplay similar songs", systemImage: "infinity")
                }
                Picker(selection: Binding(get: { Shuffle.style }, set: { v in Task { await session.setPref(Me.Prefs(shuffleStyle: v.rawValue)) } })) {
                    ForEach(ShuffleStyle.allCases) { Text($0.label).tag($0) }
                } label: { Label("Shuffle", systemImage: "shuffle") }
                CarPlaylistRow()
                Toggle(isOn: $warnReplace) { Label("Ask before replacing my queue", systemImage: "exclamationmark.bubble") }
                    .onChange(of: warnReplace) { _, v in Player.warnsBeforeReplacing = v }
                NavigationLink(value: Route.equalizer) {
                    HStack {
                        Label("Equalizer", systemImage: "slider.vertical.3")
                        Spacer()
                        Text(eq.enabled ? eq.profileName : "Off").foregroundStyle(Theme.ink3).lineLimit(1)
                    }
                }
            } header: {
                Text("Playback")
            } footer: {
                Text("Offline mode plays only downloads and uses no data. Volume leveling uses ReplayGain tags so songs play at a similar loudness. Sharing plays lets Navidrome keep play counts and send them to Last.fm or ListenBrainz if you've set that up. Autoplay keeps the music going with similar songs when your queue ends. Classic shuffle mixes songs exactly the way the original iPod did. Long tracks (10 minutes or more) remember where you stopped. Songs you add from the car land in the car playlist; add one to another playlist and it leaves the car playlist.")
            }

            Section {
                Button {
                    Library.clearCache()
                    Task { await ImagePipeline.shared.clear() }
                    cacheCleared = true
                    Toast.show("Cache cleared")
                } label: { Label("Clear cached artwork and pages", systemImage: "trash") }
                    .disabled(cacheCleared)
                Button(role: .destructive) { confirmSignOut = true } label: { Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right") }
            }

            Section {
                NavigationLink {
                    SendDiagnosticsView()
                } label: { Label("Send diagnostics", systemImage: "ladybug") }
            } footer: {
                Text("If something isn't working, this sends recent errors and device details (no passwords) to your Tidepool server for your admin.")
            }

            Section {
                HStack {
                    Text("Version")
                    Spacer()
                    Text(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "").foregroundStyle(Theme.ink3)
                }
            } footer: {
                Text("Tidepool · Little discoveries, washed up daily.").frame(maxWidth: .infinity).padding(.top, 8)
            }
        }
        .scrollContentBackground(.hidden)
        .background(PoolBackground(tint: Theme.glass, strength: 0.1))
        .navigationTitle("Settings")
        .confirmationDialog("Sign out of Tidepool?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) { session.signOut() }
        } message: {
            Text("Your downloads stay on this iPhone.")
        }
    }
}

struct QualityPicker: View {
    let title: String
    let systemImage: String
    @Binding var selection: AudioQuality

    var body: some View {
        NavigationLink {
            List {
                ForEach(AudioQuality.allCases) { q in
                    Button {
                        selection = q
                        Haptics.tap()
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(q.label).foregroundStyle(Theme.ink)
                                Text(q.detail + (q.megabytesPerMinute.map { String(format: " About %.1f MB a minute.", $0) } ?? ""))
                                    .font(.caption).foregroundStyle(Theme.ink3)
                            }
                            Spacer()
                            if q == selection { Image(systemName: "checkmark").foregroundStyle(Theme.glass).fontWeight(.bold) }
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(PoolBackground(tint: Theme.glass, strength: 0.1))
            .navigationTitle(title)
        } label: {
            HStack {
                Label(title, systemImage: systemImage)
                Spacer()
                Text(selection.label).foregroundStyle(Theme.ink3)
            }
        }
    }
}

/// Rendered previews of the four themes (and Match phone), like the web's picker.
struct ThemePicker: View {
    @Environment(AppSession.self) private var session
    private var choice: String { session.me?.prefs?.theme ?? "system" }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 12) {
                card("system", "Match phone", left: .samurai, right: .steel)
                ForEach(Palette.all, id: \.id) { p in card(p.id, p.label, left: p, right: p) }
            }
            .padding(.horizontal, 16)
        }
    }

    private func card(_ id: String, _ label: String, left: Palette, right: Palette) -> some View {
        let on = choice == id
        return Button {
            Haptics.tap()
            Task { await session.setPref(Me.Prefs(theme: id)); ThemeStore.shared.apply() }
        } label: {
            VStack(spacing: 8) {
                HStack(spacing: 0) {
                    ThemeSwatch(p: left)
                    if left != right { ThemeSwatch(p: right) }
                }
                .frame(width: 104, height: 72)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(on ? Theme.glass : Theme.line, lineWidth: on ? 2.5 : 1))
                Text(label).font(.caption.weight(on ? .bold : .medium)).foregroundStyle(on ? Theme.ink : Theme.ink2).lineLimit(1)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// A tiny drawing of the player in one theme: a sidebar-ish strip, an album, a play button.
private struct ThemeSwatch: View {
    let p: Palette
    var body: some View {
        ZStack(alignment: .topLeading) {
            Color(hex: p.bg)
            VStack(alignment: .leading, spacing: 5) {
                RoundedRectangle(cornerRadius: 4).fill(Color(hex: p.art)).frame(width: 30, height: 30)
                RoundedRectangle(cornerRadius: 2).fill(Color(hex: p.ink)).frame(width: 34, height: 4)
                RoundedRectangle(cornerRadius: 2).fill(Color(hex: p.ink3)).frame(width: 24, height: 4)
            }
            .padding(8)
            Circle().fill(Color(hex: p.lume)).frame(width: 18, height: 18)
                .overlay(Image(systemName: "play.fill").font(.system(size: 7)).foregroundStyle(Color(hex: p.lumeInk)))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                .padding(7)
        }
    }
}

/// Where songs added from the car go.
struct CarPlaylistRow: View {
    @Environment(AppSession.self) private var session
    @State private var playlists: [Playlist] = []

    var body: some View {
        let me = session.me?.username ?? ""
        Picker(selection: Binding(
            get: { session.me?.prefs?.carPlaylistId ?? "" },
            set: { v in Task { await session.setCarPlaylist(v.isEmpty ? nil : v) } }
        )) {
            Text("Make one when needed").tag("")
            ForEach(playlists.filter { $0.editable(by: me) && !$0.isSmart }) { p in Text(p.name).tag(p.id) }
            if let id = session.me?.prefs?.carPlaylistId, !playlists.contains(where: { $0.id == id }) {
                Text("From the car").tag(id)
            }
        } label: { Label("Car playlist", systemImage: "car") }
        .task { playlists = (try? await Library.playlists()) ?? [] }
    }
}

/// Drag Home's rails into the order you like; switch off the ones you don't want.
struct HomeSectionsView: View {
    @Environment(AppSettings.self) private var settings
    var body: some View {
        List {
            Section {
                ForEach(settings.homeOrder.compactMap(HomeSection.init(rawValue:))) { s in
                    Toggle(s.title, isOn: Binding(
                        get: { !settings.homeHidden.contains(s.rawValue) },
                        set: { on in if on { settings.homeHidden.remove(s.rawValue) } else { settings.homeHidden.insert(s.rawValue) } }
                    ))
                }
                .onMove { settings.homeOrder.move(fromOffsets: $0, toOffset: $1) }
            } footer: {
                Text("Drag the handles to change the order on Home.")
            }
        }
        .environment(\.editMode, .constant(.active))
        .scrollContentBackground(.hidden)
        .background(PoolBackground(tint: Theme.glass, strength: 0.1))
        .navigationTitle("Home sections")
    }
}

/// Settings → Send diagnostics: what went wrong on this iPhone, sent to the Tidepool server.
struct SendDiagnosticsView: View {
    @Environment(AppSession.self) private var session
    @State private var text = ""
    @State private var sending = false
    @State private var sent = false

    var body: some View {
        Form {
            Section {
                TextField("What happened? (optional)", text: $text, axis: .vertical)
                    .lineLimit(3...8)
            } footer: {
                Text("Sends this iPhone's recent errors, songs that wouldn't play, crash reports from iOS, what was playing, and the model and iOS version. No passwords. Your admin downloads it from Admin → Diagnostics on the web.")
            }
            Section {
                Button {
                    sending = true
                    Task {
                        do {
                            try await Diagnostics.shared.send(note: text, api: session.api, state: Diagnostics.currentState())
                            sent = true
                            text = ""
                            Toast.show("Sent. Thanks, that helps.")
                        } catch {
                            Toast.show(error.localizedDescription)
                        }
                        sending = false
                    }
                } label: {
                    HStack {
                        Label(sent ? "Sent" : "Send diagnostics", systemImage: sent ? "checkmark" : "paperplane")
                        Spacer()
                        if sending { ProgressView() }
                    }
                }
                .disabled(sending)
            } footer: {
                Text("Tidepool \(Diagnostics.appVersion) (\(Diagnostics.build)) · \(Diagnostics.shared.eventCount) things noted on this iPhone")
            }
        }
        .scrollContentBackground(.hidden)
        .background(PoolBackground(tint: Theme.glass, strength: 0.1))
        .navigationTitle("Send diagnostics")
    }
}
