import Foundation
#if canImport(Glibc)
import Glibc
private let streamSocket = Int32(SOCK_STREAM.rawValue)
#else
import Darwin
private let streamSocket = SOCK_STREAM
#endif

/// A tiny music server on a connection that can be slow, drop, or go dead, like a phone in a car.
final class BadServer: @unchecked Sendable {
    struct Hit { var id: String; var from: Int64?; var ahead: Bool }

    private let lock = NSLock()
    private var fd: Int32 = -1
    private var open: Set<Int32> = []
    private var _hits: [Hit] = []
    private var _sent = 0
    private var _dead = false
    private var _rate = 50_000_000
    private var _songs: [String: [UInt8]] = [:]
    private var _converting: Set<String> = []
    private var _refuse: [String: Int] = [:]
    private var _covers: [String: [UInt8]] = [:]
    private(set) var port: UInt16 = 0

    private func locked<T>(_ f: () -> T) -> T { lock.lock(); defer { lock.unlock() }; return f() }
    var hits: [Hit] { locked { _hits } }
    var sent: Int { locked { _sent } }
    /// No signal: connections stay open but nothing moves, like a phone in a tunnel.
    var dead: Bool { get { locked { _dead } } set { locked { _dead = newValue } } }
    var bytesPerSecond: Int { get { locked { _rate } } set { locked { _rate = newValue } } }
    var songs: [String: [UInt8]] { get { locked { _songs } } set { locked { _songs = newValue } } }
    /// Ids that are being converted: no size, no ranges.
    var converting: Set<String> { get { locked { _converting } } set { locked { _converting = newValue } } }
    var refuse: [String: Int] { get { locked { _refuse } } set { locked { _refuse = newValue } } }
    var covers: [String: [UInt8]] { get { locked { _covers } } set { locked { _covers = newValue } } }
    var url: URL { URL(string: "http://127.0.0.1:\(port)")! }

    init() {
        signal(SIGPIPE, SIG_IGN)
        fd = socket(AF_INET, streamSocket, 0)
        var a = sockaddr_in()
        a.sin_family = sa_family_t(AF_INET)
        a.sin_addr.s_addr = UInt32(0x7F00_0001).bigEndian
        a.sin_port = 0
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        withUnsafeMutablePointer(to: &a) { p in
            p.withMemoryRebound(to: sockaddr.self, capacity: 1) { s in
                _ = bind(fd, s, len)
                _ = listen(fd, 64)
                _ = getsockname(fd, s, &len)
            }
        }
        port = UInt16(bigEndian: a.sin_port)
        let l = fd
        Thread.detachNewThread { [weak self] in
            while true {
                let c = accept(l, nil, nil)
                if c < 0 { return }
                guard let self else { close(c); return }
                self.locked { _ = self.open.insert(c) }
                Thread.detachNewThread { [weak self] in
                    self?.serve(c)
                    if self?.locked({ self?.open.remove(c) }) != nil { close(c) }
                }
            }
        }
    }

    func stop() {
        shutdown(fd, Int32(SHUT_RDWR))
        close(fd)
        dropAll()
    }

    /// The signal comes back; connections from before never recover.
    func dropAll() { for c in locked({ Array(open) }) { shutdown(c, Int32(SHUT_RDWR)) } }

    private func write(_ c: Int32, _ bytes: ArraySlice<UInt8>) -> Bool {
        var at = bytes.startIndex
        while at < bytes.endIndex {
            let n = bytes[at...].withUnsafeBytes { send(c, $0.baseAddress, $0.count, 0) }
            if n <= 0 { return false }
            at += n
        }
        return true
    }

    private func serve(_ c: Int32) {
        let bornDead = dead
        var buffer: [UInt8] = []
        while true {
            // One request at a time, headers only.
            var head: String?
            while head == nil {
                if let r = buffer.firstRange(of: [13, 10, 13, 10]) {
                    head = String(decoding: buffer[..<r.lowerBound], as: UTF8.self)
                    buffer.removeSubrange(..<r.upperBound)
                    break
                }
                var chunk = [UInt8](repeating: 0, count: 4096)
                let n = recv(c, &chunk, chunk.count, 0)
                if n <= 0 { return }
                buffer += chunk[..<n]
            }
            if bornDead || dead {
                // Until the other end gives up.
                var b: UInt8 = 0
                _ = recv(c, &b, 1, 0)
                return
            }
            let lines = head!.components(separatedBy: "\r\n")
            let id = String(lines[0].split(separator: " ")[1].dropFirst())
            var headers: [String: String] = [:]
            for l in lines.dropFirst() {
                let p = l.split(separator: ":", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
                if p.count == 2 { headers[p[0].lowercased()] = p[1] }
            }
            let from = headers["range"].flatMap { Int64($0.dropFirst(6).prefix { $0 != "-" }) }
            locked { _hits.append(Hit(id: id, from: from, ahead: headers["x-tidepool-purpose"] == "download")) }
            if id.hasPrefix("art/") {
                let art = covers[String(id.dropFirst(4))]
                let status = art == nil ? "404 Nope" : "200 OK"
                if !write(c, Array("HTTP/1.1 \(status)\r\nContent-Type: image/jpeg\r\nContent-Length: \(art?.count ?? 0)\r\n\r\n".utf8)[...]) { return }
                if let art, !write(c, art[...]) { return }
                continue
            }
            if let code = refuse[id] {
                if !write(c, Array("HTTP/1.1 \(code) Nope\r\nContent-Length: 0\r\nRetry-After: 1\r\n\r\n".utf8)[...]) { return }
                continue
            }
            let body = songs[id] ?? []
            let whole = converting.contains(id)
            var at = whole ? 0 : Int(from ?? 0)
            let answer: String
            if whole { answer = "HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nAccept-Ranges: none\r\nTransfer-Encoding: chunked\r\n\r\n" }
            else if from != nil { answer = "HTTP/1.1 206 Partial\r\nContent-Type: audio/mpeg\r\nContent-Range: bytes \(at)-\(body.count - 1)/\(body.count)\r\nContent-Length: \(body.count - at)\r\n\r\n" }
            else { answer = "HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nContent-Length: \(body.count)\r\n\r\n" }
            if !write(c, Array(answer.utf8)[...]) { return }
            while at < body.count {
                while dead {
                    usleep(20_000)
                    if !locked({ open.contains(c) }) { return }
                }
                let n = min(16_384, body.count - at)
                if whole, !write(c, Array("\(String(n, radix: 16))\r\n".utf8)[...]) { return }
                if !write(c, body[at..<(at + n)]) { return }
                if whole, !write(c, [13, 10]) { return }
                at += n
                locked { _sent += n }
                usleep(UInt32(max(0, n * 1_000_000 / bytesPerSecond)))
            }
            if whole, !write(c, Array("0\r\n\r\n".utf8)[...]) { return }
        }
    }
}

private extension Array where Element == UInt8 {
    func firstRange(of p: [UInt8]) -> Range<Int>? {
        guard count >= p.count else { return nil }
        for i in 0...(count - p.count) where self[i..<(i + p.count)].elementsEqual(p) { return i..<(i + p.count) }
        return nil
    }
}
