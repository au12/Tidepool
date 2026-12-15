package app.tidepool.android.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.TPFindReason
import app.tidepool.android.core.TPTrack
import app.tidepool.android.core.Toasts
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.components.ArtRef
import app.tidepool.android.ui.components.Artwork
import app.tidepool.android.ui.components.Badge
import app.tidepool.android.ui.components.StateBox
import app.tidepool.android.ui.components.rememberArtColor
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.theme.PoolBackground
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Serializable data class TPDeckCard(val track: TPTrack, val reason: TPFindReason? = null)
@Serializable data class TPDeckPage(val source: String = "foryou", val title: String = "For you", val cards: List<TPDeckCard> = emptyList(), val cursor: String? = null)

private enum class Verdict { LOVE, SKIP, GET }

/**
 * Discover opens on the swipe deck, like the web: right to love, left to skip, up to get it.
 * Each song plays as its card comes up (Settings → Discover), from the catchy part if that's on.
 */
@Composable
fun DiscoverScreen(initialSource: String? = null) {
    val app = TidepoolApp.instance
    val connected by app.network.connected.collectAsState()
    val me by app.prefs.me.collectAsState()
    val autoplay by app.prefs.discoverAutoplay.collectAsState()
    val current by PlayerConnection.current.collectAsState()
    val isPlaying by PlayerConnection.isPlaying.collectAsState()
    val position by PlayerConnection.position.collectAsState()
    val duration by PlayerConnection.duration.collectAsState()
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()

    var source by rememberSaveable { mutableStateOf(initialSource ?: "foryou") }
    var title by remember { mutableStateOf("For you") }
    val cards = remember { mutableStateListOf<TPDeckCard>() }
    var cursor by remember { mutableStateOf<String?>("0") }
    var loading by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf<String?>(null) }
    var sources by remember { mutableStateOf(listOf("foryou" to "For you", "new" to "New releases")) }
    var picker by remember { mutableStateOf(false) }
    var playingId by remember { mutableStateOf<String?>(null) }
    var started by remember { mutableStateOf(false) }
    var hintSeen by remember { mutableStateOf(app.prefs.getBoolean("deck.hintSeen", false)) }
    val dx = remember { Animatable(0f) }
    val dy = remember { Animatable(0f) }
    var busy by remember { mutableStateOf(false) }

    val top = cards.firstOrNull()
    val topLoaded = playingId != null && current?.id == playingId
    val tint = rememberArtColor(top?.track?.album?.cover?.let { ArtRef.Tidepool(it) })

    suspend fun fetch(reset: Boolean) {
        if (reset) { cards.clear(); cursor = "0" }
        val cur = cursor ?: return
        loading = true
        try {
            val page: TPDeckPage = app.api.get("/api/deck", mapOf("source" to source, "cursor" to cur))
            title = page.title
            val seen = cards.map { it.track.id }.toSet()
            cards.addAll(page.cards.filterNot { it.track.id in seen })
            cursor = page.cursor
            failed = null
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            failed = e.message ?: "Couldn't load songs."
        }
        loading = false
    }

    fun playTop() {
        val t = cards.firstOrNull()?.track ?: return
        started = true
        val skip = me?.prefs?.skipIntro ?: true
        app.scope.launch {
            val song = DiscoverActions.song(t) ?: return@launch
            if (cards.firstOrNull()?.track?.id != t.id) return@launch
            playingId = song.id
            val at = if (skip) DiscoverActions.goodPart(t.duration) else 0
            PlayerConnection.play(listOf(song), context = "Discover · $title", force = true, startMs = at * 1000L)
        }
    }

    fun fling(v: Verdict) {
        val card = cards.firstOrNull() ?: return
        if (busy) return
        busy = true
        haptics.performHapticFeedback(if (v == Verdict.SKIP) HapticFeedbackType.TextHandleMove else HapticFeedbackType.LongPress)
        scope.launch {
            when (v) {
                Verdict.LOVE -> dx.animateTo(1400f, tween(220))
                Verdict.SKIP -> dx.animateTo(-1400f, tween(220))
                Verdict.GET -> dy.animateTo(-2200f, tween(220))
            }
            cards.removeAt(0)
            dx.snapTo(0f); dy.snapTo(0f)
            busy = false
            if (!hintSeen) { hintSeen = true; app.prefs.putBoolean("deck.hintSeen", true) }
            if (cards.isEmpty() && playingId != null && PlayerConnection.isPlaying.value) PlayerConnection.toggle()
            if (cards.size <= 3 && cursor != null && !loading) fetch(false)
        }
        app.scope.launch {
            runCatching {
                app.api.call("/api/feedback", body = buildJsonObject {
                    put("trackId", card.track.id); put("verdict", if (v == Verdict.SKIP) "skip" else "love"); put("source", "deck")
                }.toString())
            }
            if (v == Verdict.GET) DiscoverActions.get("track", card.track.id, "deck")
            else if (v == Verdict.LOVE && me?.prefs?.downloadOnLove == true && card.track.lib?.state != "full") Toasts.show("Loved. Getting ${card.track.title}")
        }
    }

    LaunchedEffect(source) { fetch(true) }
    LaunchedEffect(Unit) {
        runCatching { app.api.get<List<TPTrack>>("/api/saved") }.getOrNull()?.let { saved ->
            sources = listOf("foryou" to "For you", "new" to "New releases") + saved.take(4).map { "radio:track:${it.id}" to "More like “${it.title}”" }
        }
    }
    LaunchedEffect(top?.track?.id) { if (top != null && (autoplay || started)) playTop() }

    PoolBackground(tint = tint, strength = 0.6f) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 16.dp, top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { Nav.back() }) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Back", tint = Pool.ink) }
                Box(Modifier.weight(1f)) {
                    Row(Modifier.clip(RoundedCornerShape(12.dp)).clickable { picker = true }.padding(vertical = 6.dp, horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(title, style = MaterialTheme.typography.headlineSmall, color = Pool.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                        Icon(Icons.Rounded.KeyboardArrowDown, "Pick what to swipe through", tint = Pool.ink2)
                    }
                    DropdownMenu(picker, { picker = false }) {
                        sources.forEach { (id, label) ->
                            DropdownMenuItem(text = { Text(label, fontWeight = if (id == source) FontWeight.Bold else FontWeight.Normal) }, onClick = { picker = false; source = id })
                        }
                    }
                }
            }

            if (!connected) {
                StateBox(empty = "Discover needs a connection.")
                return@Column
            }

            Box(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
                Box(Modifier.widthIn(max = 420.dp).aspectRatio(0.8f, matchHeightConstraintsFirst = true)) {
                    if (cards.size > 1) DeckCardView(cards[1], 0f, 0f, Modifier.graphicsLayer { scaleX = 0.94f; scaleY = 0.94f; translationY = 36f; alpha = 0.7f })
                    if (top != null) {
                        DeckCardView(
                            top, dx.value, dy.value,
                            Modifier
                                .graphicsLayer { translationX = dx.value; translationY = dy.value; rotationZ = dx.value / 40f }
                                .pointerInput(top.track.id) {
                                    detectDragGestures(
                                        onDragEnd = {
                                            when {
                                                dx.value > 260f -> fling(Verdict.LOVE)
                                                dx.value < -260f -> fling(Verdict.SKIP)
                                                dy.value < -320f -> fling(Verdict.GET)
                                                else -> scope.launch { launch { dx.animateTo(0f) }; dy.animateTo(0f) }
                                            }
                                        },
                                        onDragCancel = { scope.launch { launch { dx.animateTo(0f) }; dy.animateTo(0f) } },
                                    ) { change, drag ->
                                        change.consume()
                                        scope.launch { dx.snapTo(dx.value + drag.x); dy.snapTo(dy.value + drag.y) }
                                    }
                                },
                        )
                        if (!topLoaded && !autoplay) {
                            Box(
                                Modifier.align(Alignment.Center).size(84.dp).clip(CircleShape).background(Pool.glass).clickable { playTop() },
                                contentAlignment = Alignment.Center,
                            ) { Icon(Icons.Rounded.PlayArrow, "Start listening", tint = Pool.glassInk, modifier = Modifier.size(44.dp)) }
                        }
                    } else if (loading) {
                        Box(Modifier.fillMaxSize().clip(RoundedCornerShape(28.dp)).background(Pool.surface.copy(alpha = 0.6f)))
                    } else {
                        Column(
                            Modifier.fillMaxSize().clip(RoundedCornerShape(28.dp)).background(Pool.surface.copy(alpha = 0.6f)).padding(24.dp),
                            verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Text(if (failed == null) "That's everything for now" else "Couldn't load songs", color = Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
                            Spacer(Modifier.height(8.dp))
                            Text(failed ?: "Come back tomorrow for a fresh batch, or pick something else to swipe through.", color = Pool.ink2, textAlign = TextAlign.Center, fontSize = 14.sp)
                            Spacer(Modifier.height(14.dp))
                            Box(
                                Modifier.clip(CircleShape).background(Pool.glass).clickable {
                                    if (failed != null) scope.launch { fetch(true) } else source = if (source == "foryou") "new" else "foryou"
                                }.padding(horizontal = 18.dp, vertical = 10.dp),
                            ) { Text(if (failed == null) "Try another mix" else "Try again", color = Pool.glassInk, fontWeight = FontWeight.Bold) }
                        }
                    }
                }
            }

            // Progress through the song on top.
            Box(Modifier.padding(horizontal = 28.dp).fillMaxWidth().height(4.dp).clip(CircleShape).background(Pool.ink.copy(alpha = 0.1f))) {
                val frac = if (topLoaded && duration > 0) (position.toFloat() / duration).coerceIn(0f, 1f) else 0f
                Box(Modifier.fillMaxWidth(frac).height(4.dp).clip(CircleShape).background(Pool.glass))
            }

            Row(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(22.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
                val enabled = top != null
                Box(
                    Modifier.size(64.dp).clip(CircleShape).background(Pool.surface).border(1.dp, Pool.lineStrong, CircleShape).clickable(enabled) { fling(Verdict.SKIP) },
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Rounded.Close, "Skip", tint = Pool.ink, modifier = Modifier.size(30.dp)) }
                Box(
                    Modifier.size(74.dp).clip(CircleShape).background(Pool.ink).clickable(enabled) { if (topLoaded) PlayerConnection.toggle() else playTop() },
                    contentAlignment = Alignment.Center,
                ) {
                    val playingTop = topLoaded && isPlaying
                    Icon(if (playingTop) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, if (playingTop) "Pause" else "Play", tint = Pool.bg, modifier = Modifier.size(38.dp))
                }
                Box(
                    Modifier.size(64.dp).clip(CircleShape).background(Pool.coral).clickable(enabled) { fling(Verdict.LOVE) },
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Rounded.Favorite, "Love", tint = Pool.coralInk, modifier = Modifier.size(30.dp)) }
            }

            Row(Modifier.fillMaxWidth().height(56.dp).padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
                val t = top?.track
                if (t != null) {
                    DeckGetButton(t)
                    t.album?.let { a ->
                        Text("See the album", color = Pool.ink2, fontWeight = FontWeight.SemiBold, fontSize = 14.sp,
                            modifier = Modifier.clip(CircleShape).clickable { Nav.go("discoverAlbum/${a.id}") }.padding(horizontal = 14.dp, vertical = 10.dp))
                    }
                }
            }
            if (!hintSeen && top != null) {
                Text("Swipe right to love it, left to skip, up to get it.", color = Pool.ink2, fontSize = 13.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp))
            }
            Spacer(Modifier.height(8.dp))
        }
    }
}

