import SwiftUI

/// A wave line, used for the rising-tide fills.
struct WaveShape: Shape {
    var level: Double      // 0 empty ... 1 full
    var phase: Double
    var amplitude: Double = 0.06

    var animatableData: AnimatablePair<Double, Double> {
        get { AnimatablePair(level, phase) }
        set { level = newValue.first; phase = newValue.second }
    }

    func path(in rect: CGRect) -> Path {
        var p = Path()
        let y0 = rect.maxY - rect.height * level
        let amp = rect.height * amplitude * (level > 0.02 && level < 0.98 ? 1 : 0)
        p.move(to: CGPoint(x: rect.minX, y: rect.maxY))
        p.addLine(to: CGPoint(x: rect.minX, y: y0))
        let steps = 24
        for i in 0...steps {
            let x = rect.minX + rect.width * Double(i) / Double(steps)
            let y = y0 + sin(Double(i) / Double(steps) * .pi * 2 + phase) * amp
            p.addLine(to: CGPoint(x: x, y: y))
        }
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
        p.closeSubpath()
        return p
    }
}

/// Download button that fills with a rising tide as the download progresses.
struct TideDownloadButton: View {
    /// nil = not downloaded, 0..<1 = in progress, 1 = done.
    var progress: Double?
    var size: CGFloat = 34
    var action: () -> Void

    @State private var phase = 0.0

    var body: some View {
        Button(action: action) {
            ZStack {
                Circle().fill(Theme.surface2.opacity(0.9))
                if let progress, progress < 1 {
                    WaveShape(level: max(0.08, progress), phase: phase)
                        .fill(Theme.glass.opacity(0.85))
                        .clipShape(Circle())
                        .animation(.easeInOut(duration: 0.4), value: progress)
                }
                Circle().strokeBorder(progress == 1 ? Theme.glass : Theme.lineStrong, lineWidth: 1.2)
                Image(systemName: icon)
                    .font(.system(size: size * 0.4, weight: .bold))
                    .foregroundStyle(progress == 1 ? Theme.glass : (progress != nil ? Theme.glassInk : Theme.ink))
            }
            .frame(width: size, height: size)
        }
        .buttonStyle(SquishStyle())
        .onAppear {
            withAnimation(.linear(duration: 1.6).repeatForever(autoreverses: false)) { phase = .pi * 2 }
        }
        .accessibilityLabel(progress == 1 ? "Downloaded" : progress != nil ? "Downloading" : "Download")
    }

    private var icon: String {
        guard let progress else { return "arrow.down" }
        return progress >= 1 ? "checkmark" : "arrow.down"
    }
}

/// Tiny per-song status shown in track rows.
struct DownloadDot: View {
    let songID: String
    @Environment(Downloads.self) private var downloads
    var body: some View {
        switch downloads.state(of: songID) {
        case .done:
            Image(systemName: "arrow.down.circle.fill").font(.system(size: 12)).foregroundStyle(Theme.glass)
        case .downloading, .queued:
            ZStack {
                Circle().stroke(Theme.line, lineWidth: 2)
                Circle().trim(from: 0, to: downloads.progress[songID] ?? 0.02).stroke(Theme.glass, style: StrokeStyle(lineWidth: 2, lineCap: .round)).rotationEffect(.degrees(-90))
            }
            .frame(width: 12, height: 12)
        case .failed:
            Image(systemName: "exclamationmark.circle.fill").font(.system(size: 12)).foregroundStyle(Theme.coral)
        case nil:
            EmptyView()
        }
    }
}

/// The player's progress bar: a tide line you can drag.
struct TideScrubber: View {
    var current: Double
    var duration: Double
    var tint: Color = Theme.glass
    var onScrub: (Bool) -> Void
    var onSeek: (Double) -> Void

    @State private var dragValue: Double?

    var body: some View {
        VStack(spacing: 6) {
            GeometryReader { geo in
                let frac = duration > 0 ? (dragValue ?? current) / duration : 0
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.ink.opacity(0.14))
                    Capsule().fill(tint).frame(width: max(0, min(1, frac)) * geo.size.width)
                }
                .frame(height: dragValue == nil ? 5 : 9)
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 0)
                        .onChanged { g in
                            if dragValue == nil { onScrub(true) }
                            dragValue = max(0, min(1, g.location.x / geo.size.width)) * duration
                        }
                        .onEnded { _ in
                            if let v = dragValue { onSeek(v) }
                            dragValue = nil
                            onScrub(false)
                        }
                )
                .animation(.spring(response: 0.25), value: dragValue == nil)
            }
            .frame(height: 22)
            HStack {
                Text(formatDuration(dragValue ?? current))
                Spacer()
                Text("-" + formatDuration(max(0, duration - (dragValue ?? current))))
            }
            .font(.caption.monospacedDigit().weight(.medium))
            .foregroundStyle(Theme.ink2)
        }
    }
}
