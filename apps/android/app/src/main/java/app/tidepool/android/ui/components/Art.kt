package app.tidepool.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.palette.graphics.Palette
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Song
import app.tidepool.android.ui.theme.Pool
import coil3.SingletonImageLoader
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Where a piece of art comes from. */
sealed interface ArtRef {
    data class Navidrome(val id: String) : ArtRef
    data class Tidepool(val ref: String) : ArtRef
    /** Any Tidepool URL, such as a radio station's icon. */
    data class Url(val url: String) : ArtRef
}

fun Song.artRef(): ArtRef? = (if (isRadio) ArtRef.Url(TidepoolApp.instance.api.absolute("/api/radio/$radioId/icon")) else null) ?: coverArt?.let { ArtRef.Navidrome(it) } ?: imageRef?.let { ArtRef.Tidepool(it) }
fun navArt(id: String?): ArtRef? = id?.let { ArtRef.Navidrome(it) }

fun ArtRef.model(px: Int): Any {
    val app = TidepoolApp.instance
    val bucket = if (px <= 360) 300 else 900
    return when (this) {
        is ArtRef.Navidrome -> app.downloads.artFile(id) ?: app.streams.cache.artFile(id) ?: app.api.coverArtUrl(id, bucket)
        is ArtRef.Tidepool -> app.api.imageUrl(ref, bucket)
        is ArtRef.Url -> url
    }
}

@Composable
fun Artwork(ref: ArtRef?, size: Dp, modifier: Modifier = Modifier, shape: Shape = RoundedCornerShape(10.dp)) {
    Box(
        modifier
            .size(size)
            .clip(shape)
            .background(Brush.linearGradient(listOf(Pool.surface2, Pool.surface)))
            .border(0.5.dp, Pool.line, shape),
        contentAlignment = Alignment.Center,
    ) {
        Icon(Icons.Rounded.MusicNote, null, tint = Pool.ink3, modifier = Modifier.size(size * 0.3f))
        if (ref != null) {
            val px = (size.value * 3).toInt()
            // Looked up once: a cover that gets saved while it's on screen shouldn't load again.
            val model = remember(ref, px) { ref.model(px) }
            AsyncImage(model = model, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
    }
}

/** The art's tamed dominant color, for page backgrounds. */
@Composable
fun rememberArtColor(ref: ArtRef?): Color {
    var color by remember { mutableStateOf(Pool.art) }
    val ctx = LocalContext.current
    LaunchedEffect(ref) {
        if (ref == null) return@LaunchedEffect
        val req = ImageRequest.Builder(ctx).data(ref.model(300)).allowHardware(false).build()
        val result = SingletonImageLoader.get(ctx).execute(req)
        if (result is SuccessResult) {
            val bmp = result.image.toBitmap()
            val c = withContext(Dispatchers.Default) {
                val p = Palette.from(bmp).maximumColorCount(12).generate()
                (p.vibrantSwatch ?: p.dominantSwatch ?: p.mutedSwatch)?.rgb
            }
            if (c != null) color = Pool.tame(c)
        }
    }
    return color
}
