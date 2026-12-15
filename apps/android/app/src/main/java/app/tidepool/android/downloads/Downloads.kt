package app.tidepool.android.downloads

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.AudioQuality
import app.tidepool.android.core.Song
import app.tidepool.android.core.Toasts
import app.tidepool.android.core.json
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

@Serializable
data class DownloadRecord(
    val song: Song,
    val quality: AudioQuality,
    val fileName: String? = null,
    val bytes: Long = 0,
    val state: State = State.QUEUED,
    val addedAt: Long = System.currentTimeMillis(),
    val error: String? = null,
) {
    enum class State { QUEUED, DOWNLOADING, DONE, FAILED }
    val id get() = song.id
}

@Serializable
data class DownloadedCollection(
    val id: String,
    val kind: String, // "album" or "playlist"
    val name: String,
    val artist: String? = null,
    val coverArt: String? = null,
    val songIds: List<String> = emptyList(),
    val addedAt: Long = System.currentTimeMillis(),
)

@Serializable
private data class Index(val records: Map<String, DownloadRecord> = emptyMap(), val collections: Map<String, DownloadedCollection> = emptyMap())

/** Offline downloads. Each song is a WorkManager job, so downloads survive the app closing. */
class Downloads(private val app: TidepoolApp) {
    val root = File(app.filesDir, "downloads").apply { mkdirs() }
    val filesDir = File(root, "files").apply { mkdirs() }
    val artDir = File(root, "art").apply { mkdirs() }
    private val indexFile = File(root, "index.json")

    private val _records = MutableStateFlow<Map<String, DownloadRecord>>(emptyMap())
    val records: StateFlow<Map<String, DownloadRecord>> = _records.asStateFlow()
    private val _collections = MutableStateFlow<Map<String, DownloadedCollection>>(emptyMap())
    val collections: StateFlow<Map<String, DownloadedCollection>> = _collections.asStateFlow()
    private val _progress = MutableStateFlow<Map<String, Float>>(emptyMap())
    val progress: StateFlow<Map<String, Float>> = _progress.asStateFlow()

    init {
        runCatching { json.decodeFromString(Index.serializer(), indexFile.readText()) }.getOrNull()?.let {
            _records.value = it.records
            _collections.value = it.collections
        }
    }

    fun artFile(coverArt: String?): File? = coverArt?.let { File(artDir, it.replace('/', '_') + ".jpg") }?.takeIf { it.exists() }

    fun localFile(songId: String): File? {
        val r = _records.value[songId] ?: return null
        if (r.state != DownloadRecord.State.DONE || r.fileName == null) return null
        return File(filesDir, r.fileName).takeIf { it.exists() }
    }

    fun done(): List<DownloadRecord> = _records.value.values.filter { it.state == DownloadRecord.State.DONE }.sortedByDescending { it.addedAt }
    fun allSongs(): List<Song> = done().map { it.song }
    fun totalBytes(): Long = _records.value.values.sumOf { it.bytes }

    /** Albums with at least one downloaded song. */
    fun albums(): List<DownloadedCollection> = done().filter { it.song.albumId != null }.groupBy { it.song.albumId!! }.map { (id, rs) ->
        val s = rs.first().song
        DownloadedCollection(id, "album", s.album ?: "Album", s.artist, s.coverArt, rs.map { it.id }, rs.maxOf { it.addedAt })
    }.sortedByDescending { it.addedAt }

    fun playlists(): List<DownloadedCollection> = _collections.value.values.filter { it.kind == "playlist" }.sortedBy { it.name }

    /** null = none of it; 0..1 otherwise. */
    fun groupProgress(songs: List<Song>, records: Map<String, DownloadRecord> = _records.value, progress: Map<String, Float> = _progress.value): Float? {
        if (songs.isEmpty()) return null
        var any = false
        var total = 0f
        for (s in songs) {
            val r = records[s.id] ?: continue
            any = true
            total += if (r.state == DownloadRecord.State.DONE) 1f else (progress[s.id] ?: 0f)
        }
        return if (any) total / songs.size else null
    }

    fun download(songs: List<Song>, collection: DownloadedCollection? = null) {
        val limit = app.prefs.storageLimitGb.value
        if (limit > 0 && totalBytes() >= limit * 1_073_741_824L) {
            Toasts.show("Download storage limit reached. Change it in Settings.")
            return
        }
        collection?.let { c -> _collections.update { it + (c.id to c) } }
        val quality = app.prefs.downloadQuality.value
        var added = 0
        for (s in songs) {
            if (s.isPreview) continue
            val existing = _records.value[s.id]
            if (existing != null && existing.state != DownloadRecord.State.FAILED) continue
            _records.update { it + (s.id to DownloadRecord(s, quality)) }
            enqueue(s.id)
            added++
        }
        save()
        if (added > 0 && app.network.metered.value && !app.prefs.downloadOverCellular.value) Toasts.show("Downloads will start on Wi-Fi")
        val arts = (songs.mapNotNull { it.coverArt } + listOfNotNull(collection?.coverArt)).toSet()
        app.scope.launch(Dispatchers.IO) { arts.forEach { saveArt(it) } }
    }

