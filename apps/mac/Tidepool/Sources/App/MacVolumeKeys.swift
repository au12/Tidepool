import AppKit
import ApplicationServices

/// While the music plays on a speaker, the keyboard's volume keys set the speaker's volume
/// instead of the Mac's. macOS only lets an app see those keys with Accessibility permission,
/// so Tidepool asks once, the first time casting starts (Settings → Playback can turn it off).
@MainActor
final class MacVolumeKeys {
    static let shared = MacVolumeKeys()

    static var enabled: Bool {
        get { UserDefaults.standard.object(forKey: "cast.volumeKeys") as? Bool ?? true }
        set {
            UserDefaults.standard.set(newValue, forKey: "cast.volumeKeys")
            shared.update()
        }
    }

    private var tap: CFMachPort?
    private var source: CFRunLoopSource?
    private var beforeMute: Double?
    private var started = false

    private init() {}

    func start() {
        guard !started else { return }
        started = true
        Player.shared.onRemoteVolume = { [weak self] _ in self?.update() }
        update()
    }

    func update() {
        if Self.enabled, Player.shared.remoteVolume != nil { enable() } else { disable() }
    }

    private func enable() {
        guard tap == nil else { return }
        let asked = UserDefaults.standard.bool(forKey: "cast.volumeKeys.asked")
        UserDefaults.standard.set(true, forKey: "cast.volumeKeys.asked")
        let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: !asked] as CFDictionary
        guard AXIsProcessTrustedWithOptions(options) else { return }
        // NX_SYSDEFINED (14): media and volume keys.
        let mask = CGEventMask(1) << 14
        guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: mask, callback: volumeKeyTap, userInfo: nil) else { return }
        tap = t
        source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, t, 0)
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: t, enable: true)
    }

    private func disable() {
        if let t = tap { CGEvent.tapEnable(tap: t, enable: false) }
        if let s = source { CFRunLoopRemoveSource(CFRunLoopGetMain(), s, .commonModes) }
        tap = nil
        source = nil
        beforeMute = nil
    }

    fileprivate func reenable() {
        if let t = tap { CGEvent.tapEnable(tap: t, enable: true) }
    }

    /// 0 = volume up, 1 = volume down, 7 = mute (NX_KEYTYPE_*).
    fileprivate func press(_ key: Int) {
        let player = Player.shared
        guard let r = player.remote, let now = player.remoteVolume else { return }
        switch key {
        case 0: player.setRemoteVolume(min(1, now + 0.05)); beforeMute = nil
        case 1: player.setRemoteVolume(max(0, now - 0.05)); beforeMute = nil
        default:
            if let back = beforeMute {
                player.setRemoteVolume(back)
                beforeMute = nil
            } else {
                beforeMute = now
                player.setRemoteVolume(0)
            }
        }
        let level = Int(((player.remoteVolume ?? 0) * 100).rounded())
        Toast.show(level == 0 ? "\(r.name): muted" : "\(r.name): volume \(level)")
    }
}

/// Runs for every media key while casting. Volume keys go to the speaker and stop there.
private func volumeKeyTap(proxy: CGEventTapProxy, type: CGEventType, event: CGEvent, refcon: UnsafeMutableRawPointer?) -> Unmanaged<CGEvent>? {
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
        DispatchQueue.main.async { MainActor.assumeIsolated { MacVolumeKeys.shared.reenable() } }
        return Unmanaged.passUnretained(event)
    }
    guard type.rawValue == 14, let ns = NSEvent(cgEvent: event), ns.subtype.rawValue == 8 else {
        return Unmanaged.passUnretained(event)
    }
    let key = (ns.data1 & 0xFFFF_0000) >> 16
    guard key == 0 || key == 1 || key == 7 else { return Unmanaged.passUnretained(event) }
    let down = ((ns.data1 & 0xFF00) >> 8) == 0xA
    if down {
        DispatchQueue.main.async { MainActor.assumeIsolated { MacVolumeKeys.shared.press(key) } }
    }
    return nil
}
