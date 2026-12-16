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

/// While the music plays on a speaker: where, its volume, and a clear way to stop.
/// On Now Playing and at the top of the Play on sheet.
struct CastCard: View {
    var onDark = false
    var stopped: (() -> Void)?
    @Environment(Player.self) private var player
    @State private var level: Double = 0
    @State private var dragging = false

    var body: some View {
        if let r = player.remote {
            VStack(spacing: 12) {
                HStack(spacing: 12) {
                    Image(systemName: symbol(r))
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(onDark ? Theme.ink : Theme.glassInk)
                        .frame(width: 38, height: 38)
                        .background(onDark ? Theme.ink.opacity(0.16) : Theme.glass, in: Circle())
                    VStack(alignment: .leading, spacing: 1) {
                        Text("PLAYING ON").font(.system(size: 10, weight: .bold)).tracking(1.1).foregroundStyle(Theme.ink.opacity(0.6))
                        Text(r.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                    }
                    Spacer(minLength: 8)
                    Button { stop(r) } label: {
                        Label("Stop", systemImage: "stop.fill")
                            .font(.subheadline.weight(.bold))
                            .foregroundStyle(Theme.coralInk)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 8)
                            .background(Theme.coral, in: Capsule())
                    }
                    .buttonStyle(SquishStyle())
                    .accessibilityLabel("Stop playing on \(r.name)")
                }
                if player.remoteVolume != nil {
                    HStack(spacing: 10) {
                        Image(systemName: "speaker.fill").font(.caption).foregroundStyle(Theme.ink.opacity(0.6))
                        Slider(
                            value: Binding(get: { dragging ? level : (player.remoteVolume ?? 0) }, set: { v in
                                level = v
                                player.setRemoteVolume(v)
                            }),
                            in: 0...1,
                            onEditingChanged: { editing in
                                if editing { level = player.remoteVolume ?? 0 }
                                dragging = editing
                            }
                        )
                        .tint(Theme.glass)
                        .accessibilityLabel("Volume on \(r.name)")
                        Image(systemName: "speaker.wave.3.fill").font(.caption).foregroundStyle(Theme.ink.opacity(0.6))
                    }
                }
            }
            .padding(14)
            .background(Theme.ink.opacity(onDark ? 0.1 : 0.06), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
    }

    private func symbol(_ r: any RemotePlayback) -> String {
        if let s = r as? SpeakerPlayback { return s.device.symbol }
        return "tv.and.hifispeaker.fill"
    }

    private func stop(_ r: any RemotePlayback) {
        Haptics.tap()
        let switchesOff = (r as? SpeakerPlayback)?.device.switchesOff == true
        let name = r.name
        player.stopCasting()
        Toast.show(switchesOff ? "Stopped. \(name) is switching off." : "Stopped playing on \(name).")
        stopped?()
    }
}

struct PlayOnSheet: View {
    @Environment(Player.self) private var player
    @Environment(\.dismiss) private var dismiss
    @State private var hub = CastHub.shared
    @State private var cast = GoogleCastHub.shared
    @State private var connect = ConnectClient.shared

    var body: some View {
        NavigationStack {
            List {
                if player.remote != nil {
                    Section {
                        CastCard(stopped: { dismiss() })
                            .listRowInsets(EdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12))
                            .listRowBackground(Color.clear)
                    }
                }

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

                Section {
                    ForEach(hub.speakers) { d in
                        let mine = (player.remote as? SpeakerPlayback)?.device.id == d.id
                        row(icon: d.symbol, title: d.name, subtitle: subtitle(d), selected: mine) {
                            hub.play(on: d)
                            dismiss()
                        }
                    }
                    ForEach(hub.phoneSpeakers) { r in
                        let mine = (player.remote as? PhoneSpeakerPlayback)?.renderer.id == r.id
                        let sub = [r.manufacturer, r.model].filter { !$0.isEmpty }.joined(separator: " ")
                        row(icon: r.symbol, title: r.name, subtitle: (sub.isEmpty ? "Speaker" : sub) + " · from this iPhone", selected: mine) {
                            hub.play(on: r)
                            dismiss()
                        }
                    }
                    ForEach(cast.devices, id: \.deviceID) { d in
                        let mine = (player.remote as? GoogleCastPlayback)?.session.device.deviceID == d.deviceID
                        let sub = cast.connecting == d.deviceID ? "Connecting…" : ["Google Cast", d.modelName].compactMap { $0 }.joined(separator: " · ")
                        row(icon: "tv.and.hifispeaker.fill", title: d.friendlyName ?? "Chromecast", subtitle: sub, selected: mine) {
                            cast.connect(d)
                            dismiss()
                        }
                    }
                    if hub.speakers.isEmpty && cast.devices.isEmpty && hub.phoneSpeakers.isEmpty {
                        Text(hub.loading || hub.scanning || hub.looking ? "Looking for speakers…" : hub.error ?? "No speakers found. Make sure they’re switched on and on the same Wi-Fi as this iPhone.")
                            .font(.subheadline)
                            .foregroundStyle(Theme.ink3)
                    }
                } header: {
                    HStack {
                        Text("Speakers and TVs")
                        Spacer()
                        Button {
                            Task { async let mine: Void = hub.lookAround(); await hub.scan(); await mine }
                        } label: {
                            if hub.scanning || hub.looking {
                                HStack(spacing: 6) { ProgressView().controlSize(.mini); Text("Looking") }
                            } else {
                                Label("Look again", systemImage: "arrow.clockwise")
                            }
                        }
                        .font(.caption.weight(.semibold))
                        .textCase(nil)
                        .disabled(hub.scanning || hub.looking)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle("Play on")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .refreshable { async let mine: Void = hub.lookAround(); await hub.scan(); await mine }
        }
        .task {
            cast.startDiscovery()
            await hub.refresh()
            // This iPhone looks on its own Wi-Fi too (like Tempus), so nothing needs typing in.
            async let mine: Void = hub.lookAround()
            await hub.scan()
            await mine
        }
        .task {
            while !Task.isCancelled {
                await connect.refreshDevices()
                try? await Task.sleep(for: .seconds(4))
            }
        }
    }

    private func subtitle(_ d: CastDevice) -> String {
        if let b = d.busy, !b.mine { return "\(b.username) is playing here" }
        return [d.manufacturer, d.model].filter { !$0.isEmpty }.joined(separator: " ")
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