    private fun saveArt(coverArt: String) {
        val f = File(artDir, coverArt.replace('/', '_') + ".jpg")
        if (f.exists()) return
        runCatching {
            app.authedClient.newCall(Request.Builder().url(app.api.coverArtUrl(coverArt, 900)).build()).execute().use { r ->
                if (r.isSuccessful) r.body?.byteStream()?.use { input -> f.outputStream().use { input.copyTo(it) } }
            }
        }
    }

    private fun enqueue(songId: String) {
        val net = if (app.prefs.downloadOverCellular.value) NetworkType.CONNECTED else NetworkType.UNMETERED
        val req = OneTimeWorkRequestBuilder<DownloadWorker>()
            .setInputData(workDataOf("id" to songId))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(net).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .addTag("download")
            .build()
        WorkManager.getInstance(app).enqueueUniqueWork("dl-$songId", ExistingWorkPolicy.KEEP, req)
    }

    fun remove(ids: List<String>) {
        val wm = WorkManager.getInstance(app)
        for (id in ids) {
            wm.cancelUniqueWork("dl-$id")
            _records.value[id]?.fileName?.let { File(filesDir, it).delete() }
        }
        _records.update { it - ids.toSet() }
        _progress.update { it - ids.toSet() }
        _collections.update { m -> m.mapValues { (_, c) -> c.copy(songIds = c.songIds - ids.toSet()) }.filterValues { it.songIds.isNotEmpty() } }
        save()
    }

    fun removeCollection(id: String) {
        val c = _collections.value[id] ?: return
        _collections.update { it - id }
        val keep = _collections.value.values.flatMap { it.songIds }.toSet()
        remove(c.songIds.filterNot { it in keep })
    }

    fun removeAlbum(albumId: String) {
        _collections.update { it - albumId }
        remove(_records.value.values.filter { it.song.albumId == albumId }.map { it.id })
    }

    fun removeAll() {
        WorkManager.getInstance(app).cancelAllWorkByTag("download")
        filesDir.deleteRecursively(); filesDir.mkdirs()
        _records.value = emptyMap(); _collections.value = emptyMap(); _progress.value = emptyMap()
        save()
    }

    fun retryFailed() = download(_records.value.values.filter { it.state == DownloadRecord.State.FAILED }.map { it.song })

    fun syncFavorites(songs: List<Song>) {
        val missing = songs.filter { it.id !in _records.value }
        if (missing.isNotEmpty()) download(missing)
    }

    private var lastPlaylistSync = 0L

    /**
     * Downloaded playlists follow the playlist: new songs are fetched and removed songs are deleted
     * (unless another download or Favorites still needs them). At most every 20 minutes.
     */
    suspend fun syncPlaylists(force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - lastPlaylistSync < 20 * 60_000L) return
        if (!app.network.connected.value) return
        lastPlaylistSync = now
        for (c in playlists()) {
            val p = runCatching { app.library.playlist(c.id) }.getOrNull() ?: continue
            val songs = p.entry.orEmpty().filterNot { it.isPreview }
            val ids = songs.map { it.id }
            if (ids == c.songIds && songs.all { it.id in _records.value }) continue
            val dropped = c.songIds - ids.toSet()
            _collections.update { it + (c.id to c.copy(name = p.name, coverArt = p.coverArt ?: c.coverArt, songIds = ids)) }
            val stillNeeded = _collections.value.values.flatMap { it.songIds }.toSet() +
                (if (app.prefs.autoDownloadFavorites.value) app.favorites.ids.value else emptySet())
            val gone = dropped.filterNot { it in stillNeeded }
            if (gone.isNotEmpty()) remove(gone)
            val missing = songs.filter { it.id !in _records.value }
            if (missing.isNotEmpty()) download(missing) else save()
        }
    }

    /** Settings changed (cellular toggle) or app restarted: make sure unfinished jobs exist. */
    fun resumePending() {
        _records.value.values.filter { it.state == DownloadRecord.State.QUEUED || it.state == DownloadRecord.State.DOWNLOADING }.forEach { enqueue(it.id) }
    }

    // Called by the worker
    internal fun onProgress(id: String, fraction: Float) {
        if (id !in _records.value) return
        if (_records.value[id]?.state != DownloadRecord.State.DOWNLOADING) _records.update { m -> m[id]?.let { m + (id to it.copy(state = DownloadRecord.State.DOWNLOADING)) } ?: m }
        _progress.update { it + (id to fraction) }
    }

    internal fun onDone(id: String, fileName: String, bytes: Long) {
        if (id !in _records.value) { File(filesDir, fileName).delete(); return }
        _records.update { m -> m[id]?.let { m + (id to it.copy(fileName = fileName, bytes = bytes, state = DownloadRecord.State.DONE, error = null)) } ?: m }
        _progress.update { it - id }
        save()
    }

    internal fun onFail(id: String, message: String) {
        _records.update { m -> m[id]?.let { m + (id to it.copy(state = DownloadRecord.State.FAILED, error = message)) } ?: m }
        _progress.update { it - id }
        save()
    }

    @Synchronized
    private fun save() {
        val text = json.encodeToString(Index.serializer(), Index(_records.value, _collections.value))
        runCatching {
            val tmp = File(root, "index.json.tmp")
            tmp.writeText(text)
            tmp.renameTo(indexFile)
        }
    }
}

class DownloadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    companion object {
        /**
         * WorkManager would happily run a whole album at once. Each song that needs converting
         * (FLAC to MP3, say) starts an ffmpeg on the Navidrome server, and a dozen of those can take
         * Navidrome down, so only two convert at a time and four download at a time overall.
         */
        private val running = Semaphore(4)
        private val converting = Semaphore(2)
    }

    override suspend fun doWork(): Result {
        val app = TidepoolApp.instance
        val id = inputData.getString("id") ?: return Result.failure()
        val record = app.downloads.records.value[id] ?: return Result.success()
        if (record.state == DownloadRecord.State.DONE) return Result.success()
        val converts = record.quality != AudioQuality.ORIGINAL && record.quality.transcodes(record.song)
        return running.withPermit {
            if (converts) converting.withPermit { fetch(app, id, record) } else fetch(app, id, record)
        }
    }

    /** Busy server or a dropped connection: try again later (with backoff), up to five tries. */
    private fun retryOrFail(app: TidepoolApp, id: String, message: String): Result =
        if (runAttemptCount < 4 && !isStopped) Result.retry() else {
            app.downloads.onFail(id, message)
            Result.failure()
        }

    private suspend fun fetch(app: TidepoolApp, id: String, record: DownloadRecord): Result = withContext(Dispatchers.IO) {
        val d = app.downloads
        if (d.records.value[id] == null) return@withContext Result.success()
        val song = record.song
        val q = record.quality
        val api = app.api
        val url = if (q == AudioQuality.ORIGINAL || !q.transcodes(song)) api.subsonicUrl("download", mapOf("id" to id))
        else api.subsonicUrl("stream", q.streamParams(song))
        val name = id.replace('/', '_') + "." + q.fileExtension(song)
        val tmp = File(d.filesDir, "$name.part")
        try {
            // The header lets the server put playback ahead of downloads when Navidrome is busy converting.
            app.authedClient.newCall(Request.Builder().url(url).header("X-Tidepool-Purpose", "download").build()).execute().use { resp ->
                if (!resp.isSuccessful) {
                    val message = "Server returned ${resp.code}"
                    if (resp.code >= 500 || resp.code == 429 || resp.code == 408) return@withContext retryOrFail(app, id, message)
                    d.onFail(id, message)
                    return@withContext Result.failure()
                }
                val body = resp.body ?: throw IOException("Empty response")
                val total = body.contentLength()
                var written = 0L
                var lastReport = 0L
                body.byteStream().use { input ->
                    tmp.outputStream().use { out ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            if (isStopped) throw IOException("Stopped")
                            val n = input.read(buf)
                            if (n < 0) break
                            if (written == 0L && n > 0 && buf[0] == '{'.code.toByte()) {
                                // Navidrome reports failures (ffmpeg on a busy server) as JSON with a 200.
                                tmp.delete()
                                val message = Regex("\"message\"\\s*:\\s*\"([^\"]{1,160})").find(String(buf, 0, n))?.groupValues?.get(1)
                                return@withContext retryOrFail(app, id, message ?: "The server couldn't send this song")
                            }
                            out.write(buf, 0, n)
                            written += n
                            if (written - lastReport > 256 * 1024) {
                                lastReport = written
                                d.onProgress(id, if (total > 0) (written.toFloat() / total).coerceAtMost(0.99f) else 0.5f)
                            }
                        }
                    }
                }
                val dest = File(d.filesDir, name)
                dest.delete()
                if (!tmp.renameTo(dest)) throw IOException("Couldn't save the file")
                d.onDone(id, name, dest.length())
                Result.success()
            }
        } catch (e: IOException) {
            tmp.delete()
            retryOrFail(app, id, e.message ?: "Download failed")
        }
    }
}
