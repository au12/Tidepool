package app.tidepool.android.playback

import android.app.PendingIntent
import android.content.Intent
import androidx.annotation.OptIn
import androidx.core.net.toUri
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSession.MediaItemsWithStartPosition
import androidx.media3.cast.CastPlayer
import androidx.media3.cast.SessionAvailabilityListener
import app.tidepool.android.MainActivity
import app.tidepool.android.cast.CastDevice
import app.tidepool.android.cast.Casting
import app.tidepool.android.cast.SpeakerPlayer
import app.tidepool.android.cast.TidepoolCastConverter
import com.google.android.gms.cast.framework.CastContext
import java.util.concurrent.Executors
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.ReplayGainMode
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

    override fun onCreate() {
        super.onCreate()
        val http = OkHttpDataSource.Factory(app.authedClient)
        val data = DefaultDataSource.Factory(this, http)
        player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(data))
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()
        player.addListener(listener)

        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        session = MediaLibrarySession.Builder(this, player, callback).setSessionActivity(open).build()
        restoreQueue()
        instance = this
        scope.launch { tick() }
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
            applyReplayGain()
            mediaItem?.song?.let { app.scrobbler.started(it) }
            playKeys[player.currentMediaItemIndex] = System.nanoTime().toString()
            saveQueue()
        }

        override fun onPlayerError(error: PlaybackException) {
            val title = player.currentMediaItem?.mediaMetadata?.title ?: "this song"
            Toasts.show(if (app.offline) "“$title” isn't downloaded. Skipping." else "Couldn't play “$title”. Skipping.")
            if (player.hasNextMediaItem()) {
                player.seekToNextMediaItem()
                player.prepare()
                player.play()
            }
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (!isPlaying) saveQueue()
        }
    }

    fun applyReplayGain() {
        val s = player.currentMediaItem?.song
        val mode = app.prefs.replayGain.value
        val rg = s?.replayGain
        if (mode == ReplayGainMode.OFF || rg == null) { player.volume = 1f; return }
        val gain = (if (mode == ReplayGainMode.ALBUM) rg.albumGain ?: rg.trackGain else rg.trackGain ?: rg.albumGain) ?: 0.0
        val peak = (if (mode == ReplayGainMode.ALBUM) rg.albumPeak ?: rg.trackPeak else rg.trackPeak ?: rg.albumPeak) ?: 0.0
        var linear = 10.0.pow(gain / 20)
        if (peak > 0) linear = minOf(linear, 1 / peak)
        player.volume = linear.coerceIn(0.05, 1.0).toFloat()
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
            val item = p.currentMediaItem ?: continue
            val s = item.song ?: continue
            if (p.isPlaying) {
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
        if (!moveTo(sp, device.name)) sp.release()
        Casting.remoteVolume.value = null
    }

    private fun speakerLost(sp: SpeakerPlayer, message: String?) {
        if (session.player !== sp) return
        message?.let { Toasts.show(it) }
        backHere(sp, resume = false, stopThere = false)
    }

    /** Bring the music back to this phone. */
    fun playHere(resume: Boolean) {
        val from = session.player
        if (from === player) return
        backHere(from, resume, stopThere = true)
    }

    private fun backHere(from: Player, resume: Boolean, stopThere: Boolean, snapshot: Triple<List<MediaItem>, Int, Long>? = null) {
        val (items, cur) = snapshot?.let { it.first to it.second } ?: playOrder(from)
        val pos = snapshot?.third ?: from.currentPosition
        session.player = player
        Casting.remoteName.value = null
        Casting.remoteVolume.value = null
        if (from is SpeakerPlayer) {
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
        if (p is SpeakerPlayer) p.setDeviceVolume(v, 0)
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

    // MARK: Session callback

    private val callback = object : MediaLibrarySession.Callback {
        override fun onAddMediaItems(mediaSession: MediaSession, controller: MediaSession.ControllerInfo, mediaItems: MutableList<MediaItem>): ListenableFuture<MutableList<MediaItem>> =
            scope.future { mediaItems.flatMap { expand(it) }.toMutableList() }

        override fun onSetMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>,
            startIndex: Int,
            startPositionMs: Long,
        ): ListenableFuture<MediaItemsWithStartPosition> = scope.future {
            // A single browsable pick from Android Auto (album, playlist, shuffle) becomes its songs.
            if (mediaItems.size == 1 && mediaItems[0].song == null) {
                val items = expand(mediaItems[0])
                MediaItemsWithStartPosition(items, 0, C.TIME_UNSET)
            } else {
                MediaItemsWithStartPosition(mediaItems.map { it.resolved() }, startIndex, startPositionMs)
            }
        }

        override fun onPlaybackResumption(mediaSession: MediaSession, controller: MediaSession.ControllerInfo): ListenableFuture<MediaItemsWithStartPosition> {
            val s = loadSaved() ?: return Futures.immediateFailedFuture(UnsupportedOperationException())
            return Futures.immediateFuture(MediaItemsWithStartPosition(s.songs.map { it.toMediaItem().resolved() }, s.index, s.positionMs))
        }

        override fun onGetLibraryRoot(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, params: LibraryParams?): ListenableFuture<LibraryResult<MediaItem>> =
            Futures.immediateFuture(LibraryResult.ofItem(browsable(ROOT, "Tidepool"), params))

        override fun onGetChildren(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, parentId: String, page: Int, pageSize: Int, params: LibraryParams?): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> =
            scope.future {
                val items = runCatching { children(parentId) }.getOrDefault(emptyList())
                LibraryResult.ofItemList(ImmutableList.copyOf(items), params)
            }

        override fun onGetItem(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, mediaId: String): ListenableFuture<LibraryResult<MediaItem>> =
            scope.future {
                val song = runCatching { app.api.subsonic<app.tidepool.android.core.SongBody>("getSong", mapOf("id" to mediaId)).song }.getOrNull()
                if (song != null) LibraryResult.ofItem(song.toMediaItem(), null) else LibraryResult.ofError(LibraryResult.RESULT_ERROR_BAD_VALUE)
            }
    }

    private suspend fun children(parentId: String): List<MediaItem> = when {
        parentId == ROOT -> listOf(
            browsable(SHUFFLE, "Shuffle all", playable = true),
            browsable(HOME, "Recently played"),
            browsable(NEWEST, "Recently added"),
            browsable(PLAYLISTS, "Playlists"),
            browsable(FAVORITES, "Favorites"),
            browsable(DOWNLOADS, "Downloads"),
        )
        parentId == HOME -> app.library.albums("recent", 30).map { albumItem(it) }
        parentId == NEWEST -> app.library.albums("newest", 30).map { albumItem(it) }
        parentId == PLAYLISTS -> app.library.playlists().map { browsable("$PLAYLIST_PREFIX${it.id}", it.name, "${it.songCount ?: 0} songs", it.coverArt?.let { c -> app.api.coverArtUrl(c, 300).toUri() }) }
        parentId == FAVORITES -> { app.favorites.refresh(); app.favorites.songs.value.map { it.toMediaItem() } }
        parentId == DOWNLOADS -> app.downloads.albums().map { browsable("$ALBUM_PREFIX${it.id}", it.name, it.artist, app.downloads.artFile(it.coverArt)?.toUri()) }
        parentId.startsWith(ALBUM_PREFIX) -> albumSongs(parentId.removePrefix(ALBUM_PREFIX)).map { it.toMediaItem() }
        parentId.startsWith(PLAYLIST_PREFIX) -> app.library.playlist(parentId.removePrefix(PLAYLIST_PREFIX)).entry.orEmpty().map { it.toMediaItem() }
        else -> emptyList()
    }

    private fun albumItem(a: app.tidepool.android.core.Album) =
        browsable("$ALBUM_PREFIX${a.id}", a.name, a.artist, a.coverArt?.let { app.api.coverArtUrl(it, 300).toUri() })

    private suspend fun albumSongs(id: String): List<Song> =
        runCatching { app.library.album(id).song.orEmpty() }.getOrNull()?.takeIf { it.isNotEmpty() }
            ?: app.downloads.allSongs().filter { it.albumId == id }.sortedWith(compareBy({ it.discNumber ?: 1 }, { it.track ?: 0 }))

    /** Turns a picked item into playable, resolved items. */
    private suspend fun expand(item: MediaItem): List<MediaItem> {
        if (item.song != null) return listOf(item.resolved())
        val id = item.mediaId
        val songs: List<Song> = when {
            id == SHUFFLE -> app.library.randomSongs(150)
            id.startsWith(ALBUM_PREFIX) -> albumSongs(id.removePrefix(ALBUM_PREFIX))
            id.startsWith(PLAYLIST_PREFIX) -> app.library.playlist(id.removePrefix(PLAYLIST_PREFIX)).entry.orEmpty()
            else -> listOfNotNull(runCatching { app.api.subsonic<app.tidepool.android.core.SongBody>("getSong", mapOf("id" to id)).song }.getOrNull())
        }
        return songs.map { it.toMediaItem().resolved() }
    }

    companion object {
        /** The running service, for the "Play on" sheet (same process). */
        @Volatile var instance: PlaybackService? = null
            private set
        const val ROOT = "root"
        const val SHUFFLE = "shuffle"
        const val HOME = "home"
        const val NEWEST = "newest"
        const val PLAYLISTS = "playlists"
        const val FAVORITES = "favorites"
        const val DOWNLOADS = "downloads"
        const val ALBUM_PREFIX = "album:"
        const val PLAYLIST_PREFIX = "playlist:"
    }
}
