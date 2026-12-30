package app.tidepool.android.playback

import app.tidepool.android.core.Diagnostics
import android.app.PendingIntent
import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.common.audio.AudioProcessor
import app.tidepool.android.core.ConnectCommand
import app.tidepool.android.core.ConnectState
import app.tidepool.android.core.MusicActions
import app.tidepool.android.core.similar
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.ShuffleOrder
import androidx.media3.session.LibraryResult
import androidx.media3.session.CacheBitmapLoader
import androidx.media3.session.CommandButton
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import androidx.media3.datasource.DataSourceBitmapLoader
import androidx.media3.common.MediaMetadata
import android.os.Bundle
import com.google.common.util.concurrent.MoreExecutors
import kotlinx.coroutines.async
import app.tidepool.android.core.Artist
import app.tidepool.android.core.Favorites
import app.tidepool.android.core.Playlists
import app.tidepool.android.core.Radio
import app.tidepool.android.core.TPForYou
import app.tidepool.android.core.TPSignedUrl
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSession.MediaItemsWithStartPosition
import androidx.media3.cast.CastPlayer
import androidx.media3.cast.SessionAvailabilityListener
import app.tidepool.android.MainActivity
import app.tidepool.android.cast.CastDevice
import app.tidepool.android.cast.Casting
import app.tidepool.android.cast.SpeakerPlayer
import app.tidepool.android.cast.PhoneRenderer
import app.tidepool.android.cast.PhoneSpeakerPlayer
import app.tidepool.android.cast.airplay.AirPlayDevice
import app.tidepool.android.cast.airplay.AirPlayOutput
import app.tidepool.android.cast.airplay.AirPlayTap
import app.tidepool.android.cast.TidepoolCastConverter
import com.google.android.gms.cast.framework.CastContext
import java.util.concurrent.Executors
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.ReplayGainMode
import app.tidepool.android.core.Shuffle
import app.tidepool.android.core.ShuffleStyle
import app.tidepool.android.core.Song
import app.tidepool.android.core.Toasts
import app.tidepool.android.core.json
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.guava.future
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlin.math.pow
import app.tidepool.android.core.Album
import app.tidepool.android.core.Bookmarks
import app.tidepool.android.core.SongBody
import app.tidepool.android.ui.components.formatTime

/** Background playback, lock screen/notification controls, and the Android Auto browse tree. */
@OptIn(UnstableApi::class)
class PlaybackService : MediaLibraryService() {
    private lateinit var player: ExoPlayer
    private lateinit var session: MediaLibrarySession
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val app get() = TidepoolApp.instance
    private val playKeys = mutableMapOf<Int, String>()
    private var castPlayer: CastPlayer? = null
    private var castContext: CastContext? = null
    /** The Cast queue as last seen, to bring it back if the Chromecast drops off. */
    private var lastCast: Triple<List<MediaItem>, Int, Long>? = null
    private var castEndedHere = false
    /** Songs autoplay already extended the queue from. */
    private val autoplayedFrom = mutableSetOf<String>()
    private var lastBookmarkAt = 0L
    private var queueSignature = 0
    private var queueVersion = 0
    private var sentVersion = -1

    override fun onCreate() {
        super.onCreate()
        val http = OkHttpDataSource.Factory(app.authedClient)
        val data = SongDataSource.Factory(app.streams, DefaultDataSource.Factory(this, http))
        // Songs being converted have no known size; without this they couldn't be seeked in.
        val extractors = DefaultExtractorsFactory().setConstantBitrateSeekingEnabled(true).setConstantBitrateSeekingAlwaysEnabled(true)
        // Start on half a second of sound (the rest keeps arriving), but after running dry wait for a few.
        val load = DefaultLoadControl.Builder().setBufferDurationsMs(50_000, 50_000, 500, 3_000).build()
        // The equalizer runs inside the audio sink, after decoding, for streams and downloads alike.
        val renderers = object : DefaultRenderersFactory(this) {
            override fun buildAudioSink(context: android.content.Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean): AudioSink =
                DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(enableFloatOutput)
                    .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                    .setAudioProcessors(arrayOf<AudioProcessor>(EqProcessor(), AirPlayTap()))
                    .build()
        }
        player = ExoPlayer.Builder(this, renderers)
            .setMediaSourceFactory(DefaultMediaSourceFactory(data, extractors).setLoadErrorHandlingPolicy(SongErrorPolicy()))
            .setLoadControl(load)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()
        player.addListener(listener)

        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        // Covers come from Tidepool with the app's sign-in: load them with it, or the notification,
        // lock screen and Android Auto show blank squares.
        val bitmaps = CacheBitmapLoader(
            DataSourceBitmapLoader(
                MoreExecutors.listeningDecorator(Executors.newFixedThreadPool(2)),
                DefaultDataSource.Factory(this, OkHttpDataSource.Factory(app.authedClient)),
                null,
                1024,
            ),
        )
        session = MediaLibrarySession.Builder(this, player, callback).setSessionActivity(open).setBitmapLoader(bitmaps).build()
        scope.launch { app.favorites.ids.collect { refreshButtons() } }

        restoreQueue()
        instance = this
        updateWidget()
        scope.launch { tick() }
        scope.launch { streamLoop() }
        scope.launch { app.prefs.active.collect { app.streams.cache.networkChanged() } }
        scope.launch { app.network.connected.collect { if (it) app.streams.cache.networkChanged() } }
        scope.launch { app.network.cellular.collect { app.streams.cache.networkChanged() } }
        scope.launch { connectLoop() }
        app.connect.reportNow = { scope.launch { reportConnect() } }
        setUpCast()
        scope.launch { rejoinSpeaker() }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession = session

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (!player.playWhenReady || player.mediaItemCount == 0) stopSelf()
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        (session.player as? SpeakerPlayer)?.release()
        (session.player as? PhoneSpeakerPlayer)?.let { it.end(); it.release() }
        app.streams.plan(null, 0, emptyList())
        AirPlayOutput.stop()
        castPlayer?.setSessionAvailabilityListener(null)
        castPlayer?.release()
        saveQueue()
        scope.cancel()
        session.release()
        player.release()
        super.onDestroy()
    }

    // MARK: Player events

