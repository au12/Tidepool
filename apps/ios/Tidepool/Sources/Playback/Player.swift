import AVFoundation
import MediaPlayer
import Observation
#if canImport(UIKit)
import UIKit
#endif

struct QueueEntry: Identifiable, Codable, Hashable, Sendable {
    var id = UUID()
    var song: Song
}

/// An AVPlayerItem that remembers which queue entry it plays.
final class SongItem: AVPlayerItem {
    let entryID: UUID
    let song: Song
    /// Feeds it from the stream cache (nil for downloads, previews and radio).
    let loader: StreamLoader?

    init(asset: AVAsset, entryID: UUID, song: Song, loader: StreamLoader? = nil) {
        self.entryID = entryID
        self.song = song
        self.loader = loader
        super.init(asset: asset, automaticallyLoadedAssetKeys: ["playable", "duration"])
    }

    deinit { loader?.close() }
}

enum RepeatMode: String, Codable { case off, all, one }

/// A new queue that would replace one the person built by hand; waits for them to confirm.
struct PendingReplace: Identifiable {
    let id = UUID()
    var songs: [Song]
    var index: Int
    var shuffle: Bool
    var context: String?
}

/// Another device that plays the queue: a speaker through Tidepool (UPnP/DLNA) or a Chromecast.
/// The Player keeps the queue and the controls; the remote does the playing and reports back
/// through `Player.remoteUpdate`.
@MainActor protocol RemotePlayback: AnyObject {
    /// "Living Room".
    var name: String { get }
    /// Start (or jump to) `index` of this queue. Called for every new song or new queue.
    func load(queue: [Song], index: Int, position: Double)
    /// Songs were added, removed or moved; keep playing the current one.
    func queueChanged(queue: [Song], index: Int)
    func resume()
    func pause()
    func seek(to seconds: Double)
    /// Stop on the device and let go of it.
    func end()
    /// The device's own volume, 0 to 1, or nil when it has none (or hasn't said yet).
    var deviceVolume: Double? { get }
    func setDeviceVolume(_ level: Double)
}

/// Playback engine. AVQueuePlayer always holds the current song and the next one, so songs
/// flow into each other without a gap, whether they stream or play from downloads.
@Observable @MainActor
final class Player {
    static let shared = Player()

    private(set) var queue: [QueueEntry] = []
    private(set) var currentIndex = 0
    private(set) var isPlaying = false
    private(set) var isBuffering = false
    private(set) var currentTime: Double = 0
    private(set) var duration: Double = 0
    private(set) var shuffle = false
    private(set) var repeatMode: RepeatMode = .off
    /// Where the queue came from ("Album · Tidal Blue"), shown in the player.
    private(set) var contextTitle: String?
    private(set) var sleepAt: Date?
    private(set) var sleepAtEndOfTrack = false
    /// Bumped when a new song starts, so views can play the ripple.
    private(set) var startCount = 0
    /// Set while the queue plays somewhere else (see `RemotePlayback`).
    private(set) var remote: (any RemotePlayback)?
    /// Songs autoplay added after the queue ran out (shown under their own heading).
    private(set) var autoplayIDs: Set<UUID> = []
    /// Waiting for "Replace your queue?" (iPhone only; see `warnsBeforeReplacing`).
    private(set) var pendingReplace: PendingReplace?
    /// The volume people see, 0 to 1: the app's own (the Mac's volume slider), or while the music
    /// plays on a speaker, the speaker's. The iPhone's buttons drive the speaker through `CastVolumeButtons`.
    var volume: Double {
        get { remote != nil ? (remoteVolume ?? localVolume) : localVolume }
        set {
            let v = min(1, max(0, newValue))
            if remote != nil, remoteVolume != nil { setRemoteVolume(v) } else { localVolume = v }
        }
    }
    /// This device's own volume, which comes back when casting ends. The iPhone leaves it at 1.
    private(set) var localVolume: Double = UserDefaults.standard.object(forKey: "player.volume") as? Double ?? 1 {
        didSet {
            UserDefaults.standard.set(localVolume, forKey: "player.volume")
            applyReplayGain()
        }
    }
    /// The volume of the speaker the music plays on, 0 to 1 (nil: it has none, or nothing is casting).
    private(set) var remoteVolume: Double?
    /// Called when casting starts or ends, or the speaker's volume changes by itself (the iPhone's buttons follow it).
    @ObservationIgnored var onRemoteVolume: ((Double?) -> Void)?

