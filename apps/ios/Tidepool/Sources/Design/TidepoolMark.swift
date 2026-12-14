import SwiftUI

/// The Tidepool mark from the app icon: ocean blues deepening to navy, with a lume-white play mark.
struct TidepoolMark: View {
    var size: CGFloat = 70
    /// Surface to abyss, the same stops as dev/scripts/icon-ocean.mjs.
    static let depths: [Color] = [
        Color(hex: 0x6FA8FF), Color(hex: 0x3A6CF0), Color(hex: 0x1C3FD8),
        Color(hex: 0x1026A8), Color(hex: 0x081466), Color(hex: 0x050A3A),
    ]
    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.22, style: .continuous)
            .fill(LinearGradient(colors: Self.depths, startPoint: .top, endPoint: .bottom))
            .overlay(
                Image(systemName: "play.fill")
                    .font(.system(size: size * 0.4, weight: .heavy))
                    .foregroundStyle(Theme.lume)
                    .offset(x: size * 0.03)
            )
            .frame(width: size, height: size)
    }
}

/// The big play button: a lume-white disc that sends out ripples when music starts.
struct BigPlayButton: View {
    var isPlaying: Bool
    var isBuffering: Bool = false
    var size: CGFloat = 84
    var action: () -> Void

    @State private var rings: [UUID] = []
    @State private var pressed = false

    var body: some View {
        Button {
            if !isPlaying { ripple() }
            Haptics.tap()
            action()
        } label: {
            ZStack {
                ForEach(rings, id: \.self) { id in RippleRing(size: size).id(id) }
                Circle()
                    .fill(Theme.lume)
                    .shadow(color: Color.black.opacity(0.3), radius: 14, y: 6)
                    .frame(width: size * 0.86, height: size * 0.86)
                Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                    .font(.system(size: size * 0.3, weight: .heavy))
                    .foregroundStyle(Theme.lumeInk)
                    .offset(x: isPlaying ? 0 : size * 0.025)
                    .contentTransition(.symbolEffect(.replace))
                if isBuffering {
                    Circle()
                        .trim(from: 0, to: 0.28)
                        .stroke(Theme.lume.opacity(0.8), style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                        .frame(width: size * 1.02, height: size * 1.02)
                        .rotationEffect(.degrees(pressed ? 360 : 0))
                        .animation(.linear(duration: 1).repeatForever(autoreverses: false), value: pressed)
                        .onAppear { pressed = true }
                        .onDisappear { pressed = false }
                }
            }
            .frame(width: size * 1.2, height: size * 1.2)
            .contentShape(Circle())
        }
        .buttonStyle(SquishStyle())
        .animation(.spring(response: 0.4, dampingFraction: 0.6), value: isPlaying)
        .accessibilityLabel(isPlaying ? "Pause" : "Play")
    }

    private func ripple() {
        let id = UUID()
        rings.append(id)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { rings.removeAll { $0 == id } }
    }
}

struct RippleRing: View {
    var size: CGFloat
    @State private var go = false
    var body: some View {
        Circle()
            .stroke(Theme.glass.opacity(go ? 0 : 0.55), lineWidth: go ? 1 : 3)
            .frame(width: size * 0.7, height: size * 0.7)
            .scaleEffect(go ? 2.1 : 0.9)
            .onAppear { withAnimation(.easeOut(duration: 0.95)) { go = true } }
            .allowsHitTesting(false)
    }
}

/// Slight press-in for tappable things.
struct SquishStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.92 : 1)
            .animation(.spring(response: 0.25, dampingFraction: 0.6), value: configuration.isPressed)
    }
}

/// A small round play button for headers and cards (glass).
struct GlassPlayButton: View {
    var systemImage = "play.fill"
    var size: CGFloat = 48
    var action: () -> Void
    var body: some View {
        Button(action: { Haptics.tap(); action() }) {
            Image(systemName: systemImage)
                .font(.system(size: size * 0.38, weight: .bold))
                .foregroundStyle(Theme.glassInk)
                .frame(width: size, height: size)
                .background(Theme.glass, in: Circle())
        }
        .buttonStyle(SquishStyle())
    }
}
