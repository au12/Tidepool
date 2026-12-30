package app.tidepool.android.playback

import android.content.ComponentName
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Shuffle
import app.tidepool.android.core.Song
import app.tidepool.android.core.Toasts
import app.tidepool.android.core.similar
import com.google.common.util.concurrent.MoreExecutors
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

data class QueueRow(val index: Int, val song: Song, val autoplay: Boolean = false)

/** A new queue waiting for "Replace your queue?". */
data class PendingReplace(val songs: List<Song>, val startAt: Int, val shuffle: Boolean, val context: String?)

/** The UI's handle on the playback service. */
object PlayerConnection {
    private var controller: MediaController? = null
    private val pending = mutableListOf<(MediaController) -> Unit>()
    private val app get() = TidepoolApp.instance

    private val _current = MutableStateFlow<Song?>(null)
    val current: StateFlow<Song?> = _current.asStateFlow()
    private val _isPlaying = MutableStateFlow(false)
    val isPlaying: StateFlow<Boolean> = _isPlaying.asStateFlow()
    private val _isBuffering = MutableStateFlow(false)
    val isBuffering: StateFlow<Boolean> = _isBuffering.asStateFlow()
    private val _position = MutableStateFlow(0L)
    val position: StateFlow<Long> = _position.asStateFlow()
    private val _duration = MutableStateFlow(0L)
    val duration: StateFlow<Long> = _duration.asStateFlow()
    private val _queue = MutableStateFlow<List<QueueRow>>(emptyList())
    /** Songs after the current one, in play order (respects shuffle). */
    val upNext: StateFlow<List<QueueRow>> = _queue.asStateFlow()
    private val _shuffle = MutableStateFlow(false)
    val shuffle: StateFlow<Boolean> = _shuffle.asStateFlow()
    private val _repeat = MutableStateFlow(Player.REPEAT_MODE_OFF)
    val repeat: StateFlow<Int> = _repeat.asStateFlow()
    private val _context = MutableStateFlow<String?>(null)
    val context: StateFlow<String?> = _context.asStateFlow()
    private val _sleepAt = MutableStateFlow<Long?>(null)
    val sleepAt: StateFlow<Long?> = _sleepAt.asStateFlow()
    private val _sleepEndOfSong = MutableStateFlow(false)
    val sleepEndOfSong: StateFlow<Boolean> = _sleepEndOfSong.asStateFlow()
    private val _hasQueue = MutableStateFlow(false)
    val hasQueue: StateFlow<Boolean> = _hasQueue.asStateFlow()
    private val _pendingReplace = MutableStateFlow<PendingReplace?>(null)
    val pendingReplace: StateFlow<PendingReplace?> = _pendingReplace.asStateFlow()
    /** The whole queue in play order, for "Save as playlist". */
    private val _all = MutableStateFlow<List<Song>>(emptyList())
    val all: StateFlow<List<Song>> = _all.asStateFlow()
    private var queueEdited = false

    private var sleepJob: Job? = null
    private var ticker: Job? = null

    fun connect() {
        if (controller != null) return
        val token = SessionToken(app, ComponentName(app, PlaybackService::class.java))
        val future = MediaController.Builder(app, token).buildAsync()
        future.addListener({
            val c = runCatching { future.get() }.getOrNull() ?: return@addListener
            controller = c
            c.addListener(listener)
            sync(c)
            pending.forEach { it(c) }
            pending.clear()
        }, MoreExecutors.directExecutor())
        ticker = app.scope.launch {
            while (isActive) {
                controller?.let {
                    _position.value = it.currentPosition
                    if (it.duration > 0) _duration.value = it.duration
                }
                delay(500)
            }
        }
        _context.value = app.prefs.getString("queue.context")
    }

    private fun withController(block: (MediaController) -> Unit) {
        val c = controller
        if (c != null) block(c) else { pending += block; connect() }
    }

    private val listener = object : Player.Listener {
        override fun onEvents(player: Player, events: Player.Events) {
            sync(player)
            if (events.contains(Player.EVENT_MEDIA_ITEM_TRANSITION) && _sleepEndOfSong.value && events.contains(Player.EVENT_POSITION_DISCONTINUITY)) {
                _sleepEndOfSong.value = false
                player.pause()
            }
        }
    }

    private fun sync(p: Player) {
        _current.value = p.currentMediaItem?.song
        _isPlaying.value = p.isPlaying || (p.playWhenReady && p.playbackState == Player.STATE_BUFFERING)
        _isBuffering.value = p.playbackState == Player.STATE_BUFFERING
        _shuffle.value = p.shuffleModeEnabled
        _repeat.value = p.repeatMode
        _hasQueue.value = p.mediaItemCount > 0
        _duration.value = if (p.duration > 0) p.duration else (_current.value?.duration ?: 0) * 1000L
        _position.value = p.currentPosition
        val rows = mutableListOf<QueueRow>()
        val tl = p.currentTimeline
        if (!tl.isEmpty) {
            var i = tl.getNextWindowIndex(p.currentMediaItemIndex, Player.REPEAT_MODE_OFF, p.shuffleModeEnabled)
            while (i != C_INDEX_UNSET && rows.size < 500) {
                val item = p.getMediaItemAt(i)
                item.song?.let { rows += QueueRow(i, it, item.isAutoplay) }
                i = tl.getNextWindowIndex(i, Player.REPEAT_MODE_OFF, p.shuffleModeEnabled)
            }
        }
        _queue.value = rows
        _all.value = (0 until p.mediaItemCount).mapNotNull { p.getMediaItemAt(it).song }
    }

    // MARK: Commands

