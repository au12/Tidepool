import AppKit
import Carbon.HIToolbox
import Observation

/// Keyboard shortcuts that work in any app (Settings → Controls). They use the system's hot key
/// registration, which needs no Accessibility permission.
@Observable @MainActor
final class GlobalHotKeys {
    static let shared = GlobalHotKeys()

    enum Action: String, CaseIterable, Identifiable {
        case playPause, next, previous, favorite, volumeUp, volumeDown, miniPlayer, showTidepool

        var id: String { rawValue }

        var title: String {
            switch self {
            case .playPause: return "Play / Pause"
            case .next: return "Next Song"
            case .previous: return "Previous Song"
            case .favorite: return "Favorite the Song Playing"
            case .volumeUp: return "Volume Up"
            case .volumeDown: return "Volume Down"
            case .miniPlayer: return "Show or Hide the Mini Player"
            case .showTidepool: return "Show Tidepool"
            }
        }

        /// ⌃⌥⌘ with a letter or arrow: unlikely to clash with other apps.
        var standard: Shortcut? {
            let mods = UInt32(controlKey | optionKey | cmdKey)
            switch self {
            case .playPause: return Shortcut(keyCode: UInt32(kVK_ANSI_P), modifiers: mods)
            case .next: return Shortcut(keyCode: UInt32(kVK_RightArrow), modifiers: mods)
            case .previous: return Shortcut(keyCode: UInt32(kVK_LeftArrow), modifiers: mods)
            case .favorite: return Shortcut(keyCode: UInt32(kVK_ANSI_L), modifiers: mods)
            case .miniPlayer: return Shortcut(keyCode: UInt32(kVK_ANSI_M), modifiers: mods)
            case .volumeUp, .volumeDown, .showTidepool: return nil
            }
        }
    }

    struct Shortcut: Codable, Equatable, Hashable {
        var keyCode: UInt32
        /// Carbon modifier flags (cmdKey, optionKey, controlKey, shiftKey).
        var modifiers: UInt32

        init(keyCode: UInt32, modifiers: UInt32) {
            self.keyCode = keyCode
            self.modifiers = modifiers
        }

        /// From a key press; nil unless it uses ⌘, ⌥ or ⌃ (a plain key would take over typing everywhere).
        init?(event: NSEvent) {
            let f = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
            var m: UInt32 = 0
            if f.contains(.command) { m |= UInt32(cmdKey) }
            if f.contains(.option) { m |= UInt32(optionKey) }
            if f.contains(.control) { m |= UInt32(controlKey) }
            if f.contains(.shift) { m |= UInt32(shiftKey) }
            guard m & UInt32(cmdKey | optionKey | controlKey) != 0 else { return nil }
            self.init(keyCode: UInt32(event.keyCode), modifiers: m)
        }

        var display: String {
            var s = ""
            if modifiers & UInt32(controlKey) != 0 { s += "⌃" }
            if modifiers & UInt32(optionKey) != 0 { s += "⌥" }
            if modifiers & UInt32(shiftKey) != 0 { s += "⇧" }
            if modifiers & UInt32(cmdKey) != 0 { s += "⌘" }
            return s + Self.keyName(Int(keyCode))
        }

        static func keyName(_ code: Int) -> String {
            let special: [Int: String] = [
                kVK_LeftArrow: "←", kVK_RightArrow: "→", kVK_UpArrow: "↑", kVK_DownArrow: "↓",
                kVK_Space: "Space", kVK_Return: "↩", kVK_Tab: "⇥", kVK_Escape: "⎋", kVK_Delete: "⌫",
                kVK_F1: "F1", kVK_F2: "F2", kVK_F3: "F3", kVK_F4: "F4", kVK_F5: "F5", kVK_F6: "F6",
                kVK_F7: "F7", kVK_F8: "F8", kVK_F9: "F9", kVK_F10: "F10", kVK_F11: "F11", kVK_F12: "F12",
                kVK_ANSI_A: "A", kVK_ANSI_B: "B", kVK_ANSI_C: "C", kVK_ANSI_D: "D", kVK_ANSI_E: "E", kVK_ANSI_F: "F",
                kVK_ANSI_G: "G", kVK_ANSI_H: "H", kVK_ANSI_I: "I", kVK_ANSI_J: "J", kVK_ANSI_K: "K", kVK_ANSI_L: "L",
                kVK_ANSI_M: "M", kVK_ANSI_N: "N", kVK_ANSI_O: "O", kVK_ANSI_P: "P", kVK_ANSI_Q: "Q", kVK_ANSI_R: "R",
                kVK_ANSI_S: "S", kVK_ANSI_T: "T", kVK_ANSI_U: "U", kVK_ANSI_V: "V", kVK_ANSI_W: "W", kVK_ANSI_X: "X",
                kVK_ANSI_Y: "Y", kVK_ANSI_Z: "Z", kVK_ANSI_0: "0", kVK_ANSI_1: "1", kVK_ANSI_2: "2", kVK_ANSI_3: "3",
                kVK_ANSI_4: "4", kVK_ANSI_5: "5", kVK_ANSI_6: "6", kVK_ANSI_7: "7", kVK_ANSI_8: "8", kVK_ANSI_9: "9",
                kVK_ANSI_Comma: ",", kVK_ANSI_Period: ".", kVK_ANSI_Slash: "/", kVK_ANSI_Semicolon: ";",
                kVK_ANSI_LeftBracket: "[", kVK_ANSI_RightBracket: "]", kVK_ANSI_Minus: "-", kVK_ANSI_Equal: "=",
            ]
            return special[code] ?? "Key \(code)"
        }
    }