    private val listener = object : Player.Listener {
        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            stalledMs = 0
            planAhead()
            applyReplayGain()
            mediaItem?.song?.let { app.scrobbler.started(it) }
            // The song before finished on its own: next time it starts from the top.
            if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
                val prev = player.previousMediaItemIndex
                if (prev != C.INDEX_UNSET) player.getMediaItemAt(prev).song?.let { app.bookmarks.forget(it) }
            }
            mediaItem?.song?.let { s ->
                val at = app.bookmarks.position(s)
                if (at != null && player.currentPosition < 5000) {
                    player.seekTo(at)
                    Toasts.show("Picking up at ${formatTime(at)}")
                }
            }
            lastBookmarkAt = 0
            refreshButtons()
            updateWidget()
            maybeAutoplay()
            playKeys[player.currentMediaItemIndex] = System.nanoTime().toString()
            saveQueue()
        }

        override fun onPlayerError(error: PlaybackException) {
            val title = player.currentMediaItem?.mediaMetadata?.title ?: "this song"
            Diagnostics.note(
                "playback", "A song wouldn't play",
                mapOf("song" to (player.currentMediaItem?.mediaId ?: ""), "title" to title.toString(), "code" to error.errorCodeName, "message" to (error.message ?: ""), "cause" to (error.cause?.let { "${it.javaClass.simpleName}: ${it.message}" } ?: ""), "offline" to app.offline.toString()),
            )
            Toasts.show(if (app.offline) "“$title” isn't downloaded. Skipping." else "Couldn't play “$title”. Skipping.")
            if (player.hasNextMediaItem()) {
                player.seekToNextMediaItem()
                player.prepare()
                player.play()
            }
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            updateWidget()
            // AirPlay receivers play about two seconds behind: on pause, go back to what was
            // heard and drop the rest, so the music stops now and resumes from the same spot.
            if (!isPlaying && Casting.airplayActive.value != null && !player.playWhenReady) {
                player.seekTo((player.currentPosition - AirPlayOutput.LATENCY_MS).coerceAtLeast(0))
            }
            if (!isPlaying) {
                saveQueue()
                player.currentMediaItem?.song?.let { app.bookmarks.save(it, player.currentPosition) }
            }
        }

        override fun onTimelineChanged(timeline: androidx.media3.common.Timeline, reason: Int) {
            if (reason == Player.TIMELINE_CHANGE_REASON_PLAYLIST_CHANGED) {
                if (shuffleOnLoad && !timeline.isEmpty) {
                    shuffleOnLoad = false
                    session.player.shuffleModeEnabled = true
                }
                if (isNewQueue()) reshuffle()
                planAhead()
                maybeAutoplay()
            }
        }

        override fun onShuffleModeEnabledChanged(shuffleModeEnabled: Boolean) { reshuffle(); planAhead(); refreshButtons() }
        override fun onRepeatModeChanged(repeatMode: Int) { planAhead(); refreshButtons() }
    }

    // MARK: Shuffle

    fun fullOrder(): List<String> = playOrder(player).first.map { it.song?.id.orEmpty() }
    private var queueIds: Set<Any> = emptySet()
    private var classicOrder = false

    /** Another list was put in the player: none of its entries were there before (each entry has its own id). */
    private fun isNewQueue(): Boolean {
        val window = Timeline.Window()
        val tl = player.currentTimeline
        val ids = (0 until tl.windowCount).mapTo(HashSet()) { tl.getWindow(it, window).uid }
        val new = ids.isNotEmpty() && ids.none { it in queueIds }
        queueIds = ids
        return new
    }

    /** Gives ExoPlayer the iPod's order when shuffle goes on, or its own when the setting is Modern. */
    private fun reshuffle() {
        val n = player.mediaItemCount
        if (!player.shuffleModeEnabled || n == 0) return
        val seed = kotlin.random.Random.nextLong()
        if (Shuffle.style == ShuffleStyle.CLASSIC) {
            player.setShuffleOrder(ShuffleOrder.DefaultShuffleOrder(Shuffle.order(n, player.currentMediaItemIndex), seed))
            classicOrder = true
        } else if (classicOrder) {
            player.setShuffleOrder(ShuffleOrder.DefaultShuffleOrder(n, seed))
            classicOrder = false
        }
    }

    // MARK: Songs ahead

    /** Set once something has played, so just opening the app doesn't fetch songs. */
    private var planning = false
    private var stalledMs = 0L

    /** Queue positions after the current one, in play order. */
    private fun upcoming(max: Int): List<Int> {
        val tl = player.currentTimeline
        if (tl.isEmpty) return emptyList()
        // Skipping moves on even when one song repeats.
        val mode = if (player.repeatMode == Player.REPEAT_MODE_ONE) Player.REPEAT_MODE_OFF else player.repeatMode
        val out = mutableListOf<Int>()
        var i = player.currentMediaItemIndex
        while (out.size < max) {
            i = tl.getNextWindowIndex(i, mode, player.shuffleModeEnabled)
            if (i == C.INDEX_UNSET || i == player.currentMediaItemIndex) break
            out += i
        }
        return out
    }

    /** Tells the stream cache what's playing here and what to have ready after it. */
    private fun planAhead() {
        if (player.playWhenReady) planning = true
        if (!planning) return
        if (session.player !== player) { app.streams.plan(null, 0, emptyList()); return }
        val next = upcoming(maxOf(2, app.streams.aheadCount)).mapNotNull { player.getMediaItemAt(it).song }
        app.streams.plan(player.currentMediaItem?.song, player.currentPosition, next)
    }

    private suspend fun streamLoop() {
        while (scope.isActive) {
            delay(1000)
            planAhead()
            rescue()
        }
    }

    /**
     * No signal and nothing left of this song: rather than sit in silence, go on to the next song
     * that's all here. Not when the server is merely slow, and only when there is such a song.
     */
    private fun rescue() {
        val cur = player.currentMediaItem?.song
        val stuck = session.player === player && player.playWhenReady && player.playbackState == Player.STATE_BUFFERING &&
            cur != null && cur.externalUrl == null && app.streams.cache.quietMs > 5_000
        if (!stuck) { stalledMs = 0; return }
        stalledMs += 1000
        if (stalledMs < if (app.network.connected.value) 8_000 else 3_000) return
        stalledMs = 0
        val index = upcoming(50).firstOrNull { i -> player.getMediaItemAt(i).song?.let(app.streams::isReady) == true } ?: return
        Diagnostics.note("stream", "No signal, went on to a saved song", mapOf("song" to cur!!.id, "connected" to app.network.connected.value.toString()))
        Toasts.show("No signal. Playing the next song that's ready.")
        player.seekTo(index, 0)
    }

    /** When the queue runs out, keep going with songs like the last one (a Tidepool preference). */
    private fun maybeAutoplay() {
        val p = session.player
        if (p !== player || !app.prefs.autoplay || p.repeatMode != Player.REPEAT_MODE_OFF || p.hasNextMediaItem()) return
        val s = p.currentMediaItem?.song ?: return
        if (s.isPreview || s.isRadio || app.offline || !autoplayedFrom.add(s.id)) return
        scope.launch {
            val have = (0 until player.mediaItemCount).mapNotNull { player.getMediaItemAt(it).song?.id }.toSet()
            val more = runCatching { app.library.similar(s.id, 40) }.getOrDefault(emptyList()).filterNot { it.id in have }.take(20)
            if (more.isEmpty() || player.hasNextMediaItem() || player.currentMediaItem?.song?.id != s.id) return@launch
            player.addMediaItems(more.map { it.toMediaItem(autoplay = true).resolved() })
        }
    }

    // MARK: Tidepool Connect

    private suspend fun connectLoop() {
        while (scope.isActive) {
            reportConnect()
            delay(if (session.player.isPlaying) 4000 else 6000)
        }
    }

    private suspend fun reportConnect() {
        val p = session.player
        val songs = (0 until p.mediaItemCount).mapNotNull { p.getMediaItemAt(it).song }
        val sig = songs.map { it.id }.hashCode()
        if (sig != queueSignature) { queueSignature = sig; queueVersion++ }
        val version = queueVersion
        val sendQueue = sentVersion != version
        val state = ConnectState(
            playing = p.isPlaying && p === player,
            song = p.currentMediaItem?.song,
            positionMs = p.currentPosition.coerceAtLeast(0).toDouble(),
            durationMs = (if (p.duration > 0) p.duration else 0L).toDouble(),
            volume = p.volume.toDouble().coerceIn(0.0, 1.0),
            index = p.currentMediaItemIndex.coerceAtLeast(0),
            shuffle = p.shuffleModeEnabled,
            repeat = when (p.repeatMode) { Player.REPEAT_MODE_ALL -> "all"; Player.REPEAT_MODE_ONE -> "one"; else -> "off" },
            queueVersion = version,
        )
        val commands = app.connect.report(state, if (sendQueue) songs.take(1000) else null)
        if (sendQueue && app.prefs.token.value != null && !app.offline) sentVersion = version
        commands.forEach { apply(it) }
    }

    private fun apply(c: ConnectCommand) {
        val p = session.player
        when (c.action) {
            "play" -> { if (p.playbackState == Player.STATE_IDLE) p.prepare(); p.play() }
            "pause" -> p.pause()
            "toggle" -> if (p.isPlaying) p.pause() else { if (p.playbackState == Player.STATE_IDLE) p.prepare(); p.play() }
            "next" -> p.seekToNextMediaItem()
            "previous" -> p.seekToPreviousMediaItem()
            "seek" -> c.positionMs?.let { p.seekTo(it.toLong()) }
            "volume" -> c.volume?.let { p.volume = it.toFloat() }
            "jump" -> c.index?.let { if (it in 0 until p.mediaItemCount) { p.seekTo(it, 0); p.play() } }
            "load" -> {
                val q = c.queue.orEmpty()
                if (q.isEmpty()) return
                if (p !== player) playHere(resume = false)
                autoplayedFrom.clear()
                player.shuffleModeEnabled = false
                player.setMediaItems(q.map { it.toMediaItem().resolved() }, (c.index ?: 0).coerceIn(0, q.size - 1), (c.positionMs ?: 0.0).toLong())
                player.prepare()
                player.playWhenReady = c.autoplay != false
                app.prefs.putString("queue.context", "Moved from another device")
            }
        }
    }

    fun applyReplayGain() {
        val s = player.currentMediaItem?.song
        val mode = app.prefs.replayGain.value
        val rg = s?.replayGain
        if (mode == ReplayGainMode.OFF || rg == null) { setOutputVolume(1f); return }
        val gain = (if (mode == ReplayGainMode.ALBUM) rg.albumGain ?: rg.trackGain else rg.trackGain ?: rg.albumGain) ?: 0.0
        val peak = (if (mode == ReplayGainMode.ALBUM) rg.albumPeak ?: rg.trackPeak else rg.trackPeak ?: rg.albumPeak) ?: 0.0
        var linear = 10.0.pow(gain / 20)
        if (peak > 0) linear = minOf(linear, 1 / peak)
        setOutputVolume(linear.coerceIn(0.05, 1.0).toFloat())
    }

    /** While AirPlay plays, the phone's own output is muted and the level goes with the AirPlay copy. */
    private fun setOutputVolume(v: Float) {
        AirPlayOutput.gain = v
        player.volume = if (Casting.airplayActive.value != null) 0f else v
    }

    private suspend fun tick() {
        while (scope.isActive) {
            delay(5000)
            val p = session.player
            if (p === castPlayer && p.mediaItemCount > 0) {
                val (items, cur) = playOrder(p)
                lastCast = Triple(items, cur, p.currentPosition)
            }
            // A speaker scrobbles through Tidepool itself.
            if (p is SpeakerPlayer) continue
            if (p is PhoneSpeakerPlayer) {
                // The phone drives it: scrobble from here, like local playback.
                val s = p.currentMediaItem?.song ?: continue
                if (p.isPlaying && !s.isRadio) {
                    val key = playKeys.getOrPut(10_000 + p.currentMediaItemIndex) { System.nanoTime().toString() }
                    val dur = if (p.duration > 0) p.duration / 1000.0 else (s.duration ?: 0).toDouble()
                    app.scrobbler.progress(s, key, p.currentPosition / 1000.0, dur)
                }
                continue
            }
            val item = p.currentMediaItem ?: continue
            val s = item.song ?: continue
            if (p.isPlaying && Bookmarks.qualifies(s) && kotlin.math.abs(p.currentPosition - lastBookmarkAt) >= 30_000) {
                lastBookmarkAt = p.currentPosition
                app.bookmarks.save(s, p.currentPosition)
            }
            if (p.isPlaying && !s.isRadio) {
                val key = playKeys.getOrPut(p.currentMediaItemIndex) { System.nanoTime().toString() }
                val dur = if (p.duration > 0) p.duration / 1000.0 else (s.duration ?: 0).toDouble()
                app.scrobbler.progress(s, key, p.currentPosition / 1000.0, dur)
            }
        }
    }

    // MARK: Playing somewhere else (speakers through Tidepool, Google Cast)

    /** The queue in play order (shuffle flattened) and where the current song sits in it. */
    private fun playOrder(p: Player): Pair<List<MediaItem>, Int> {
        val tl = p.currentTimeline
        if (tl.isEmpty) return emptyList<MediaItem>() to 0
        val out = mutableListOf<MediaItem>()
        var cur = 0
        var i = tl.getFirstWindowIndex(p.shuffleModeEnabled)
        while (i != C.INDEX_UNSET && out.size < 5000) {
            if (i == p.currentMediaItemIndex) cur = out.size
            out += p.getMediaItemAt(i)
            i = tl.getNextWindowIndex(i, Player.REPEAT_MODE_OFF, p.shuffleModeEnabled)
        }
        return out to cur
    }

    private fun moveTo(target: Player, name: String): Boolean {
        stopAirPlay()
        val from = session.player
        if (from === target) return true
        val (all, cur) = playOrder(from)
        val pos = from.currentPosition
        val keep = all.withIndex().filter { it.value.song?.isPreview == false }
        if (keep.isEmpty()) {
            Toasts.show("Play something from your library first, then pick $name.")
            return false
        }
        val idx = keep.indexOfFirst { it.index >= cur }.let { if (it < 0) keep.size - 1 else it }
        val startPos = if (keep[idx].index == cur) pos else 0L
        leave(from)
        target.setMediaItems(keep.map { it.value }, idx, startPos)
        target.prepare()
        target.playWhenReady = true
        session.player = target
        Casting.remoteName.value = name
        return true
    }

    private fun leave(from: Player) {
        when {
            from === player -> player.pause()
            from is SpeakerPlayer -> { from.end(); from.release() }
            from is PhoneSpeakerPlayer -> { from.end(); from.release() }
            from === castPlayer -> {
                castEndedHere = true
                castContext?.sessionManager?.endCurrentSession(true)
            }
        }
    }

    fun playOnSpeaker(device: CastDevice) {
        val cur = session.player
        if (cur is SpeakerPlayer && cur.device.id == device.id) return
        if (session.player.mediaItemCount == 0) {
            Toasts.show("Play something first, then pick ${device.name}.")
            return
        }
        lateinit var sp: SpeakerPlayer
        sp = SpeakerPlayer(device) { msg -> speakerLost(sp, msg) }
        Casting.remoteVolume.value = null
        if (!moveTo(sp, device.name)) sp.release() else Casting.remoteSpeaker.value = device
    }

    fun playOnPhoneSpeaker(r: PhoneRenderer) {
        val cur = session.player
        if (cur is PhoneSpeakerPlayer && cur.renderer.udn == r.udn) return
        if (session.player.mediaItemCount == 0) {
            Toasts.show("Play something first, then pick ${r.name}.")
            return
        }
        lateinit var sp: PhoneSpeakerPlayer
        sp = PhoneSpeakerPlayer(r) { msg -> phoneSpeakerLost(sp, msg) }
        Casting.remoteVolume.value = null
        if (!moveTo(sp, r.name)) sp.release() else Casting.phoneSpeakerActive.value = r
    }

    private fun phoneSpeakerLost(sp: PhoneSpeakerPlayer, message: String?) {
        if (session.player !== sp) return
        message?.let { Toasts.show(it) }
        backHere(sp, resume = false, stopThere = false)
    }

    /** AirPlay: the phone keeps playing (muted) and sends the audio to the receiver. */
    fun playOnAirPlay(d: AirPlayDevice) {
        if (Casting.airplayActive.value?.ip == d.ip) return
        if (session.player.mediaItemCount == 0) {
            Toasts.show("Play something first, then pick ${d.name}.")
            return
        }
        // Back to this phone's player first: it's the one that feeds AirPlay.
        if (session.player !== player) playHere(resume = false)
        scope.launch {
            val start = runCatching { AirPlayOutput.start(d, 0.5f) }
            start.onFailure {
                Toasts.show("Couldn't play on ${d.name}: ${it.message}")
                return@launch
            }
            Casting.airplayActive.value = d
            Casting.remoteName.value = d.name
            Casting.remoteVolume.value = 50
            applyReplayGain()
            // Restart the current song's audio so it reaches the receiver from here on.
            player.seekTo(player.currentPosition)
            if (!player.isPlaying) { player.prepare(); player.play() }
        }
    }

    private fun stopAirPlay() {
        if (Casting.airplayActive.value == null) return
        AirPlayOutput.stop()
        Casting.airplayActive.value = null
        Casting.remoteName.value = null
        Casting.remoteVolume.value = null
        applyReplayGain()
    }

    private fun speakerLost(sp: SpeakerPlayer, message: String?) {
        if (session.player !== sp) return
        message?.let { Toasts.show(it) }
        backHere(sp, resume = false, stopThere = false)
    }

    /** Bring the music back to this phone. */
    fun playHere(resume: Boolean) {
        val from = session.player
        if (from === player) {
            if (Casting.airplayActive.value != null) {
                // Pause first, so the receiver's last two seconds aren't cut off mid-word.
                if (!resume) player.pause()
                stopAirPlay()
            }
            return
        }
        backHere(from, resume, stopThere = true)
    }

    private fun backHere(from: Player, resume: Boolean, stopThere: Boolean, snapshot: Triple<List<MediaItem>, Int, Long>? = null) {
        val (items, cur) = snapshot?.let { it.first to it.second } ?: playOrder(from)
        val pos = snapshot?.third ?: from.currentPosition
        session.player = player
        Casting.remoteName.value = null
        Casting.remoteVolume.value = null
        Casting.remoteSpeaker.value = null
        Casting.phoneSpeakerActive.value = null
        if (from is SpeakerPlayer) {
            if (stopThere) from.end()
            from.release()
        } else if (from is PhoneSpeakerPlayer) {
            if (stopThere) from.end()
            from.release()
        } else if (from === castPlayer && stopThere) {
            castEndedHere = true
            castContext?.sessionManager?.endCurrentSession(true)
        }
        if (items.isNotEmpty()) {
            player.shuffleModeEnabled = false
            player.setMediaItems(items.map { (it.song?.toMediaItem() ?: it).resolved() }, cur.coerceIn(0, items.size - 1), pos.coerceAtLeast(0))
            player.prepare()
            player.playWhenReady = resume
        }
    }

    fun setRemoteVolume(v: Int) {
        val p = session.player
        if (Casting.airplayActive.value != null) AirPlayOutput.setVolume(v / 100f)
        else if (p is SpeakerPlayer) p.setDeviceVolume(v, 0)
        else if (p is PhoneSpeakerPlayer) p.setDeviceVolume(v, 0)
        else if (p === castPlayer) castContext?.sessionManager?.currentCastSession?.let { runCatching { it.volume = v / 100.0 } }
        Casting.remoteVolume.value = v
    }

    private fun setUpCast() {
        runCatching {
            CastContext.getSharedInstance(this, Executors.newSingleThreadExecutor())
                .addOnSuccessListener { ctx ->
                    castContext = ctx
                    val cp = CastPlayer(ctx, TidepoolCastConverter())
                    cp.addListener(listener)
                    cp.setSessionAvailabilityListener(object : SessionAvailabilityListener {
                        override fun onCastSessionAvailable() {
                            scope.launch {
                                Casting.castKey = null
                                if (Casting.loadCastKey() == null) {
                                    Toasts.show("Couldn't reach Tidepool to start casting.")
                                    ctx.sessionManager.endCurrentSession(true)
                                    return@launch
                                }
                                val name = ctx.sessionManager.currentCastSession?.castDevice?.friendlyName ?: "Chromecast"
                                if (moveTo(cp, name)) {
                                    Casting.remoteVolume.value = ctx.sessionManager.currentCastSession?.volume?.let { (it * 100).toInt() }
                                }
                            }
                        }

                        override fun onCastSessionUnavailable() {
                            val byUser = castEndedHere
                            castEndedHere = false
                            if (session.player === cp) backHere(cp, resume = false, stopThere = false, snapshot = lastCast)
                            lastCast = null
                            if (!byUser) Toasts.show("The Chromecast disconnected.")
                        }
                    })
                    castPlayer = cp
                }
        }
    }

    /** After a restart, follow a speaker this person is still playing on. */
    private suspend fun rejoinSpeaker() {
        if (app.prefs.server.value == null) return
        Casting.refreshSpeakers()
        val d = Casting.speakers.value.firstOrNull { it.busy?.mine == true } ?: return
        if (session.player !== player) return
        lateinit var sp: SpeakerPlayer
        sp = SpeakerPlayer(d) { msg -> speakerLost(sp, msg) }
        val (items, _) = playOrder(player)
        if (sp.rejoin(items) && session.player === player) {
            player.pause()
            session.player = sp
            Casting.remoteName.value = d.name
            Casting.remoteSpeaker.value = d
        } else sp.release()
    }

    // MARK: Queue persistence (also used for system "resume playback")

    @Serializable private data class Saved(val songs: List<Song>, val index: Int, val positionMs: Long)

    private fun saveQueue() {
        val songs = (0 until player.mediaItemCount).mapNotNull { player.getMediaItemAt(it).song }.filterNot { it.isPreview }
        if (songs.isEmpty()) return
        val saved = Saved(songs, player.currentMediaItemIndex.coerceIn(0, songs.size - 1), player.currentPosition)
        app.prefs.putString("queue", json.encodeToString(Saved.serializer(), saved))
    }

    private fun loadSaved(): Saved? = app.prefs.getString("queue")?.let { runCatching { json.decodeFromString(Saved.serializer(), it) }.getOrNull() }

    private fun restoreQueue() {
        val s = loadSaved() ?: return
        player.setMediaItems(s.songs.map { it.toMediaItem().resolved() }, s.index, s.positionMs)
        player.prepare()
    }

    // MARK: Home-screen widget

    private var widgetArtKey: String? = null
    private var widgetArt: android.graphics.Bitmap? = null

    private fun updateWidget() {
        if (!::session.isInitialized) return
        val p = session.player
        val md = p.currentMediaItem?.mediaMetadata
        val key = md?.artworkUri?.toString()
        val playing = p.isPlaying || (p.playWhenReady && p.playbackState == Player.STATE_BUFFERING)
        NowPlayingWidget.push(this, NowPlayingWidget.State(md?.title?.toString(), md?.artist?.toString(), if (key == widgetArtKey) widgetArt else null, playing))
        if (md == null || key == widgetArtKey) return
        widgetArtKey = key
        widgetArt = null
        val future = runCatching { session.bitmapLoader.loadBitmapFromMetadata(md) }.getOrNull() ?: return
        future.addListener({
            val bmp = runCatching { future.get() }.getOrNull() ?: return@addListener
            if (widgetArtKey != key) return@addListener
            val side = 256
            widgetArt = if (bmp.width > side) android.graphics.Bitmap.createScaledBitmap(bmp, side, side * bmp.height / bmp.width.coerceAtLeast(1), true) else bmp
            updateWidget()
        }, androidx.core.content.ContextCompat.getMainExecutor(this))
    }

    // MARK: Now playing buttons (notification, lock screen, Android Auto)

    private val cmdFavorite = SessionCommand(CMD_FAVORITE, Bundle.EMPTY)
    private val cmdShuffle = SessionCommand(CMD_SHUFFLE, Bundle.EMPTY)
    private val cmdRepeat = SessionCommand(CMD_REPEAT, Bundle.EMPTY)
    private val cmdAddToPlaylist = SessionCommand(CMD_ADD_TO_PLAYLIST, Bundle.EMPTY)
    private val cmdMix = SessionCommand(CMD_MIX, Bundle.EMPTY)

    private fun buttons(): List<CommandButton> {
        val p = session.player
        val s = p.currentMediaItem?.song
        val out = mutableListOf<CommandButton>()
        if (s != null && !s.isRadio) {
            val fav = s.id in app.favorites.ids.value || s.id in lovedPreviews
            out += CommandButton.Builder(if (fav) CommandButton.ICON_HEART_FILLED else CommandButton.ICON_HEART_UNFILLED)
                .setDisplayName(if (fav) "Remove from favorites" else if (s.isPreview) "Love" else "Favorite")
                .setSessionCommand(cmdFavorite)
                .setSlots(CommandButton.SLOT_BACK_SECONDARY, CommandButton.SLOT_OVERFLOW)
                .build()
        }
        out += CommandButton.Builder(if (p.shuffleModeEnabled) CommandButton.ICON_SHUFFLE_ON else CommandButton.ICON_SHUFFLE_OFF)
            .setDisplayName(if (p.shuffleModeEnabled) "Shuffle on" else "Shuffle off")
            .setSessionCommand(cmdShuffle)
            .setSlots(CommandButton.SLOT_FORWARD_SECONDARY, CommandButton.SLOT_OVERFLOW)
            .build()
        if (s != null && !s.isRadio && !s.isPreview) {
            out += CommandButton.Builder(CommandButton.ICON_PLAYLIST_ADD)
                .setDisplayName("Add to car playlist")
                .setSessionCommand(cmdAddToPlaylist)
                .setSlots(CommandButton.SLOT_OVERFLOW)
                .build()
        }
        out += CommandButton.Builder(
            when (p.repeatMode) {
                Player.REPEAT_MODE_ALL -> CommandButton.ICON_REPEAT_ALL
                Player.REPEAT_MODE_ONE -> CommandButton.ICON_REPEAT_ONE
                else -> CommandButton.ICON_REPEAT_OFF
            },
        )
            .setDisplayName(when (p.repeatMode) { Player.REPEAT_MODE_ALL -> "Repeat all"; Player.REPEAT_MODE_ONE -> "Repeat one"; else -> "Repeat off" })
            .setSessionCommand(cmdRepeat)
            .setSlots(CommandButton.SLOT_OVERFLOW)
            .build()
        if (s != null && !s.isRadio && !s.isPreview) {
            out += CommandButton.Builder(CommandButton.ICON_RADIO)
                .setDisplayName("Song mix")
                .setSessionCommand(cmdMix)
                .setSlots(CommandButton.SLOT_OVERFLOW)
                .build()
        }
        return out
    }

    private fun refreshButtons() {
        if (::session.isInitialized) runCatching { session.setMediaButtonPreferences(buttons()) }
    }

    /** Discover songs loved from the car (they aren't Navidrome songs, so they can't be starred). */
    private val lovedPreviews = mutableSetOf<String>()

    private fun onCommand(action: String) {
        val p = session.player
        when (action) {
            CMD_FAVORITE -> {
                val s = p.currentMediaItem?.song ?: return
                if (s.isPreview) {
                    val tidalId = s.id.removePrefix("tidal-")
                    if (!lovedPreviews.add(s.id)) return
                    scope.launch {
                        runCatching {
                            app.api.call("/api/feedback", "POST", """{"trackId":"$tidalId","verdict":"love","source":"deck"}""")
                        }
                    }
                } else {
                    app.favorites.toggle(s.id, Favorites.Kind.SONG, s)
                }
            }
            CMD_SHUFFLE -> p.shuffleModeEnabled = !p.shuffleModeEnabled
            CMD_REPEAT -> p.repeatMode = when (p.repeatMode) {
                Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
                Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
                else -> Player.REPEAT_MODE_OFF
            }
            CMD_ADD_TO_PLAYLIST -> {
                val s = p.currentMediaItem?.song ?: return
                scope.launch { Toasts.show(Playlists.addToCar(s)) }
            }
            CMD_MIX -> {
                val s = p.currentMediaItem?.song ?: return
                scope.launch {
                    val more = runCatching { app.library.similar(s.id, 50) }.getOrDefault(emptyList()).filterNot { it.id == s.id }
                    if (more.isEmpty()) return@launch
                    // Keep the song playing and line its mix up after it.
                    val p2 = session.player
                    val at = p2.currentMediaItemIndex
                    if (p2.mediaItemCount > at + 1) p2.removeMediaItems(at + 1, p2.mediaItemCount)
                    if (at > 0) p2.removeMediaItems(0, at)
                    p2.shuffleModeEnabled = false
                    p2.addMediaItems(more.map { it.toMediaItem().resolved() })
                    app.prefs.putString("queue.context", "Mix · ${s.title}")
                }
            }
        }
        refreshButtons()
    }

    // MARK: Session callback

    private val callback = object : MediaLibrarySession.Callback {
        override fun onConnect(session: MediaSession, controller: MediaSession.ControllerInfo): MediaSession.ConnectionResult {
            val commands = MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS.buildUpon()
                .add(cmdFavorite).add(cmdShuffle).add(cmdRepeat).add(cmdAddToPlaylist).add(cmdMix)
                .build()
            return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                .setAvailableSessionCommands(commands)
                .setMediaButtonPreferences(buttons())
                .build()
        }

        override fun onCustomCommand(session: MediaSession, controller: MediaSession.ControllerInfo, customCommand: SessionCommand, args: Bundle): ListenableFuture<SessionResult> {
            onCommand(customCommand.customAction)
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
        }

        override fun onAddMediaItems(mediaSession: MediaSession, controller: MediaSession.ControllerInfo, mediaItems: MutableList<MediaItem>): ListenableFuture<MutableList<MediaItem>> =
            scope.future {
                val search = mediaItems.singleOrNull()?.requestMetadata?.searchQuery
                if (search != null) fromSearch(mediaItems[0]).toMutableList()
                else mediaItems.flatMap { expand(it).first }.toMutableList()
            }

        override fun onSetMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>,
            startIndex: Int,
            startPositionMs: Long,
        ): ListenableFuture<MediaItemsWithStartPosition> = scope.future {
            // "Hey Google, play … on Tidepool": the request carries the spoken words.
            if (mediaItems.size == 1 && mediaItems[0].requestMetadata.searchQuery != null) {
                MediaItemsWithStartPosition(fromSearch(mediaItems[0]), 0, C.TIME_UNSET)
            } else if (mediaItems.size == 1 && mediaItems[0].song == null) {
                // A pick from Android Auto (a song in a list, an album, "Shuffle") becomes its songs.
                val (items, at) = expand(mediaItems[0])
                autoplayedFrom.clear()
                MediaItemsWithStartPosition(items, at, C.TIME_UNSET)
            } else {
                MediaItemsWithStartPosition(mediaItems.map { it.resolved() }, startIndex, startPositionMs)
            }
        }

        override fun onPlaybackResumption(mediaSession: MediaSession, controller: MediaSession.ControllerInfo): ListenableFuture<MediaItemsWithStartPosition> {
            val s = loadSaved() ?: return Futures.immediateFailedFuture(UnsupportedOperationException())
            return Futures.immediateFuture(MediaItemsWithStartPosition(s.songs.map { it.toMediaItem().resolved() }, s.index, s.positionMs))
        }

        override fun onSearch(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, query: String, params: LibraryParams?): ListenableFuture<LibraryResult<Void>> {
            scope.launch {
                val n = runCatching { searchItems(query).size }.getOrDefault(0)
                session.notifySearchResultChanged(browser, query, n, params)
            }
            return Futures.immediateFuture(LibraryResult.ofVoid())
        }

        override fun onGetSearchResult(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, query: String, page: Int, pageSize: Int, params: LibraryParams?): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> =
            scope.future {
                LibraryResult.ofItemList(ImmutableList.copyOf(runCatching { searchItems(query) }.getOrDefault(emptyList())), params)
            }

        override fun onGetLibraryRoot(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, params: LibraryParams?): ListenableFuture<LibraryResult<MediaItem>> {
            val extras = Bundle().apply {
                putBoolean(CONTENT_STYLE_SUPPORTED, true)
                putInt(CONTENT_STYLE_BROWSABLE, STYLE_LIST)
                putInt(CONTENT_STYLE_PLAYABLE, STYLE_LIST)
                putBoolean("android.media.browse.SEARCH_SUPPORTED", true)
            }
            return Futures.immediateFuture(LibraryResult.ofItem(browsable(ROOT, "Tidepool"), LibraryParams.Builder().setExtras(extras).build()))
        }

        override fun onGetChildren(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, parentId: String, page: Int, pageSize: Int, params: LibraryParams?): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> =
            scope.future {
                val all = runCatching { children(parentId) }.getOrDefault(emptyList())
                val items = if (pageSize in 1 until Int.MAX_VALUE && page >= 0) all.drop(page * pageSize).take(pageSize) else all
                LibraryResult.ofItemList(ImmutableList.copyOf(items), params)
            }

        override fun onGetItem(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, mediaId: String): ListenableFuture<LibraryResult<MediaItem>> =
            scope.future {
                val songId = when {
                    mediaId.startsWith("ctx|") -> null
                    mediaId.startsWith(SONG_PREFIX) -> mediaId.removePrefix(SONG_PREFIX)
                    mediaId.contains(':') -> null
                    else -> mediaId
                }
                val song = songId?.let { runCatching { app.api.subsonic<SongBody>("getSong", mapOf("id" to it)).song }.getOrNull() }
                if (song != null) LibraryResult.ofItem(song.toMediaItem(), null) else LibraryResult.ofError(LibraryResult.RESULT_ERROR_BAD_VALUE)
            }
    }

    /** Google Assistant and voice search: resolve the words to songs, in order or shuffled. */
    private suspend fun fromSearch(item: MediaItem): List<MediaItem> {
        val req = MusicActions.parse(item.requestMetadata.searchQuery, item.requestMetadata.extras)
        val r = MusicActions.resolve(req)
        if (r == null) {
            Toasts.show("Couldn't find “${req.query}” in your library.")
            return emptyList()
        }
        app.prefs.putString("queue.context", if (r.mix) "Mix · ${r.title}" else r.title)
        autoplayedFrom.clear()
        val songs = if (r.shuffle) Shuffle.list(r.songs) else r.songs
        return songs.map { it.toMediaItem().resolved() }
    }

    /** Called by the play-from-search intent (MainActivity) with the same words. */
    fun playFromSearch(query: String?, extras: android.os.Bundle?) {
        scope.launch {
            val r = MusicActions.resolve(MusicActions.parse(query, extras))
            if (r == null) { Toasts.show("Couldn't find “${query ?: ""}” in your library."); return@launch }
            if (session.player !== player) playHere(resume = false)
            app.prefs.putString("queue.context", if (r.mix) "Mix · ${r.title}" else r.title)
            autoplayedFrom.clear()
            val songs = if (r.shuffle) Shuffle.list(r.songs) else r.songs
            player.shuffleModeEnabled = false
            player.setMediaItems(songs.map { it.toMediaItem().resolved() }, 0, 0)
            player.prepare()
            player.play()
        }
    }

    // MARK: Android Auto browse tree
    //
    // Four tabs: Home (shuffles and recent albums), Library (artists, albums, genres, favorites,
    // downloads), Playlists and Discover (fresh finds, mixes, radio). Every artist, album,
    // playlist and genre starts with a Shuffle item; tapping a song plays its list from there.

    private fun styled(browsable: Int, playable: Int = STYLE_LIST, group: String? = null) = Bundle().apply {
        putInt(CONTENT_STYLE_BROWSABLE, browsable)
        putInt(CONTENT_STYLE_PLAYABLE, playable)
        group?.let { putString(CONTENT_STYLE_GROUP, it) }
    }

    private fun grouped(group: String) = Bundle().apply { putString(CONTENT_STYLE_GROUP, group) }

    private fun shuffleItem(target: String, title: String = "Shuffle", subtitle: String? = null, group: String? = null) =
        browsable("$SHUFFLE_PREFIX$target", title, subtitle, playable = true, type = MediaMetadata.MEDIA_TYPE_PLAYLIST, extras = group?.let { grouped(it) })

    private fun albumItem(a: Album, group: String? = null) =
        browsable("$ALBUM_PREFIX${a.id}", a.name, a.artist, a.coverArt?.let { ArtProvider.cover(it) }, type = MediaMetadata.MEDIA_TYPE_ALBUM,
            extras = styled(STYLE_LIST, STYLE_LIST, group))

    private fun artistItem(a: Artist) =
        browsable("$ARTIST_PREFIX${a.id}", a.name, a.albumCount?.let { if (it == 1) "1 album" else "$it albums" }, a.coverArt?.let { ArtProvider.cover(it) },
            type = MediaMetadata.MEDIA_TYPE_ARTIST, extras = styled(STYLE_GRID, STYLE_LIST))

    private fun songItems(parent: String, songs: List<Song>) = songs.mapIndexed { i, s -> s.toBrowseItem(parent, i) }

    private suspend fun children(parentId: String): List<MediaItem> = when {
        parentId == ROOT -> listOf(
            browsable(TAB_HOME, "Home", extras = styled(STYLE_GRID)),
            browsable(TAB_LIBRARY, "Library", extras = styled(STYLE_LIST)),
            browsable(TAB_PLAYLISTS, "Playlists", extras = styled(STYLE_LIST)),
            browsable(TAB_DISCOVER, "Discover", extras = styled(STYLE_LIST)),
        )
        parentId == TAB_HOME -> buildList {
            add(shuffleItem(ALL, "Shuffle all", "Your whole library", group = "Play"))
            add(shuffleItem(FAVORITES, "Shuffle favorites", "Songs you've hearted", group = "Play"))
            runCatching { app.library.albums("recent", 12) }.getOrNull()?.forEach { add(albumItem(it, "Recently played")) }
            runCatching { app.library.albums("newest", 12) }.getOrNull()?.forEach { add(albumItem(it, "Recently added")) }
            runCatching { app.library.albums("frequent", 12) }.getOrNull()?.forEach { add(albumItem(it, "Most played")) }
            if (size <= 2) app.downloads.albums().take(20).forEach { add(browsable("$ALBUM_PREFIX${it.id}", it.name, it.artist, it.coverArt?.let { c -> ArtProvider.cover(c) }, extras = grouped("Downloaded"))) }
        }
        parentId == TAB_LIBRARY -> listOf(
            browsable(ARTISTS, "Artists", extras = styled(STYLE_LIST)),
            browsable(ALBUMS, "Albums", extras = styled(STYLE_GRID)),
            browsable(FAVORITES, "Favorite songs", extras = styled(STYLE_LIST)),
            browsable(GENRES, "Genres", extras = styled(STYLE_LIST)),
            browsable(DOWNLOADS, "Downloads", extras = styled(STYLE_GRID)),
        )
        parentId == ARTISTS -> app.library.artists().flatMap { it.artist.orEmpty() }.map { artistItem(it) }
        parentId == ALBUMS -> app.library.albums("alphabeticalByName", 500).map { albumItem(it) }
        parentId == GENRES -> app.library.genres().map {
            browsable("$GENRE_PREFIX${it.value}", it.value, it.albumCount?.let { n -> if (n == 1) "1 album" else "$n albums" }, extras = styled(STYLE_GRID))
        }
        parentId.startsWith(GENRE_PREFIX) -> {
            val g = parentId.removePrefix(GENRE_PREFIX)
            listOf(shuffleItem(parentId, "Shuffle $g")) + app.library.albumsByGenre(g).map { albumItem(it) }
        }
        parentId == FAVORITES -> {
            app.favorites.refresh()
            val songs = app.favorites.songs.value
            if (songs.isEmpty()) emptyList() else listOf(shuffleItem(FAVORITES)) + songItems(FAVORITES, songs)
        }
        parentId == DOWNLOADS -> {
            val all = app.downloads.allSongs()
            (if (all.isNotEmpty()) listOf(shuffleItem(DOWNLOADS, "Shuffle downloads")) else emptyList()) +
                app.downloads.albums().map { browsable("$ALBUM_PREFIX${it.id}", it.name, it.artist, it.coverArt?.let { c -> ArtProvider.cover(c) }, type = MediaMetadata.MEDIA_TYPE_ALBUM, extras = styled(STYLE_LIST)) }
        }
        // Names only, no covers: quicker to read while driving. Android Auto makes its own A–Z button
        // from the titles, so keep the list in the server's alphabetical order.
        parentId == TAB_PLAYLISTS -> app.library.playlists().filterNot { it.name.startsWith("⏳") }.map {
            browsable("$PLAYLIST_PREFIX${it.id}", it.name, "${it.songCount ?: 0} songs", type = MediaMetadata.MEDIA_TYPE_PLAYLIST, extras = styled(STYLE_LIST))
        }
        parentId == TAB_DISCOVER -> buildList {
            add(browsable(FRESH, "Fresh finds", "New songs picked for you", extras = styled(STYLE_LIST)))
            add(shuffleItem(MIX_FAVORITES, "Favorites mix", "Songs like the ones you love"))
            add(shuffleItem(MIX_NEW, "New music mix", "Recently added, shuffled"))
            val stations = runCatching { Radio.list() }.getOrDefault(emptyList())
            if (stations.isNotEmpty()) add(browsable(RADIO, "Radio", "${stations.size} stations", extras = styled(STYLE_GRID, STYLE_GRID)))
        }
        parentId == FRESH -> {
            val finds = runCatching { app.api.get<TPForYou>("/api/foryou").finds }.getOrDefault(emptyList())
            finds.mapIndexed { i, f ->
                val t = f.track
                MediaItem.Builder().setMediaId("ctx|$i|$FRESH").setMediaMetadata(
                    MediaMetadata.Builder().setTitle(t.fullTitle).setArtist(t.artistLine).setSubtitle(t.artistLine).setAlbumTitle(t.album?.title)
                        .setArtworkUri(t.album?.cover?.let { ArtProvider.image(it) }).setIsPlayable(true).setIsBrowsable(false)
                        .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC).build(),
                ).build()
            }
        }
        parentId == RADIO -> Radio.list().map { st ->
            MediaItem.Builder().setMediaId("$STATION_PREFIX${st.id}").setMediaMetadata(
                MediaMetadata.Builder().setTitle(st.name).setSubtitle(listOfNotNull(st.country, st.codec?.uppercase()).joinToString(" · ").ifEmpty { "Internet radio" })
                    .setArtworkUri(ArtProvider.radio(st.id)).setIsPlayable(true).setIsBrowsable(false)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_RADIO_STATION).build(),
            ).build()
        }
        parentId.startsWith(ARTIST_PREFIX) -> {
            val a = app.library.artist(parentId.removePrefix(ARTIST_PREFIX))
            val top = runCatching { app.library.topSongs(a.name) }.getOrDefault(emptyList())
            buildList {
                add(shuffleItem(parentId, "Shuffle ${a.name}"))
                if (top.isNotEmpty()) add(browsable("$TOP_PREFIX${a.id}", "Top songs", "${top.size} songs", extras = styled(STYLE_LIST)))
                a.album.orEmpty().sortedByDescending { it.year ?: 0 }.forEach { add(albumItem(it)) }
            }
        }
        parentId.startsWith(TOP_PREFIX) -> {
            val a = app.library.artist(parentId.removePrefix(TOP_PREFIX))
            songItems(parentId, app.library.topSongs(a.name))
        }
        parentId.startsWith(ALBUM_PREFIX) -> listOf(shuffleItem(parentId)) + songItems(parentId, albumSongs(parentId.removePrefix(ALBUM_PREFIX)))
        parentId.startsWith(PLAYLIST_PREFIX) -> {
            val songs = app.library.playlist(parentId.removePrefix(PLAYLIST_PREFIX)).entry.orEmpty()
            (if (songs.size > 1) listOf(shuffleItem(parentId)) else emptyList()) + songItems(parentId, songs)
        }
        else -> emptyList()
    }

    private suspend fun searchItems(query: String): List<MediaItem> {
        val found = app.library.search(query)
        return found.artist.orEmpty().take(4).map { artistItem(it) } +
            found.album.orEmpty().map { albumItem(it) } +
            found.song.orEmpty().map { s ->
                s.toMediaItem().buildUpon().setMediaId("$SONG_PREFIX${s.id}").build()
            }
    }

    private suspend fun albumSongs(id: String): List<Song> =
        runCatching { app.library.album(id).song.orEmpty() }.getOrNull()?.takeIf { it.isNotEmpty() }
            ?: app.downloads.allSongs().filter { it.albumId == id }.sortedWith(compareBy({ it.discNumber ?: 1 }, { it.track ?: 0 }))

    /** The songs behind a list in the browse tree, in order. */
    private suspend fun listSongs(parent: String): List<Song> = when {
        parent == ALL -> app.library.randomSongs(150)
        parent == FAVORITES -> { if (app.favorites.songs.value.isEmpty()) app.favorites.refresh(); app.favorites.songs.value }
        parent == DOWNLOADS -> app.downloads.allSongs()
        parent == MIX_FAVORITES -> {
            if (app.favorites.songs.value.isEmpty()) app.favorites.refresh()
            val seeds = app.favorites.songs.value.shuffled().take(4)
            val mix = seeds.flatMap { runCatching { app.library.similar(it.id, 25) }.getOrDefault(emptyList()) }
            (seeds + mix).distinctBy { it.id }
        }
        parent == MIX_NEW -> app.library.albums("newest", 25).flatMap { runCatching { app.library.album(it.id).song.orEmpty() }.getOrDefault(emptyList()) }
        parent == FRESH -> {
            val finds = runCatching { app.api.get<TPForYou>("/api/foryou").finds }.getOrDefault(emptyList())
            kotlinx.coroutines.coroutineScope {
                finds.take(30).map { f ->
                    async {
                        val t = f.track
                        val nd = t.lib?.takeIf { it.state == "full" }?.navidromeId
                        nd?.let { runCatching { app.api.subsonic<SongBody>("getSong", mapOf("id" to it)).song }.getOrNull() }
                            ?: runCatching {
                                val signed: TPSignedUrl = app.api.get("/api/preview/sign/${t.id}")
                                Song(id = "tidal-${t.id}", title = t.fullTitle, album = t.album?.title, artist = t.artistLine, duration = t.duration, externalUrl = signed.url, imageRef = t.album?.cover)
                            }.getOrNull()
                    }
                }.mapNotNull { it.await() }
            }
        }
        parent.startsWith(ALBUM_PREFIX) -> albumSongs(parent.removePrefix(ALBUM_PREFIX))
        parent.startsWith(PLAYLIST_PREFIX) -> app.library.playlist(parent.removePrefix(PLAYLIST_PREFIX)).entry.orEmpty()
        parent.startsWith(ARTIST_PREFIX) -> app.library.artistSongs(parent.removePrefix(ARTIST_PREFIX))
        parent.startsWith(TOP_PREFIX) -> app.library.topSongs(app.library.artist(parent.removePrefix(TOP_PREFIX)).name)
        parent.startsWith(GENRE_PREFIX) -> app.library.songsByGenre(parent.removePrefix(GENRE_PREFIX), 300)
        else -> emptyList()
    }

    private fun contextTitle(parent: String): String = when {
        parent == ALL -> "Shuffle all"
        parent == FAVORITES -> "Favorites"
        parent == DOWNLOADS -> "Downloads"
        parent == MIX_FAVORITES -> "Favorites mix"
        parent == MIX_NEW -> "New music mix"
        parent == FRESH -> "Fresh finds"
        parent.startsWith(GENRE_PREFIX) -> parent.removePrefix(GENRE_PREFIX)
        else -> "Android Auto"
    }

    /** Turns a pick from the browse tree into playable, resolved items and where to start. */
    private suspend fun expand(item: MediaItem): Pair<List<MediaItem>, Int> {
        if (item.song != null) return listOf(item.resolved()) to 0
        val id = item.mediaId
        val resolved: (List<Song>) -> List<MediaItem> = { songs -> songs.map { it.toMediaItem().resolved() } }
        return when {
            id.startsWith("ctx|") -> {
                val parts = id.split('|', limit = 3)
                val index = parts.getOrNull(1)?.toIntOrNull() ?: 0
                val parent = parts.getOrNull(2) ?: return emptyList<MediaItem>() to 0
                val songs = listSongs(parent)
                app.prefs.putString("queue.context", contextTitle(parent))
                resolved(songs) to index.coerceIn(0, (songs.size - 1).coerceAtLeast(0))
            }
            id.startsWith(SHUFFLE_PREFIX) -> {
                val parent = id.removePrefix(SHUFFLE_PREFIX)
                val songs = listSongs(parent)
                app.prefs.putString("queue.context", "Shuffle · ${contextTitle(parent)}")
                // Shuffle mode goes on once the queue is in, so the shuffle button shows it and can turn it off.
                shuffleOnLoad = true
                resolved(songs) to if (songs.isEmpty()) 0 else (songs.indices).random()
            }
            id.startsWith(STATION_PREFIX) -> {
                val st = Radio.list().firstOrNull { it.id == id.removePrefix(STATION_PREFIX) } ?: return emptyList<MediaItem>() to 0
                app.prefs.putString("queue.context", "Radio")
                resolved(listOf(Song.radio(st))) to 0
            }
            id.startsWith(ALBUM_PREFIX) || id.startsWith(PLAYLIST_PREFIX) -> resolved(listSongs(id)) to 0
            else -> {
                // A single song (search result or voice): the song, then songs like it.
                val songId = id.removePrefix(SONG_PREFIX)
                val s = runCatching { app.api.subsonic<SongBody>("getSong", mapOf("id" to songId)).song }.getOrNull() ?: return emptyList<MediaItem>() to 0
                val more = runCatching { app.library.similar(s.id, 30) }.getOrDefault(emptyList()).filterNot { it.id == s.id }
                app.prefs.putString("queue.context", "Mix · ${s.title}")
                resolved(listOf(s) + more) to 0
            }
        }
    }

    /** Set by "Shuffle …" picks: turn shuffle on once the new queue is in place. */
    private var shuffleOnLoad = false

    companion object {
        /** The running service, for the "Play on" sheet (same process). */
        @Volatile var instance: PlaybackService? = null
            private set
        const val ROOT = "root"
        const val TAB_HOME = "tab:home"
        const val TAB_LIBRARY = "tab:library"
        const val TAB_PLAYLISTS = "tab:playlists"
        const val TAB_DISCOVER = "tab:discover"
        const val ALL = "all"
        const val ARTISTS = "artists"
        const val ALBUMS = "albums"
        const val GENRES = "genres"
        const val FAVORITES = "favorites"
        const val DOWNLOADS = "downloads"
        const val FRESH = "fresh"
        const val RADIO = "radio"
        const val MIX_FAVORITES = "mix:favorites"
        const val MIX_NEW = "mix:new"
        const val SHUFFLE_PREFIX = "shuffle|"
        const val ALBUM_PREFIX = "album:"
        const val PLAYLIST_PREFIX = "playlist:"
        const val ARTIST_PREFIX = "artist:"
        const val TOP_PREFIX = "top:"
        const val GENRE_PREFIX = "genre:"
        const val STATION_PREFIX = "station:"
        const val SONG_PREFIX = "song:"

        const val CMD_FAVORITE = "tidepool.favorite"
        const val CMD_SHUFFLE = "tidepool.shuffle"
        const val CMD_REPEAT = "tidepool.repeat"
        const val CMD_ADD_TO_PLAYLIST = "tidepool.addToPlaylist"
        const val CMD_MIX = "tidepool.mix"

        // Android Auto content styles.
        private const val CONTENT_STYLE_SUPPORTED = "android.media.browse.CONTENT_STYLE_SUPPORTED"
        private const val CONTENT_STYLE_BROWSABLE = "android.media.browse.CONTENT_STYLE_BROWSABLE_HINT"
        private const val CONTENT_STYLE_PLAYABLE = "android.media.browse.CONTENT_STYLE_PLAYABLE_HINT"
        private const val CONTENT_STYLE_GROUP = "android.media.browse.CONTENT_STYLE_GROUP_TITLE_HINT"
        private const val STYLE_LIST = 1
        private const val STYLE_GRID = 2
    }
}
