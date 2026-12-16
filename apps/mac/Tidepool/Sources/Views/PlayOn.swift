import SwiftUI

/// The "Play on" button in the player bar: speakers and receivers Tidepool plays to (UPnP / DLNA).
/// AirPlay keeps its own button next to it.
struct MacPlayOnButton: View {
    @Environment(Player.self) private var player
    @State private var open = false

    var body: some View {
        Button { open.toggle() } label: {
            Image(systemName: player.remote == nil ? "hifispeaker.2" : "hifispeaker.2.fill")
                .foregroundStyle(player.remote == nil ? Color.secondary : Color.accentColor)
        }
        .buttonStyle(.borderless)
        .help(player.remote.map { "Playing on \($0.name)" } ?? "Play on a speaker")
        .popover(isPresented: $open, arrowEdge: .top) {
            PlayOnPanel { open = false }
                .frame(width: 330)
        }
    }
}

/// While the music plays on a speaker: where, its volume, and a clear way to stop.
struct MacCastCard: View {
    @Environment(Player.self) private var player
    var stopped: (() -> Void)?

    var body: some View {
        if let r = player.remote {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    Image(systemName: (r as? SpeakerPlayback)?.device.symbol ?? "hifispeaker")
                        .font(.title3)
                        .foregroundStyle(Color.accentColor)
                        .frame(width: 28)
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Playing on").font(.caption).foregroundStyle(.secondary)
                        Text(r.name).font(.headline).lineLimit(1)
                    }
                    Spacer()
                    Button(role: .destructive) { stop(r) } label: {
                        Label("Stop", systemImage: "stop.fill")
                    }
                    .controlSize(.large)
                    .help("Stop the music on \(r.name)")
                }
                if player.remoteVolume != nil {
                    HStack(spacing: 6) {
                        Image(systemName: "speaker.fill").foregroundStyle(.secondary)
                        Slider(value: Binding(get: { player.remoteVolume ?? 0 }, set: { player.setRemoteVolume($0) }), in: 0...1)
                            .controlSize(.small)
                        Image(systemName: "speaker.wave.3.fill").foregroundStyle(.secondary)
                    }
                    .help("The speaker's volume. The player bar's slider, ⌘↑ / ⌘↓ and the keyboard's volume keys change it too.")
                }
            }
            .padding(12)
            .background(Color.accentColor.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
        }
    }

    private func stop(_ r: any RemotePlayback) {
        let switchesOff = (r as? SpeakerPlayback)?.device.switchesOff == true
        let name = r.name
        player.stopCasting()
        Toast.show(switchesOff ? "Stopped. \(name) is switching off." : "Stopped playing on \(name).")
        stopped?()
    }
}

struct PlayOnPanel: View {
    var close: () -> Void
    @Environment(Player.self) private var player
    @State private var hub = CastHub.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if player.remote != nil {
                MacCastCard(stopped: close)
                    .padding(.bottom, 4)
            }
            row(icon: "laptopcomputer", title: "This Mac", subtitle: player.remote == nil ? "Playing here" : nil, selected: player.remote == nil) {
                player.endCast(resume: player.isPlaying)
                close()
            }
            Divider().padding(.vertical, 2)
            HStack {
                Text("Speakers and TVs").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Spacer()
                if hub.scanning || hub.looking {
                    ProgressView().controlSize(.mini)
                    Text("Looking…").font(.caption).foregroundStyle(.secondary)
                } else {
                    Button("Look again") { Task { async let mine: Void = hub.lookAround(); await hub.scan(); await mine } }
                        .buttonStyle(.link)
                        .font(.caption)
                }
            }
            if hub.speakers.isEmpty && hub.phoneSpeakers.isEmpty {
                Text(hub.loading || hub.scanning || hub.looking ? "Looking for speakers…" : hub.error ?? "No speakers found. Make sure they’re switched on and on the same network as this Mac.")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(hub.speakers) { d in
                let mine = (player.remote as? SpeakerPlayback)?.device.id == d.id
                row(icon: d.symbol, title: d.name, subtitle: subtitle(d), selected: mine) {
                    hub.play(on: d)
                    close()
                }
            }
            ForEach(hub.phoneSpeakers) { r in
                let mine = (player.remote as? PhoneSpeakerPlayback)?.renderer.id == r.id
                let sub = [r.manufacturer, r.model].filter { !$0.isEmpty }.joined(separator: " ")
                row(icon: r.symbol, title: r.name, subtitle: (sub.isEmpty ? "Speaker" : sub) + " · from this Mac", selected: mine) {
                    hub.play(on: r)
                    close()
                }
            }
            Text("For AirPlay speakers, use the AirPlay button.")
                .font(.caption)
                .foregroundStyle(.tertiary)
                .padding(.top, 4)
        }
        .padding(14)
        .task {
            await hub.refresh()
            // The Mac looks on its own network too, so nothing needs typing in.
            async let mine: Void = hub.lookAround()
            await hub.scan()
            await mine
        }
    }

    private func subtitle(_ d: CastDevice) -> String {
        if let b = d.busy, !b.mine { return "\(b.username) is playing here" }
        return [d.manufacturer, d.model].filter { !$0.isEmpty }.joined(separator: " ")
    }

    private func row(icon: String, title: String, subtitle: String?, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: icon).frame(width: 22).foregroundStyle(selected ? Color.accentColor : Color.secondary)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).foregroundStyle(.primary)
                    if let subtitle, !subtitle.isEmpty { Text(subtitle).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                }
                Spacer()
                if selected { Image(systemName: "checkmark").foregroundStyle(Color.accentColor) }
            }
            .padding(.vertical, 4)
            .padding(.horizontal, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