@Composable
private fun DeckGetButton(t: TPTrack) {
    var local by remember(t.id) { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val status = local ?: t.req?.status
    val have = t.lib?.state == "full" || status == "available"
    val pending = status in setOf("pending_approval", "queued", "downloading", "processing", "importing")
    if (have || pending) {
        Text(if (have) "In your library" else "On its way", color = Pool.glass, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, modifier = Modifier.padding(horizontal = 14.dp))
    } else {
        Box(
            Modifier.height(40.dp).clip(CircleShape).background(Pool.glass).clickable { scope.launch { DiscoverActions.get("track", t.id, "deck")?.let { local = it.status } } }.padding(horizontal = 16.dp),
            contentAlignment = Alignment.Center,
        ) { Text("Get this song", color = Pool.glassInk, fontWeight = FontWeight.Bold, fontSize = 14.sp) }
    }
}

/** One card: big art, then the song, artist and why it's here, with LOVE / SKIP / GET IT stamps while dragging. */
@Composable
private fun DeckCardView(card: TPDeckCard, dx: Float, dy: Float, modifier: Modifier = Modifier) {
    BoxWithConstraints(modifier.fillMaxSize().clip(RoundedCornerShape(28.dp)).background(Pool.surface)) {
        Artwork(card.track.album?.cover?.let { ArtRef.Tidepool(it) }, maxWidth.coerceAtLeast(maxHeight), shape = RoundedCornerShape(0.dp), modifier = Modifier.align(Alignment.Center))
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.45f to Color.Transparent, 1f to Color.Black.copy(alpha = 0.82f))))
        Column(Modifier.align(Alignment.BottomStart).padding(20.dp)) {
            card.reason?.text?.takeIf { it.isNotBlank() }?.let { Text(it, color = Color.White.copy(alpha = 0.8f), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1) }
            Text(card.track.fullTitle, color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.Black, maxLines = 2, overflow = TextOverflow.Ellipsis, lineHeight = 30.sp)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (card.track.explicit) Badge("E", Color.White.copy(alpha = 0.8f))
                Text(card.track.artistLine, color = Color.White.copy(alpha = 0.85f), fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (card.track.lib?.state == "full") Icon(Icons.Rounded.CheckCircle, "In your library", tint = Color.White.copy(alpha = 0.85f), modifier = Modifier.size(18.dp))
            }
        }
        Stamp("LOVE", Pool.coral, ((dx - 60f) / 200f), Modifier.align(Alignment.TopStart).padding(22.dp))
        Stamp("SKIP", Color.White, ((-dx - 60f) / 200f), Modifier.align(Alignment.TopEnd).padding(22.dp))
        Stamp("GET IT", Pool.glass, if (kotlin.math.abs(dx) < 150f) ((-dy - 80f) / 220f) else 0f, Modifier.align(Alignment.TopCenter).padding(22.dp))
    }
}

@Composable
private fun Stamp(text: String, color: Color, strength: Float, modifier: Modifier) {
    val a = strength.coerceIn(0f, 1f)
    if (a <= 0f) return
    Text(
        text, color = color, fontWeight = FontWeight.Black, fontSize = 24.sp,
        modifier = modifier.graphicsLayer { alpha = a }.border(3.dp, color, RoundedCornerShape(8.dp)).padding(horizontal = 12.dp, vertical = 4.dp),
    )
}
