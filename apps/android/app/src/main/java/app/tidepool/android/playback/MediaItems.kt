package app.tidepool.android.playback

import android.net.Uri
import android.os.Bundle
import androidx.core.net.toUri
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Song
import app.tidepool.android.core.json

private const val SONG_KEY = "tidepool.song"
private const val AUTOPLAY_KEY = "tidepool.autoplay"

/** A MediaItem that carries its Song, so the service can resolve the stream fresh (download? quality?). */
fun Song.toMediaItem(autoplay: Boolean = false): MediaItem {
    val app = TidepoolApp.instance
    val extras = Bundle().apply {
        putString(SONG_KEY, json.encodeToString(Song.serializer(), this@toMediaItem))
        if (autoplay) putBoolean(AUTOPLAY_KEY, true)
    }
    val art: Uri? = (if (isRadio) app.api.absolute("/api/radio/$radioId/icon").toUri() else null)
        ?: app.downloads.artFile(coverArt)?.toUri()
        ?: coverArt?.let { app.api.coverArtUrl(it, 900).toUri() }
        ?: imageRef?.let { app.api.imageUrl(it, 900).toUri() }
    val md = MediaMetadata.Builder()
        .setTitle(title)
        .setArtist(artistLine)
        .setAlbumTitle(album)
        .setArtworkUri(art)
        .setDurationMs(duration?.takeIf { it > 0 }?.let { it * 1000L })
        .setIsPlayable(true)
        .setIsBrowsable(false)
        .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
        .setExtras(extras)
        .build()
    return MediaItem.Builder().setMediaId(id).setMediaMetadata(md).build()
}

/** Added by autoplay after the queue ran out. */
val MediaItem.isAutoplay: Boolean get() = mediaMetadata.extras?.getBoolean(AUTOPLAY_KEY) == true

val MediaItem.song: Song?
    get() = mediaMetadata.extras?.getString(SONG_KEY)?.let { runCatching { json.decodeFromString(Song.serializer(), it) }.getOrNull() }

/** Adds the playable URI: the downloaded file when there is one, otherwise a stream at the current quality. */
fun MediaItem.resolved(): MediaItem {
    val s = song ?: return this
    val app = TidepoolApp.instance
    val uri: Uri = app.downloads.localFile(s.id)?.toUri()
        ?: s.externalUrl?.let { app.api.absolute(it).toUri() }
        ?: app.api.subsonicUrl("stream", app.streamingQuality.streamParams(s)).toString().toUri()
    return buildUpon().setUri(uri).build()
}

fun browsable(id: String, title: String, subtitle: String? = null, art: Uri? = null, playable: Boolean = false): MediaItem =
    MediaItem.Builder()
        .setMediaId(id)
        .setMediaMetadata(
            MediaMetadata.Builder()
                .setTitle(title)
                .setSubtitle(subtitle)
                .setArtworkUri(art)
                .setIsBrowsable(!playable)
                .setIsPlayable(playable)
                .setMediaType(if (playable) MediaMetadata.MEDIA_TYPE_PLAYLIST else MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)
                .build(),
        )
        .build()
