package app.tidepool.android.playback

import android.net.Uri
import androidx.annotation.OptIn
import androidx.core.net.toUri
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSourceException
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.FileDataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Api
import app.tidepool.android.core.AudioQuality
import app.tidepool.android.core.Diagnostics
import app.tidepool.android.core.Song
import app.tidepool.android.stream.StreamCache
import app.tidepool.android.stream.StreamOfflineException
import app.tidepool.android.stream.StreamRefusedException
import app.tidepool.android.stream.StreamSource
import kotlinx.coroutines.launch
import okhttp3.Request
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * Library songs for the player: a downloaded file when there is one, else a stream through
 * `StreamCache`. What to play is decided when the player opens the song, not when it's queued, so a
 * queue made at home follows the phone onto mobile data (another address, another quality).
 */
class SongStreams(private val app: TidepoolApp) {
    sealed interface Pick {
        data class Local(val file: File) : Pick
        data class Stream(val source: StreamSource) : Pick
    }

    val cache = StreamCache(
        dir = File(app.noBackupFilesDir, "stream"),
        client = Api.client,
        request = { s, ahead ->
            val api = app.api
            Request.Builder().url(api.subsonicUrl("stream", s.params))
                .apply {
                    api.headers.forEach { (k, v) -> header(k, v) }
                    // Lets the server put playback ahead of songs fetched for later.
                    if (ahead) header("X-Tidepool-Purpose", "download")
                }
                .build()
        },
        artRequest = { art ->
            val api = app.api
            Request.Builder().url(api.coverArtUrl(art, 900)).apply { api.headers.forEach { (k, v) -> header(k, v) } }.build()
        },
        note = { message, details -> Diagnostics.note("stream", message, details) },
        onUnreachable = { app.scope.launch { app.addresses.choose() } },
    )

    private val songs = ConcurrentHashMap<String, Song>()
    /** What the player is reading a song from. Sticks while the song plays, even if the network changes. */
    private val picks = ConcurrentHashMap<String, Pick>()

    /** The address the player gets for a library song. */
    fun uri(song: Song): Uri {
        songs[song.id] = song
        return Uri.Builder().scheme(SCHEME).authority("song").appendPath(song.id).build()
    }

    fun pick(songId: String): Pick = picks.getOrPut(songId) { choose(songId) }

    private fun choose(songId: String): Pick {
        app.downloads.localFile(songId)?.let { return Pick.Local(it) }
        val song = songs[songId] ?: Song(id = songId, title = "")
        return Pick.Stream(cache.best(source(song, app.streamingQuality)))
    }

    /** How many songs to keep ready on the network in use. */
    val aheadCount: Int get() = if (app.network.metered.value) app.prefs.aheadCellular.value else app.prefs.aheadWifi.value

    /** Tells the cache what's playing and what comes after it. */
    fun plan(current: Song?, positionMs: Long, upcoming: List<Song>) {
        val near = (listOfNotNull(current) + upcoming.take(2)).map { it.id }.toSet()
        picks.keys.retainAll(near)
        fun stream(s: Song): StreamSource? {
            if (s.externalUrl != null) return null
            songs[s.id] = s
            return ((picks[s.id] ?: choose(s.id)) as? Pick.Stream)?.source
        }
        cache.plan(
            current = current?.let(::stream),
            positionMs = positionMs,
            ahead = upcoming.take(aheadCount).mapNotNull(::stream),
            limitBytes = app.prefs.streamCacheMb.value * 1024L * 1024,
            allowed = !app.prefs.offlineOnly.value && app.prefs.token.value != null,
        )
    }

    /** All of it is on this phone, so it plays without a signal. */
    fun isReady(song: Song): Boolean {
        if (app.downloads.localFile(song.id) != null) return true
        if (song.externalUrl != null) return false
        return cache.isComplete(cache.best(source(song, app.streamingQuality)).key)
    }

