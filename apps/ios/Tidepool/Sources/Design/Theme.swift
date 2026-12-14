import SwiftUI
import UIKit

/// Tidepool palette: Deep Pool, Rock Shelf, Sea Glass, Coral, Sand. Album art supplies the rest.
enum Theme {
    static let bg = Color(hex: 0x06222B)
    static let bgDeep = Color(hex: 0x041A21)
    static let surface = Color(hex: 0x0D3340)
    static let surface2 = Color(hex: 0x133F4D)
    static let line = Color(red: 134 / 255, green: 235 / 255, blue: 212 / 255).opacity(0.12)
    static let lineStrong = Color(red: 134 / 255, green: 235 / 255, blue: 212 / 255).opacity(0.22)
    static let ink = Color(hex: 0xECF8F5)
    static let ink2 = Color(hex: 0x93B8B8)
    static let ink3 = Color(hex: 0x6B9194)
    static let glass = Color(hex: 0x86EBD4)
    static let glassInk = Color(hex: 0x04211C)
    static let coral = Color(hex: 0xFF7A70)
    static let coralLight = Color(hex: 0xFF9A86)
    static let coralDeep = Color(hex: 0xFF6458)
    static let sand = Color(hex: 0xF3D9A6)
    /// Lume white and the navy ink on it, from the app icon.
    static let lume = Color(hex: 0xEEF8F1)
    static let lumeInk = Color(hex: 0x081466)
    static let art = Color(hex: 0x2C6E7A)

    static func display(_ size: CGFloat, _ weight: Font.Weight = .bold) -> Font {
        .system(size: size, weight: weight, design: .rounded)
    }

    /// Keep art colors in a band that reads well against Deep Pool (not muddy, not neon).
    static func tame(r: Double, g: Double, b: Double) -> UIColor {
        var r = r, g = g, b = b
        let mx = max(r, g, b), mn = min(r, g, b)
        let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
        if mx - mn < 18 { return UIColor(Theme.art) }
        if lum < 60 { let k = 60 / max(lum, 1); r *= k; g *= k; b *= k }
        if lum > 200 { let k = 200 / lum; r *= k; g *= k; b *= k }
        return UIColor(red: min(r, 255) / 255, green: min(g, 255) / 255, blue: min(b, 255) / 255, alpha: 1)
    }

    static func configureAppearance() {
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
        solid.backgroundEffect = UIBlurEffect(style: .systemUltraThinMaterialDark)
        solid.backgroundColor = UIColor(Theme.bg).withAlphaComponent(0.6)
        solid.titleTextAttributes = nav.titleTextAttributes
        solid.largeTitleTextAttributes = nav.largeTitleTextAttributes
        UINavigationBar.appearance().standardAppearance = solid
        UINavigationBar.appearance().compactAppearance = solid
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

/// The deep-water background, washed with the current art color.
struct PoolBackground: View {
    var tint: Color = Theme.art
    var strength: Double = 0.55
    var body: some View {
        ZStack {
            Theme.bg
            RadialGradient(colors: [tint.opacity(strength), .clear], center: .top, startRadius: 0, endRadius: 520)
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