    fun play(songs: List<Song>, startAt: Int = 0, shuffle: Boolean = false, context: String? = null, force: Boolean = false, startMs: Long = 0) {
        if (songs.isEmpty()) return
        if (!force && queueEdited && _queue.value.size >= 3 && app.prefs.warnReplace.value) {
            _pendingReplace.value = PendingReplace(songs, startAt, shuffle, context)
            return
        }
        _pendingReplace.value = null
        queueEdited = false
        _context.value = context
        app.prefs.putString("queue.context", context)
        withController { c ->
            val list = if (shuffle && startAt == 0) Shuffle.list(songs) else songs
            c.shuffleModeEnabled = shuffle && startAt > 0
            c.setMediaItems(list.map { it.toMediaItem() }, startAt.coerceIn(0, list.size - 1), startMs)
            c.prepare()
            c.play()
        }
    }

    enum class ReplaceChoice { REPLACE, ADD, CANCEL }

    fun resolvePendingReplace(choice: ReplaceChoice) {
        val p = _pendingReplace.value ?: return
        _pendingReplace.value = null
        when (choice) {
            ReplaceChoice.REPLACE -> play(p.songs, p.startAt, p.shuffle, p.context, force = true)
            ReplaceChoice.ADD -> append(if (p.shuffle) Shuffle.list(p.songs) else p.songs, announce = true)
            ReplaceChoice.CANCEL -> {}
        }
    }

    /** Songs like a song, album or artist, for "Mix" buttons. */
    fun playMix(seedId: String, title: String) {
        app.scope.launch {
            val songs = runCatching { app.library.similar(seedId, 60) }.getOrElse { Toasts.show(it.message ?: "Couldn't make a mix."); return@launch }
            if (songs.isEmpty()) Toasts.show("Couldn't find similar songs yet.") else play(songs, context = "Mix · $title")
        }
    }

    fun startRadio(song: Song) {
        play(listOf(song), context = "Mix · ${song.title}", force = true)
        app.scope.launch {
            val more = runCatching { app.library.similarSongs(song.id) }.getOrDefault(emptyList()).filterNot { it.id == song.id }
            if (more.isNotEmpty()) append(more)
        }
    }

    fun shuffleAll() {
        app.scope.launch {
            val songs = runCatching { app.library.randomSongs(150) }.getOrElse { Toasts.show(it.message ?: "Couldn't shuffle."); return@launch }
            if (songs.isEmpty()) Toasts.show("Nothing to shuffle yet.") else play(songs, context = "Shuffle all", force = true)
        }
    }

    fun toggle() = withController { if (it.isPlaying) it.pause() else { if (it.playbackState == Player.STATE_IDLE) it.prepare(); it.play() } }
    fun next() = withController { it.seekToNextMediaItem() }
    fun previous() = withController { if (it.currentPosition > 3000 || !it.hasPreviousMediaItem()) it.seekTo(0) else it.seekToPreviousMediaItem() }
    fun seek(ms: Long) = withController { it.seekTo(ms); _position.value = ms }
    fun jumpTo(index: Int) = withController { it.seekTo(index, 0); it.play() }
    fun toggleShuffle() = withController { it.shuffleModeEnabled = !it.shuffleModeEnabled }
    fun cycleRepeat() = withController {
        it.repeatMode = when (it.repeatMode) {
            Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
            Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
            else -> Player.REPEAT_MODE_OFF
        }
    }

    fun playNext(songs: List<Song>) {
        if (!_hasQueue.value) { play(songs); return }
        withController { c ->
            val at = if (c.shuffleModeEnabled) c.mediaItemCount else c.currentMediaItemIndex + 1
            c.addMediaItems(at, songs.map { it.toMediaItem() })
            queueEdited = true
            Toasts.show(if (songs.size == 1) "Playing next" else "${songs.size} songs playing next")
        }
    }

    fun append(songs: List<Song>, announce: Boolean = false) {
        if (!_hasQueue.value) { play(songs); return }
        withController { c ->
            c.addMediaItems(songs.map { it.toMediaItem() })
            if (announce) queueEdited = true
            if (announce) Toasts.show(if (songs.size == 1) "Added to queue" else "Added ${songs.size} songs to queue")
        }
    }

    fun remove(index: Int) = withController { if (index != it.currentMediaItemIndex) { it.removeMediaItem(index); queueEdited = true } }
    fun move(from: Int, to: Int) = withController { it.moveMediaItem(from, to); queueEdited = true }
    fun clearUpNext() = withController { c ->
        val cur = c.currentMediaItemIndex
        if (cur + 1 < c.mediaItemCount) c.removeMediaItems(cur + 1, c.mediaItemCount)
    }

    fun sleep(minutes: Int?) {
        sleepJob?.cancel()
        _sleepEndOfSong.value = false
        if (minutes == null) { _sleepAt.value = null; return }
        _sleepAt.value = System.currentTimeMillis() + minutes * 60_000L
        sleepJob = app.scope.launch {
            delay(minutes * 60_000L)
            val c = controller ?: return@launch
            val start = c.volume
            for (i in 20 downTo 0) { c.volume = start * i / 20f; delay(150) }
            c.pause()
            c.volume = start
            _sleepAt.value = null
        }
        Toasts.show("Sleep timer set for $minutes min")
    }

    fun sleepAfterThisSong() {
        sleepJob?.cancel()
        _sleepAt.value = null
        _sleepEndOfSong.value = true
        Toasts.show("Music will stop after this song")
    }

    fun stopAndClear() = withController { it.stop(); it.clearMediaItems() }

    private const val C_INDEX_UNSET = -1
}