    @ObservationIgnored private let player = AVQueuePlayer()
    @ObservationIgnored private var unshuffled: [QueueEntry]?
    @ObservationIgnored private var timeObserver: Any?
    @ObservationIgnored private var observations: [NSKeyValueObservation] = []
    @ObservationIgnored private var itemObservations: [ObjectIdentifier: NSKeyValueObservation] = [:]
    @ObservationIgnored private var pendingStart: Double?
    @ObservationIgnored private var sleepTask: Task<Void, Never>?
    @ObservationIgnored private var isScrubbing = false
    /// True once the person adds, removes or moves songs, so a new album doesn't wipe their work unasked.
    @ObservationIgnored private var queueEdited = false
    @ObservationIgnored private var autoplayedFrom: Set<String> = []
    @ObservationIgnored private var lastBookmark: Double = 0
    /// Called when the song or play/pause changes (the iPhone's widgets listen).
    @ObservationIgnored var onChange: (() -> Void)?

    /// Keep going with similar songs when the queue ends (a Tidepool preference, on by default).
    static var autoplayEnabled: Bool { AppSession.shared.me?.prefs?.autoplay ?? true }

    /// Ask before a new album or playlist replaces a queue the person edited. iPhone only.
    static var warnsBeforeReplacing: Bool {
        get {
            #if os(iOS)
            return UserDefaults.standard.object(forKey: "player.warnReplace") as? Bool ?? true
            #else
            return false
            #endif
        }
        set { UserDefaults.standard.set(newValue, forKey: "player.warnReplace") }
    }

    var current: Song? { queue.indices.contains(currentIndex) ? queue[currentIndex].song : nil }
    var currentEntry: QueueEntry? { queue.indices.contains(currentIndex) ? queue[currentIndex] : nil }
    var upNext: ArraySlice<QueueEntry> { queue.indices.contains(currentIndex + 1) ? queue[(currentIndex + 1)...] : [] }
    var hasQueue: Bool { !queue.isEmpty }
    /// The AVPlayer itself, for the Mac's AirPlay picker.
    var avPlayer: AVPlayer { player }

