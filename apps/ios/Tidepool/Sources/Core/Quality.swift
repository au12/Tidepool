import Foundation

/// One list of choices for streaming (Wi-Fi and cellular) and for downloads.
enum AudioQuality: String, CaseIterable, Codable, Identifiable, Sendable {
    case original
    case flac
    case mp3_320, mp3_256, mp3_192, mp3_128
    case aac_256, aac_192, aac_128

    var id: String { rawValue }

    var label: String {
        switch self {
        case .original: return "Original"
        case .flac: return "FLAC"
        case .mp3_320: return "MP3 320 kbps"
        case .mp3_256: return "MP3 256 kbps"
        case .mp3_192: return "MP3 192 kbps"
        case .mp3_128: return "MP3 128 kbps"
        case .aac_256: return "AAC 256 kbps"
        case .aac_192: return "AAC 192 kbps"
        case .aac_128: return "AAC 128 kbps"
        }
    }

    var detail: String {
        switch self {
        case .original: return "Exactly as stored. Best quality."
        case .flac: return "Lossless. Converts other formats to FLAC."
        case .mp3_320, .aac_256: return "Near CD quality, much smaller."
        case .mp3_256, .aac_192, .mp3_192: return "Great everyday quality."
        case .mp3_128, .aac_128: return "Saves the most data and space."
        }
    }

    /// Roughly how much a minute costs, for the settings screen.
    var megabytesPerMinute: Double? {
        switch self {
        case .original, .flac: return nil
        case .mp3_320: return 2.4
        case .mp3_256, .aac_256: return 1.9
        case .mp3_192, .aac_192: return 1.4
        case .mp3_128, .aac_128: return 0.96
        }
    }

    var format: String {
        switch self {
        case .original: return "raw"
        case .flac: return "flac"
        case .mp3_320, .mp3_256, .mp3_192, .mp3_128: return "mp3"
        case .aac_256, .aac_192, .aac_128: return "aac"
        }
    }

    var bitRate: Int? {
        switch self {
        case .original, .flac: return nil
        case .mp3_320: return 320
        case .mp3_256, .aac_256: return 256
        case .mp3_192, .aac_192: return 192
        case .mp3_128, .aac_128: return 128
        }
    }

    /// True when the server has to convert this song (otherwise it sends the file as is).
    func transcodes(_ song: Song) -> Bool {
        let suffix = (song.suffix ?? "").lowercased()
        switch self {
        case .original: return false
        case .flac: return suffix != "flac"
        default:
            if suffix == format, let br = song.bitRate, let max = bitRate, br <= max { return false }
            return true
        }
    }

    func streamParams(for song: Song) -> [String: String] {
        var p = ["id": song.id]
        if !transcodes(song) {
            p["format"] = "raw"
            return p
        }
        p["format"] = format
        if let br = bitRate { p["maxBitRate"] = String(br) }
        p["estimateContentLength"] = "true"
        return p
    }

    func fileExtension(for song: Song) -> String {
        if !transcodes(song) { return (song.suffix ?? "flac").lowercased() }
        switch format {
        case "aac": return "aac"
        default: return format
        }
    }

    func mimeType(for song: Song) -> String? {
        if !transcodes(song) { return song.contentType }
        switch format {
        case "mp3": return "audio/mpeg"
        case "aac": return "audio/aac"
        case "flac": return "audio/flac"
        default: return nil
        }
    }
}

enum ReplayGainMode: String, CaseIterable, Codable, Identifiable {
    case off, track, album
    var id: String { rawValue }
    var label: String {
        switch self {
        case .off: return "Off"
        case .track: return "Track"
        case .album: return "Album"
        }
    }
}
