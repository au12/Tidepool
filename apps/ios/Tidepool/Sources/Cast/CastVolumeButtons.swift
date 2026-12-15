import AVFoundation
import MediaPlayer
import UIKit

/// While the music plays on a speaker, the iPhone's volume buttons, Control Center's slider and
/// the lock screen set the speaker's volume, and the phone's own volume comes back afterwards.
///
/// iOS has no API for "these buttons control another device", so this does what cast-capable
/// apps do: it keeps a silent audio stream running (which also keeps Tidepool awake with the
/// screen locked, so the lock screen controls stay live), lines the system volume up with the
/// speaker's, and passes every change of the system volume on to the speaker.
@MainActor
final class CastVolumeButtons {
    static let shared = CastVolumeButtons()

    private var observation: NSKeyValueObservation?
    private var savedSystemVolume: Float?
    private var lastSystem: Float = 0
    /// A level Tidepool set itself, so its change notification isn't sent back to the speaker.
    private var expected: Float?
    private var active = false
    private let engine = AVAudioEngine()
    private var silence: AVAudioSourceNode?
    private let volumeView = MPVolumeView(frame: CGRect(x: -2000, y: -2000, width: 1, height: 1))
    private var notes: [NSObjectProtocol] = []

    private init() {}

    func start() {
        Player.shared.onRemoteVolume = { [weak self] level in self?.remoteVolume(level) }
    }

    private func remoteVolume(_ level: Double?) {
        switch (level, active) {
        case let (level?, false): begin(at: level)
        case let (level?, true): follow(level)
        case (nil, true): finish()
        case (nil, false): break
        }
    }

    private func begin(at level: Double) {
        active = true
        let session = AVAudioSession.sharedInstance()
        try? session.setActive(true)
        startSilence()
        savedSystemVolume = session.outputVolume
        lastSystem = session.outputVolume
        observation = session.observe(\.outputVolume, options: [.new]) { [weak self] s, _ in
            let v = s.outputVolume
            Task { @MainActor in self?.systemVolumeChanged(v) }
        }
        notes = [
            NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] note in
                let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                guard raw == AVAudioSession.InterruptionType.ended.rawValue else { return }
                MainActor.assumeIsolated { self?.restartSilence() }
            },
            NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.restartSilence() }
            },
        ]
        setSystemVolume(Float(level))
    }

    /// The speaker's volume changed (here or on the speaker itself): line the buttons up with it.
    private func follow(_ level: Double) {
        guard UIApplication.shared.applicationState == .active else { return }
        let now = AVAudioSession.sharedInstance().outputVolume
        if abs(Double(now) - level) >= 0.04 { setSystemVolume(Float(level)) }
    }

    private func systemVolumeChanged(_ v: Float) {
        guard active else { return }
        defer { lastSystem = v }
        if let e = expected, abs(e - v) < 0.02 {
            expected = nil
            return
        }
        // Move the speaker by as much as the buttons moved the phone. When the two are lined up
        // (the usual case) that is the same as "the speaker's volume is the phone's volume".
        let speaker = Player.shared.remoteVolume ?? Double(lastSystem)
        let next = min(1, max(0, speaker + Double(v - lastSystem)))
        Player.shared.setRemoteVolume(abs(Double(v) - speaker) < 0.07 ? Double(v) : next)
    }

    private func finish() {
        active = false
        observation = nil
        notes.forEach(NotificationCenter.default.removeObserver)
        notes = []
        stopSilence()
        if let saved = savedSystemVolume { setSystemVolume(saved) }
        savedSystemVolume = nil
        expected = nil
    }

    /// The system volume can only be set through MPVolumeView's slider.
    private func setSystemVolume(_ v: Float) {
        guard let slider = volumeView.subviews.lazy.compactMap({ $0 as? UISlider }).first else { return }
        expected = v
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
            slider.value = v
        }
    }

    // MARK: Silence, so iOS keeps sending volume changes (and keeps Tidepool running) while casting

    private func startSilence() {
        guard silence == nil else { return }
        let format = AVAudioFormat(standardFormatWithSampleRate: 44_100, channels: 2)
        let node = AVAudioSourceNode { _, _, _, audioBufferList -> OSStatus in
            for buffer in UnsafeMutableAudioBufferListPointer(audioBufferList) {
                if let data = buffer.mData { memset(data, 0, Int(buffer.mDataByteSize)) }
            }
            return noErr
        }
        engine.attach(node)
        engine.connect(node, to: engine.mainMixerNode, format: format)
        silence = node
        try? engine.start()
    }

    private func restartSilence() {
        guard active, silence != nil, !engine.isRunning else { return }
        try? AVAudioSession.sharedInstance().setActive(true)
        try? engine.start()
    }

    private func stopSilence() {
        engine.stop()
        if let node = silence {
            engine.detach(node)
            silence = nil
        }
    }
}
