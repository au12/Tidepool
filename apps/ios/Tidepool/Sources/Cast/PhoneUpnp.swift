import Foundation
#if canImport(Darwin)
import Darwin
#endif

/// A UPnP/DLNA renderer this device found on its own network.
struct PhoneRenderer: Identifiable, Hashable, Sendable {
    var udn: String
    var name: String
    var manufacturer: String
    var model: String
    var location: String
    var avTransport: String
    var renderingControl: String?
    var connectionManager: String?
    var canNext = false
    var sinks: [String] = []

    var id: String { udn.isEmpty ? location : udn }
    var host: String { URL(string: location)?.host ?? "" }

    /// SF Symbol for the Play on lists.
    var symbol: String {
        let s = "\(manufacturer) \(model) \(name)".lowercased()
        if s.range(of: #"avr|receiver|denon|marantz|yamaha|onkyo|pioneer|integra|arcam|cambridge"#, options: .regularExpression) != nil { return "hifireceiver" }
        if s.range(of: #"\btv\b|bravia|webos|tizen"#, options: .regularExpression) != nil { return "tv" }
        return "hifispeaker"
    }
}

struct UpnpFault: LocalizedError {
    var code: Int?
    var message: String
    var errorDescription: String? { message }
}

/// A small XML tree (names without namespace prefixes), enough for UPnP descriptions and SOAP.
final class XNode {
    let name: String
    var text = ""
    var children: [XNode] = []
    init(_ name: String) { self.name = name }
    func child(_ n: String) -> XNode? { children.first { $0.name == n } }
    func kids(_ n: String) -> [XNode] { children.filter { $0.name == n } }
    func childText(_ n: String) -> String { child(n)?.text.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }
    func find(_ n: String) -> XNode? {
        if name == n { return self }
        for c in children { if let f = c.find(n) { return f } }
        return nil
    }
    func leaves(into out: inout [String: String]) {
        if children.isEmpty { out[name] = text.trimmingCharacters(in: .whitespacesAndNewlines) } else { children.forEach { $0.leaves(into: &out) } }
    }

    static func parse(_ data: Data) -> XNode? {
        let p = XMLParser(data: data)
        let d = Builder()
        p.delegate = d
        p.shouldProcessNamespaces = false
        p.shouldResolveExternalEntities = false
        return p.parse() ? d.root : nil
    }

    private final class Builder: NSObject, XMLParserDelegate {
        var root: XNode?
        var stack: [XNode] = []
        func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
            let n = XNode(elementName.split(separator: ":").last.map(String.init) ?? elementName)
            if let top = stack.last { top.children.append(n) } else { root = n }
            stack.append(n)
        }
        func parser(_ parser: XMLParser, foundCharacters string: String) { stack.last?.text += string }
        func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) { _ = stack.popLast() }
    }
}

