package app.tidepool.android.cast

import android.content.Context
import android.net.wifi.WifiManager
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.DeviceInfo
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.SimpleBasePlayer
import androidx.media3.common.util.UnstableApi
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Toasts
import app.tidepool.android.core.json
import app.tidepool.android.playback.song
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

@Serializable private data class MediaRequest(val ids: List<String>, val sinks: List<String>)
@Serializable data class CastMedia(val id: String, val uri: String, val meta: String, val duration: Double = 0.0, val mime: String = "")
@Serializable private data class MediaAnswer(val items: List<CastMedia> = emptyList())

/**
 * Plays the queue on a renderer the phone drives itself: one Tidepool's server can't reach (a
 * friend's house, a hotel). Tidepool still serves the songs (signed links on the address the
 * phone uses, so it works from anywhere); the phone tells the renderer what to play, hands it the
 * next song for gapless playback, and follows it. The phone has to stay on the same network.
 */
@OptIn(UnstableApi::class)
class PhoneSpeakerPlayer(
    val renderer: PhoneRenderer,
    private val onLost: (message: String?) -> Unit,
) : SimpleBasePlayer(Looper.getMainLooper()) {
    private val app get() = TidepoolApp.instance
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var items = mutableListOf<Pair<Long, MediaItem>>()
    private var nextUid = 1L
    private var index = 0
    private var posMs = 0L
    private var posAt = SystemClock.elapsedRealtime()
    private var durationMs = 0L
    private var playWhenReady = false
    private var playbackState = Player.STATE_IDLE
    private var volume = 30
    private var volumeKnown = false
    private var volumeSend: Job? = null
    private var released = false

    private var currentUri: String? = null
    private var nextUri: String? = null
    private var nextIndex: Int? = null
    private var loadToken = 0
    private var loading = false
    private var wasPlaying = false
    private var userStopped = false
    private var lastPos = 0.0
    private var polls = 0
    private var failures = 0
    private var poll: Job? = null
    private val media = HashMap<String, CastMedia>()

    private val wakeLock: PowerManager.WakeLock? = runCatching {
        (app.getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tidepool:phone-speaker").apply { setReferenceCounted(false) }
    }.getOrNull()
    private val wifiLock: WifiManager.WifiLock? = runCatching {
        @Suppress("DEPRECATION")
        (app.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "tidepool:phone-speaker").apply { setReferenceCounted(false) }
    }.getOrNull()

    val name: String get() = renderer.name

    private fun now() = SystemClock.elapsedRealtime()
    private fun currentPos(): Long = if (playWhenReady && playbackState == Player.STATE_READY) posMs + (now() - posAt) else posMs
    private fun setPos(ms: Long) { posMs = ms.coerceAtLeast(0); posAt = now() }

    private fun holdLocks(on: Boolean) {
        runCatching {
            if (on) {
                wakeLock?.let { if (!it.isHeld) it.acquire(6 * 3600_000L) }
                wifiLock?.let { if (!it.isHeld) it.acquire() }
            } else {
                wakeLock?.let { if (it.isHeld) it.release() }
                wifiLock?.let { if (it.isHeld) it.release() }
            }
        }
    }

    override fun getState(): State {
        val cmds = Player.Commands.Builder().addAll(
            Player.COMMAND_PLAY_PAUSE, Player.COMMAND_PREPARE, Player.COMMAND_STOP, Player.COMMAND_RELEASE,
            Player.COMMAND_SEEK_TO_DEFAULT_POSITION, Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM,
            Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM, Player.COMMAND_SEEK_TO_PREVIOUS,
            Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM, Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_MEDIA_ITEM,
            Player.COMMAND_SET_MEDIA_ITEM, Player.COMMAND_CHANGE_MEDIA_ITEMS,
            Player.COMMAND_GET_CURRENT_MEDIA_ITEM, Player.COMMAND_GET_TIMELINE, Player.COMMAND_GET_METADATA,
        )
        if (renderer.renderingControl != null && volumeKnown) {
            cmds.addAll(
                Player.COMMAND_GET_DEVICE_VOLUME, Player.COMMAND_SET_DEVICE_VOLUME, Player.COMMAND_SET_DEVICE_VOLUME_WITH_FLAGS,
                Player.COMMAND_ADJUST_DEVICE_VOLUME, Player.COMMAND_ADJUST_DEVICE_VOLUME_WITH_FLAGS,
            )
        }
        val playlist = items.mapIndexed { i, (uid, item) ->
            val d = if (i == index && durationMs > 0) durationMs * 1000 else ((item.song?.duration ?: 0) * 1_000_000L)
            MediaItemData.Builder(uid)
                .setMediaItem(item)
                .setDurationUs(d.takeIf { it > 0 } ?: C.TIME_UNSET)
                .setIsSeekable(true)
                .build()
        }
        val b = State.Builder()
            .setAvailableCommands(cmds.build())
            .setPlaylist(playlist)
            .setPlayWhenReady(playWhenReady, Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST)
            .setPlaybackState(if (items.isEmpty()) Player.STATE_IDLE else playbackState)
            .setDeviceInfo(DeviceInfo.Builder(DeviceInfo.PLAYBACK_TYPE_REMOTE).setMaxVolume(100).build())
            .setDeviceVolume(volume.coerceIn(0, 100))
        if (items.isNotEmpty()) {
            b.setCurrentMediaItemIndex(index.coerceIn(0, items.size - 1))
            val p = currentPos()
            b.setContentPositionMs(
                if (playWhenReady && playbackState == Player.STATE_READY) PositionSupplier.getExtrapolating(p, 1f) else PositionSupplier.getConstant(p),
            )
        }
        return b.build()
    }

    // MARK: Songs for the renderer

    private fun idAt(i: Int): String? = items.getOrNull(i)?.second?.song?.takeIf { !it.isPreview }?.id

    /** Links and metadata from Tidepool for song `i` (and the one after it, to save a trip). */
    private suspend fun mediaAt(i: Int): CastMedia? {
        val id = idAt(i) ?: return null
        media[id]?.let { return it }
        val ids = listOfNotNull(id, idAt(i + 1)).distinct()
        val r = app.api.post<MediaAnswer>("/api/cast/media", json.encodeToString(MediaRequest.serializer(), MediaRequest(ids, renderer.sinks)))
        r.items.forEach { media[it.id] = it }
        if (media.size > 200) media.keys.take(100).forEach { media.remove(it) }
        return media[id]
    }

    private suspend fun <T> io(block: () -> T): T = withContext(Dispatchers.IO) { block() }

    /** Put song `i` on the renderer and start it, retrying while it wakes up. */
    private fun load(i: Int, positionMs: Long = 0) {
        val token = ++loadToken
        index = i.coerceIn(0, (items.size - 1).coerceAtLeast(0))
        setPos(positionMs)
        playWhenReady = true
        playbackState = Player.STATE_BUFFERING
        nextUri = null
        nextIndex = null
        wasPlaying = false
        userStopped = false
        lastPos = 0.0
        loading = true
        holdLocks(true)
        invalidateState()
        scope.launch {
            try {
                // Discover previews can't go to a speaker: skip ahead to the next library song.
                var at = index
                while (at < items.size && idAt(at) == null) at++
                if (at >= items.size) {
                    Toasts.show("Only songs in your library can play on $name.")
                    finish()
                    return@launch
                }
                if (at != index) { index = at; setPos(0) }
                val m = mediaAt(index) ?: throw UpnpFault(null, "Couldn't get that song from Tidepool.")
                if (token != loadToken) return@launch
                durationMs = (m.duration * 1000).toLong()
                currentUri = m.uri
                io { runCatching { PhoneUpnp.av(renderer, "Stop") } }
                io { PhoneUpnp.av(renderer, "SetAVTransportURI", "CurrentURI" to m.uri, "CurrentURIMetaData" to m.meta) }
                var last: Exception? = null
                for (attempt in 0 until 8) {
                    if (token != loadToken) return@launch
                    try {
                        io { PhoneUpnp.av(renderer, "Play", "Speed" to "1") }
                        last = null
                        break
                    } catch (e: Exception) {
                        last = e
                        delay(2500) // 701 while a receiver wakes from standby
                    }
                }
                last?.let { throw it }
                if (positionMs > 2000) {
                    delay(800)
                    io { runCatching { PhoneUpnp.av(renderer, "Seek", "Unit" to "REL_TIME", "Target" to PhoneUpnp.hms(positionMs / 1000.0)) } }
                }
                if (token != loadToken) return@launch
                loading = false
                playbackState = Player.STATE_READY
                invalidateState()
            } catch (e: Exception) {
                if (token != loadToken) return@launch
                loading = false
                playWhenReady = false
                playbackState = Player.STATE_READY
                holdLocks(false)
                invalidateState()
                Toasts.show("Couldn't play on $name: ${e.message}")
            }
        }
        startPolling()
    }

    private fun finish() {
        loading = false
        playWhenReady = false
        playbackState = Player.STATE_ENDED
        holdLocks(false)
        invalidateState()
    }

    private suspend fun prepareNext() {
        if (!renderer.canNext || nextUri != null || currentPos() < 3000) return
        var n = index + 1
        while (n < items.size && idAt(n) == null) n++
        if (n >= items.size) return
        val m = runCatching { mediaAt(n) }.getOrNull() ?: return
        try {
            io { PhoneUpnp.av(renderer, "SetNextAVTransportURI", "NextURI" to m.uri, "NextURIMetaData" to m.meta) }
            nextUri = m.uri
            nextIndex = n
        } catch (_: Exception) {
            // Listed but not really supported: start songs ourselves.
        }
    }

    private fun sameUri(a: String, b: String): Boolean =
        a == b || runCatching { java.net.URLDecoder.decode(a.replace("&amp;", "&"), "UTF-8") == java.net.URLDecoder.decode(b.replace("&amp;", "&"), "UTF-8") }.getOrDefault(false)

    private fun startPolling() {
        if (poll?.isActive == true) return
        poll = scope.launch {
            while (isActive) {
                delay(if (playWhenReady) 1000 else 3000)
                if (loading) continue
                try {
                    val ti = io { PhoneUpnp.av(renderer, "GetTransportInfo") }
                    val pi = io { PhoneUpnp.av(renderer, "GetPositionInfo") }
                    failures = 0
                    if (polls++ % 5 == 0 && renderer.renderingControl != null && volumeSend?.isActive != true) {
                        io { runCatching { PhoneUpnp.rc(renderer, "GetVolume")["CurrentVolume"]?.toIntOrNull() }.getOrNull() }?.let {
                            volume = it; volumeKnown = true; Casting.remoteVolume.value = it
                        }
                    }
                    follow(ti["CurrentTransportState"].orEmpty(), pi["TrackURI"].orEmpty(), PhoneUpnp.parseHms(pi["RelTime"]), PhoneUpnp.parseHms(pi["TrackDuration"]))
                } catch (_: Exception) {
                    if (++failures >= 8) {
                        onLost("Lost touch with $name.")
                        return@launch
                    }
                }
            }
        }
    }

    private suspend fun follow(t: String, trackUri: String, rel: Double, dur: Double) {
        val nu = nextUri
        val ni = nextIndex
        if (nu != null && ni != null && trackUri.isNotEmpty() && sameUri(trackUri, nu)) {
            // It moved on to the song we lined up (gapless).
            index = ni
            currentUri = nu
            nextUri = null
            nextIndex = null
            lastPos = 0.0
            durationMs = ((items.getOrNull(index)?.second?.song?.duration ?: 0) * 1000L)
        } else if (trackUri.isNotEmpty() && currentUri != null && !sameUri(trackUri, currentUri!!) && t == "PLAYING") {
            onLost("Something else is playing on $name now.")
            return
        }
        when (t) {
            "PLAYING" -> {
                playWhenReady = true
                playbackState = Player.STATE_READY
                wasPlaying = true
                lastPos = rel
                if (dur > 0) durationMs = (dur * 1000).toLong()
                setPos((rel * 1000).toLong())
                holdLocks(true)
                prepareNext()
            }
            "PAUSED_PLAYBACK" -> {
                playWhenReady = false
                playbackState = Player.STATE_READY
                if (rel > 0) setPos((rel * 1000).toLong())
            }
            "TRANSITIONING" -> playbackState = Player.STATE_BUFFERING
            "STOPPED", "NO_MEDIA_PRESENT" -> {
                val d = durationMs / 1000.0
                val nearEnd = d > 0 && lastPos >= d - 6
                if (wasPlaying && !userStopped && nearEnd) {
                    var n = index + 1
                    while (n < items.size && idAt(n) == null) n++
                    if (n < items.size) { load(n); return }
                    finish()
                    return
                }
                playWhenReady = false
                playbackState = Player.STATE_READY
                holdLocks(false)
            }
        }
        invalidateState()
    }

    private fun send(block: () -> Unit) {
        scope.launch { io { runCatching(block) }.onFailure { Toasts.show(it.message ?: "$name didn't answer.") } }
    }

    // MARK: Player commands

    override fun handleSetMediaItems(mediaItems: MutableList<MediaItem>, startIndex: Int, startPositionMs: Long): ListenableFuture<*> {
        items = mediaItems.map { nextUid++ to it }.toMutableList()
        if (items.isEmpty()) return Futures.immediateVoidFuture()
        load(if (startIndex == C.INDEX_UNSET) 0 else startIndex, if (startPositionMs == C.TIME_UNSET) 0 else startPositionMs)
        return Futures.immediateVoidFuture()
    }

    override fun handlePrepare(): ListenableFuture<*> = Futures.immediateVoidFuture()

    override fun handleSetPlayWhenReady(playWhenReady: Boolean): ListenableFuture<*> {
        if (this.playWhenReady == playWhenReady || loading) return Futures.immediateVoidFuture()
        setPos(currentPos())
        this.playWhenReady = playWhenReady
        if (playWhenReady) {
            if (playbackState == Player.STATE_ENDED || (!wasPlaying && currentUri == null)) load(index, posMs)
            else { userStopped = false; holdLocks(true); send { PhoneUpnp.av(renderer, "Play", "Speed" to "1") } }
        } else {
            send { runCatching { PhoneUpnp.av(renderer, "Pause") }.getOrElse { userStopped = true; PhoneUpnp.av(renderer, "Stop") } }
        }
        return Futures.immediateVoidFuture()
    }

    override fun handleSeek(mediaItemIndex: Int, positionMs: Long, seekCommand: Int): ListenableFuture<*> {
        val pos = if (positionMs == C.TIME_UNSET) 0L else positionMs
        if (mediaItemIndex != index && mediaItemIndex in items.indices) {
            load(mediaItemIndex, pos)
        } else {
            setPos(pos)
            lastPos = pos / 1000.0
            send { PhoneUpnp.av(renderer, "Seek", "Unit" to "REL_TIME", "Target" to PhoneUpnp.hms(pos / 1000.0)) }
        }
        return Futures.immediateVoidFuture()
    }

    private fun currentUid(): Long? = items.getOrNull(index)?.first

    private fun afterEdit(cur: Long?) {
        val i = items.indexOfFirst { it.first == cur }
        nextUri = null
        nextIndex = null
        if (i >= 0) index = i
        else if (items.isNotEmpty()) load(index.coerceIn(0, items.size - 1))
    }

    override fun handleAddMediaItems(index: Int, mediaItems: MutableList<MediaItem>): ListenableFuture<*> {
        val cur = currentUid()
        items.addAll(index.coerceIn(0, items.size), mediaItems.map { nextUid++ to it })
        afterEdit(cur)
        return Futures.immediateVoidFuture()
    }

    override fun handleRemoveMediaItems(fromIndex: Int, toIndex: Int): ListenableFuture<*> {
        val cur = currentUid()
        repeat(toIndex - fromIndex) { if (fromIndex < items.size) items.removeAt(fromIndex) }
        if (cur != null && items.none { it.first == cur }) index = fromIndex
        afterEdit(cur)
        return Futures.immediateVoidFuture()
    }

    override fun handleMoveMediaItems(fromIndex: Int, toIndex: Int, newIndex: Int): ListenableFuture<*> {
        val cur = currentUid()
        val moving = items.subList(fromIndex, toIndex).toList()
        repeat(toIndex - fromIndex) { items.removeAt(fromIndex) }
        items.addAll(newIndex.coerceIn(0, items.size), moving)
        afterEdit(cur)
        return Futures.immediateVoidFuture()
    }

    override fun handleStop(): ListenableFuture<*> {
        playWhenReady = false
        playbackState = Player.STATE_IDLE
        userStopped = true
        send { PhoneUpnp.av(renderer, "Stop") }
        holdLocks(false)
        return Futures.immediateVoidFuture()
    }

    override fun handleRelease(): ListenableFuture<*> {
        released = true
        poll?.cancel()
        scope.cancel()
        holdLocks(false)
        return Futures.immediateVoidFuture()
    }

    override fun handleSetDeviceVolume(deviceVolume: Int, flags: Int): ListenableFuture<*> {
        volume = deviceVolume.coerceIn(0, 100)
        volumeKnown = true
        Casting.remoteVolume.value = volume
        if (volumeSend?.isActive != true) {
            volumeSend = scope.launch {
                var last = -1
                while (volume != last) {
                    last = volume
                    val v = last
                    io { runCatching { PhoneUpnp.rc(renderer, "SetVolume", "DesiredVolume" to v.toString()) } }
                    delay(120)
                }
            }
        }
        return Futures.immediateVoidFuture()
    }

    override fun handleIncreaseDeviceVolume(flags: Int): ListenableFuture<*> = handleSetDeviceVolume(volume + 5, flags)
    override fun handleDecreaseDeviceVolume(flags: Int): ListenableFuture<*> = handleSetDeviceVolume(volume - 5, flags)

    /** Stop on the renderer (the music came back to the phone, or went elsewhere). */
    fun end() {
        if (released) return
        poll?.cancel()
        loadToken++
        holdLocks(false)
        app.scope.launch {
            withContext(NonCancellable + Dispatchers.IO) { runCatching { PhoneUpnp.av(renderer, "Stop") } }
        }
    }
}
