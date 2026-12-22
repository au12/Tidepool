package app.tidepool.android.playback

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import app.tidepool.android.BuildConfig
import app.tidepool.android.TidepoolApp
import okhttp3.Request
import java.io.File
import java.io.FileNotFoundException
import java.security.MessageDigest

/**
 * Serves album art to Android Auto, the lock screen and the system media controls.
 *
 * Covers come from Tidepool with the app's sign-in, which other apps don't have, so plain web
 * addresses showed blank squares there. This provider hands out `content://` addresses instead
 * and fetches the picture itself (art saved with downloads or with songs fetched ahead first, then a small disk cache, then the server).
 * It only serves three kinds of picture by id, never an arbitrary address:
 *   /cover/<Navidrome cover id>, /img/<Tidal image ref>, /radio/<station id>
 */
class ArtProvider : ContentProvider() {
    companion object {
        val AUTHORITY = "${BuildConfig.APPLICATION_ID}.art"
        private const val SIZE = 600

        fun cover(id: String): Uri = Uri.Builder().scheme("content").authority(AUTHORITY).appendPath("cover").appendPath(id).build()
        fun image(ref: String): Uri = Uri.Builder().scheme("content").authority(AUTHORITY).appendPath("img").appendPath(ref).build()
        fun radio(id: String): Uri = Uri.Builder().scheme("content").authority(AUTHORITY).appendPath("radio").appendPath(id).build()
    }

    override fun onCreate(): Boolean = true

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (mode != "r") throw SecurityException("Read only")
        val seg = uri.pathSegments
        if (seg.size != 2) throw FileNotFoundException(uri.toString())
        val (kind, id) = seg[0] to seg[1]
        val app = TidepoolApp.instance
        if (kind == "cover") (app.downloads.artFile(id) ?: app.streams.cache.artFile(id))?.let { return ParcelFileDescriptor.open(it, ParcelFileDescriptor.MODE_READ_ONLY) }
        val dir = File(app.cacheDir, "art-provider").apply { mkdirs() }
        val file = File(dir, hash("$kind/$id") + ".img")
        if (file.exists() && file.length() > 0) return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        val api = app.api
        val url = when (kind) {
            "cover" -> api.coverArtUrl(id, SIZE)
            "img" -> api.imageUrl(id, SIZE)
            "radio" -> api.absolute("/api/radio/$id/icon")
            else -> throw FileNotFoundException(uri.toString())
        }
        try {
            app.authedClient.newCall(Request.Builder().url(url).build()).execute().use { r ->
                if (!r.isSuccessful) throw FileNotFoundException("$url: ${r.code}")
                val tmp = File(dir, file.name + ".part")
                r.body!!.byteStream().use { input -> tmp.outputStream().use { input.copyTo(it) } }
                tmp.renameTo(file)
            }
        } catch (e: FileNotFoundException) {
            throw e
        } catch (e: Exception) {
            throw FileNotFoundException(e.message ?: "Couldn't fetch the picture.")
        }
        trim(dir)
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    /** Keep the cache to about 60 MB, oldest first. */
    private fun trim(dir: File) {
        val files = dir.listFiles()?.sortedBy { it.lastModified() } ?: return
        var total = files.sumOf { it.length() }
        for (f in files) {
            if (total < 60L * 1024 * 1024) break
            total -= f.length()
            f.delete()
        }
    }

    private fun hash(s: String) = MessageDigest.getInstance("SHA-1").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

    override fun getType(uri: Uri): String = "image/*"
    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0
}
