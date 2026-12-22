import CoreImage
import CryptoKit
import ImageIO
import SwiftUI
#if canImport(UIKit)
import UIKit
typealias PlatformImage = UIImage
typealias PlatformColor = UIColor
#else
import AppKit
typealias PlatformImage = NSImage
typealias PlatformColor = NSColor

extension NSImage {
    func jpegData(compressionQuality: CGFloat) -> Data? {
        guard let cg = cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
        return NSBitmapImageRep(cgImage: cg).representation(using: .jpeg, properties: [.compressionFactor: compressionQuality])
    }
}

extension Image {
    init(uiImage: NSImage) { self.init(nsImage: uiImage) }
}
#endif

/// Loads cover art with the session's credentials, caching in memory and on disk.
actor ImagePipeline {
    static let shared = ImagePipeline()

    private let memory = NSCache<NSString, PlatformImage>()
    private var inflight: [String: Task<PlatformImage?, Never>] = [:]
    private let disk: URL
    private let ciContext = CIContext(options: [.workingColorSpace: NSNull()])
    private var colors: [String: PlatformColor] = [:]

    init() {
        disk = AppPaths.caches.appendingPathComponent("art", isDirectory: true)
        try? FileManager.default.createDirectory(at: disk, withIntermediateDirectories: true)
        memory.countLimit = 300
        Task.detached(priority: .background) { [disk] in Self.trim(disk) }
    }

    /// Covers seen while browsing keep to about 200 MB, oldest first.
    nonisolated private static func trim(_ dir: URL) {
        let keys: Set<URLResourceKey> = [.fileSizeKey, .contentModificationDateKey]
        let files = ((try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: Array(keys))) ?? []).map { f in
            let v = try? f.resourceValues(forKeys: keys)
            return (url: f, size: v?.fileSize ?? 0, date: v?.contentModificationDate ?? .distantPast)
        }
        var total = files.reduce(0) { $0 + $1.size }
        for f in files.sorted(by: { $0.date < $1.date }) where total > 200_000_000 {
            total -= f.size
            try? FileManager.default.removeItem(at: f.url)
        }
    }

    enum Source: Hashable, Sendable {
        case navidrome(String)
        case tidepool(String)
        /// Any other Tidepool path, such as a radio station's icon.
        case server(String)

        var key: String {
            switch self {
            case .navidrome(let id): return "nd-\(id)"
            case .tidepool(let ref): return "tp-\(ref)"
            case .server(let path): return "sv-\(path)"
            }
        }
    }

    static func bucket(_ points: CGFloat) -> Int {
        let px = points * 3
        return px <= 360 ? 300 : 900
    }

    private func file(_ key: String) -> URL {
        let hash = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        return disk.appendingPathComponent(hash + ".jpg")
    }

    func image(_ source: Source, size: Int) async -> PlatformImage? {
        let key = "\(source.key)@\(size)"
        if let hit = memory.object(forKey: key as NSString) { return hit }
        if let t = inflight[key] { return await t.value }
        let task = Task<PlatformImage?, Never> { [disk = file(key)] in
            if let data = try? Data(contentsOf: disk), let img = PlatformImage(data: data) { return img }
            // A downloaded album keeps its own copy of the art.
            if case .navidrome(let id) = source, let local = Downloads.artFile(id), let data = try? Data(contentsOf: local), let img = PlatformImage(data: data) {
                return img
            }
            // So do songs fetched ahead (and it goes when they do, so no second copy here).
            if case .navidrome(let id) = source, let local = SongStreams.artFile(id), let img = Self.load(local, size: size) { return img }
            // Any other size we already have beats a placeholder when offline.
            if let other = self.anyCachedSize(source, except: size), await NetworkMonitor.shared.offline { return other }
            let req: URLRequest = await MainActor.run {
                let api = AppSession.shared.api
                switch source {
                case .navidrome(let id): return api.request(api.coverArtURL(id, size: size))
                case .tidepool(let ref): return api.request(api.tidepoolImageURL(ref, size: size))
                case .server(let path): return api.request(api.absolute(path) ?? api.url(path))
                }
            }
            guard let result = try? await API.session.data(for: req),
                  (result.1 as? HTTPURLResponse)?.statusCode == 200,
                  let img = PlatformImage(data: result.0)
            else { return self.anyCachedSize(source, except: size) }
            try? result.0.write(to: disk, options: .atomic)
            return img
        }
        inflight[key] = task
        let img = await task.value
        inflight[key] = nil
        if let img { memory.setObject(img, forKey: key as NSString) }
        return img
    }

    /// A picture from disk, no larger than it's shown.
    nonisolated private static func load(_ file: URL, size: Int) -> PlatformImage? {
        let options = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
                       kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: size] as [CFString: Any]
        guard let src = CGImageSourceCreateWithURL(file as CFURL, nil),
              let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, options as CFDictionary) else { return nil }
        #if canImport(UIKit)
        return UIImage(cgImage: cg)
        #else
        return NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
        #endif
    }

    nonisolated private func anyCachedSize(_ source: Source, except: Int) -> PlatformImage? {
        for s in [900, 300] where s != except {
            let key = "\(source.key)@\(s)"
            let hash = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
            let f = AppPaths.caches.appendingPathComponent("art/\(hash).jpg")
            if let data = try? Data(contentsOf: f), let img = PlatformImage(data: data) { return img }
        }
        return nil
    }

    /// Raw bytes of the large art, for saving next to downloads.
    func data(_ source: Source) async -> Data? {
        guard let img = await image(source, size: 900) else { return nil }
        return img.jpegData(compressionQuality: 0.9)
    }

    /// The art's average vivid color, tamed so it reads well on the dark background.
    func color(_ source: Source) async -> PlatformColor? {
        if let c = colors[source.key] { return c }
        guard let img = await image(source, size: 300), let cg = Self.cgImage(img) else { return nil }
        let ci = CIImage(cgImage: cg)
        guard let filter = CIFilter(name: "CIAreaAverage", parameters: [kCIInputImageKey: ci, kCIInputExtentKey: CIVector(cgRect: ci.extent)]),
              let out = filter.outputImage else { return nil }
        var px = [UInt8](repeating: 0, count: 4)
        ciContext.render(out, toBitmap: &px, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBA8, colorSpace: nil)
        let c = Theme.tame(r: Double(px[0]), g: Double(px[1]), b: Double(px[2]))
        colors[source.key] = c
        return c
    }

    private static func cgImage(_ img: PlatformImage) -> CGImage? {
        #if canImport(UIKit)
        return img.cgImage
        #else
        return img.cgImage(forProposedRect: nil, context: nil, hints: nil)
        #endif
    }

    func clear() {
        memory.removeAllObjects()
        colors.removeAll()
        try? FileManager.default.removeItem(at: disk)
        try? FileManager.default.createDirectory(at: disk, withIntermediateDirectories: true)
    }
}

