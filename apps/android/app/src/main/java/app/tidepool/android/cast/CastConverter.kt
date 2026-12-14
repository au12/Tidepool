package app.tidepool.android.cast

import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.cast.MediaItemConverter
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import app.tidepool.android.core.Song
import app.tidepool.android.core.json
import app.tidepool.android.playback.song
import app.tidepool.android.playback.toMediaItem
import com.google.android.gms.cast.MediaInfo
import com.google.android.gms.cast.MediaMetadata
import com.google.android.gms.cast.MediaQueueItem
import com.google.android.gms.common.images.WebImage
import org.json.JSONObject
import java.net.URLEncoder

private val MIME = mapOf("flac" to "audio/flac", "mp3" to "audio/mpeg", "m4a" to "audio/mp4", "aac" to "audio/mp4", "ogg" to "audio/ogg", "opus" to "audio/ogg", "wav" to "audio/wav")

private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

/**
 * Turns queue items into Cast items with signed Tidepool links, so the Chromecast fetches the
 * music from Tidepool itself: the original file when it can play it, otherwise MP3 320.
 */
@OptIn(UnstableApi::class)
class TidepoolCastConverter : MediaItemConverter {
    override fun toMediaQueueItem(mediaItem: MediaItem): MediaQueueItem {
        val s = mediaItem.song ?: throw IllegalArgumentException("Only songs can be cast")
        val k = Casting.castKey ?: throw IllegalStateException("No cast key yet")
        val suffix = (s.suffix ?: "").lowercase()
        val mime = MIME[suffix]
        val url = "${k.base}/api/cast/s/${enc(k.key)}/${enc(s.id)}/" + (if (mime != null) "original.$suffix" else "320.mp3")
        val md = MediaMetadata(MediaMetadata.MEDIA_TYPE_MUSIC_TRACK).apply {
            putString(MediaMetadata.KEY_TITLE, s.title)
            s.artist?.let { putString(MediaMetadata.KEY_ARTIST, it) }
            s.album?.let { putString(MediaMetadata.KEY_ALBUM_TITLE, it) }
            s.coverArt?.let { addImage(WebImage(Uri.parse("${k.base}/api/cast/a/${enc(k.key)}/${enc(it)}/600.jpg"))) }
        }
        val info = MediaInfo.Builder(url)
            .setContentUrl(url)
            .setStreamType(MediaInfo.STREAM_TYPE_BUFFERED)
            .setContentType(mime ?: "audio/mpeg")
            .setMetadata(md)
            .setStreamDuration((s.duration ?: 0) * 1000L)
            .setCustomData(JSONObject().put("song", songJson(s)))
            .build()
        return MediaQueueItem.Builder(info).setAutoplay(true).setPreloadTime(20.0).build()
    }

    override fun toMediaItem(mediaQueueItem: MediaQueueItem): MediaItem {
        val raw = mediaQueueItem.media?.customData?.optString("song")
        val s = raw?.takeIf { it.isNotEmpty() }?.let { runCatching { json.decodeFromString(Song.serializer(), it) }.getOrNull() }
        return s?.toMediaItem() ?: MediaItem.Builder().setMediaId(mediaQueueItem.media?.contentId ?: "").build()
    }
}