/// This device's own UPnP control point: SSDP to find renderers and SOAP to drive them, so Play
/// on finds speakers with nothing typed in, on whatever network the phone or Mac is on. Besides the
/// multicast search it asks every address of the local /24 directly, which needs only the Local
/// Network permission (iOS's multicast entitlement is optional this way) and also reaches
/// renderers that ignore multicast.
enum PhoneUpnp {
    static let avt = "urn:schemas-upnp-org:service:AVTransport:1"
    static let rc = "urn:schemas-upnp-org:service:RenderingControl:1"
    static let cm = "urn:schemas-upnp-org:service:ConnectionManager:1"
    private static let rendererType = "urn:schemas-upnp-org:device:MediaRenderer:1"

    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 8
        c.timeoutIntervalForResource = 15
        c.waitsForConnectivity = false
        return URLSession(configuration: c)
    }()

    static func discover(timeout: Double = 3.5) async -> [PhoneRenderer] {
        let locations = await Task.detached(priority: .userInitiated) { search(timeout: timeout) }.value
        return await withTaskGroup(of: PhoneRenderer?.self) { group in
            for loc in locations { group.addTask { try? await describe(loc) } }
            var seen = Set<String>()
            var out: [PhoneRenderer] = []
            for await r in group {
                guard let r, seen.insert(r.id).inserted else { continue }
                out.append(r)
            }
            return out.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        }
    }

    // MARK: SSDP

    private static func mSearch(_ host: String, mx: Int) -> [UInt8] {
        Array("M-SEARCH * HTTP/1.1\r\nHOST: \(host):1900\r\nMAN: \"ssdp:discover\"\r\nMX: \(mx)\r\nST: \(rendererType)\r\nUSER-AGENT: Apple UPnP/1.1 Tidepool\r\n\r\n".utf8)
    }

    /// "192.168.1." for this device's Wi-Fi or Ethernet address, when it's a private one.
    static func localPrefix() -> String? {
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let first = ifaddr else { return nil }
        defer { freeifaddrs(ifaddr) }
        var best: String?
        for p in sequence(first: first, next: { $0.pointee.ifa_next }) {
            let ifa = p.pointee
            guard let sa = ifa.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET) else { continue }
            let name = String(cString: ifa.ifa_name)
            guard name.hasPrefix("en") else { continue }
            let size = Int(NI_MAXHOST)
            var host = [CChar](repeating: 0, count: size)
            guard getnameinfo(sa, socklen_t(sa.pointee.sa_len), &host, socklen_t(size), nil, 0, NI_NUMERICHOST) == 0 else { continue }
            let ip = String(cString: host)
            guard ip.range(of: #"^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)"#, options: .regularExpression) != nil else { continue }
            let prefix = ip.split(separator: ".").prefix(3).joined(separator: ".") + "."
            if name == "en0" { return prefix }
            best = best ?? prefix
        }
        return best
    }

    private static func send(_ fd: Int32, _ bytes: [UInt8], to host: String) {
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = in_port_t(1900).bigEndian
        guard inet_pton(AF_INET, host, &addr.sin_addr) == 1 else { return }
        _ = bytes.withUnsafeBytes { buf in
            withUnsafePointer(to: &addr) { ptr in
                ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sendto(fd, buf.baseAddress, buf.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
            }
        }
    }

    private static func search(timeout: Double) -> [String] {
        let fd = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
        guard fd >= 0 else { return [] }
        defer { close(fd) }
        // Without iOS's multicast entitlement this one is refused; the unicast sweep below still works.
        let multicast = mSearch("239.255.255.250", mx: 2)
        send(fd, multicast, to: "239.255.255.250")
        send(fd, multicast, to: "239.255.255.250")
        if let prefix = localPrefix() {
            for i in 1...254 {
                send(fd, mSearch("\(prefix)\(i)", mx: 1), to: "\(prefix)\(i)")
                if i % 32 == 0 { usleep(10_000) }
            }
        }
        var found: [String] = []
        let deadline = Date().addingTimeInterval(timeout)
        let cap = 4096
        var buf = [UInt8](repeating: 0, count: cap)
        while Date() < deadline {
            var tv = timeval(tv_sec: 0, tv_usec: 250_000)
            setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
            let n = recv(fd, &buf, cap, 0)
            guard n > 0 else { continue }
            let text = String(decoding: buf[0..<n], as: UTF8.self)
            for line in text.split(whereSeparator: \.isNewline) where line.lowercased().hasPrefix("location:") {
                let loc = line.dropFirst("location:".count).trimmingCharacters(in: .whitespaces)
                if loc.hasPrefix("http"), !found.contains(loc) { found.append(loc) }
            }
        }
        return found
    }

    // MARK: Descriptions

    private static func resolve(_ base: String, _ rel: String) -> String {
        URL(string: rel, relativeTo: URL(string: base))?.absoluteString ?? rel
    }

    static func describe(_ location: String) async throws -> PhoneRenderer? {
        guard let url = URL(string: location) else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 3)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        let (data, resp) = try await session.data(for: req)
        guard (resp as? HTTPURLResponse)?.statusCode == 200, data.count < 1_000_000, let root = XNode.parse(data) else { return nil }
        let base = root.childText("URLBase").isEmpty ? location : root.childText("URLBase")
        guard let top = root.child("device") else { return nil }
        var all: [XNode] = []
        func walk(_ d: XNode) { all.append(d); d.child("deviceList")?.kids("device").forEach(walk) }
        walk(top)
        func services(_ d: XNode) -> [XNode] { d.child("serviceList")?.kids("service") ?? [] }
        guard let renderer = all.first(where: { services($0).contains { $0.childText("serviceType").hasPrefix("urn:schemas-upnp-org:service:AVTransport:") } }) else { return nil }
        func svc(_ prefix: String) -> XNode? { services(renderer).first { $0.childText("serviceType").hasPrefix(prefix) } }
        guard let a = svc("urn:schemas-upnp-org:service:AVTransport:") else { return nil }
        var name = renderer.childText("friendlyName").isEmpty ? top.childText("friendlyName") : renderer.childText("friendlyName")
        if name.range(of: #"^(media ?renderer|renderer|dmr)$"#, options: [.regularExpression, .caseInsensitive]) != nil, !top.childText("friendlyName").isEmpty { name = top.childText("friendlyName") }
        var r = PhoneRenderer(
            udn: renderer.childText("UDN").isEmpty ? top.childText("UDN") : renderer.childText("UDN"),
            name: String((name.isEmpty ? "Speaker" : name).prefix(80)),
            manufacturer: renderer.childText("manufacturer").isEmpty ? top.childText("manufacturer") : renderer.childText("manufacturer"),
            model: renderer.childText("modelName").isEmpty ? top.childText("modelName") : renderer.childText("modelName"),
            location: location,
            avTransport: resolve(base, a.childText("controlURL")),
            renderingControl: svc("urn:schemas-upnp-org:service:RenderingControl:").map { resolve(base, $0.childText("controlURL")) },
            connectionManager: svc("urn:schemas-upnp-org:service:ConnectionManager:").map { resolve(base, $0.childText("controlURL")) }
        )
        let scpd = a.childText("SCPDURL")
        if !scpd.isEmpty, let u = URL(string: resolve(base, scpd)), let (d, _) = try? await session.data(from: u) {
            r.canNext = String(decoding: d, as: UTF8.self).contains("SetNextAVTransportURI")
        }
        if let cmURL = r.connectionManager, let out = try? await soap(cmURL, cm, "GetProtocolInfo", []), let sink = out["Sink"], !sink.isEmpty {
            r.sinks = sink.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty }
        }
        return r
    }

    // MARK: SOAP

    private static func esc(_ v: String) -> String {
        v.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
    }

    @discardableResult
    static func soap(_ controlURL: String, _ service: String, _ action: String, _ args: [(String, String)]) async throws -> [String: String] {
        guard let url = URL(string: controlURL) else { throw UpnpFault(message: "Bad speaker address.") }
        let body = "<?xml version=\"1.0\" encoding=\"utf-8\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body>"
            + "<u:\(action) xmlns:u=\"\(service)\">" + args.map { "<\($0.0)>\(esc($0.1))</\($0.0)>" }.joined() + "</u:\(action)></s:Body></s:Envelope>"
        var req = URLRequest(url: url, timeoutInterval: 10)
        req.httpMethod = "POST"
        req.setValue("text/xml; charset=\"utf-8\"", forHTTPHeaderField: "Content-Type")
        req.setValue("\"\(service)#\(action)\"", forHTTPHeaderField: "SOAPACTION")
        req.httpBody = Data(body.utf8)
        let data: Data
        let resp: URLResponse
        do { (data, resp) = try await session.data(for: req) } catch { throw UpnpFault(message: "The speaker didn’t answer.") }
        var out: [String: String] = [:]
        XNode.parse(data)?.leaves(into: &out)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if !(200..<300).contains(code) {
            let desc = out["errorDescription"] ?? ""
            throw UpnpFault(code: out["errorCode"].flatMap { Int($0) }, message: desc.isEmpty ? "\(action) failed (\(code))" : "\(action) failed: \(desc)")
        }
        return out
    }

    @discardableResult
    static func av(_ r: PhoneRenderer, _ action: String, _ args: [(String, String)] = []) async throws -> [String: String] {
        try await soap(r.avTransport, avt, action, [("InstanceID", "0")] + args)
    }

    @discardableResult
    static func rc(_ r: PhoneRenderer, _ action: String, _ args: [(String, String)] = []) async throws -> [String: String] {
        guard let u = r.renderingControl else { throw UpnpFault(message: "No volume control.") }
        return try await soap(u, rc, action, [("InstanceID", "0"), ("Channel", "Master")] + args)
    }

    static func hms(_ sec: Double) -> String {
        let s = Int(max(0, sec))
        return String(format: "%d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60)
    }

    static func parseHms(_ v: String?) -> Double {
        guard let v, !v.isEmpty, !v.uppercased().contains("NOT_IMPLEMENTED") else { return 0 }
        var total = 0.0
        for p in v.split(separator: ":") {
            guard let d = Double(p) else { return 0 }
            total = total * 60 + d
        }
        return total
    }
}
