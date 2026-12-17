import SwiftUI

/// A–Z on the right edge of a long list: touch or drag to jump to a letter. "#" is numbers and
/// symbols, which sort first. Letters with nothing under them are dimmed and jump to the next one.
enum AlphaIndex {
    static let letters: [String] = ["#"] + (65...90).map { String(UnicodeScalar(UInt8($0))) }

    /// Navidrome's default ignored articles, so "The Beatles" files under B like it does on the server.
    private static let articles = ["the ", "el ", "la ", "los ", "las ", "le ", "les ", "os ", "as ", "o ", "a "]

    /// The name as it sorts: no leading article, no accents, case-insensitive.
    static func sortKey(_ name: String) -> String {
        var s = name.trimmingCharacters(in: .whitespacesAndNewlines).folding(options: [.diacriticInsensitive, .caseInsensitive], locale: .current)
        for a in articles where s.hasPrefix(a) && s.count > a.count {
            s.removeFirst(a.count)
            break
        }
        return s
    }

    static func letter(_ name: String) -> String {
        guard let c = sortKey(name).unicodeScalars.first else { return "#" }
        let up = String(c).uppercased()
        return letters.contains(up) && up != "#" ? up : "#"
    }

    static func rank(_ letter: String) -> Int { letters.firstIndex(of: letter) ?? 0 }

    /// The first item whose letter is `letter` or comes after it.
    static func firstIndex<T>(of letter: String, in items: [T], name: (T) -> String) -> Int? {
        let r = rank(letter)
        return items.firstIndex { rank(Self.letter(name($0))) >= r }
    }
}

struct AlphaScrubber: View {
    var available: Set<String>
    var onPick: (String) -> Void
    @State private var current: String?

    var body: some View {
        GeometryReader { geo in
            VStack(spacing: 0) {
                ForEach(AlphaIndex.letters, id: \.self) { l in
                    Text(l)
                        .font(.system(size: 11, weight: .bold, design: .rounded))
                        .foregroundStyle(available.contains(l) ? Theme.glass : Theme.ink3.opacity(0.45))
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { v in
                        let n = AlphaIndex.letters.count
                        let i = min(n - 1, max(0, Int(v.location.y / max(1, geo.size.height) * CGFloat(n))))
                        let l = AlphaIndex.letters[i]
                        if l != current {
                            current = l
                            Haptics.soft()
                            onPick(l)
                        }
                    }
                    .onEnded { _ in withAnimation(.easeOut(duration: 0.2)) { current = nil } }
            )
        }
        .frame(width: 22)
        .frame(maxHeight: 520)
        .overlay(alignment: .trailing) {
            if let current {
                Text(current)
                    .font(.system(size: 40, weight: .heavy, design: .rounded))
                    .foregroundStyle(Theme.glassInk)
                    .frame(width: 72, height: 72)
                    .background(Circle().fill(Theme.glass))
                    .offset(x: -64)
                    .transition(.opacity)
                    .allowsHitTesting(false)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Jump to letter")
        .accessibilityAdjustableAction { dir in
            let all = AlphaIndex.letters
            let i = all.firstIndex(of: current ?? "#") ?? 0
            let next = dir == .increment ? min(all.count - 1, i + 1) : max(0, i - 1)
            current = all[next]
            onPick(all[next])
        }
    }
}
