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
    /// The size AVPlayer was told.
    private var told: Int64 = 0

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

    /// The size told to AVPlayer for a song that is still being converted. Too much on purpose:
    /// AVPlayer never asks past it, and the end of the song must not be cut. What's too much is
    /// filled with zeros (`pad`), and AVPlayer then ends the song where its sound ends.
    static func estimate(_ s: StreamSource) -> Int64 {
        // How far FLAC squeezes a song varies a lot; MP3 and AAC keep close to their bit rate.
        s.estimatedBytes * (s.ext == "flac" ? 150 : 104) / 100 + 2 * s.bytesPerSecond
    }

    /// Without these AVPlayer keeps asking for the rest and never finishes the song.
    private func pad(_ data: AVAssetResourceLoadingDataRequest) {
        let end = data.requestsAllDataToEndOfResource ? told : min(told, data.requestedOffset + Int64(data.requestedLength))
        let zeros = Data(count: 256 * 1024)
        while data.currentOffset < end {
            data.respond(with: zeros.prefix(Int(min(Int64(zeros.count), end - data.currentOffset))))
        }
    }

    func resourceLoader(_ loader: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
        guard !closed else { return false }
        if let info = request.contentInformationRequest {
            cache.whenKnown(source) { [weak self, source] total in
                let size = total ?? StreamLoader.estimate(source)
                self?.told = size
                info.contentType = UTType(filenameExtension: source.ext)?.identifier ?? UTType.audio.identifier
                info.contentLength = size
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
            if let error { request.finishLoading(with: error); return }
            self?.pad(data)
            request.finishLoading()
        }
        return true
    }

    func resourceLoader(_ loader: AVAssetResourceLoader, didCancel request: AVAssetResourceLoadingRequest) {
        if let r = reads.removeValue(forKey: ObjectIdentifier(request)) { cache.close(r) }
    }
}
