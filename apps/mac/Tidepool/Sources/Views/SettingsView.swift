import Carbon.HIToolbox
import SwiftUI

/// Tidepool ▸ Settings… (⌘,)
struct SettingsView: View {
    var body: some View {
        TabView {
            AccountSettings().tabItem { Label("Account", systemImage: "person.crop.circle") }
            PlaybackSettings().tabItem { Label("Playback", systemImage: "play.circle") }
            ControlsSettings().tabItem { Label("Controls", systemImage: "keyboard") }
            StorageSettings().tabItem { Label("Storage", systemImage: "internaldrive") }
            DiagnosticsSettings().tabItem { Label("Diagnostics", systemImage: "ladybug") }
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
                Picker("Songs to keep ready ahead", selection: $settings.aheadWifi) {
                    ForEach(AppSettings.aheadChoices, id: \.self) { Text(AppSettings.aheadLabel($0)).tag($0) }
                }
                Picker("On a personal hotspot", selection: $settings.aheadCellular) {
                    ForEach(AppSettings.aheadChoices, id: \.self) { Text(AppSettings.aheadLabel($0)).tag($0) }
                }
            } footer: {
                Text("While a song plays, the next ones in your queue are saved on this Mac, so the music goes on when the connection drops and skipping starts right away.")
                    .font(.callout).foregroundStyle(.secondary)
            }
            Section {
                Picker("Shuffle", selection: Binding(get: { Shuffle.style }, set: { v in Task { await AppSession.shared.setPref(Me.Prefs(shuffleStyle: v.rawValue)) } })) {
                    ForEach(ShuffleStyle.allCases) { Text($0.label).tag($0) }
                }
            } footer: {
                Text("Classic mixes songs exactly the way the original iPod did. Modern is the shuffle Tidepool had before. The setting is shared with your other devices.")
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

/// The menu bar, the mini player and keyboard shortcuts that work in any app.
private struct ControlsSettings: View {
    @AppStorage(StatusItemController.key) private var menuBar = true
    @AppStorage(MiniPlayerController.showOnMinimizeKey) private var miniOnMinimize = true
    @State private var hotKeys = GlobalHotKeys.shared

    var body: some View {
        Form {
            Section {
                Toggle("Show Tidepool in the menu bar", isOn: $menuBar)
                Toggle("Show the mini player when the window is minimized", isOn: $miniOnMinimize)
            } footer: {
                Text("The mini player is also in Window → Mini Player (⌥⌘M).").font(.callout).foregroundStyle(.secondary)
            }
            Section {
                ForEach(GlobalHotKeys.Action.allCases) { a in
                    LabeledContent(a.title) { ShortcutRecorder(action: a) }
                }
            } header: {
                Text("Keyboard shortcuts in any app")
            } footer: {
                HStack(alignment: .top) {
                    Text("Click a shortcut, then press the new keys (use ⌘, ⌥ or ⌃). Delete clears it, Esc keeps it.")
                        .font(.callout).foregroundStyle(.secondary)
                    Spacer()
                    Button("Use Standard Shortcuts") { hotKeys.resetAll() }
                }
            }
        }
        .formStyle(.grouped)
    }
}

/// A button showing a shortcut; click it and press keys to change it.
private struct ShortcutRecorder: View {
    let action: GlobalHotKeys.Action
    @State private var hotKeys = GlobalHotKeys.shared
    @State private var recording = false
    @State private var monitor: Any?

    var body: some View {
        let current = hotKeys.shortcut(for: action)
        HStack(spacing: 6) {
            if let current, !recording, !hotKeys.isActive(action) {
                Image(systemName: "exclamationmark.triangle").foregroundStyle(.orange)
                    .help("Another app is already using \(current.display)")
            }
            Button {
                recording ? stop() : start()
            } label: {
                Text(recording ? "Press keys…" : (current?.display ?? "None"))
                    .monospaced()
                    .frame(minWidth: 90)
            }
        }
        .onDisappear { stop() }
    }

    private func start() {
        recording = true
        hotKeys.pause()
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            switch Int(event.keyCode) {
            case kVK_Escape: stop()
            case kVK_Delete, kVK_ForwardDelete:
                hotKeys.set(nil, for: action)
                stop()
            default:
                if let s = GlobalHotKeys.Shortcut(event: event) {
                    hotKeys.set(s, for: action)
                    stop()
                } else {
                    NSSound.beep()
                }
            }
            return nil
        }
    }

    private func stop() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        if recording { hotKeys.resume() }
        recording = false
    }
}

private struct StorageSettings: View {
    @Environment(AppSettings.self) private var settings
    @State private var cleared = false
    @State private var streamed: Int64 = 0

    var body: some View {
        @Bindable var settings = settings
        Form {
            Picker("Space for streamed songs", selection: $settings.streamCacheMB) {
                ForEach(AppSettings.cacheChoices, id: \.self) { Text(AppSettings.cacheLabel($0)).tag($0) }
            }
            LabeledContent("Streamed songs", value: ByteCountFormatter.string(fromByteCount: streamed, countStyle: .file))
            HStack {
                Spacer()
                Button("Clear Streamed Songs") {
                    SongStreams.shared.cache.clear()
                    streamed = SongStreams.shared.cache.bytes
                }
            }
            .task {
                while !Task.isCancelled {
                    streamed = SongStreams.shared.cache.bytes
                    try? await Task.sleep(for: .seconds(2))
                }
            }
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

/// Settings ▸ Diagnostics: send what went wrong on this Mac to the Tidepool server.
private struct DiagnosticsSettings: View {
    @Environment(AppSession.self) private var session
    @State private var text = ""
    @State private var sending = false
    @State private var status: String?

    var body: some View {
        Form {
            Section {
                TextField("What happened? (optional)", text: $text, axis: .vertical)
                    .lineLimit(3...8)
                HStack {
                    if let status { Text(status).foregroundStyle(.secondary) }
                    Spacer()
                    if sending { ProgressView().controlSize(.small) }
                    Button("Send Diagnostics") {
                        sending = true
                        Task {
                            do {
                                try await Diagnostics.shared.send(note: text, api: session.api, state: Diagnostics.currentState())
                                text = ""
                                status = "Sent. Thanks, that helps."
                            } catch {
                                status = error.localizedDescription
                            }
                            sending = false
                        }
                    }
                    .disabled(sending || !session.isSignedIn)
                }
            } footer: {
                Text("Sends this Mac's recent errors, songs that wouldn't play, crash reports from macOS, what was playing, and the Mac model and macOS version, but no passwords. Your admin downloads it from Admin ▸ Diagnostics on the web. Tidepool \(Diagnostics.appVersion) (\(Diagnostics.build)), \(Diagnostics.shared.eventCount) things noted.")
                    .font(.callout).foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
    }
}