    companion object {
        const val SCHEME = "tidepool-song"

        fun source(song: Song, quality: AudioQuality): StreamSource {
            val converted = quality.transcodes(song)
            val seconds = (song.duration ?: 0).takeIf { it > 0 } ?: 240
            val kbps = if (converted) quality.bitRate ?: 1000 else song.bitRate?.takeIf { it > 0 } ?: 1000
            val bytes = (if (converted) null else song.size?.takeIf { it > 0 }) ?: (seconds * kbps * 125L)
            return StreamSource(
                key = "${song.id}.${if (converted) quality.name else "raw"}",
                songId = song.id,
                // Without an estimated length: the real end of the song is what tells a whole one from a cut off one.
                params = quality.streamParams(song) - "estimateContentLength",
                converted = converted,
                ext = quality.fileExtension(song),
                estimatedBytes = bytes,
                bytesPerSecond = maxOf(1, bytes / seconds),
                art = song.coverArt,
            )
        }
    }
}

/** Library songs come from `SongStreams`; everything else (radio, Tidal previews) goes to `direct`. */
@OptIn(UnstableApi::class)
class SongDataSource(private val streams: SongStreams, private val direct: DataSource) : DataSource {
    class Factory(private val streams: SongStreams, private val direct: DataSource.Factory) : DataSource.Factory {
        override fun createDataSource(): DataSource = SongDataSource(streams, direct.createDataSource())
    }

    private val file = FileDataSource()
    private val stream = Stream()
    private var active: DataSource? = null

    override fun addTransferListener(transferListener: TransferListener) {
        listOf(direct, file, stream).forEach { it.addTransferListener(transferListener) }
    }

    override fun open(dataSpec: DataSpec): Long {
        if (dataSpec.uri.scheme != SongStreams.SCHEME) return direct.also { active = it }.open(dataSpec)
        return when (val p = streams.pick(dataSpec.uri.lastPathSegment ?: "")) {
            is SongStreams.Pick.Local -> file.also { active = it }.open(dataSpec.withUri(p.file.toUri()))
            is SongStreams.Pick.Stream -> stream.also { active = it; it.source = p.source }.open(dataSpec)
        }
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int = active!!.read(buffer, offset, length)
    override fun getUri(): Uri? = active?.uri
    override fun getResponseHeaders(): Map<String, List<String>> = active?.responseHeaders ?: emptyMap()
    override fun close() { active?.close(); active = null }

    private inner class Stream : BaseDataSource(true) {
        lateinit var source: StreamSource
        private var reader: StreamCache.Reader? = null
        private var spec: DataSpec? = null
        private var at = 0L
        private var left = C.LENGTH_UNSET.toLong()

        override fun open(dataSpec: DataSpec): Long {
            transferInitializing(dataSpec)
            spec = dataSpec
            at = dataSpec.position
            val r = streams.cache.open(source).also { reader = it }
            // The first bytes also tell how long the song is.
            val some = r.await(at)
            val total = r.total
            if (!some && total != null && at > total) throw DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE)
            left = when {
                dataSpec.length != C.LENGTH_UNSET.toLong() -> dataSpec.length
                total != null -> total - at
                else -> C.LENGTH_UNSET.toLong()
            }
            transferStarted(dataSpec)
            return left
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            if (length == 0) return 0
            if (left == 0L) return C.RESULT_END_OF_INPUT
            val want = if (left == C.LENGTH_UNSET.toLong()) length else minOf(left, length.toLong()).toInt()
            val n = reader!!.read(at, buffer, offset, want)
            if (n < 0) return C.RESULT_END_OF_INPUT
            at += n
            if (left != C.LENGTH_UNSET.toLong()) left -= n
            bytesTransferred(n)
            return n
        }

        override fun getUri(): Uri? = spec?.uri

        override fun close() {
            val r = reader ?: return
            reader = null
            r.close()
            transferEnded()
        }
    }
}

/** Streams already retry by themselves for as long as it takes, so what still fails won't get better. */
@OptIn(UnstableApi::class)
class SongErrorPolicy : DefaultLoadErrorHandlingPolicy() {
    override fun getRetryDelayMsFor(loadErrorInfo: LoadErrorHandlingPolicy.LoadErrorInfo): Long {
        var e: Throwable? = loadErrorInfo.exception
        while (e != null) {
            if (e is StreamRefusedException || e is StreamOfflineException) return C.TIME_UNSET
            e = e.cause
        }
        return super.getRetryDelayMsFor(loadErrorInfo)
    }
}
