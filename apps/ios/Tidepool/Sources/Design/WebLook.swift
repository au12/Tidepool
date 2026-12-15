import SwiftUI

// The building blocks of the web player's phone layout, so the app reads the same:
// the Tidepool bar with the account button, big page titles, shelves, the hero "dial", pills and round actions.

/// The page's big title, like the web's headings ("Library", "Search").
struct PageTitle: View {
    let text: String
    var body: some View {
        Text(text)
            .font(Theme.display(36, .heavy))
            .foregroundStyle(Theme.ink)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16)
            .accessibilityAddTraits(.isHeader)
    }
}

/// A titled row of cards that scrolls sideways, with "See all" (or another action) on the right.
struct Shelf<Content: View>: View {
    let title: String
    var action: String = "See all"
    var onAction: (() -> Void)?
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ShelfHeader(title: title, action: action, onAction: onAction)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 14) { content() }
                    .padding(.horizontal, 16)
            }
        }
    }
}

struct ShelfHeader: View {
    let title: String
    var action: String = "See all"
    var onAction: (() -> Void)?
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(title).font(Theme.display(22, .bold)).foregroundStyle(Theme.ink).lineLimit(2)
            Spacer(minLength: 0)
            if let onAction {
                Button(action, action: onAction).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.glass)
            }
        }
        .padding(.horizontal, 16)
    }
}

