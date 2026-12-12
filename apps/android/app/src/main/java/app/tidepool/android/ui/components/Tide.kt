package app.tidepool.android.ui.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowDownward
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.downloads.DownloadRecord
import app.tidepool.android.ui.theme.Pool
import kotlin.math.PI
import kotlin.math.sin

/** Download button that fills with a rising tide. [progress]: null = not downloaded, 1 = done. */
@Composable
fun TideDownloadButton(progress: Float?, size: Dp = 36.dp, onClick: () -> Unit) {
    val level by animateFloatAsState((progress ?: 0f).coerceIn(0.08f, 1f), tween(400), label = "level")
    val wave = rememberInfiniteTransition(label = "wave")
    val phase by wave.animateFloat(0f, (2 * PI).toFloat(), infiniteRepeatable(tween(1600, easing = LinearEasing), RepeatMode.Restart), label = "phase")
    val done = progress != null && progress >= 1f
    Box(
        Modifier.size(size).clip(CircleShape).background(Pool.surface2).border(1.2.dp, if (done) Pool.glass else Pool.lineStrong, CircleShape).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        if (progress != null && !done) {
            Canvas(Modifier.size(size)) {
                val h = this.size.height
                val y0 = h - h * level
                val amp = h * 0.06f
                val path = Path().apply {
                    moveTo(0f, this@Canvas.size.height)
                    lineTo(0f, y0)
                    for (i in 0..24) {
                        val x = this@Canvas.size.width * i / 24f
                        lineTo(x, y0 + sin(i / 24f * 2 * PI.toFloat() + phase) * amp)
                    }
                    lineTo(this@Canvas.size.width, this@Canvas.size.height)
                    close()
                }
                drawPath(path, Pool.glass.copy(alpha = 0.85f))
            }
        }
        Icon(
            if (done) Icons.Rounded.Check else Icons.Rounded.ArrowDownward,
            contentDescription = if (done) "Downloaded" else if (progress != null) "Downloading" else "Download",
            tint = if (done) Pool.glass else if (progress != null) Pool.glassInk else Pool.ink,
            modifier = Modifier.size(size * 0.48f),
        )
    }
}

/** Small per-song download status for rows. */
@Composable
fun DownloadDot(songId: String) {
    val d = TidepoolApp.instance.downloads
    val records by d.records.collectAsState()
    val progress by d.progress.collectAsState()
    when (records[songId]?.state) {
        DownloadRecord.State.DONE -> Box(Modifier.size(12.dp).clip(CircleShape).background(Pool.glass), contentAlignment = Alignment.Center) {
            Icon(Icons.Rounded.ArrowDownward, null, tint = Pool.glassInk, modifier = Modifier.size(9.dp))
        }
        DownloadRecord.State.QUEUED, DownloadRecord.State.DOWNLOADING -> {
            val p = progress[songId] ?: 0.02f
            Canvas(Modifier.size(12.dp)) {
                drawCircle(Pool.line, style = Stroke(2.dp.toPx()))
                drawArc(Pool.glass, -90f, 360f * p, false, style = Stroke(2.dp.toPx()))
            }
        }
        DownloadRecord.State.FAILED -> Icon(Icons.Rounded.ErrorOutline, null, tint = Pool.coral, modifier = Modifier.size(13.dp))
        null -> {}
    }
}

fun formatTime(ms: Long): String {
    val s = (ms / 1000).coerceAtLeast(0)
    return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, (s % 3600) / 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
}

fun formatLong(seconds: Int): String {
    val m = seconds / 60
    return if (m >= 60) "${m / 60} hr ${m % 60} min" else "$m min"
}

fun formatBytes(b: Long): String = when {
    b >= 1_073_741_824 -> "%.1f GB".format(b / 1_073_741_824.0)
    b >= 1_048_576 -> "%.0f MB".format(b / 1_048_576.0)
    else -> "%.0f KB".format(b / 1024.0)
}

/** The player's tide line. Drag to seek. */
@Composable
fun TideScrubber(positionMs: Long, durationMs: Long, tint: Color = Pool.ink, onSeek: (Long) -> Unit) {
    var drag by remember { mutableStateOf<Float?>(null) }
    var width by remember { mutableStateOf(1f) }
    val frac = drag ?: if (durationMs > 0) (positionMs.toFloat() / durationMs).coerceIn(0f, 1f) else 0f
    val thickness by animateFloatAsState(if (drag != null) 9f else 5f, label = "thick")
    Column {
        Box(
            Modifier
                .fillMaxWidth()
                .height(26.dp)
                .pointerInput(durationMs) {
                    width = size.width.toFloat()
                    detectHorizontalDragGestures(
                        onDragStart = { o -> drag = (o.x / size.width).coerceIn(0f, 1f) },
                        onDragEnd = { drag?.let { onSeek((it * durationMs).toLong()) }; drag = null },
                        onDragCancel = { drag = null },
                    ) { change, _ -> drag = (change.position.x / size.width).coerceIn(0f, 1f) }
                }
                .pointerInput(durationMs) { detectTapGestures { o -> onSeek(((o.x / size.width).coerceIn(0f, 1f) * durationMs).toLong()) } },
            contentAlignment = Alignment.CenterStart,
        ) {
            Canvas(Modifier.fillMaxWidth().height(thickness.dp)) {
                val r = this.size.height / 2
                drawRoundRect(Pool.ink.copy(alpha = 0.14f), cornerRadius = androidx.compose.ui.geometry.CornerRadius(r))
                drawRoundRect(tint, size = this.size.copy(width = this.size.width * frac), cornerRadius = androidx.compose.ui.geometry.CornerRadius(r))
            }
        }
        Row(Modifier.fillMaxWidth()) {
            val shown = drag?.let { (it * durationMs).toLong() } ?: positionMs
            Text(formatTime(shown), style = MaterialTheme.typography.labelMedium, color = Pool.ink2)
            Spacer(Modifier.weight(1f))
            Text("-" + formatTime((durationMs - shown).coerceAtLeast(0)), style = MaterialTheme.typography.labelMedium, color = Pool.ink2)
        }
    }
}
