import Observation
import SwiftUI
import UIKit

/// One of the four Tidepool themes, the same as the web player's.
struct Palette: Equatable {
    var id: String
    var label: String
    var light: Bool
    var bg: UInt32, bgDeep: UInt32, surface: UInt32, surface2: UInt32
    /// Line colour (RGB) and the two strengths it's drawn at.
    var line: UInt32, lineAlpha: Double, lineStrongAlpha: Double
    var ink: UInt32, ink2: UInt32, ink3: UInt32
    var glass: UInt32, glassInk: UInt32
    var coral: UInt32, coralLight: UInt32, coralDeep: UInt32, coralInk: UInt32
    var sand: UInt32, lume: UInt32, lumeInk: UInt32, art: UInt32

    static let samurai = Palette(id: "samurai", label: "Samurai", light: false,
        bg: 0x0A1744, bgDeep: 0x071033, surface: 0x14245E, surface2: 0x1C3077,
        line: 0xA0BEFF, lineAlpha: 0.14, lineStrongAlpha: 0.26,
        ink: 0xEEF3FF, ink2: 0xB4C2E8, ink3: 0x8B9AC8, glass: 0x9FD2FF, glassInk: 0x061233,
        coral: 0xFF8A7A, coralLight: 0xFFA494, coralDeep: 0xFF6F5E, coralInk: 0x2B0705,
        sand: 0xF3D9A6, lume: 0xE6FBEF, lumeInk: 0x0A1744, art: 0x2A4FBF)
    static let midnight = Palette(id: "midnight", label: "Midnight", light: false,
        bg: 0x0D0E11, bgDeep: 0x08090B, surface: 0x181A1F, surface2: 0x22252C,
        line: 0xFFFFFF, lineAlpha: 0.08, lineStrongAlpha: 0.16,
        ink: 0xF2F3F5, ink2: 0xA8ACB5, ink3: 0x80858F, glass: 0xA6F0CD, glassInk: 0x07140E,
        coral: 0xFF7A70, coralLight: 0xFF9A86, coralDeep: 0xFF6458, coralInk: 0x2B0705,
        sand: 0xF3D9A6, lume: 0xA6F0CD, lumeInk: 0x07140E, art: 0x3A3F4A)
    static let steel = Palette(id: "steel", label: "Steel", light: true,
        bg: 0xF3F5F8, bgDeep: 0xE9EDF3, surface: 0xFFFFFF, surface2: 0xEEF1F6,
        line: 0x0F1E46, lineAlpha: 0.10, lineStrongAlpha: 0.18,
        ink: 0x0D1B3E, ink2: 0x45537A, ink3: 0x5F6B88, glass: 0x1D47C8, glassInk: 0xFFFFFF,
        coral: 0xD43F35, coralLight: 0xE0605A, coralDeep: 0xB8322A, coralInk: 0xFFFFFF,
        sand: 0x9A6B14, lume: 0x1D47C8, lumeInk: 0xFFFFFF, art: 0x3F6CF5)
    static let classic = Palette(id: "classic", label: "Tidepool classic", light: false,
        bg: 0x06222B, bgDeep: 0x041A21, surface: 0x0D3340, surface2: 0x133F4D,
        line: 0x86EBD4, lineAlpha: 0.12, lineStrongAlpha: 0.22,
        ink: 0xECF8F5, ink2: 0x93B8B8, ink3: 0x6B9194, glass: 0x86EBD4, glassInk: 0x04211C,
        coral: 0xFF7A70, coralLight: 0xFF9A86, coralDeep: 0xFF6458, coralInk: 0x2B0705,
        sand: 0xF3D9A6, lume: 0xEEF8F1, lumeInk: 0x081466, art: 0x2C6E7A)
    static let all: [Palette] = [.samurai, .midnight, .steel, .classic]

    /// "system" (or nothing) follows the phone: Samurai when dark, Steel when light.
    static func resolve(_ pref: String?, systemDark: Bool) -> Palette {
        all.first { $0.id == pref } ?? (systemDark ? .samurai : .steel)
    }
}

/// The theme in use. Observable, so every view that reads a `Theme` colour redraws when it changes.
/// Written only on the main thread; read anywhere (art colours are worked out off the main thread).
@Observable
final class ThemeStore {
    nonisolated(unsafe) static let shared = ThemeStore()
    private(set) var palette: Palette = .samurai
    /// What the phone is set to (light or dark), for "Match phone".
    var systemDark = true

    /// The person's choice from the server (shared with the web): system, samurai, midnight, steel, classic.
    @MainActor var choice: String { AppSession.shared.me?.prefs?.theme ?? "system" }

    @MainActor func apply() {
        let p = Palette.resolve(choice, systemDark: systemDark)
        guard p != palette else { return }
        palette = p
        Theme.configureAppearance()
    }
}

