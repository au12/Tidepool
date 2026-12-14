package app.tidepool.android.ui.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.animateFloat
import androidx.compose.runtime.getValue
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.tidepool.android.ui.theme.Pool

/** Surface to abyss, the same stops as dev/scripts/icon-ocean.mjs. */
private val depths = listOf(
    Color(0xFF6FA8FF), Color(0xFF3A6CF0), Color(0xFF1C3FD8),
    Color(0xFF1026A8), Color(0xFF081466), Color(0xFF050A3A),
)

/** The Tidepool mark from the app icon: ocean blues deepening to navy, with a lume-white play mark. */
@Composable
fun TidepoolMark(modifier: Modifier = Modifier) {
    Canvas(modifier) {
        val r = size.minDimension * 0.22f
        drawRoundRect(Brush.verticalGradient(depths), cornerRadius = CornerRadius(r, r))
        val w = size.width; val h = size.height
        val play = Path().apply {
            moveTo(w * 0.39f, h * 0.29f)
            lineTo(w * 0.73f, h * 0.5f)
            lineTo(w * 0.39f, h * 0.71f)
            close()
        }
        drawPath(play, Pool.lume)
    }
}

/** The big play button: a lume-white disc that sends out ripples when music starts. */
@Composable
fun BigPlayButton(isPlaying: Boolean, size: Dp = 84.dp, isBuffering: Boolean = false, onClick: () -> Unit) {
    val haptics = LocalHapticFeedback.current
    val ripples = remember { mutableStateListOf<Long>() }
    val press = remember { MutableInteractionSource() }
    Box(
        Modifier
            .size(size * 1.25f)
            .semantics { contentDescription = if (isPlaying) "Pause" else "Play" }
            .clickable(interactionSource = press, indication = null) {
                if (!isPlaying) ripples += System.nanoTime()
                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                onClick()
            },
        contentAlignment = Alignment.Center,
    ) {
        ripples.forEach { id -> Ripple(id, size) { ripples.remove(id) } }
        if (isBuffering) {
            val spin = rememberInfiniteTransition(label = "spin")
            val angle by spin.animateFloat(0f, 360f, infiniteRepeatable(tween(1000, easing = LinearEasing), RepeatMode.Restart), label = "a")
            Canvas(Modifier.size(size * 1.02f).rotate(angle)) {
                drawArc(Pool.lume.copy(alpha = 0.8f), 0f, 100f, false, style = Stroke(2.5.dp.toPx()))
            }
        }
        Canvas(Modifier.size(size * 0.86f)) { drawCircle(Pool.lume) }
        Icon(
            if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
            contentDescription = null,
            tint = Pool.lumeInk,
            modifier = Modifier.size(size * 0.42f).offset(x = if (isPlaying) 0.dp else size * 0.02f),
        )
    }
}

@Composable
private fun Ripple(key: Long, size: Dp, done: () -> Unit) {
    val a = remember(key) { Animatable(0f) }
    LaunchedEffect(key) {
        a.animateTo(1f, tween(950))
        done()
    }
    Canvas(Modifier.size(size).scale(0.6f + a.value * 1.2f)) {
        drawCircle(Pool.glass.copy(alpha = 0.55f * (1 - a.value)), style = Stroke((3 - 2 * a.value).dp.toPx()))
    }
}
