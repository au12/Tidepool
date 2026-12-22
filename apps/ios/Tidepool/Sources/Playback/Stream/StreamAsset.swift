import AVFoundation
import UniformTypeIdentifiers

/// Feeds one AVURLAsset from the stream cache. AVPlayer asks for stretches of the file; bytes
/// that are here go out at once and the rest follows as it arrives, however long that takes.
final class StreamLoader: NSObject, AVAssetResourceLoaderDelegate, @unchecked Sendable {
    let source: StreamSource
    private let cache: StreamCache
    /// Only touched on the cache's queue.
    private var reads: [ObjectIdentifier: StreamCache.Read] = [:]
    private var closed = false

    static let scheme = "tidepool-stream"

    init(source: StreamSource, cache: StreamCache) {
        self.source = source
        self.cache = cache
    }

    /// The asset only keeps a weak hold on its loader, so whoever plays it keeps the loader.
    func makeAsset() -> AVURLAsset {
        var c = URLComponents()
        c.scheme = StreamLoader.scheme
        c.host = "song"
        c.path = "/\(source.key).\(source.ext)"
        let asset = AVURLAsset(url: c.url!)
        asset.resourceLoader.setDelegate(self, queue: cache.queue)
        return asset
    }

    /// The song was skipped or removed: stop asking for its bytes.
    func close() {
        cache.queue.async { [self] in
            closed = true
            reads.values.forEach(cache.close)
            reads = [:]
        }
    }

    /// The size told to AVPlayer for a song that is still being converted. A little too much on
    /// purpose: AVPlayer never asks past it, and the end of the song must not be cut.
    static func estimate(_ s: StreamSource) -> Int64 { s.estimatedBytes + 2 * s.bytesPerSecond }

    func resourceLoader(_ loader: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
        guard !closed else { return false }
        if let info = request.contentInformationRequest {
            cache.whenKnown(source) { [source] total in
                info.contentType = UTType(filenameExtension: source.ext)?.identifier ?? UTType.audio.identifier
                info.contentLength = total ?? StreamLoader.estimate(source)
                info.isByteRangeAccessSupported = true
            }
        }
        guard let data = request.dataRequest else { return true }
        let id = ObjectIdentifier(request)
        let end = data.requestsAllDataToEndOfResource ? nil : data.requestedOffset + Int64(data.requestedLength)
        reads[id] = cache.open(source, from: data.currentOffset, to: end) { bytes in
            data.respond(with: bytes)
        } finish: { [weak self] error in
            self?.reads[id] = nil
            if let error { request.finishLoading(with: error) } else { request.finishLoading() }
        }
        return true
    }

    func resourceLoader(_ loader: AVAssetResourceLoader, didCancel request: AVAssetResourceLoadingRequest) {
        if let r = reads.removeValue(forKey: ObjectIdentifier(request)) { cache.close(r) }
    }
}
