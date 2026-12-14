import AppKit
import SwiftUI

// What the shared iPhone engine expects from its app, in Mac form.

/// The Mac has no audio session to manage: AVPlayer plays through the current output.
enum AudioSession {
    static func configure() {}
    static func activate() {}
}

/// No haptics on the Mac (a Force Touch trackpad's feedback is for dragging, not taps).
enum Haptics {
    static func tap() {}
    static func soft() {}
    static func success() {}
}

/// Colours for the Mac app. It follows the system's light or dark appearance and uses the
/// system's own colours, so it looks like a Mac app. Only the brand marks keep fixed colours.
enum Theme {
    static let surface = Color(nsColor: .controlBackgroundColor)
    static let surface2 = Color(nsColor: .underPageBackgroundColor)
    static let line = Color(nsColor: .separatorColor)
    static let lineStrong = Color(nsColor: .gridColor)
    static let ink = Color.primary
    static let ink2 = Color.secondary
    static let ink3 = Color(nsColor: .tertiaryLabelColor)
    static let glass = Color.accentColor
    static let glassInk = Color.white
    static let coral = Color(hex: 0xE5484D)
    /// Lume white and the navy ink on it, from the app icon.
    static let lume = Color(hex: 0xEEF8F1)
    static let lumeInk = Color(hex: 0x081466)
    static let art = Color(hex: 0x1C3FD8)

    /// Keep colours sampled from album art in a band that works as a soft wash.
    static func tame(r: Double, g: Double, b: Double) -> NSColor {
        var r = r, g = g, b = b
        let mx = max(r, g, b), mn = min(r, g, b)
        let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
        if mx - mn < 18 { return NSColor(Theme.art) }
        if lum < 60 { let k = 60 / max(lum, 1); r *= k; g *= k; b *= k }
        if lum > 200 { let k = 200 / lum; r *= k; g *= k; b *= k }
        return NSColor(red: min(r, 255) / 255, green: min(g, 255) / 255, blue: min(b, 255) / 255, alpha: 1)
    }
}

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, opacity: opacity)
    }
}

func formatDuration(_ seconds: Double) -> String {
    guard seconds.isFinite, seconds >= 0 else { return "0:00" }
    let s = Int(seconds.rounded(.down))
    if s >= 3600 { return String(format: "%d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60) }
    return String(format: "%d:%02d", s / 60, s % 60)
}

func formatLongDuration(_ seconds: Int) -> String {
    let m = seconds / 60
    if m >= 60 { return "\(m / 60) hr \(m % 60) min" }
    return "\(m) min"
}

func artSource(_ song: Song) -> ImagePipeline.Source? {
    if let c = song.coverArt { return .navidrome(c) }
    if let r = song.imageRef { return .tidepool(r) }
    return nil
}
