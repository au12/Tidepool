import AVFoundation

enum AudioSession {
    static func configure() {
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playback, mode: .default, policy: .longFormAudio)
        NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: s, queue: .main) { note in
            guard let info = note.userInfo,
                  let raw = info[AVAudioSessionInterruptionTypeKey] as? UInt,
                  let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
            let opts = (info[AVAudioSessionInterruptionOptionKey] as? UInt).map(AVAudioSession.InterruptionOptions.init(rawValue:)) ?? []
            if type == .ended, opts.contains(.shouldResume) {
                MainActor.assumeIsolated { Player.shared.resume() }
            }
        }
    }

    static func activate() {
        try? AVAudioSession.sharedInstance().setActive(true)
    }
}
