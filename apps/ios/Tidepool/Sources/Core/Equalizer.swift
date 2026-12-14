import AVFoundation
import Foundation
import MediaToolbox
import Observation
import os

/// What the audio thread needs, swapped in whole whenever a setting changes.
struct EQSnapshot: Sendable {
    var version = 0
    var enabled = false
    var preamp: Double = 0
    var filters: [EqFilter] = []
}

/// Parametric equalizer, applied to every song through an audio tap on its AVPlayerItem, so it
/// works with gapless playback, streams and downloads alike. Profiles come from AutoEq (measured
/// headphone corrections, fetched through Tidepool) or from the ten-band sliders.
@Observable @MainActor
final class Equalizer {
    static let shared = Equalizer()

    /// The bands of the "Custom" sliders, in Hz.
    static let bands: [Double] = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]

    var enabled: Bool { didSet { save(); Player.shared.applyEqualizer() } }
    /// "Custom" or the headphone name of an AutoEq profile.
    private(set) var profileName: String
    private(set) var preamp: Double
    private(set) var filters: [EqFilter]
    /// The ten slider gains (dB), kept even while an AutoEq profile is in use.
    private(set) var custom: [Double]

    nonisolated static let box = OSAllocatedUnfairLock(initialState: EQSnapshot())
    @ObservationIgnored private var version = 0
    private let d = UserDefaults.standard

    private init() {
        enabled = d.bool(forKey: "eq.enabled")
        profileName = d.string(forKey: "eq.profile") ?? "Custom"
        preamp = d.double(forKey: "eq.preamp")
        custom = (d.array(forKey: "eq.custom") as? [Double]).flatMap { $0.count == Equalizer.bands.count ? $0 : nil } ?? Array(repeating: 0, count: Equalizer.bands.count)
        if let data = d.data(forKey: "eq.filters"), let f = try? JSONDecoder().decode([EqFilter].self, from: data) {
            filters = f
        } else {
            filters = []
        }
        if filters.isEmpty && profileName == "Custom" { filters = Equalizer.customFilters(custom) }
        publish()
    }

    var isCustom: Bool { profileName == "Custom" }

    static func customFilters(_ gains: [Double]) -> [EqFilter] {
        zip(bands, gains).map { EqFilter(type: "peak", freq: $0, gain: $1, q: 1.41) }
    }

    func setCustom(band: Int, gain: Double) {
        guard custom.indices.contains(band) else { return }
        custom[band] = gain
        profileName = "Custom"
        filters = Equalizer.customFilters(custom)
        // Leave headroom so boosts don't clip.
        preamp = -max(0, custom.max() ?? 0)
        save()
    }

    func resetCustom() {
        custom = Array(repeating: 0, count: Equalizer.bands.count)
        profileName = "Custom"
        filters = Equalizer.customFilters(custom)
        preamp = 0
        save()
    }

    func apply(_ profile: EqProfile) {
        profileName = profile.name
        preamp = profile.preamp
        filters = profile.filters
        if !enabled { enabled = true } else { save() }
    }

    func useCustom() {
        profileName = "Custom"
        filters = Equalizer.customFilters(custom)
        preamp = -max(0, custom.max() ?? 0)
        save()
    }

    private func save() {
        d.set(enabled, forKey: "eq.enabled")
        d.set(profileName, forKey: "eq.profile")
        d.set(preamp, forKey: "eq.preamp")
        d.set(custom, forKey: "eq.custom")
        d.set(try? JSONEncoder().encode(filters), forKey: "eq.filters")
        publish()
    }

    private func publish() {
        version += 1
        let snap = EQSnapshot(version: version, enabled: enabled, preamp: preamp, filters: filters)
        Equalizer.box.withLock { $0 = snap }
    }

    // MARK: AutoEq through Tidepool

    func search(_ q: String) async throws -> [EqSearchResult] {
        try await AppSession.shared.api.send([EqSearchResult].self, "/api/eq/autoeq", query: ["q": q])
    }

    func profile(_ r: EqSearchResult) async throws -> EqProfile {
        try await AppSession.shared.api.send(EqProfile.self, "/api/eq/autoeq/profile", query: ["path": r.path])
    }

    // MARK: Attaching to songs

    /// Puts the equalizer's tap on a song. Taps stay on and pass audio through untouched while
    /// the equalizer is off, so turning it on mid-song works without a restart.
    func attach(to item: AVPlayerItem) {
        guard enabled || item.audioMix != nil else { return }
        guard item.audioMix == nil else { return }
        let asset = item.asset
        Task { @MainActor in
            guard let track = try? await asset.loadTracks(withMediaType: .audio).first,
                  let tap = EQTap.make() else { return }
            let params = AVMutableAudioMixInputParameters(track: track)
            params.audioTapProcessor = tap
            let mix = AVMutableAudioMix()
            mix.inputParameters = [params]
            item.audioMix = mix
        }
    }
}

// MARK: - The audio tap

/// One biquad section (RBJ cookbook), transposed direct form II.
private struct Biquad {
    var b0 = 1.0, b1 = 0.0, b2 = 0.0, a1 = 0.0, a2 = 0.0