    /// Bumped when shortcuts change, so Settings redraws.
    private(set) var version = 0
    @ObservationIgnored private var refs: [Action: EventHotKeyRef] = [:]
    @ObservationIgnored private var handler: EventHandlerRef?

    private static func key(_ a: Action) -> String { "mac.hotkey.\(a.rawValue)" }

    /// The shortcut for an action: what was set, else the standard one (a cleared shortcut stays cleared).
    func shortcut(for a: Action) -> Shortcut? {
        _ = version
        guard let data = UserDefaults.standard.data(forKey: Self.key(a)) else { return a.standard }
        return try? JSONDecoder().decode(Shortcut?.self, from: data) ?? nil
    }

    func set(_ s: Shortcut?, for a: Action) {
        // Taking a shortcut away from another action that had it.
        if let s {
            for other in Action.allCases where other != a && shortcut(for: other) == s {
                UserDefaults.standard.set(try? JSONEncoder().encode(Shortcut?.none), forKey: Self.key(other))
            }
        }
        UserDefaults.standard.set(try? JSONEncoder().encode(s), forKey: Self.key(a))
        version += 1
        registerAll()
    }

    func resetAll() {
        for a in Action.allCases { UserDefaults.standard.removeObject(forKey: Self.key(a)) }
        version += 1
        registerAll()
    }

    /// While Settings records a new shortcut, the current ones are off so the keys reach the recorder.
    func pause() { unregisterAll() }
    func resume() { registerAll() }

    func start() {
        guard handler == nil else { return }
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, _ in
            var id = EventHotKeyID()
            let status = GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                                           nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
            if status == noErr {
                let n = Int(id.id)
                Task { @MainActor in GlobalHotKeys.shared.fire(n) }
            }
            return noErr
        }, 1, &spec, nil, &handler)
        registerAll()
    }

    private func unregisterAll() {
        for ref in refs.values { UnregisterEventHotKey(ref) }
        refs = [:]
    }

    private func registerAll() {
        unregisterAll()
        guard handler != nil else { return }
        for (i, a) in Action.allCases.enumerated() {
            guard let s = shortcut(for: a) else { continue }
            var ref: EventHotKeyRef?
            let id = EventHotKeyID(signature: OSType(0x5444_5048), id: UInt32(i + 1)) // "TDPH"
            if RegisterEventHotKey(s.keyCode, s.modifiers, id, GetApplicationEventTarget(), 0, &ref) == noErr, let ref {
                refs[a] = ref
            }
        }
    }

    /// Whether the system took the shortcut (another app may already own it).
    func isActive(_ a: Action) -> Bool { refs[a] != nil }

    private func fire(_ n: Int) {
        guard n >= 1, n <= Action.allCases.count else { return }
        let p = Player.shared
        switch Action.allCases[n - 1] {
        case .playPause: p.togglePlayPause()
        case .next: p.next()
        case .previous: p.previous()
        case .favorite:
            if let s = p.current, !s.isPreview, !s.isRadio {
                Favorites.shared.toggle(s.id, song: s)
                Toast.show(Favorites.shared.contains(s.id) ? "Added \(s.title) to Favorites" : "Removed \(s.title) from Favorites")
            }
        case .volumeUp: p.volume = min(1, p.volume + 0.1)
        case .volumeDown: p.volume = max(0, p.volume - 0.1)
        case .miniPlayer: MiniPlayerController.shared.toggle()
        case .showTidepool: MiniPlayerController.showMainWindow()
        }
    }
}