/// Tidepool colours, named like the web's (glass = accent, coral = love/alert, sand = waiting).
/// Album art supplies the rest.
enum Theme {
    private static var p: Palette { ThemeStore.shared.palette }
    static var isLight: Bool { p.light }
    static var bg: Color { Color(hex: p.bg) }
    static var bgDeep: Color { Color(hex: p.bgDeep) }
    static var surface: Color { Color(hex: p.surface) }
    static var surface2: Color { Color(hex: p.surface2) }
    static var line: Color { Color(hex: p.line, opacity: p.lineAlpha) }
    static var lineStrong: Color { Color(hex: p.line, opacity: p.lineStrongAlpha) }
    static var ink: Color { Color(hex: p.ink) }
    static var ink2: Color { Color(hex: p.ink2) }
    static var ink3: Color { Color(hex: p.ink3) }
    static var glass: Color { Color(hex: p.glass) }
    static var glassInk: Color { Color(hex: p.glassInk) }
    static var coral: Color { Color(hex: p.coral) }
    static var coralLight: Color { Color(hex: p.coralLight) }
    static var coralDeep: Color { Color(hex: p.coralDeep) }
    static var coralInk: Color { Color(hex: p.coralInk) }
    static var sand: Color { Color(hex: p.sand) }
    /// Lume white and the navy ink on it, from the app icon (the accent on Steel).
    static var lume: Color { Color(hex: p.lume) }
    static var lumeInk: Color { Color(hex: p.lumeInk) }
    static var art: Color { Color(hex: p.art) }

    static func display(_ size: CGFloat, _ weight: Font.Weight = .bold) -> Font {
        .system(size: size, weight: weight, design: .rounded)
    }

    /// Keep art colors in a band that reads well against the background (not muddy, not neon).
    static func tame(r: Double, g: Double, b: Double) -> UIColor {
        var r = r, g = g, b = b
        let mx = max(r, g, b), mn = min(r, g, b)
        let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
        if mx - mn < 18 { return UIColor(Theme.art) }
        if lum < 60 { let k = 60 / max(lum, 1); r *= k; g *= k; b *= k }
        if lum > 200 { let k = 200 / lum; r *= k; g *= k; b *= k }
        return UIColor(red: min(r, 255) / 255, green: min(g, 255) / 255, blue: min(b, 255) / 255, alpha: 1)
    }

    @MainActor static func configureAppearance() {
        let nav = UINavigationBarAppearance()
        nav.configureWithTransparentBackground()
        nav.largeTitleTextAttributes = [
            .foregroundColor: UIColor(Theme.ink),
            .font: UIFont.systemFont(ofSize: 34, weight: .bold).rounded,
        ]
        nav.titleTextAttributes = [.foregroundColor: UIColor(Theme.ink), .font: UIFont.systemFont(ofSize: 17, weight: .semibold).rounded]
        UINavigationBar.appearance().scrollEdgeAppearance = nav
        let solid = UINavigationBarAppearance()
        solid.configureWithDefaultBackground()
        solid.backgroundEffect = UIBlurEffect(style: isLight ? .systemUltraThinMaterialLight : .systemUltraThinMaterialDark)
        solid.backgroundColor = UIColor(Theme.bg).withAlphaComponent(0.6)
        solid.titleTextAttributes = nav.titleTextAttributes
        solid.largeTitleTextAttributes = nav.largeTitleTextAttributes
        UINavigationBar.appearance().standardAppearance = solid
        UINavigationBar.appearance().compactAppearance = solid
        // Bars already on screen pick up the change too.
        for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
            for window in scene.windows {
                for bar in window.subviewsOfType(UINavigationBar.self) {
                    bar.standardAppearance = solid
                    bar.compactAppearance = solid
                    bar.scrollEdgeAppearance = nav
                }
            }
        }
    }
}

extension UIView {
    func subviewsOfType<T: UIView>(_ type: T.Type) -> [T] {
        var out: [T] = []
        for v in subviews {
            if let t = v as? T { out.append(t) }
            out += v.subviewsOfType(type)
        }
        return out
    }
}

extension UIFont {
    var rounded: UIFont {
        guard let d = fontDescriptor.withDesign(.rounded) else { return self }
        return UIFont(descriptor: d, size: pointSize)
    }
}

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, opacity: opacity)
    }
}

enum Haptics {
    static func tap() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
    static func soft() { UIImpactFeedbackGenerator(style: .soft).impactOccurred() }
    static func success() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
}

/// The background, washed with the current art color (softer on the light theme).
struct PoolBackground: View {
    var tint: Color = Theme.art
    var strength: Double = 0.55
    var body: some View {
        ZStack {
            Theme.bg
            RadialGradient(colors: [tint.opacity(Theme.isLight ? strength * 0.4 : strength), .clear], center: .top, startRadius: 0, endRadius: 520)
            LinearGradient(colors: [.clear, Theme.bgDeep.opacity(0.9)], startPoint: .center, endPoint: .bottom)
        }
        .ignoresSafeArea()
    }
}

/// Small pill badge, used for quality labels.
struct Badge: View {
    let text: String
    var color: Color = Theme.glass
    var body: some View {
        Text(text)
            .font(.system(size: 10, weight: .bold, design: .rounded))
            .tracking(0.4)
            .padding(.horizontal, 6)
            .padding(.vertical, 2.5)
            .foregroundStyle(color)
            .background(color.opacity(0.14), in: Capsule())
    }
}

/// Section header used on Home and detail pages.
struct SectionHeader: View {
    let title: String
    var action: (() -> Void)?
    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(Theme.display(22)).foregroundStyle(Theme.ink)
            Spacer()
            if let action {
                Button("See all", action: action).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.glass)
            }
        }
        .padding(.horizontal, 20)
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

func formatBytes(_ bytes: Int64) -> String {
    ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file)
}
