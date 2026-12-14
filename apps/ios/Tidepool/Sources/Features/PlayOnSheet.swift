import AVKit
import GoogleCast
import SwiftUI

/// The "Play on" button: speaker icon, lit while the music plays somewhere else.
struct PlayOnButton: View {
    @Environment(Player.self) private var player
    @State private var open = false

    var body: some View {
        Button { Haptics.tap(); open = true } label: {
            Image(systemName: player.remote == nil ? "hifispeaker.2" : "hifispeaker.2.fill")
                .font(.system(size: 19, weight: .semibold))
                .foregroundStyle(player.remote == nil ? Theme.ink.opacity(0.8) : Theme.glass)
                .frame(width: 44, height: 44)
        }
        .accessibilityLabel(player.remote.map { "Playing on \($0.name)" } ?? "Play on a speaker")
        .sheet(isPresented: $open) {
            PlayOnSheet()
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }
}

/// "Playing on Living Room" under the title while casting.
struct CastLine: View {
    @Environment(Player.self) private var player
    var body: some View {
        if let r = player.remote {
            Label("Playing on \(r.name)", systemImage: "hifispeaker.2.fill")
                .font(.caption.weight(.semibold))
                .foregroundStyle(Theme.glass)
        }
    }
}

struct PlayOnSheet: View {
    @Environment(Player.self) private var player
    @Environment(\.dismiss) private var dismiss
    @State private var hub = CastHub.shared
    @State private var cast = GoogleCastHub.shared
    @State private var connect = ConnectClient.shared
    @State private var volume: Double = 0
    @State private var volumeTask: Task<Void, Never>?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    row(icon: "iphone", title: "This iPhone", subtitle: player.remote == nil ? "Playing here" : nil, selected: player.remote == nil) {
                        player.endCast(resume: player.isPlaying)
                        dismiss()
                    }
                    HStack(spacing: 14) {
                        Image(systemName: "airplayaudio").frame(width: 28).foregroundStyle(Theme.ink2)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("AirPlay and Bluetooth").foregroundStyle(Theme.ink)
                            Text("HomePod, Apple TV, AirPlay receivers, headphones").font(.caption).foregroundStyle(Theme.ink3)
                        }
                        Spacer()
                        RoutePicker().frame(width: 36, height: 36)
                    }
                    .padding(.vertical, 4)
                }

                if !connect.others.isEmpty {
                    Section {
                        ForEach(connect.others) { d in ConnectDeviceRow(device: d) { dismiss() } }
                    } header: {
                        Text("Your devices")
                    } footer: {
                        Text("Tidepool open on your other phones, computers and browsers. Control them from here, or move the music between them.")
                    }
                }

                if let r = player.remote {
                    Section("Volume on \(r.name)") {
                        HStack {
                            Image(systemName: "speaker.fill").foregroundStyle(Theme.ink3)
                            Slider(value: $volume, in: 0...100, onEditingChanged: { editing in
                                if !editing { applyVolume() }
                            })
                            .onChange(of: volume) { _, _ in applyVolume(debounced: true) }
                            Image(systemName: "speaker.wave.3.fill").foregroundStyle(Theme.ink3)
                        }
                    }
                }

                Section {
                    if hub.speakers.isEmpty {
                        Text(hub.error ?? (hub.loading ? "Looking…" : "No speakers yet. An admin can add them in Tidepool on the web: Admin → Speakers."))
                            .font(.subheadline)
                            .foregroundStyle(Theme.ink3)
                    }
                    ForEach(hub.speakers) { d in
                        let mine = (player.remote as? SpeakerPlayback)?.device.id == d.id
                        row(icon: "hifispeaker", title: d.name, subtitle: subtitle(d), selected: mine) {
                            hub.play(on: d)
                            dismiss()
                        }
                    }
                } header: {
                    Text("Speakers")
                } footer: {
                    Text("Receivers and speakers on your network (UPnP/DLNA), like a Denon or Marantz. Tidepool plays to them, so the music keeps going when your phone is locked or away.")
                }

                Section("Google Cast") {
                    if cast.devices.isEmpty {
                        Text("No Chromecasts found on this Wi-Fi.").font(.subheadline).foregroundStyle(Theme.ink3)
                    }
                    ForEach(cast.devices, id: \.deviceID) { d in
                        let mine = (player.remote as? GoogleCastPlayback)?.session.device.deviceID == d.deviceID
                        row(icon: "tv.and.hifispeaker.fill", title: d.friendlyName ?? "Chromecast", subtitle: cast.connecting == d.deviceID ? "Connecting…" : d.modelName, selected: mine) {
                            cast.connect(d)
                            dismiss()
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle("Play on")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .refreshable { await hub.refresh() }
        }
        .task {
            cast.startDiscovery()
            await hub.refresh()
        }
        .task {
            while !Task.isCancelled {
                await connect.refreshDevices()
                try? await Task.sleep(for: .seconds(4))
            }
        }
        .onAppear { volume = currentVolume() }
    }

    private func subtitle(_ d: CastDevice) -> String {
        if let b = d.busy, !b.mine { return "\(b.username) is playing here" }
        return [d.manufacturer, d.model].filter { !$0.isEmpty }.joined(separator: " ")
    }

    private func currentVolume() -> Double {
        if let s = player.remote as? SpeakerPlayback { return Double(s.volume ?? 30) }
        if let g = player.remote as? GoogleCastPlayback { return Double(g.volume * 100) }
        return 0
    }

    private func applyVolume(debounced: Bool = false) {
        volumeTask?.cancel()
        let v = volume
        volumeTask = Task {
            if debounced { try? await Task.sleep(for: .milliseconds(250)) }
            guard !Task.isCancelled else { return }
            if let s = player.remote as? SpeakerPlayback { s.setVolume(Int(v.rounded())) }
            if let g = player.remote as? GoogleCastPlayback { g.setVolume(Float(v / 100)) }
        }
    }

    private func row(icon: String, title: String, subtitle: String?, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 14) {
                Image(systemName: icon).frame(width: 28).foregroundStyle(selected ? Theme.glass : Theme.ink2)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).foregroundStyle(Theme.ink)
                    if let subtitle, !subtitle.isEmpty { Text(subtitle).font(.caption).foregroundStyle(Theme.ink3) }
                }
                Spacer()
                if selected { Image(systemName: "checkmark").foregroundStyle(Theme.glass).fontWeight(.bold) }
            }
            .padding(.vertical, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}