/// The hero gradient with fine diagonal lines, like the web's "dial" cards. Always white text on top.
struct DialBackground: View {
    var radius: CGFloat = 28
    var body: some View {
        let stops = Self.stops
        RoundedRectangle(cornerRadius: radius, style: .continuous)
            .fill(RadialGradient(colors: stops, center: UnitPoint(x: 0.15, y: 0), startRadius: 0, endRadius: 520))
            .overlay(
                Canvas { ctx, size in
                    // 115° stripes, 2 pt wide every 10 pt.
                    let step: CGFloat = 10
                    var x: CGFloat = -size.height
                    while x < size.width + size.height {
                        var p = Path()
                        p.move(to: CGPoint(x: x, y: size.height))
                        p.addLine(to: CGPoint(x: x + size.height * 0.47, y: 0))
                        ctx.stroke(p, with: .color(.white.opacity(0.05)), lineWidth: 2)
                        x += step
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
                .allowsHitTesting(false)
            )
    }

    /// The theme's hero colours, the same as the web's `--hero`.
    static var stops: [Color] {
        switch ThemeStore.shared.palette.id {
        case "midnight": return [Color(hex: 0x313745), Color(hex: 0x1A1D24), Color(hex: 0x101115)]
        case "classic": return [Color(hex: 0x2C8A8A), Color(hex: 0x0F4A55), Color(hex: 0x08303A)]
        default: return [Color(hex: 0x3F6CF5), Color(hex: 0x1534B8), Color(hex: 0x0A1B6B)]
        }
    }
}

/// The web's rounded buttons: Play (lume), Dive in (glass), quiet ones, and the see-through ones on a hero.
struct WebPill: View {
    enum Style { case lume, glass, quiet, onHero }
    let title: String
    var systemImage: String?
    var style: Style = .quiet
    var height: CGFloat = 44
    let action: () -> Void

    var body: some View {
        Button(action: { Haptics.tap(); action() }) {
            HStack(spacing: 8) {
                if let systemImage { Image(systemName: systemImage).font(.system(size: 15, weight: .bold)) }
                Text(title).font(.body.weight(.bold)).lineLimit(1)
            }
            .padding(.horizontal, 20)
            .frame(height: height)
            .foregroundStyle(foreground)
            .background(background, in: Capsule())
            .overlay(Capsule().strokeBorder(ring, lineWidth: style == .quiet || style == .onHero ? 1 : 0))
        }
        .buttonStyle(SquishStyle())
    }

    private var foreground: Color {
        switch style {
        case .lume: return Theme.lumeInk
        case .glass: return Theme.glassInk
        case .quiet: return Theme.ink
        case .onHero: return .white
        }
    }
    private var background: Color {
        switch style {
        case .lume: return Theme.lume
        case .glass: return Theme.glass
        case .quiet: return Theme.surface2
        case .onHero: return .white.opacity(0.14)
        }
    }
    private var ring: Color { style == .onHero ? .white.opacity(0.3) : Theme.lineStrong }
}

/// A round icon button, like the row under an album's Play and Shuffle.
struct RoundAction: View {
    let systemImage: String
    let label: String
    var tint: Color = Theme.ink
    var size: CGFloat = 44
    let action: () -> Void
    var body: some View {
        Button(action: { Haptics.tap(); action() }) {
            Image(systemName: systemImage).font(.system(size: 17, weight: .semibold)).foregroundStyle(tint)
                .frame(width: size, height: size).background(Theme.surface2, in: Circle())
                .contentTransition(.symbolEffect(.replace))
        }
        .buttonStyle(SquishStyle())
        .accessibilityLabel(label)
    }
}

/// A small rounded label ("Album", "M4A 256", "Electronic", "Private").
struct Chip: View {
    let text: String
    var systemImage: String?
    var tint: Color = Theme.ink2
    var body: some View {
        HStack(spacing: 4) {
            if let systemImage { Image(systemName: systemImage).font(.system(size: 10, weight: .bold)) }
            Text(text).font(.system(size: 12, weight: .semibold, design: .rounded))
        }
        .foregroundStyle(tint)
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(Theme.surface2, in: Capsule())
    }
}

/// A genre or mood tile, coloured like the web's.
struct GenreTile: View {
    let link: TPBrowseLink
    let index: Int
    static let hues: [UInt32] = [0x2F8F83, 0xB65C8C, 0xC27B3A, 0x4B6FD1, 0x7A5BC9, 0x3F9A5C, 0xC4504A, 0x2A7AA0]
    var body: some View {
        let hue = Color(hex: Self.hues[index % Self.hues.count])
        NavigationLink(value: Route.browse(path: link.path, title: link.title)) {
            Text(link.title)
                .font(Theme.display(18, .bold))
                .foregroundStyle(.white)
                .lineLimit(2)
                .frame(maxWidth: .infinity, minHeight: 80, alignment: .bottomLeading)
                .padding(.horizontal, 16)
                .padding(.bottom, 12)
                .background(
                    LinearGradient(colors: [hue, hue.mix(with: Color(hex: 0x06222B), by: 0.45)], startPoint: .topLeading, endPoint: .bottomTrailing),
                    in: RoundedRectangle(cornerRadius: 16, style: .continuous)
                )
        }
        .buttonStyle(SquishStyle())
    }
}

/// Two columns of genre tiles.
struct GenreGrid: View {
    let links: [TPBrowseLink]
    var body: some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
            ForEach(Array(links.enumerated()), id: \.element.path) { i, l in GenreTile(link: l, index: i) }
        }
        .padding(.horizontal, 16)
    }
}

extension Color {
    /// Blends toward another colour (0 = self, 1 = other).
    func mix(with other: Color, by amount: Double) -> Color {
        let a = UIColor(self), b = UIColor(other)
        var r1: CGFloat = 0, g1: CGFloat = 0, b1: CGFloat = 0, a1: CGFloat = 0
        var r2: CGFloat = 0, g2: CGFloat = 0, b2: CGFloat = 0, a2: CGFloat = 0
        a.getRed(&r1, green: &g1, blue: &b1, alpha: &a1)
        b.getRed(&r2, green: &g2, blue: &b2, alpha: &a2)
        let t = CGFloat(amount)
        return Color(red: Double(r1 + (r2 - r1) * t), green: Double(g1 + (g2 - g1) * t), blue: Double(b1 + (b2 - b1) * t))
    }
}

// MARK: - The bar along the top

extension View {
    /// The Tidepool bar on the four tab pages: the mark and name on the left, the account button on the right.
    func tidepoolBar() -> some View { modifier(TidepoolBar()) }
}

private struct TidepoolBar: ViewModifier {
    @State private var account = false
    func body(content: Content) -> some View {
        content
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    HStack(spacing: 8) {
                        TidepoolMark(size: 28)
                        Text("Tidepool").font(Theme.display(20, .bold)).foregroundStyle(Theme.ink)
                    }
                    .accessibilityElement(children: .combine)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    AvatarButton { account = true }
                }
            }
            .sheet(isPresented: $account) {
                AccountSheet()
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
    }
}

