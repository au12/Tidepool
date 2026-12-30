package app.tidepool.android.ui.screens

import app.tidepool.android.core.Diagnostics
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import app.tidepool.android.BuildConfig
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Api
import app.tidepool.android.core.AudioQuality
import app.tidepool.android.core.ReplayGainMode
import app.tidepool.android.core.Shuffle
import app.tidepool.android.core.ShuffleStyle
import app.tidepool.android.core.Toasts
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.components.ThemePicker
import app.tidepool.android.ui.components.CarPlaylistDialog
import app.tidepool.android.ui.components.formatBytes
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.theme.PoolBackground
import coil3.SingletonImageLoader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Request
import app.tidepool.android.core.json
import app.tidepool.android.playback.Equalizer

@Composable
fun SettingsScreen() {
    val app = TidepoolApp.instance
    val p = app.prefs
    val me by p.me.collectAsState()
    val shuffleStyle = remember(me) { Shuffle.style }
    val server by p.server.collectAsState()
    val wifi by p.wifiQuality.collectAsState()
    val cell by p.cellularQuality.collectAsState()
    val dlq by p.downloadQuality.collectAsState()
    val dlCell by p.downloadOverCellular.collectAsState()
    val autoFav by p.autoDownloadFavorites.collectAsState()
    val limit by p.storageLimitGb.collectAsState()
    val offline by p.offlineOnly.collectAsState()
    val rg by p.replayGain.collectAsState()
    val scrobble by p.scrobble.collectAsState()
    val warnReplace by p.warnReplace.collectAsState()
    val discoverAutoplay by p.discoverAutoplay.collectAsState()
    var carPlaylistName by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(me?.prefs?.carPlaylistId) {
        val id = me?.prefs?.carPlaylistId
        carPlaylistName = if (id == null) null else runCatching { app.library.playlists().firstOrNull { it.id == id }?.name }.getOrNull() ?: "Chosen"
    }
    var carPicker by remember { mutableStateOf(false) }
    val active by p.active.collectAsState()
    val eq by Equalizer.state.collectAsState()
    val records by app.downloads.records.collectAsState()
    val aheadWifi by p.aheadWifi.collectAsState()
    val aheadCell by p.aheadCellular.collectAsState()
    val cacheMb by p.streamCacheMb.collectAsState()
    var cached by remember { mutableStateOf(0L) }
    LaunchedEffect(Unit) { while (true) { cached = withContext(Dispatchers.IO) { app.streams.cache.bytes }; delay(2000) } }
    var numbers by remember { mutableStateOf<NumberChoice?>(null) }
    var picker by remember { mutableStateOf<Triple<String, MutableStateFlow<AudioQuality>, String>?>(null) }
    var limitPicker by remember { mutableStateOf(false) }
    var rgPicker by remember { mutableStateOf(false) }
    var shufflePicker by remember { mutableStateOf(false) }
    var confirmSignOut by remember { mutableStateOf(false) }
    var diagnostics by remember { mutableStateOf(false) }
    val ctx = LocalContext.current

    PoolBackground(tint = Pool.glass, strength = 0.1f) {
        Column {
            TopBar("Settings")
            LazyColumn(contentPadding = PaddingValues(bottom = 32.dp)) {
                item {
                    Row(Modifier.padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(52.dp).clip(CircleShape).background(Pool.coral.copy(alpha = 0.2f)), contentAlignment = Alignment.Center) {
                            Text((me?.name ?: "?").take(1).uppercase(), color = Pool.coral, fontSize = 22.sp, fontWeight = FontWeight.ExtraBold)
                        }
                        Spacer(Modifier.width(14.dp))
                        Column {
                            Text(me?.name ?: "Signed in", color = Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
                            Text((active ?: server)?.toUri()?.host ?: "", color = Pool.ink2, fontSize = 14.sp)
                            if (app.addresses.usingHome) Text("On your home network", color = Pool.glass, fontSize = 12.sp)
                        }
                    }
                }
                item { UpdateBanner() }
                item { Header("Appearance") }
                item { ThemePicker(me?.prefs?.theme ?: "system") { app.addresses.setPref(theme = it) } }
                item { Footer("Your theme follows you to the web player and your other devices.") }
                item { ValueRow("Home sections", "Order and show") { Nav.go("homeSections") } }

                item { Header("Discover") }
                item { ToggleRow("Play each song as it comes up", discoverAutoplay) { p.setBool(p.discoverAutoplay, "discover.autoplay", it) } }
                item { ToggleRow("Start at the catchy part", me?.prefs?.skipIntro ?: true) { app.addresses.setPref(skipIntro = it) } }
                item { ToggleRow("Get songs I love", me?.prefs?.downloadOnLove ?: false) { app.addresses.setPref(downloadOnLove = it) } }
                item { Footer("Swipe right to love a song, left to skip it, up to get it. Loved songs teach For you what you like.") }

                item { Header("Streaming quality") }
                item { ValueRow("On Wi-Fi", wifi.label) { picker = Triple("On Wi-Fi", p.wifiQuality, "q.wifi") } }
                item { ValueRow("On mobile data", cell.label) { picker = Triple("On mobile data", p.cellularQuality, "q.cell") } }
                item { Footer("Original plays your files exactly as stored, including hi-res FLAC. Lower settings use less data. Downloaded songs always play from the download.") }

                item { Header("Songs ready ahead") }
                item { ValueRow("On Wi-Fi", songsAhead(aheadWifi)) { numbers = NumberChoice("Ready ahead on Wi-Fi", AHEAD, p.aheadWifi, "stream.ahead.wifi", ::songsAhead) } }
                item { ValueRow("On mobile data", songsAhead(aheadCell)) { numbers = NumberChoice("Ready ahead on mobile data", AHEAD, p.aheadCellular, "stream.ahead.cell", ::songsAhead) } }
                item { ValueRow("Space for streamed songs", megabytes(cacheMb)) { numbers = NumberChoice("Space for streamed songs", CACHE_MB, p.streamCacheMb, "stream.cacheMB", ::megabytes) } }
                item {
                    ValueRow("Clear streamed songs", formatBytes(cached)) {
                        app.streams.cache.clear()
                        cached = app.streams.cache.bytes
                        Toasts.show("Streamed songs cleared")
                    }
                }
                item { Footer("While a song plays, the next ones in your queue are saved on this phone, so the music goes on where there's no signal and skipping starts right away. Songs still start as soon as the first moment of them is here. More songs use more data: about 10 MB each at MP3 320 kbps, 30 MB or more at Original.") }

                item { Header("Downloads") }
                item { ValueRow("Download quality", dlq.label) { picker = Triple("Download quality", p.downloadQuality, "q.download") } }
                item { ToggleRow("Download over mobile data", dlCell) { p.setBool(p.downloadOverCellular, "dl.cellular", it); app.downloads.resumePending() } }
                item { ToggleRow("Auto-download Favorites", autoFav) { p.setBool(p.autoDownloadFavorites, "dl.favorites", it); if (it) app.downloads.syncFavorites(app.favorites.songs.value) } }
                item { ValueRow("Storage limit", if (limit == 0) "No limit" else "$limit GB") { limitPicker = true } }
                item { ValueRow("Manage downloads", formatBytes(records.values.sumOf { it.bytes })) { Nav.go("downloads") } }
                item { Footer("Changing quality applies to new downloads. FLAC conversion needs a FLAC transcoding entry in Navidrome; Original never needs one.") }

                item { Header("Playback") }
                item { ToggleRow("Offline mode", offline) { p.setBool(p.offlineOnly, "offlineOnly", it) } }
                item { ValueRow("Volume leveling", rg.label) { rgPicker = true } }
                item { ToggleRow("Share what I play", scrobble) { p.setBool(p.scrobble, "scrobble", it) } }
                item { ToggleRow("Autoplay similar songs", me?.prefs?.autoplay ?: true) { app.addresses.setPref(autoplay = it) } }
                item { ValueRow("Shuffle", shuffleStyle.label) { shufflePicker = true } }
                item { ToggleRow("Ask before replacing my queue", warnReplace) { p.setBool(p.warnReplace, "player.warnReplace", it) } }
                item { ValueRow("Equalizer", if (eq.enabled) eq.profile else "Off") { Nav.go("equalizer") } }
                item { ValueRow("Car playlist", carPlaylistName ?: "Made when needed") { carPicker = true } }
                item { Footer("Offline mode plays only downloads and uses no data. Volume leveling uses ReplayGain tags so songs play at a similar loudness. Sharing plays keeps Navidrome's play counts and sends them on to Last.fm or ListenBrainz if you've set that up. Autoplay keeps the music going with similar songs when your queue ends. Classic shuffle mixes songs exactly the way the original iPod did. Long tracks (10 minutes or more) remember where you stopped. Android Auto's Add to playlist button puts the song playing in your car playlist; add one of its songs to another playlist and it leaves the car playlist. Say “Hey Google, play … on Tidepool” to play a song, artist, album or playlist, or “shuffle …” to mix it up.") }

                item { Header("") }
                item {
                    ValueRow("Clear cached artwork and pages", "") {
                        app.library.clearCache()
                        SingletonImageLoader.get(ctx).let { it.memoryCache?.clear(); it.diskCache?.clear() }
                        Toasts.show("Cache cleared")
                    }
                }
                item { ValueRow("Send diagnostics", "") { diagnostics = true } }
                item { ValueRow("Sign out", "", danger = true) { confirmSignOut = true } }
                item { Footer("Tidepool ${BuildConfig.VERSION_NAME} · Little discoveries, washed up daily.") }
            }
        }
    }

    picker?.let { (title, flow, key) ->
        val current by flow.collectAsState()
        AlertDialog(
            onDismissRequest = { picker = null }, containerColor = Pool.surface, title = { Text(title) },
            text = {
                LazyColumn {
                    AudioQuality.entries.forEach { q ->
                        item {
                            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable { p.set(flow, key, q); picker = null }.padding(vertical = 10.dp, horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(q.label, color = Pool.ink)
                                    Text(q.detail + (q.mbPerMinute?.let { " About %.1f MB a minute.".format(it) } ?: ""), color = Pool.ink3, fontSize = 12.sp)
                                }
                                if (q == current) Icon(Icons.Rounded.Check, null, tint = Pool.glass)
                            }
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { picker = null }) { Text("Done") } },
        )
    }
    numbers?.let { n ->
        val current by n.flow.collectAsState()
        AlertDialog(
            onDismissRequest = { numbers = null }, containerColor = Pool.surface, title = { Text(n.title) },
            text = {
                LazyColumn {
                    n.choices.forEach { v ->
                        item {
                            Row(Modifier.fillMaxWidth().clickable { p.setInt(n.flow, n.key, v); numbers = null }.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(n.label(v), color = Pool.ink, modifier = Modifier.weight(1f))
                                if (v == current) Icon(Icons.Rounded.Check, null, tint = Pool.glass)
                            }
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { numbers = null }) { Text("Done") } },
        )
    }
    if (limitPicker) AlertDialog(
        onDismissRequest = { limitPicker = false }, containerColor = Pool.surface, title = { Text("Storage limit") },
        text = {
            Column {
                listOf(0, 2, 5, 10, 20, 50, 100).forEach { g ->
                    Row(Modifier.fillMaxWidth().clickable { p.setStorageLimit(g); limitPicker = false }.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(if (g == 0) "No limit" else "$g GB", color = Pool.ink, modifier = Modifier.weight(1f))
                        if (g == limit) Icon(Icons.Rounded.Check, null, tint = Pool.glass)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { limitPicker = false }) { Text("Done") } },
    )
    if (rgPicker) AlertDialog(
        onDismissRequest = { rgPicker = false }, containerColor = Pool.surface, title = { Text("Volume leveling") },
        text = {
            Column {
                ReplayGainMode.entries.forEach { m ->
                    Row(Modifier.fillMaxWidth().clickable { p.setReplayGain(m); rgPicker = false }.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(m.label, color = Pool.ink, modifier = Modifier.weight(1f))
                        if (m == rg) Icon(Icons.Rounded.Check, null, tint = Pool.glass)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { rgPicker = false }) { Text("Done") } },
    )
    if (shufflePicker) AlertDialog(
        onDismissRequest = { shufflePicker = false }, containerColor = Pool.surface, title = { Text("Shuffle") },
        text = {
            Column {
                ShuffleStyle.entries.forEach { m ->
                    Row(Modifier.fillMaxWidth().clickable { app.addresses.setPref(shuffleStyle = m.id); shufflePicker = false }.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(m.label, color = Pool.ink, modifier = Modifier.weight(1f))
                        if (m == shuffleStyle) Icon(Icons.Rounded.Check, null, tint = Pool.glass)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { shufflePicker = false }) { Text("Done") } },
    )
    if (carPicker) CarPlaylistDialog { carPicker = false }
    if (diagnostics) SendDiagnosticsDialog { diagnostics = false }
    if (confirmSignOut) AlertDialog(
        onDismissRequest = { confirmSignOut = false }, containerColor = Pool.surface,
        title = { Text("Sign out of Tidepool?") }, text = { Text("Your downloads stay on this phone.") },
        confirmButton = {
            TextButton(onClick = {
                confirmSignOut = false
                PlayerConnection.stopAndClear()
                val api = app.api
                app.scope.launch(Dispatchers.IO) { runCatching { api.raw(api.request(api.url("/api/auth/logout"), "POST", "{}")) } }
                p.signOut()
            }) { Text("Sign out", color = Pool.coral) }
        },
        dismissButton = { TextButton(onClick = { confirmSignOut = false }) { Text("Cancel") } },
    )
}


private class NumberChoice(val title: String, val choices: List<Int>, val flow: MutableStateFlow<Int>, val key: String, val label: (Int) -> String)

private val AHEAD = listOf(0, 1, 2, 3, 5, 10, 15, 25, 50)
private val CACHE_MB = listOf(512, 1024, 2048, 5120, 10240, 20480)
private fun songsAhead(n: Int) = when (n) { 0 -> "Off"; 1 -> "1 song"; else -> "$n songs" }
private fun megabytes(mb: Int) = if (mb < 1024) "$mb MB" else "${mb / 1024} GB"

@Composable private fun Header(text: String) = Text(text.uppercase(), color = Pool.glass, fontSize = 12.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp, modifier = Modifier.padding(start = 20.dp, top = 22.dp, bottom = 4.dp))
@Composable private fun Footer(text: String) = Text(text, color = Pool.ink3, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp))

@Composable
private fun ValueRow(title: String, value: String, danger: Boolean = false, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 20.dp, vertical = 15.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, color = if (danger) Pool.coral else Pool.ink, modifier = Modifier.weight(1f))
        Text(value, color = Pool.ink3)
    }
}

@Composable
private fun ToggleRow(title: String, value: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().clickable { onChange(!value) }.padding(horizontal = 20.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, color = Pool.ink, modifier = Modifier.weight(1f))
        Switch(value, onChange, colors = SwitchDefaults.colors(checkedTrackColor = Pool.glass, checkedThumbColor = Pool.glassInk))
    }
}

/** Shows a banner when a newer APK is on GitHub Releases. */
@Composable
private fun UpdateBanner() {
    var latest by remember { mutableStateOf<Pair<String, String>?>(null) }
    val ctx = LocalContext.current
    LaunchedEffect(Unit) {
        latest = withContext(Dispatchers.IO) {
            runCatching {
                Api.client.newCall(Request.Builder().url("https://api.github.com/repos/au12/Tidepool/releases/latest").header("Accept", "application/vnd.github+json").build()).execute().use { r ->
                    if (!r.isSuccessful) return@use null
                    val o = json.parseToJsonElement(r.body!!.string()).jsonObject
                    val tag = o["tag_name"]?.jsonPrimitive?.content?.removePrefix("v") ?: return@use null
                    val url = o["html_url"]?.jsonPrimitive?.content ?: return@use null
                    if (newer(tag, BuildConfig.VERSION_NAME)) tag to url else null
                }
            }.getOrNull()
        }
    }
    latest?.let { (tag, url) ->
        Row(
            Modifier.padding(horizontal = 20.dp).fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Pool.glass.copy(alpha = 0.14f))
                .clickable { ctx.startActivity(Intent(Intent.ACTION_VIEW, url.toUri())) }.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text("Update available", color = Pool.glass, fontWeight = FontWeight.Bold)
                Text("Tidepool $tag is ready. Tap to download.", color = Pool.ink2, fontSize = 13.sp)
            }
        }
    }
}

private fun newer(a: String, b: String): Boolean {
    val x = a.split('.', '-').mapNotNull { it.toIntOrNull() }
    val y = b.split('.', '-').mapNotNull { it.toIntOrNull() }
    for (i in 0 until maxOf(x.size, y.size)) {
        val d = (x.getOrElse(i) { 0 }) - (y.getOrElse(i) { 0 })
        if (d != 0) return d > 0
    }
    return false
}

/** Settings → Send diagnostics: what went wrong on this phone, sent to the Tidepool server. */
@Composable
private fun SendDiagnosticsDialog(onDone: () -> Unit) {
    val app = TidepoolApp.instance
    var text by remember { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { if (!sending) onDone() }, containerColor = Pool.surface,
        title = { Text("Send diagnostics") },
        text = {
            Column {
                Text(
                    "Sends this phone's recent errors, songs that wouldn't play, why the app last stopped, what was playing, and the phone model and Android version. No passwords. Your admin downloads it from Admin → Diagnostics on the web.",
                    color = Pool.ink2, fontSize = 13.sp,
                )
                androidx.compose.material3.OutlinedTextField(
                    text, { text = it }, label = { Text("What happened? (optional)") }, minLines = 3,
                    modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
                )
                Text("Tidepool ${BuildConfig.VERSION_NAME} · ${Diagnostics.count} things noted", color = Pool.ink3, fontSize = 12.sp, modifier = Modifier.padding(top = 8.dp))
            }
        },
        confirmButton = {
            TextButton(enabled = !sending, onClick = {
                sending = true
                app.scope.launch {
                    val c = PlayerConnection.current.value
                    val state = mapOf<String, Any?>(
                        "playing" to c?.let { "${it.id} ${it.title}" },
                        "isPlaying" to PlayerConnection.isPlaying.value,
                        "isBuffering" to PlayerConnection.isBuffering.value,
                        "positionSec" to PlayerConnection.position.value / 1000,
                        "queue" to PlayerConnection.upNext.value.size,
                        "offline" to app.offline,
                        "connected" to app.network.connected.value,
                        "metered" to app.network.metered.value,
                        "usingHomeAddress" to (app.prefs.active.value != app.prefs.server.value),
                        "streamingQuality" to app.streamingQuality.label,
                        "songsAhead" to app.streams.aheadCount,
                        "streamCacheMB" to app.streams.cache.bytes / 1_048_576,
                    )
                    runCatching { Diagnostics.send(app.api, text, state) }
                        .onSuccess { Toasts.show("Sent. Thanks, that helps."); onDone() }
                        .onFailure { Toasts.show(it.message ?: "Couldn't send.") }
                    sending = false
                }
            }) { Text(if (sending) "Sending…" else "Send") }
        },
        dismissButton = { TextButton(enabled = !sending, onClick = onDone) { Text("Cancel") } },
    )
}
