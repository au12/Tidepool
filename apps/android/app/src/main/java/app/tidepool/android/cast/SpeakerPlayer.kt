package app.tidepool.android.cast

import android.os.Looper
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.DeviceInfo
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.SimpleBasePlayer
import androidx.media3.common.util.UnstableApi
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.ApiException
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
import kotlinx.serialization.encodeToString

@Serializable private data class PlayBody(val queue: List<String>, val index: Int, val position: Double? = null)
@Serializable private data class QueueBody(val queue: List<String>, val index: Int)
@Serializable private data class ControlBody(val action: String, val value: Double? = null)

/**
 * Plays the queue on a UPnP/DLNA speaker through Tidepool's /api/cast/devices/:id. The server
 * fetches the music, wakes the receiver, lines up the next song gaplessly and scrobbles, so the
 * speaker keeps going with the phone asleep. This player mirrors it for the media session, so the
 * notification, lock screen and app controls all work unchanged.
 */
@OptIn(UnstableApi::class)
class SpeakerPlayer(
    val device: CastDevice,
    private val onLost: (message: String?) -> Unit,
) : SimpleBasePlayer(Looper.getMainLooper()) {
    private val app get() = TidepoolApp.instance
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var items = mutableListOf<Pair<Long, MediaItem>>()
    private var nextUid = 1L
    private var index = 0
    private var posMs = 0L
    private var posAt = SystemClock.elapsedRealtime()
    private var playWhenReady = false
    private var playbackState = Player.STATE_IDLE
    private var volume = 30
    private var volumeKnown = false
    private var volumeSend: Job? = null
    private var sent: List<String> = emptyList()
    private var quietUntil = 0L
    private var poll: Job? = null
    private var missing = 0
    private var released = false
    /** The last Play request got no answer in time; say so if the speaker never shows up playing. */
    private var playUnanswered = false

    private val path = "/api/cast/devices/${java.net.URLEncoder.encode(device.id, "UTF-8")}"

    private fun now() = SystemClock.elapsedRealtime()
    private fun currentPos(): Long = if (playWhenReady && playbackState == Player.STATE_READY) posMs + (now() - posAt) else posMs
    private fun setPos(ms: Long) { posMs = ms.coerceAtLeast(0); posAt = now() }

    override fun getState(): State {
        val cmds = Player.Commands.Builder().addAll(
            Player.COMMAND_PLAY_PAUSE, Player.COMMAND_PREPARE, Player.COMMAND_STOP, Player.COMMAND_RELEASE,
            Player.COMMAND_SEEK_TO_DEFAULT_POSITION, Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM,
            Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM, Player.COMMAND_SEEK_TO_PREVIOUS,
            Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM, Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_MEDIA_ITEM,
            Player.COMMAND_SET_MEDIA_ITEM, Player.COMMAND_CHANGE_MEDIA_ITEMS,
            Player.COMMAND_GET_CURRENT_MEDIA_ITEM, Player.COMMAND_GET_TIMELINE, Player.COMMAND_GET_METADATA,
        )
        // The system volume buttons and panel drive the speaker once its volume is known.
        if (device.hasVolume && volumeKnown) {
            cmds.addAll(
                Player.COMMAND_GET_DEVICE_VOLUME, Player.COMMAND_SET_DEVICE_VOLUME, Player.COMMAND_SET_DEVICE_VOLUME_WITH_FLAGS,
                Player.COMMAND_ADJUST_DEVICE_VOLUME, Player.COMMAND_ADJUST_DEVICE_VOLUME_WITH_FLAGS,
            )
        }
        val playlist = items.map { (uid, item) ->
            MediaItemData.Builder(uid)
                .setMediaItem(item)
                .setDurationUs(((item.song?.duration ?: 0) * 1_000_000L).takeIf { it > 0 } ?: C.TIME_UNSET)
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

    // MARK: The speaker's queue (Navidrome songs only; Discover previews can't go to a speaker)

    private fun castable(): Pair<List<String>, Int>? {
        val ids = mutableListOf<String>()
        var at = -1
        items.forEachIndexed { i, (_, item) ->
            val s = item.song ?: return@forEachIndexed
            if (s.isPreview) return@forEachIndexed
            if (i == index) at = ids.size
            ids += s.id
        }
        if (ids.isEmpty()) return null
        if (at < 0) at = items.take(index).count { it.second.song?.isPreview == false }.coerceAtMost(ids.size - 1)
        return ids to at
    }

    private suspend fun control(action: String, value: Double? = null) {
        quietUntil = now() + 1500
        runCatching {
            app.api.post<CastStateEnvelope>("$path/control", json.encodeToString(ControlBody(action, value)))
        }.onSuccess { r -> r.state?.let { apply(it) } }
            .onFailure { Toasts.show(it.message ?: "${device.name} didn't answer.") }
    }

    private fun sendPlay(position: Long) {
        val c = castable() ?: run { Toasts.show("Only songs in your library can play on ${device.name}."); return }
        sent = c.first
        quietUntil = now() + 3000
        scope.launch {
            runCatching {
                app.api.post<CastStateEnvelope>("$path/play", json.encodeToString(PlayBody(c.first, c.second, if (position > 1000) position / 1000.0 else null)))
            }.onSuccess { r -> r.state?.let { apply(it) } }
                .onFailure {
                    // A slow answer (a receiver waking from standby) isn't a refusal: Tidepool keeps
                    // starting it, so follow /state, which lets go if nothing turns up there.
                    if (it is ApiException.Offline) playUnanswered = true
                    else onLost("Couldn't play on ${device.name}: ${it.message}")
                }
        }
        startPolling()
    }

    private fun sendQueue() {
        val c = castable() ?: return
        sent = c.first
        scope.launch {
            runCatching { app.api.post<CastStateEnvelope>("$path/queue", json.encodeToString(QueueBody(c.first, c.second))) }
        }
    }

    // MARK: Player commands

    override fun handleSetMediaItems(mediaItems: MutableList<MediaItem>, startIndex: Int, startPositionMs: Long): ListenableFuture<*> {
        items = mediaItems.map { nextUid++ to it }.toMutableList()
        index = if (startIndex == C.INDEX_UNSET) 0 else startIndex.coerceIn(0, (items.size - 1).coerceAtLeast(0))
        setPos(if (startPositionMs == C.TIME_UNSET) 0 else startPositionMs)
        playWhenReady = true
        playbackState = Player.STATE_BUFFERING
        if (items.isNotEmpty()) sendPlay(posMs)
        return Futures.immediateVoidFuture()
    }

    override fun handlePrepare(): ListenableFuture<*> = Futures.immediateVoidFuture()

    override fun handleSetPlayWhenReady(playWhenReady: Boolean): ListenableFuture<*> {
        if (this.playWhenReady == playWhenReady) return Futures.immediateVoidFuture()
        setPos(currentPos())
        this.playWhenReady = playWhenReady
        // Right after a load the speaker is already starting: don't send a second Play.
        if (now() < quietUntil && playWhenReady) return Futures.immediateVoidFuture()
        scope.launch { control(if (playWhenReady) "play" else "pause") }
        return Futures.immediateVoidFuture()
    }

    override fun handleSeek(mediaItemIndex: Int, positionMs: Long, seekCommand: Int): ListenableFuture<*> {
        val pos = if (positionMs == C.TIME_UNSET) 0L else positionMs
        if (mediaItemIndex != index && mediaItemIndex in items.indices) {
            index = mediaItemIndex
            setPos(pos)
            playbackState = Player.STATE_BUFFERING
            playWhenReady = true
            val c = castable()
            scope.launch {
                if (c != null && c.first == sent) control("index", c.second.toDouble()) else sendPlay(pos)
                if (pos > 1000) control("seek", pos / 1000.0)
            }
        } else {
            setPos(pos)
            scope.launch { control("seek", pos / 1000.0) }
        }
        return Futures.immediateVoidFuture()
    }

    private fun afterEdit(currentUid: Long?) {
        val i = items.indexOfFirst { it.first == currentUid }
        if (i >= 0) {
            index = i
            sendQueue()
        } else if (items.isNotEmpty()) {
            index = index.coerceIn(0, items.size - 1)
            setPos(0)
            sendPlay(0)
        }
    }

    private fun currentUid(): Long? = items.getOrNull(index)?.first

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
        scope.launch { control("stop") }
        return Futures.immediateVoidFuture()
    }

    override fun handleRelease(): ListenableFuture<*> {
        released = true
        poll?.cancel()
        scope.cancel()
        return Futures.immediateVoidFuture()
    }

    override fun handleSetDeviceVolume(deviceVolume: Int, flags: Int): ListenableFuture<*> {
        volume = deviceVolume.coerceIn(0, 100)
        volumeKnown = true
        Casting.remoteVolume.value = volume
        // Buttons and sliders send many steps: send the newest one, a few times a second at most.
        if (volumeSend?.isActive != true) {
            volumeSend = scope.launch {
                var last = -1
                while (volume != last) {
                    last = volume
                    control("volume", last.toDouble())
                    delay(120)
                }
            }
        }
        return Futures.immediateVoidFuture()
    }

    override fun handleIncreaseDeviceVolume(flags: Int): ListenableFuture<*> = handleSetDeviceVolume(volume + 5, flags)
    override fun handleDecreaseDeviceVolume(flags: Int): ListenableFuture<*> = handleSetDeviceVolume(volume - 5, flags)

    /** Stop on the speaker (the user brought the music back, or picked another device). */
    fun end() {
        if (released) return
        poll?.cancel()
        app.scope.launch {
            withContext(NonCancellable) {
                runCatching { app.api.post<CastStateEnvelope>("$path/control", json.encodeToString(ControlBody("stop"))) }
            }
        }
    }

    /** Join what this person is already playing there (after the app restarted). */
    suspend fun rejoin(songs: List<MediaItem>): Boolean {
        val st = runCatching { app.api.get<CastStateEnvelope>("$path/state").state }.getOrNull() ?: return false
        if (st.state !in setOf("playing", "paused", "loading")) return false
        val byId = songs.associateBy { it.song?.id }
        items = st.queue.mapNotNull { id -> byId[id] }.map { nextUid++ to it }.toMutableList()
        if (items.size != st.queue.size) return false
        sent = st.queue
        apply(st)
        startPolling()
        return true
    }

    // MARK: Following the speaker

    private fun startPolling() {
        if (poll?.isActive == true) return
        poll = scope.launch {
            while (isActive) {
                if (now() >= quietUntil) {
                    val r = runCatching { app.api.get<CastStateEnvelope>("$path/state") }.getOrNull()
                    if (r != null) {
                        val st = r.state
                        if (st == null) missing++ else { missing = 0; playUnanswered = false; apply(st) }
                        if (missing >= 3) {
                            onLost(if (playUnanswered) "${device.name} didn't start. Check that it's on and on the same network as Tidepool." else null)
                            return@launch
                        }
                    }
                }
                delay(if (playWhenReady) 1000 else 3000)
            }
        }
    }

    private fun apply(st: CastState) {
        if (released) return
        if (st.queue != sent && sent.isNotEmpty() && st.songId != null && st.songId !in sent) {
            onLost("Someone else is playing on ${device.name} now.")
            return
        }
        st.songId?.let { id ->
            if (items.getOrNull(index)?.second?.song?.id != id) {
                val after = (index until items.size).firstOrNull { items[it].second.song?.id == id }
                val i = after ?: items.indexOfFirst { it.second.song?.id == id }
                if (i >= 0) index = i
            }
        }
        // Don't let an older answer undo a volume change that is still on its way.
        if (volumeSend?.isActive != true) st.volume?.let { volume = it; volumeKnown = true; Casting.remoteVolume.value = it }
        if (st.state == "error") st.error?.let { Toasts.show(it) }
        when (st.state) {
            "playing" -> { playWhenReady = true; playbackState = Player.STATE_READY }
            "paused" -> { playWhenReady = false; playbackState = Player.STATE_READY }
            "loading" -> { playbackState = Player.STATE_BUFFERING }
            "ended" -> { playWhenReady = false; playbackState = Player.STATE_ENDED }
            "stopped" -> { playWhenReady = false; playbackState = Player.STATE_READY }
            else -> { playWhenReady = false; playbackState = Player.STATE_READY }
        }
        var pos = st.position * 1000
        if (st.state == "playing" && st.at > 0) pos += (System.currentTimeMillis() - st.at).coerceIn(0.0, 10_000.0)
        setPos(pos.toLong())
        invalidateState()
    }
}