    private init() {
        player.automaticallyWaitsToMinimizeStalling = true
        player.actionAtItemEnd = .advance
        observations.append(player.observe(\.currentItem, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in self?.currentItemChanged() }
        })
        observations.append(player.observe(\.timeControlStatus, options: [.new]) { [weak self] p, _ in
            let status = p.timeControlStatus
            Task { @MainActor in
                guard let self, self.remote == nil else { return }
                self.isBuffering = status == .waitingToPlayAtSpecifiedRate
                self.holdBackground(self.isBuffering)
                let playing = status != .paused
                if playing != self.isPlaying { self.isPlaying = playing; self.onChange?() }
                NowPlaying.shared.update()
            }
        })
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main) { [weak self] t in
            MainActor.assumeIsolated { self?.tick(t.seconds) }
        }
        NotificationCenter.default.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: nil, queue: .main) { [weak self] note in
            let item = note.object as? SongItem
            MainActor.assumeIsolated { if let item { self?.itemFailed(item) } }
        }
        NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: nil, queue: .main) { [weak self] note in
            let item = note.object as? SongItem
            MainActor.assumeIsolated { if let item { self?.itemFinished(item) } }
        }
        restore()
        Task { [weak self] in
            while true {
                try? await Task.sleep(for: .seconds(1))
                self?.watchStream()
            }
        }
    }

    // MARK: Starting playback

    func play(_ songs: [Song], startAt index: Int = 0, shuffle: Bool = false, context: String? = nil, position: Double? = nil, force: Bool = false) {
        guard !songs.isEmpty else { return }
        if !force, queueEdited, upNext.count >= 3, Player.warnsBeforeReplacing {
            pendingReplace = PendingReplace(songs: songs, index: index, shuffle: shuffle, context: context)
            return
        }
        pendingReplace = nil
        queueEdited = false
        autoplayIDs = []
        autoplayedFrom = []
        var entries = songs.map { QueueEntry(song: $0) }
        var start = min(max(index, 0), entries.count - 1)
        unshuffled = nil
        if shuffle {
            unshuffled = entries
            if index > 0 {
                // A specific song was tapped: it plays first, the rest is shuffled.
                let first = entries.remove(at: start)
                entries.shuffle()
                entries.insert(first, at: 0)
            } else {
                entries.shuffle()
            }
            start = 0
        }
        self.shuffle = shuffle
        queue = entries
        contextTitle = context
        load(index: start, autoplay: true, startTime: position)
    }

    /// The answer to "Replace your queue?".
    func resolvePendingReplace(_ choice: ReplaceChoice) {
        guard let p = pendingReplace else { return }
        pendingReplace = nil
        switch choice {
        case .replace: play(p.songs, startAt: p.index, shuffle: p.shuffle, context: p.context, force: true)
        case .addToQueue: append(p.shuffle ? p.songs.shuffled() : p.songs, announce: true)
        case .cancel: break
        }
    }

    enum ReplaceChoice { case replace, addToQueue, cancel }

    /// Play songs like these (a song, album or artist id), for "Mix" buttons.
    func playMix(seed id: String, title: String, first: Song? = nil) {
        Task {
            do {
                var songs = try await Library.similarSongs(id, count: 60)
                if let first { songs.removeAll { $0.id == first.id }; songs.insert(first, at: 0) }
                if songs.isEmpty { Toast.show("Couldn't find similar songs yet."); return }
                play(songs, context: "Mix · \(title)")
            } catch {
                Toast.show(error.localizedDescription)
            }
        }
    }

    func play(_ song: Song, context: String? = nil) {
        play([song], context: context)
    }

    /// Play a song and keep going with similar music.
    func startRadio(from song: Song) {
        play([song], context: "Mix · \(song.title)", force: true)
        Task {
            guard let more = try? await Library.similarSongs(song.id), !more.isEmpty else { return }
            append(more.filter { $0.id != song.id })
        }
    }

    func shuffleAll() {
        Task {
            do {
                let songs = try await Library.randomSongs(150)
                if songs.isEmpty { Toast.show("Nothing to shuffle yet."); return }
                play(songs, context: "Shuffle all", force: true)
            } catch {
                Toast.show(error.localizedDescription)
            }
        }
    }

    // MARK: Transport

    func togglePlayPause() {
        if isPlaying { pause() } else { resume() }
    }

    func resume() {
        guard hasQueue else { return }
        if let remote { remote.resume(); isPlaying = true; return }
        AudioSession.activate()
        if player.currentItem == nil {
            load(index: currentIndex, autoplay: true, startTime: pendingStart)
            return
        }
        player.play()
    }

    func pause() {
        if let remote { remote.pause(); isPlaying = false; NowPlaying.shared.update(); saveState(); return }
        player.pause()
        if let s = current { Bookmarks.shared.save(s, at: currentTime) }
        saveState()
    }

    func stop(clearQueue: Bool) {
        if let r = remote {
            remote = nil
            castEnded()
            r.end()
            isPlaying = false
        }
        player.pause()
        player.removeAllItems()
        if clearQueue {
            queue = []
            currentIndex = 0
            currentTime = 0
            duration = 0
            contextTitle = nil
        }
        planAhead()
        NowPlaying.shared.update()
        saveState()
    }

    func next() {
        guard hasQueue else { return }
        if repeatMode == .one {
            // Skipping always moves on, even when repeating one song.
            load(index: currentIndex + 1 < queue.count ? currentIndex + 1 : 0, autoplay: true)
            return
        }
        if player.items().count > 1 {
            player.advanceToNextItem()
            player.play()
            return
        }
        if currentIndex + 1 < queue.count {
            load(index: currentIndex + 1, autoplay: true)
        } else if repeatMode == .all {
            load(index: 0, autoplay: true)
        } else {
            player.pause()
            seek(to: 0)
        }
    }

    func previous() {
        guard hasQueue else { return }
        if currentTime > 3 || currentIndex == 0 {
            seek(to: 0)
            return
        }
        load(index: currentIndex - 1, autoplay: isPlaying || player.currentItem == nil)
    }

    func jump(to entry: QueueEntry) {
        guard let i = queue.firstIndex(of: entry) else { return }
        load(index: i, autoplay: true)
    }

    func jump(toIndex i: Int) {
        guard queue.indices.contains(i) else { return }
        load(index: i, autoplay: true)
    }

    func seek(to seconds: Double) {
        let t = max(0, min(seconds, duration > 0 ? duration - 0.5 : seconds))
        currentTime = t
        if let remote {
            remote.seek(to: t)
            NowPlaying.shared.update()
            return
        }
        if player.currentItem == nil {
            pendingStart = t
            return
        }
        player.seek(to: CMTime(seconds: t, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) { _ in
            Task { @MainActor in NowPlaying.shared.update() }
        }
    }

    func setScrubbing(_ on: Bool) { isScrubbing = on }

    func toggleShuffle() {
        guard hasQueue else { shuffle.toggle(); return }
        guard let cur = currentEntry else { return }
        if shuffle {
            if let original = unshuffled {
                // Keep anything added since shuffling.
                let known = Set(original.map(\.id))
                queue = original + queue.filter { !known.contains($0.id) }
            }
            unshuffled = nil
            shuffle = false
        } else {
            unshuffled = queue
            var rest = queue
            rest.removeAll { $0.id == cur.id }
            rest.shuffle()
            queue = [cur] + rest
            shuffle = true
        }
        currentIndex = queue.firstIndex(of: cur) ?? 0
        refreshNextItem()
        Haptics.tap()
        saveState()
    }

    func cycleRepeat() {
        switch repeatMode {
        case .off: setRepeat(.all)
        case .all: setRepeat(.one)
        case .one: setRepeat(.off)
        }
        Haptics.tap()
    }

    private func setRepeat(_ mode: RepeatMode) {
        repeatMode = mode
        refreshNextItem()
    }

    // MARK: Queue editing

    func playNext(_ songs: [Song]) {
        guard hasQueue else { play(songs); return }
        queue.insert(contentsOf: songs.map { QueueEntry(song: $0) }, at: min(currentIndex + 1, queue.count))
        queueEdited = true
        refreshNextItem()
        Toast.show(songs.count == 1 ? "Playing next" : "\(songs.count) songs playing next")
        saveState()
    }

    func append(_ songs: [Song], announce: Bool = false) {
        guard hasQueue else { play(songs); return }
        queue.append(contentsOf: songs.map { QueueEntry(song: $0) })
        if announce { queueEdited = true }
        refreshNextItem()
        if announce { Toast.show(songs.count == 1 ? "Added to queue" : "Added \(songs.count) songs to queue") }
        saveState()
    }

    func remove(_ entries: [QueueEntry]) {
        let ids = Set(entries.map(\.id))
        guard let cur = currentEntry, !ids.contains(cur.id) else { return }
        queue.removeAll { ids.contains($0.id) }
        currentIndex = queue.firstIndex(of: cur) ?? 0
        queueEdited = true
        refreshNextItem()
        saveState()
    }

    /// Moves within Up Next (offsets are relative to the first song after the current one).
    func moveUpNext(from source: IndexSet, to destination: Int) {
        var upcoming = Array(upNext)
        upcoming.move(fromOffsets: source, toOffset: destination)
        queue = Array(queue[...currentIndex]) + upcoming
        queueEdited = true
        refreshNextItem()
        saveState()
    }

    func clearUpNext() {
        guard hasQueue else { return }
        queue = Array(queue[...currentIndex])
        refreshNextItem()
        saveState()
    }

    // MARK: Sleep timer

    func sleep(minutes: Int?) {
        sleepTask?.cancel()
        sleepAtEndOfTrack = false
        guard let minutes else { sleepAt = nil; return }
        let end = Date().addingTimeInterval(TimeInterval(minutes * 60))
        sleepAt = end
        sleepTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(Double(minutes * 60)))
            guard !Task.isCancelled, let self else { return }
            self.fadeOutAndPause()
            self.sleepAt = nil
        }
        Toast.show("Sleep timer set for \(minutes) min")
    }

    func sleepAfterThisSong() {
        sleepTask?.cancel()
        sleepAt = nil
        sleepAtEndOfTrack = true
        Toast.show("Music will stop after this song")
    }

    private func fadeOutAndPause() {
        if remote != nil { pause(); return }
        let start = player.volume
        Task {
            for step in stride(from: 1.0, through: 0.0, by: -0.05) {
                player.volume = start * Float(step)
                try? await Task.sleep(for: .milliseconds(150))
            }
            player.pause()
            applyReplayGain()
        }
    }

    // MARK: Item management

    private func makeItem(_ entry: QueueEntry) -> SongItem? {
        let song = entry.song
        let api = AppSession.shared.api
        let asset: AVURLAsset
        var loader: StreamLoader?
        if let local = Downloads.shared.localFile(for: song.id) {
            asset = AVURLAsset(url: local)
        } else if let ext = song.externalURL {
            guard !NetworkMonitor.shared.offline, let url = api.absolute(ext) else { return nil }
            asset = AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": api.headers])
        } else {
            // Without a signal the item simply waits for its bytes; offline mode never gets any.
            if AppSettings.shared.offlineOnly && !SongStreams.shared.isReady(song) { return nil }
            loader = SongStreams.shared.loader(for: song)
            asset = loader!.makeAsset()
        }
        let item = SongItem(asset: asset, entryID: entry.id, song: song, loader: loader)
        Equalizer.shared.attach(to: item)
        let key = ObjectIdentifier(item)
        itemObservations[key] = item.observe(\.status, options: [.new]) { [weak self] it, _ in
            guard it.status == .failed else { return }
            Task { @MainActor in self?.itemFailed(it as! SongItem) }
        }
        return item
    }

    /// Replace everything and start at `index`.
    private func load(index: Int, autoplay: Bool, startTime: Double? = nil) {
        guard queue.indices.contains(index) else { return }
        if let remote {
            currentIndex = index
            currentTime = startTime ?? resumePoint(queue[index].song) ?? 0
            duration = queue[index].song.durationSeconds
            pendingStart = nil
            remote.load(queue: queue.map(\.song), index: index, position: currentTime)
            isPlaying = true
            remoteSongStarted()
            return
        }
        player.removeAllItems()
        itemObservations.removeAll()
        var i = index
        var item = makeItem(queue[i])
        // Offline: skip songs that aren't downloaded.
        while item == nil, i + 1 < queue.count {
            i += 1
            item = makeItem(queue[i])
        }
        guard let item else {
            Toast.show("That song isn't downloaded. Connect to play it.")
            return
        }
        currentIndex = i
        let start = startTime ?? resumePoint(queue[i].song)
        currentTime = start ?? 0
        duration = queue[i].song.durationSeconds
        pendingStart = nil
        player.insert(item, after: nil)
        if let t = start, t > 1 {
            item.seek(to: CMTime(seconds: t, preferredTimescale: 600), completionHandler: nil)
        }
        appendNextItem()
        planAhead()
        applyReplayGain()
        if autoplay {
            AudioSession.activate()
            player.play()
        }
        songStarted()
    }

    /// A long track left part way through starts where it stopped.
    private func resumePoint(_ song: Song) -> Double? {
        guard let p = Bookmarks.shared.position(for: song) else { return nil }
        Toast.show("Picking up at \(formatClock(p))")
        return p
    }

    private func formatClock(_ t: Double) -> String {
        let s = Int(t)
        return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
    }

    /// When the queue runs out, keep going with songs like the last one.
    private func extendWithSimilar() {
        guard Player.autoplayEnabled, repeatMode == .off, let s = current, !s.isPreview, !s.isRadio,
              !autoplayedFrom.contains(s.id), !NetworkMonitor.shared.offline else { return }
        autoplayedFrom.insert(s.id)
        Task {
            guard let more = try? await Library.similarSongs(s.id, count: 40) else { return }
            let have = Set(queue.map(\.song.id))
            let fresh = more.filter { !have.contains($0.id) }.prefix(20).map { QueueEntry(song: $0) }
            // Only if nothing was queued meanwhile.
            guard !fresh.isEmpty, upNext.isEmpty, current?.id == s.id else { return }
            queue.append(contentsOf: fresh)
            autoplayIDs.formUnion(fresh.map(\.id))
            refreshNextItem()
            saveState()
        }
    }

    private func nextIndex(after i: Int) -> Int? {
        if queue.indices.contains(i), queue[i].song.isRadio { return nil }
        if repeatMode == .one { return i }
        if i + 1 < queue.count { return i + 1 }
        if repeatMode == .all, !queue.isEmpty { return 0 }
        return nil
    }

    /// Make sure the song after the current one is waiting in AVQueuePlayer.
    private func appendNextItem() {
        guard player.items().count <= 1 else { return }
        if nextIndex(after: currentIndex) == nil { extendWithSimilar() }
        var i = currentIndex
        var tries = 0
        while let n = nextIndex(after: i), tries < queue.count {
            if let item = makeItem(queue[n]) {
                player.insert(item, after: player.items().last)
                return
            }
            if n == i { return }
            i = n
            tries += 1
        }
    }

    /// Queue order changed: replace whatever was lined up after the current song.
    private func refreshNextItem() {
        if let remote {
            remote.queueChanged(queue: queue.map(\.song), index: currentIndex)
            return
        }
        for item in player.items().dropFirst() { player.remove(item) }
        appendNextItem()
        planAhead()
    }

    // MARK: Songs ahead

    /// Set once something has played, so just opening the app doesn't fetch songs.
    @ObservationIgnored private var planning = false
    @ObservationIgnored private var stalledFor = 0
    @ObservationIgnored private var waitingFor = 0

    /// Queue positions after the current one, in play order. Skipping moves on even when one song repeats.
    private func upcoming(_ max: Int) -> [Int] {
        guard queue.indices.contains(currentIndex) else { return [] }
        var out = Array(((currentIndex + 1)..<queue.count).prefix(max))
        if repeatMode == .all { out += (0..<currentIndex).prefix(max - out.count) }
        return out
    }

    /// Tells the stream cache what's playing here and what to have ready after it.
    private func planAhead() {
        if player.rate > 0 || player.timeControlStatus != .paused { planning = true }
        guard planning else { return }
        guard remote == nil, let item = player.items().first as? SongItem else {
            SongStreams.shared.plan(current: nil, position: 0, upcoming: [])
            return
        }
        SongStreams.shared.plan(current: item.loader?.source, position: currentTime, upcoming: upcoming(AppSettings.shared.songsAhead).map { queue[$0].song })
    }

    /// Joined or left Wi-Fi: the next song may be lined up in the wrong quality.
    func networkChanged() {
        SongStreams.shared.networkChanged()
        guard remote == nil, player.items().count > 1, let next = player.items().last as? SongItem, let source = next.loader?.source,
              SongStreams.shared.pick(next.song) != source else { return }
        refreshNextItem()
    }

    /// Once a second: keeps the cache up to date and the music going.
    private func watchStream() {
        guard remote == nil, hasQueue else { return }
        planAhead()
        guard player.timeControlStatus == .waitingToPlayAtSpecifiedRate, let item = player.currentItem as? SongItem, item.loader != nil else {
            stalledFor = 0
            waitingFor = 0
            return
        }
        // AVPlayer likes to be sure before it starts. A few seconds in hand are enough: the rest is on its way.
        waitingFor += 1
        if waitingFor >= 2, item.status == .readyToPlay, buffered(item) >= 3 {
            player.playImmediately(atRate: 1)
            return
        }
        // No signal and nothing left of this song: rather than sit in silence, go on to the next song
        // that's all here. Not when the server is merely slow, and only when there is such a song.
        guard SongStreams.shared.cache.quiet > 5 else { stalledFor = 0; return }
        stalledFor += 1
        guard stalledFor >= (NetworkMonitor.shared.isConnected ? 8 : 3) else { return }
        stalledFor = 0
        guard let i = upcoming(50).first(where: { SongStreams.shared.isReady(queue[$0].song) }) else { return }
        Diagnostics.shared.note("stream", "No signal, went on to a saved song", ["song": item.song.id, "connected": String(NetworkMonitor.shared.isConnected)])
        Toast.show("No signal. Playing the next song that's ready.")
        load(index: i, autoplay: true)
    }

    /// Seconds of sound in hand after the playhead.
    private func buffered(_ item: AVPlayerItem) -> Double {
        let now = item.currentTime().seconds
        guard now.isFinite else { return 0 }
        for r in item.loadedTimeRanges.map(\.timeRangeValue) where r.start.seconds <= now + 0.5 && r.end.seconds > now { return r.end.seconds - now }
        return 0
    }

    #if os(iOS)
    @ObservationIgnored private var background: UIBackgroundTaskIdentifier = .invalid
    #endif

    /// While a song waits for its first bytes there's no sound, and iOS would put the app to sleep.
    private func holdBackground(_ on: Bool) {
        #if os(iOS)
        if on, background == .invalid {
            background = UIApplication.shared.beginBackgroundTask(withName: "Waiting for a song") { [weak self] in
                MainActor.assumeIsolated { self?.holdBackground(false) }
            }
        } else if !on, background != .invalid {
            UIApplication.shared.endBackgroundTask(background)
            background = .invalid
        }
        #endif
    }

    private func currentItemChanged() {
        guard remote == nil else { return }
        guard let item = player.currentItem as? SongItem else {
            // Ran off the end of the queue.
            if hasQueue && player.items().isEmpty {
                isPlaying = false
                currentTime = 0
                NowPlaying.shared.update()
            }
            return
        }
        if let i = queue.firstIndex(where: { $0.id == item.entryID }), i != currentIndex || currentEntry?.id != item.entryID {
            currentIndex = i
            currentTime = 0
            duration = item.song.durationSeconds
            songStarted()
        }
        appendNextItem()
        planAhead()
        applyReplayGain()
    }

    // MARK: Playing somewhere else

    /// Move playback to another device, carrying on from the same point.
    func cast(to target: any RemotePlayback) {
        if let old = remote, old !== target { old.end() }
        let at = currentTime
        hideLocal()
        remote = target
        remoteVolume = target.deviceVolume
        onRemoteVolume?(remoteVolume)
        guard hasQueue else { return }
        target.load(queue: queue.map(\.song), index: currentIndex, position: at)
        isPlaying = true
        NowPlaying.shared.update()
    }

    /// Follow a device that is already playing this queue (the app restarted while it played).
    func cast(attaching target: any RemotePlayback) {
        if let old = remote, old !== target { old.end() }
        hideLocal()
        remote = target
        remoteVolume = target.deviceVolume
        onRemoteVolume?(remoteVolume)
        NowPlaying.shared.update()
    }

    private func hideLocal() {
        player.pause()
        player.removeAllItems()
        itemObservations.removeAll()
        isBuffering = false
        holdBackground(false)
        planAhead()
    }

    /// Bring playback back to this device. `resume` keeps the music going here.
    func endCast(resume: Bool) {
        guard let r = remote else { return }
        remote = nil
        castEnded()
        r.end()
        isPlaying = false
        if hasQueue { load(index: currentIndex, autoplay: resume, startTime: currentTime) }
    }

    /// Stop the music on the speaker (it may switch off) and keep it here, paused.
    func stopCasting() {
        endCast(resume: false)
    }

    private func castEnded() {
        remoteVolume = nil
        onRemoteVolume?(nil)
    }

    /// Set the speaker's volume (0 to 1) while casting.
    func setRemoteVolume(_ v: Double) {
        guard let r = remote else { return }
        let level = min(1, max(0, v))
        remoteVolume = level
        r.setDeviceVolume(level)
    }

    /// The remote stopped being ours (someone else took the speaker, or the session ended there).
    func remoteLost(_ target: any RemotePlayback, message: String?) {
        guard remote === target else { return }
        remote = nil
        castEnded()
        isPlaying = false
        if let message { Toast.show(message) }
        NowPlaying.shared.update()
        saveState()
    }

    /// The remote reports what it is doing. `songId` finds the song in the queue.
    func remoteUpdate(_ target: any RemotePlayback, songId: String?, position: Double, duration: Double?, playing: Bool, volume: Double? = nil) {
        guard remote === target else { return }
        if let volume, abs(volume - (remoteVolume ?? -1)) > 0.001 {
            remoteVolume = volume
            onRemoteVolume?(volume)
        }
        if let songId, current?.id != songId {
            // Prefer the next copy of the song after the current one (queues can repeat songs).
            let after = queue.indices.dropFirst(currentIndex).first { queue[$0].song.id == songId }
            if let i = after ?? queue.firstIndex(where: { $0.song.id == songId }) {
                currentIndex = i
                self.duration = queue[i].song.durationSeconds
                remoteSongStarted()
            }
        }
        if !isScrubbing { currentTime = position }
        if let duration, duration > 0 { self.duration = duration }
        if isPlaying != playing { isPlaying = playing }
        NowPlaying.shared.update()
    }

    /// A new song on the remote. Tidepool scrobbles speaker plays itself, so this skips the Scrobbler.
    private func remoteSongStarted() {
        startCount += 1
        onChange?()
        if upNext.isEmpty { extendWithSimilar() }
        NowPlaying.shared.update(newSong: true)
        saveState()
    }

    private func songStarted() {
        startCount += 1
        onChange?()
        lastBookmark = 0
        if let s = current, !s.isRadio { Scrobbler.shared.started(s, entry: currentEntry!.id) }
        NowPlaying.shared.update(newSong: true)
        saveState()
    }

    private func itemFinished(_ item: SongItem) {
        Bookmarks.shared.forget(item.song)
        if sleepAtEndOfTrack {
            sleepAtEndOfTrack = false
            player.pause()
        }
    }

    private func itemFailed(_ item: SongItem) {
        guard item === player.currentItem else {
            player.remove(item)
            return
        }
        Diagnostics.shared.note("playback", "A song wouldn't play", ["song": item.song.id, "title": item.song.title, "error": item.error.map { String(describing: $0) } ?? "", "log": item.errorLog()?.events.last.map { "\($0.errorStatusCode) \($0.errorComment ?? "")" } ?? ""])
        Toast.show("Couldn't play “\(item.song.title)”. Skipping.")
        if currentIndex + 1 < queue.count { load(index: currentIndex + 1, autoplay: true) } else { player.pause() }
    }

    private func tick(_ seconds: Double) {
        guard !isScrubbing, seconds.isFinite else { return }
        currentTime = seconds
        // A song still being converted has no real length yet; AVPlayer only has our guess at its size.
        if let item = player.currentItem as? SongItem, item.loader?.source.converted != true, case let d = item.duration.seconds, d.isFinite, d > 0 { duration = d }
        guard let s = current, !s.isRadio else { return }
        if let e = currentEntry { Scrobbler.shared.progress(s, entry: e.id, time: seconds, duration: duration) }
        if abs(seconds - lastBookmark) >= 30, Bookmarks.qualifies(s) {
            lastBookmark = seconds
            Bookmarks.shared.save(s, at: seconds)
        }
    }

    // MARK: Equalizer

    /// The equalizer was turned on or off: put its tap on the songs already lined up.
    func applyEqualizer() {
        for case let item as SongItem in player.items() { Equalizer.shared.attach(to: item) }
    }

    // MARK: ReplayGain

    func applyReplayGain() {
        guard let song = current else { return }
        let mode = AppSettings.shared.replayGain
        let level = Float(min(1, max(0, localVolume)))
        guard mode != .off, let rg = song.replayGain else { player.volume = level; return }
        let gain = (mode == .album ? (rg.albumGain ?? rg.trackGain) : (rg.trackGain ?? rg.albumGain)) ?? 0
        let peak = (mode == .album ? (rg.albumPeak ?? rg.trackPeak) : (rg.trackPeak ?? rg.albumPeak)) ?? 0
        var linear = pow(10, gain / 20)
        if peak > 0 { linear = min(linear, 1 / peak) }
        player.volume = Float(min(1, max(0.05, linear))) * level
    }

    // MARK: Elapsed time for lock screen

    var rate: Float { player.rate }

    // MARK: Persistence

    private struct Saved: Codable {
        var queue: [QueueEntry]
        var index: Int
        var time: Double
        var context: String?
        var shuffle: Bool
        var repeatMode: RepeatMode
    }

    private static var stateFile: URL {
        AppPaths.support.appendingPathComponent("queue.json")
    }

    func saveState() {
        let s = Saved(queue: queue.filter { !$0.song.isPreview }, index: currentIndex, time: currentTime, context: contextTitle, shuffle: shuffle, repeatMode: repeatMode)
        let file = Player.stateFile
        Task.detached(priority: .utility) {
            if let d = try? JSONEncoder().encode(s) { try? d.write(to: file, options: .atomic) }
        }
    }

    private func restore() {
        guard let d = try? Data(contentsOf: Player.stateFile), let s = try? JSONDecoder().decode(Saved.self, from: d), !s.queue.isEmpty else { return }
        queue = s.queue
        currentIndex = min(s.index, s.queue.count - 1)
        currentTime = s.time
        duration = queue[currentIndex].song.durationSeconds
        pendingStart = s.time
        contextTitle = s.context
        shuffle = s.shuffle
        repeatMode = s.repeatMode
    }
}
