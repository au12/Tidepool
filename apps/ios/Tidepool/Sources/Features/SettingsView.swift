import SwiftUI

struct SettingsView: View {
    @Environment(AppSession.self) private var session
    @Environment(AppSettings.self) private var settings
    @Environment(Downloads.self) private var downloads
    @Environment(Equalizer.self) private var eq
    @State private var confirmSignOut = false
    @State private var warnReplace = Player.warnsBeforeReplacing
    @State private var cacheCleared = false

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
                QualityPicker(title: "On Wi-Fi", systemImage: "wifi", selection: $settings.wifiQuality)
                QualityPicker(title: "On cellular", systemImage: "antenna.radiowaves.left.and.right", selection: $settings.cellularQuality)
            } header: {
                Text("Streaming quality")
            } footer: {
                Text("Original plays your files exactly as stored, including hi-res FLAC. Lower settings use less data. Downloaded songs always play from the download.")
            }

            Section {
                QualityPicker(title: "Download quality", systemImage: "arrow.down.circle", selection: $settings.downloadQuality)
                Toggle(isOn: $settings.downloadOverCellular) { Label("Download over cellular", systemImage: "antenna.radiowaves.left.and.right") }
                Toggle(isOn: $settings.precacheQueue) { Label("Save upcoming songs ahead", systemImage: "forward.end.alt") }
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
                Text("Saving ahead fetches the next few songs in your queue on Wi-Fi, so music keeps playing through dead zones. Downloaded playlists stay in step with the playlist. Changing quality applies to new downloads. FLAC conversion needs a FLAC transcoding entry in Navidrome; Original never needs one.")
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
                Text("Offline mode plays only downloads and uses no data. Volume leveling uses ReplayGain tags so songs play at a similar loudness. Sharing plays lets Navidrome keep play counts and send them to Last.fm or ListenBrainz if you've set that up. Autoplay keeps the music going with similar songs when your queue ends. Long tracks (10 minutes or more) remember where you stopped.")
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
