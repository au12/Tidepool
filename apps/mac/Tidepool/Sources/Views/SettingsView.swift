import SwiftUI

/// Tidepool ▸ Settings… (⌘,)
struct SettingsView: View {
    var body: some View {
        TabView {
            AccountSettings().tabItem { Label("Account", systemImage: "person.crop.circle") }
            PlaybackSettings().tabItem { Label("Playback", systemImage: "play.circle") }
            StorageSettings().tabItem { Label("Storage", systemImage: "internaldrive") }
        }
        .frame(width: 480)
        .scenePadding()
    }
}

private struct AccountSettings: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        Form {
            if session.isSignedIn {
                LabeledContent("Signed in as", value: session.me.map { "\($0.name) (\($0.username))" } ?? "—")
                LabeledContent("Server", value: session.serverURL?.absoluteString ?? "—")
                HStack {
                    Spacer()
                    Button("Sign Out") { session.signOut() }
                }
            } else {
                Text("Not signed in. Sign in from the main window.").foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
    }
}

private struct PlaybackSettings: View {
    @Environment(AppSettings.self) private var settings
    @State private var volumeKeys = MacVolumeKeys.enabled

    var body: some View {
        @Bindable var settings = settings
        Form {
            Section {
                Picker("Streaming quality", selection: $settings.wifiQuality) {
                    ForEach(AudioQuality.allCases) { Text($0.label).tag($0) }
                }
                Picker("On a personal hotspot", selection: $settings.cellularQuality) {
                    ForEach(AudioQuality.allCases) { Text($0.label).tag($0) }
                }
            } footer: {
                Text("Original plays the file exactly as stored, and is the only setting with no gap at all between songs. The others are converted by your server as they play.")
                    .font(.callout).foregroundStyle(.secondary)
            }
            Section {
                Picker("Volume levelling (ReplayGain)", selection: $settings.replayGain) {
                    ForEach(ReplayGainMode.allCases) { Text($0.label).tag($0) }
                }
                Toggle("Share what I play (scrobble)", isOn: $settings.scrobble)
            } footer: {
                Text("Scrobbling tells your server what you listen to; it passes that on to Last.fm or ListenBrainz if you've set them up there.")
                    .font(.callout).foregroundStyle(.secondary)
            }
            Section {
                Toggle("Volume keys control the speaker while casting", isOn: $volumeKeys)
                    .onChange(of: volumeKeys) { _, on in MacVolumeKeys.enabled = on }
            } footer: {
                Text("While music plays on a speaker or receiver, the keyboard's volume keys change its volume instead of the Mac's. macOS asks once to let Tidepool use Accessibility for this.")
                    .font(.callout).foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
    }
}

private struct StorageSettings: View {
    @State private var cleared = false

    var body: some View {
        Form {
            LabeledContent("Cached artwork and pages") {
                Button(cleared ? "Cleared" : "Clear Cache") {
                    Library.clearCache()
                    Task { await ImagePipeline.shared.clear() }
                    cleared = true
                }
                .disabled(cleared)
            }
            Text("Tidepool keeps copies of what you've browsed so it opens fast and works offline. Clearing it is safe; it fills again as you browse.")
                .font(.callout).foregroundStyle(.secondary)
        }
        .formStyle(.grouped)
    }
}
