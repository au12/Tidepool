package app.tidepool.android.ui.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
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

/** The coral starfish from the Tidepool mark, fitted to [size]. */
fun starfishPath(size: Size): Path {
    val minX = 21.04f; val minY = 20.98f; val w = 50.36f - 21.04f; val h = 49.82f - 20.98f
    val s = minOf(size.width / w, size.height / h)
    val ox = (size.width - w * s) / 2; val oy = (size.height - h * s) / 2
    fun x(v: Float) = ox + (v - minX) * s
    fun y(v: Float) = oy + (v - minY) * s
    return Path().apply {
        moveTo(x(36.82f), y(20.98f))
        quadraticTo(x(40.15f), y(30.90f), x(45.26f), y(32.04f))
        lineTo(x(50.36f), y(33.18f))
        quadraticTo(x(41.96f), y(39.41f), x(42.46f), y(44.62f))
        lineTo(x(42.95f), y(49.82f))
        quadraticTo(x(34.43f), y(43.76f), x(29.63f), y(45.84f))
        lineTo(x(24.83f), y(47.92f))
        quadraticTo(x(27.96f), y(37.94f), x(24.50f), y(34.02f))
        lineTo(x(21.04f), y(30.10f))
        quadraticTo(x(31.50f), y(29.99f), x(34.16f), y(25.49f))
        close()
    }
}

@Composable
fun Starfish(modifier: Modifier = Modifier) {
    Canvas(modifier) {
        val p = starfishPath(size)
        drawPath(p, Brush.linearGradient(listOf(Pool.coralLight, Pool.coralDeep), Offset.Zero, Offset(size.width, size.height)))
        drawPath(p, Pool.coral, style = Stroke(width = 1.5.dp.toPx()))
    }
}

/** The signature play button: a coral starfish that sends out ripples when music starts. */
@Composable
fun StarfishPlayButton(isPlaying: Boolean, size: Dp = 84.dp, isBuffering: Boolean = false, onClick: () -> Unit) {
    val haptics = LocalHapticFeedback.current
    val ripples = remember { mutableStateListOf<Long>() }
    val tilt by animateFloatAsState(if (isPlaying) 0f else -8f, spring(dampingRatio = 0.5f), label = "tilt")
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
            Canvas(Modifier.size(size * 1.15f).rotate(angle)) {
                drawArc(Pool.coral.copy(alpha = 0.8f), 0f, 100f, false, style = Stroke(2.5.dp.toPx()))
            }
        }
        Starfish(Modifier.size(size).rotate(tilt))
        Icon(
            if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
            contentDescription = null,
            tint = Color(0xFF0B3A46),
            modifier = Modifier.size(size * 0.34f).offset(x = if (isPlaying) 0.dp else size * 0.02f, y = size * 0.06f),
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