    init(_ f: EqFilter, sampleRate: Double) {
        let fs = max(8000, sampleRate)
        let freq = min(max(10, f.freq), fs * 0.45)
        let A = pow(10, f.gain / 40)
        let w0 = 2 * Double.pi * freq / fs
        let cw = cos(w0), sw = sin(w0)
        let alpha = sw / (2 * max(0.05, f.q))
        var a0 = 1.0
        switch f.type {
        case "lowshelf":
            let s = 2 * sqrt(A) * alpha
            b0 = A * ((A + 1) - (A - 1) * cw + s)
            b1 = 2 * A * ((A - 1) - (A + 1) * cw)
            b2 = A * ((A + 1) - (A - 1) * cw - s)
            a0 = (A + 1) + (A - 1) * cw + s
            a1 = -2 * ((A - 1) + (A + 1) * cw)
            a2 = (A + 1) + (A - 1) * cw - s
        case "highshelf":
            let s = 2 * sqrt(A) * alpha
            b0 = A * ((A + 1) + (A - 1) * cw + s)
            b1 = -2 * A * ((A - 1) + (A + 1) * cw)
            b2 = A * ((A + 1) + (A - 1) * cw - s)
            a0 = (A + 1) - (A - 1) * cw + s
            a1 = 2 * ((A - 1) - (A + 1) * cw)
            a2 = (A + 1) - (A - 1) * cw - s
        default:
            b0 = 1 + alpha * A
            b1 = -2 * cw
            b2 = 1 - alpha * A
            a0 = 1 + alpha / A
            a1 = -2 * cw
            a2 = 1 - alpha / A
        }
        b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0
    }
}

/// Per-song state for the tap: filter coefficients and memory for each channel.
final class EQTap {
    private var sampleRate = 44100.0
    private var channels = 2
    private var interleaved = false
    private var isFloat = true
    private var version = -1
    private var enabled = false
    private var gain: Float = 1
    private var sections: [Biquad] = []
    /// [channel * sections.count + section] = (z1, z2)
    private var memory: [(Double, Double)] = []

    static func make() -> MTAudioProcessingTap? {
        let ctx = EQTap()
        var callbacks = MTAudioProcessingTapCallbacks(
            version: kMTAudioProcessingTapCallbacksVersion_0,
            clientInfo: UnsafeMutableRawPointer(Unmanaged.passRetained(ctx).toOpaque()),
            init: eqTapInit,
            finalize: eqTapFinalize,
            prepare: eqTapPrepare,
            unprepare: nil,
            process: eqTapProcess
        )
        var tap: MTAudioProcessingTap?
        let status = MTAudioProcessingTapCreate(kCFAllocatorDefault, &callbacks, kMTAudioProcessingTapCreationFlag_PostEffects, &tap)
        if status != noErr {
            Unmanaged.passUnretained(ctx).release()
            return nil
        }
        return tap
    }

    fileprivate func prepare(_ format: AudioStreamBasicDescription) {
        sampleRate = format.mSampleRate
        channels = max(1, Int(format.mChannelsPerFrame))
        interleaved = format.mFormatFlags & kAudioFormatFlagIsNonInterleaved == 0 && channels > 1
        isFloat = format.mFormatFlags & kAudioFormatFlagIsFloat != 0 && format.mBitsPerChannel == 32
        version = -1
    }

    private func update(_ snap: EQSnapshot) {
        version = snap.version
        enabled = snap.enabled && (!snap.filters.isEmpty || snap.preamp != 0)
        gain = Float(pow(10, snap.preamp / 20))
        let next = snap.filters.filter { $0.gain != 0 }.map { Biquad($0, sampleRate: sampleRate) }
        if next.count != sections.count { memory = Array(repeating: (0, 0), count: next.count * channels) }
        sections = next
    }

    fileprivate func process(_ list: UnsafeMutableAudioBufferListPointer, frames: Int) {
        let snap = Equalizer.box.withLock { $0 }
        if snap.version != version { update(snap) }
        guard enabled, isFloat, frames > 0 else { return }
        let n = sections.count
        if memory.count != n * channels { memory = Array(repeating: (0, 0), count: n * channels) }
        if interleaved {
            guard let buf = list.first, let raw = buf.mData else { return }
            let samples = raw.assumingMemoryBound(to: Float.self)
            let ch = max(1, Int(buf.mNumberChannels))
            for c in 0..<min(ch, channels) {
                run(samples + c, stride: ch, frames: frames, channel: c)
            }
        } else {
            for (c, buf) in list.enumerated() where c < channels {
                guard let raw = buf.mData else { continue }
                run(raw.assumingMemoryBound(to: Float.self), stride: 1, frames: frames, channel: c)
            }
        }
    }

    private func run(_ p: UnsafeMutablePointer<Float>, stride: Int, frames: Int, channel: Int) {
        let n = sections.count
        let base = channel * n
        for i in 0..<frames {
            var x = Double(p[i * stride] * gain)
            for s in 0..<n {
                let q = sections[s]
                var m = memory[base + s]
                let y = q.b0 * x + m.0
                m.0 = q.b1 * x - q.a1 * y + m.1
                m.1 = q.b2 * x - q.a2 * y
                memory[base + s] = m
                x = y
            }
            p[i * stride] = Float(max(-1.5, min(1.5, x)))
        }
    }
}

private let eqTapInit: MTAudioProcessingTapInitCallback = { _, clientInfo, storageOut in
    storageOut.pointee = clientInfo
}

private let eqTapFinalize: MTAudioProcessingTapFinalizeCallback = { tap in
    Unmanaged<EQTap>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).release()
}

private let eqTapPrepare: MTAudioProcessingTapPrepareCallback = { tap, _, format in
    Unmanaged<EQTap>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue().prepare(format.pointee)
}

private let eqTapProcess: MTAudioProcessingTapProcessCallback = { tap, frames, _, bufferList, framesOut, flagsOut in
    let status = MTAudioProcessingTapGetSourceAudio(tap, frames, bufferList, flagsOut, nil, framesOut)
    guard status == noErr else { return }
    let ctx = Unmanaged<EQTap>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue()
    ctx.process(UnsafeMutableAudioBufferListPointer(bufferList), frames: Int(framesOut.pointee))
}