/// Cover art with a soft placeholder.
struct ArtworkView: View {
    let source: ImagePipeline.Source?
    var size: CGFloat
    var radius: CGFloat = 10
    var shadow = false

    @State private var image: PlatformImage?

    init(coverArt: String?, size: CGFloat, radius: CGFloat = 10, shadow: Bool = false) {
        self.source = coverArt.map { .navidrome($0) }
        self.size = size
        self.radius = radius
        self.shadow = shadow
    }

    init(source: ImagePipeline.Source?, size: CGFloat, radius: CGFloat = 10, shadow: Bool = false) {
        self.source = source
        self.size = size
        self.radius = radius
        self.shadow = shadow
    }

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
                    .transition(.opacity)
            } else {
                LinearGradient(colors: [Theme.surface2, Theme.surface], startPoint: .topLeading, endPoint: .bottomTrailing)
                Image(systemName: "music.note")
                    .font(.system(size: max(12, size * 0.28), weight: .medium))
                    .foregroundStyle(Theme.ink3)
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Theme.line, lineWidth: 0.5))
        .shadow(color: shadow ? .black.opacity(0.35) : .clear, radius: shadow ? 18 : 0, y: shadow ? 10 : 0)
        .task(id: source) {
            guard let source else { image = nil; return }
            let img = await ImagePipeline.shared.image(source, size: ImagePipeline.bucket(size))
            withAnimation(.easeOut(duration: 0.2)) { image = img }
        }
    }
}

/// Fills its space instead of a fixed size (used for grids).
struct FlexibleArtwork: View {
    let source: ImagePipeline.Source?
    var radius: CGFloat = 12
    var body: some View {
        GeometryReader { geo in
            ArtworkView(source: source, size: geo.size.width, radius: radius)
        }
        .aspectRatio(1, contentMode: .fit)
    }
}