/// The round initial in the top bar.
struct AvatarButton: View {
    @Environment(AppSession.self) private var session
    let action: () -> Void
    var body: some View {
        let name = session.me?.name ?? session.me?.username ?? "?"
        Button(action: action) {
            Text(String(name.prefix(1)).uppercased())
                .font(Theme.display(14, .bold))
                .foregroundStyle(Theme.glass)
                .frame(width: 32, height: 32)
                .background(Theme.surface2, in: Circle())
                .overlay(Circle().strokeBorder(Theme.lineStrong, lineWidth: 1))
        }
        .accessibilityLabel("Account and settings")
    }
}

/// Account and settings, from the avatar: the same places as the web's account sheet.
struct AccountSheet: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var confirmSignOut = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(session.me?.name ?? "").font(Theme.display(24, .bold)).foregroundStyle(Theme.ink)
            Text("Signed in with Navidrome as \(session.me?.username ?? "")").font(.subheadline).foregroundStyle(Theme.ink2)
                .padding(.bottom, 12)
            item("Settings", "gearshape", .settings)
            item("Downloads", "arrow.down.circle", .downloads)
            item("On its way", "tray.and.arrow.down", .requests)
            item("Family", "person.2", .family)
            item("Radio", "dot.radiowaves.left.and.right", .radio)
            Divider().overlay(Theme.line).padding(.vertical, 6)
            Button { confirmSignOut = true } label: {
                Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right")
                    .font(.body.weight(.semibold)).foregroundStyle(Theme.coral)
                    .frame(maxWidth: .infinity, minHeight: 46, alignment: .leading)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 22)
        .padding(.top, 26)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.bg)
        .confirmationDialog("Sign out of Tidepool on this phone?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) { dismiss(); session.signOut() }
        }
    }

    private func item(_ title: String, _ icon: String, _ route: Route) -> some View {
        Button {
            dismiss()
            Router.shared.go(route)
        } label: {
            HStack(spacing: 14) {
                Image(systemName: icon).font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.glass).frame(width: 26)
                Text(title).font(.body.weight(.semibold)).foregroundStyle(Theme.ink)
                Spacer()
            }
            .frame(minHeight: 46)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowStyle())
    }
}

// MARK: - Detail pages

/// The top of an album, artist or playlist page, like the web's: big art, what it is, the title,
/// who made it, a line of facts, then the buttons.
struct WebDetailHeader<Actions: View>: View {
    let art: ImagePipeline.Source?
    var round = false
    var kind: String
    var chips: [String] = []
    var lockChip: String?
    let title: String
    var subtitle: String?
    var subtitleRoute: Route?
    var meta: String?
    @ViewBuilder var actions: () -> Actions

    var body: some View {
        VStack(spacing: 14) {
            ArtworkView(source: art, size: 250, radius: round ? 125 : 16, shadow: true)
                .padding(.top, 6)
            VStack(spacing: 6) {
                HStack(spacing: 6) {
                    Text(kind).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink2)
                    if let lockChip { Chip(text: lockChip, systemImage: "lock") }
                    ForEach(chips, id: \.self) { Chip(text: $0, tint: $0 == chips.first ? Theme.glass : Theme.ink2) }
                }
                Text(title).font(Theme.display(30, .heavy)).foregroundStyle(Theme.ink)
                    .multilineTextAlignment(.center).lineLimit(3)
                if let subtitle {
                    if let subtitleRoute {
                        NavigationLink(value: subtitleRoute) {
                            Text(subtitle).font(.title3.weight(.semibold)).foregroundStyle(Theme.ink)
                        }
                    } else {
                        Text(subtitle).font(.title3.weight(.semibold)).foregroundStyle(Theme.ink)
                    }
                }
                if let meta { Text(meta).font(.subheadline).foregroundStyle(Theme.ink2) }
            }
            .padding(.horizontal, 24)
            actions().padding(.top, 4)
        }
        .frame(maxWidth: .infinity)
    }
}
