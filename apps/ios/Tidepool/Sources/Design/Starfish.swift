import SwiftUI

/// The coral starfish from the Tidepool mark.
struct StarfishShape: Shape {
    func path(in rect: CGRect) -> Path {
        // Points from the icon's 64-unit design, normalised to the star's own bounds.
        let minX = 21.04, minY = 20.98, w = 50.36 - 21.04, h = 49.82 - 20.98
        let scale = min(rect.width / w, rect.height / h)
        let ox = rect.midX - w * scale / 2, oy = rect.midY - h * scale / 2
        func p(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: ox + (x - minX) * scale, y: oy + (y - minY) * scale) }
        var path = Path()
        path.move(to: p(36.82, 20.98))
        path.addQuadCurve(to: p(45.26, 32.04), control: p(40.15, 30.90))
        path.addLine(to: p(50.36, 33.18))
        path.addQuadCurve(to: p(42.46, 44.62), control: p(41.96, 39.41))
        path.addLine(to: p(42.95, 49.82))
        path.addQuadCurve(to: p(29.63, 45.84), control: p(34.43, 43.76))
        path.addLine(to: p(24.83, 47.92))
        path.addQuadCurve(to: p(24.50, 34.02), control: p(27.96, 37.94))
        path.addLine(to: p(21.04, 30.10))
        path.addQuadCurve(to: p(34.16, 25.49), control: p(31.50, 29.99))
        path.closeSubpath()
        return path
    }
}

/// The signature play button: a coral starfish that ripples when music starts.
struct StarfishPlayButton: View {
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
                StarfishShape()
                    .fill(LinearGradient(colors: [Theme.coralLight, Theme.coralDeep], startPoint: .topLeading, endPoint: .bottomTrailing))
                    .overlay(StarfishShape().stroke(Theme.coral, style: StrokeStyle(lineWidth: 1.5, lineJoin: .round)))
                    .shadow(color: Theme.coral.opacity(0.35), radius: 14, y: 6)
                    .frame(width: size, height: size)
                    .rotationEffect(.degrees(isPlaying ? 0 : -8))
                Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                    .font(.system(size: size * 0.26, weight: .heavy))
                    .foregroundStyle(Color(hex: 0x0B3A46))
                    .offset(x: isPlaying ? -size * 0.01 : size * 0.035, y: size * 0.06)
                    .contentTransition(.symbolEffect(.replace))
                if isBuffering {
                    Circle()
                        .trim(from: 0, to: 0.28)
                        .stroke(Theme.coral.opacity(0.8), style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                        .frame(width: size * 1.12, height: size * 1.12)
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

/// A small round play button for headers and cards (glass, not the starfish).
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
