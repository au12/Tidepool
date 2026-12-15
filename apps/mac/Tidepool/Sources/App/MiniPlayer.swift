import AppKit
import SwiftUI

/// The mini player: a small floating window with what's playing and the controls. It opens by itself
/// when the main window is minimized (Settings → Controls), and from Window → Mini Player (⌥⌘M).
@MainActor
final class MiniPlayerController: NSObject, NSWindowDelegate {
    static let shared = MiniPlayerController()

    static let showOnMinimizeKey = "mac.mini.onMinimize"
    private var panel: NSPanel?
    /// Opened because the main window was minimized, so it closes again when the window comes back.
    private var openedForMinimize = false

    var isVisible: Bool { panel?.isVisible == true }

    func start() {
        let center = NotificationCenter.default
        center.addObserver(forName: NSWindow.didMiniaturizeNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated {
                guard let w = note.object as? NSWindow, !(w is NSPanel),
                      UserDefaults.standard.object(forKey: Self.showOnMinimizeKey) as? Bool ?? true
                else { return }
                if !self.isVisible {
                    self.openedForMinimize = true
                    self.show()
                }
            }
        }
        center.addObserver(forName: NSWindow.didDeminiaturizeNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated {
                guard let w = note.object as? NSWindow, !(w is NSPanel), self.openedForMinimize else { return }
                self.openedForMinimize = false
                self.hide()
            }
        }
    }

    func toggle() { isVisible ? hide() : show() }

    func show() {
        if panel == nil { panel = makePanel() }
        panel?.orderFrontRegardless()
    }

    func hide() {
        panel?.orderOut(nil)
    }

    /// Brings the main window back (from the Dock if it's minimized).
    static func showMainWindow() {
        NSApp.activate(ignoringOtherApps: true)
        let windows = NSApp.windows.filter { !($0 is NSPanel) && $0.canBecomeMain }
        if let min = windows.first(where: \.isMiniaturized) { min.deminiaturize(nil) }
        windows.first?.makeKeyAndOrderFront(nil)
    }

    private func makePanel() -> NSPanel {
        let p = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 360, height: 96),
            styleMask: [.titled, .closable, .fullSizeContentView, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        p.title = "Mini Player"
        p.titleVisibility = .hidden
        p.titlebarAppearsTransparent = true
        p.isMovableByWindowBackground = true
        p.level = .floating
        p.hidesOnDeactivate = false
        p.isReleasedWhenClosed = false
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        p.standardWindowButton(.miniaturizeButton)?.isHidden = true
        p.standardWindowButton(.zoomButton)?.isHidden = true
        p.delegate = self
        p.contentView = NSHostingView(rootView: MiniPlayerView(compact: true)
            .environment(Player.shared)
            .environment(Favorites.shared)
            .environment(Nav.shared))
        if !p.setFrameUsingName("TidepoolMiniPlayer") {
            if let screen = NSScreen.main?.visibleFrame {
                p.setFrameOrigin(NSPoint(x: screen.maxX - 380, y: screen.maxY - 120))
            }
        }
        p.setFrameAutosaveName("TidepoolMiniPlayer")
        return p
    }

    nonisolated func windowWillClose(_ notification: Notification) {
        MainActor.assumeIsolated { openedForMinimize = false }
    }
}

/// What's playing with Previous / Play / Next, a heart and a thin progress bar. Used by the mini
/// player and the menu bar.
struct MiniPlayerView: View {
    var compact = true
    @Environment(Player.self) private var player
    @State private var favorites = Favorites.shared

    var body: some View {
        VStack(alignment: .leading, spacing: compact ? 6 : 10) {
            HStack(spacing: 12) {
                if let s = player.current {
                    ArtworkView(source: artSource(s), size: compact ? 58 : 64, radius: 5)
                        .onTapGesture { MiniPlayerController.showMainWindow() }
                        .help("Show Tidepool")
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.title).font(.body.weight(.semibold)).lineLimit(1)
                        Text(s.artistLine).font(.callout).foregroundStyle(.secondary).lineLimit(1)
                        controls(s).padding(.top, 2)
                    }
                } else {
                    TidepoolMark(size: compact ? 46 : 52)
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Nothing playing").foregroundStyle(.secondary)
                        Button("Shuffle All Music") { player.shuffleAll() }
                            .buttonStyle(.link)
                    }
                }
                Spacer(minLength: 0)
            }
            if player.current != nil {
                ProgressView(value: min(player.currentTime, max(player.duration, 1)), total: max(player.duration, 1))
                    .progressViewStyle(.linear)
                    .controlSize(.mini)
                    .tint(.secondary)
            }
        }
        .padding(.horizontal, 14)
        .padding(.top, compact ? 22 : 14)
        .padding(.bottom, 12)
        .frame(width: compact ? 360 : 320)
    }

    private func controls(_ s: Song) -> some View {
        HStack(spacing: 18) {
            Button { player.previous() } label: { Image(systemName: "backward.fill") }
                .help("Previous")
            Button { player.togglePlayPause() } label: {
                Image(systemName: player.isPlaying ? "pause.fill" : "play.fill").font(.title3).frame(width: 22)
            }
            .help(player.isPlaying ? "Pause" : "Play")
            Button { player.next() } label: { Image(systemName: "forward.fill") }
                .help("Next")
            if !s.isPreview && !s.isRadio {
                HeartButton(id: s.id, song: s)
            }
        }
        .buttonStyle(.borderless)
        .foregroundStyle(.primary)
    }
}

/// The menu bar's Tidepool menu: the mini player plus a few buttons.
struct MenuBarPlayer: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            MiniPlayerView(compact: false)
            Divider()
            HStack {
                Button("Open Tidepool") { MiniPlayerController.showMainWindow() }
                Spacer()
                Button("Mini Player") { MiniPlayerController.shared.toggle() }
                Button("Quit") { NSApp.terminate(nil) }
            }
            .buttonStyle(.borderless)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
        }
    }
}

/// The menu bar icon: a waveform while playing, a note otherwise.
struct MenuBarLabel: View {
    @State private var player = Player.shared
    var body: some View {
        Image(systemName: player.isPlaying ? "waveform" : "music.note")
    }
}