/// Another device of yours with Tidepool open: what it's playing, its controls, and hand-off.
struct ConnectDeviceRow: View {
    let device: ConnectDevice
    var moved: () -> Void
    @Environment(Player.self) private var player
    private var connect: ConnectClient { ConnectClient.shared }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 14) {
                Image(systemName: icon).frame(width: 28).foregroundStyle(device.state?.playing == true ? Theme.glass : Theme.ink2)
                VStack(alignment: .leading, spacing: 2) {
                    Text(device.name).foregroundStyle(Theme.ink)
                    if let s = device.state?.song {
                        Text("\(device.state?.playing == true ? "Playing" : "Paused") · \(s.title) · \(s.artistLine)").font(.caption).foregroundStyle(Theme.ink3).lineLimit(1)
                    } else {
                        Text("Nothing playing").font(.caption).foregroundStyle(Theme.ink3)
                    }
                }
                Spacer()
            }
            HStack(spacing: 8) {
                if device.state?.song != nil {
                    Button { connect.send("previous", to: device.id) } label: { Image(systemName: "backward.fill") }
                    Button { connect.send("toggle", to: device.id) } label: { Image(systemName: device.state?.playing == true ? "pause.fill" : "play.fill") }
                    Button { connect.send("next", to: device.id) } label: { Image(systemName: "forward.fill") }
                    Spacer()
                    Button("Play here") {
                        connect.transfer(from: device.id, to: connect.deviceId)
                        moved()
                    }
                    .fontWeight(.semibold)
                } else {
                    Spacer()
                }
                if player.hasQueue && player.remote == nil {
                    Button("Send there") {
                        connect.transfer(from: connect.deviceId, to: device.id)
                        moved()
                    }
                    .accessibilityLabel("Move what's playing to \(device.name)")
                }
            }
            .buttonStyle(.bordered)
            .tint(Theme.glass)
            .font(.subheadline)
        }
        .padding(.vertical, 4)
    }

    private var icon: String {
        switch device.kind {
        case "ios": return "iphone"
        case "android": return "smartphone"
        case "mac": return "laptopcomputer"
        default: return "globe"
        }
    }
}
