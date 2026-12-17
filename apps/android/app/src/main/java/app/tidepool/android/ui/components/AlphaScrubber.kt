package app.tidepool.android.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.ui.theme.Pool
import java.text.Normalizer

/** Letters for the A–Z bar. "#" is numbers and symbols, which sort first. */
object AlphaIndex {
    val letters: List<String> = listOf("#") + ('A'..'Z').map { it.toString() }

    /** Navidrome's default ignored articles, so "The Beatles" files under B like it does on the server. */
    private val articles = listOf("the ", "el ", "la ", "los ", "las ", "le ", "les ", "os ", "as ", "o ", "a ")
    private val marks = Regex("\\p{Mn}+")

    /** The name as it sorts: no leading article, no accents, lower case. */
    fun sortKey(name: String): String {
        var s = marks.replace(Normalizer.normalize(name.trim(), Normalizer.Form.NFD), "").lowercase()
        articles.firstOrNull { s.startsWith(it) && s.length > it.length }?.let { s = s.substring(it.length) }
        return s
    }

    fun letter(name: String): String {
        val c = sortKey(name).firstOrNull()?.uppercaseChar() ?: return "#"
        return if (c in 'A'..'Z') c.toString() else "#"
    }

    fun rank(letter: String): Int = letters.indexOf(letter).coerceAtLeast(0)

    /** The first item whose letter is [letter] or comes after it. */
    fun <T> firstIndex(letter: String, items: List<T>, name: (T) -> String): Int? {
        val r = rank(letter)
        return items.indexOfFirst { rank(letter(name(it))) >= r }.takeIf { it >= 0 }
    }

    /** Sorts like Navidrome lists do: by [sortKey], numbers and symbols first. */
    fun <T> sorted(items: List<T>, name: (T) -> String): List<T> =
        items.map { it to sortKey(name(it)) }
            .sortedWith(compareBy<Pair<T, String>> { rank(letter(name(it.first))) }.thenBy { it.second })
            .map { it.first }
}

/**
 * A–Z on the right edge of a long list: touch or drag to jump to a letter. Letters with nothing
 * under them are dimmed (picking one goes to the next letter that has something).
 */
@Composable
fun AlphaScrubber(available: Set<String>, modifier: Modifier = Modifier, onPick: (String) -> Unit) {
    val haptics = LocalHapticFeedback.current
    var current by remember { mutableStateOf<String?>(null) }
    var height by remember { mutableStateOf(1) }
    val pick by rememberUpdatedState(onPick)
    val letters = AlphaIndex.letters

    fun at(y: Float) {
        val i = (y / height.coerceAtLeast(1) * letters.size).toInt().coerceIn(0, letters.size - 1)
        val l = letters[i]
        if (l != current) {
            current = l
            haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
            pick(l)
        }
    }

    Box(modifier.wrapContentSize(), contentAlignment = Alignment.CenterEnd) {
        Column(
            Modifier.width(24.dp).heightIn(max = 520.dp)
                .onSizeChanged { height = it.height }
                .semantics { contentDescription = "A to Z index" }
                .pointerInput(Unit) {
                    awaitEachGesture {
                        val down = awaitFirstDown()
                        down.consume()
                        at(down.position.y)
                        while (true) {
                            val ev = awaitPointerEvent()
                            val c = ev.changes.firstOrNull() ?: break
                            if (!c.pressed) break
                            c.consume()
                            at(c.position.y)
                        }
                        current = null
                    }
                },
        ) {
            letters.forEach { l ->
                Text(
                    l, Modifier.fillMaxWidth(), textAlign = TextAlign.Center,
                    fontSize = 11.sp, lineHeight = 14.sp, fontWeight = FontWeight.Bold,
                    color = if (l in available) Pool.glass else Pool.ink3.copy(alpha = 0.45f),
                )
            }
        }
        AnimatedVisibility(current != null, Modifier.offset(x = (-56).dp), enter = fadeIn(), exit = fadeOut()) {
            Box(Modifier.size(72.dp).background(Pool.glass, CircleShape), contentAlignment = Alignment.Center) {
                Text(current ?: "", color = Pool.glassInk, fontSize = 38.sp, fontWeight = FontWeight.Black)
            }
        }
    }
}
