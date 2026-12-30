package app.tidepool.android.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.EqSearchResult
import app.tidepool.android.core.Family
import app.tidepool.android.core.Radio
import app.tidepool.android.core.RadioSearchResult
import app.tidepool.android.core.Song
import app.tidepool.android.core.Toasts
import app.tidepool.android.core.familySongs
import app.tidepool.android.playback.Equalizer
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.components.ArtRef
import app.tidepool.android.ui.components.Artwork
import app.tidepool.android.ui.components.BigPlayButton
import app.tidepool.android.ui.components.CircleIcon
import app.tidepool.android.core.SongPlaylists
import app.tidepool.android.ui.components.SelectionBar
import app.tidepool.android.ui.components.SongRow
import app.tidepool.android.ui.components.rememberSelection
import app.tidepool.android.ui.components.StateBox
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.theme.PoolBackground
import kotlinx.coroutines.launch

@Composable
private fun SectionLabel(text: String) {
    Text(text, color = Pool.ink2, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, modifier = Modifier.padding(start = 20.dp, top = 18.dp, bottom = 6.dp))
}

@Composable
private fun Note(text: String) {
    Text(text, color = Pool.ink3, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
}

@Composable
private fun SwitchRow(title: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().clickable { onChange(!checked) }.padding(horizontal = 20.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, color = Pool.ink, modifier = Modifier.weight(1f))
        Switch(checked, onChange, colors = SwitchDefaults.colors(checkedTrackColor = Pool.glass))
    }
}

/** Family playlists, Blend and what the others are playing (when they share it). */
@Composable
fun FamilyScreen() {
    val app = TidepoolApp.instance
    val me by app.prefs.me.collectAsState()
    var tick by remember { mutableStateOf(0) }
    val lists = rememberLoad(tick) { Family.playlists() }
    val people = rememberLoad(tick) { runCatching { Family.people().others }.getOrDefault(emptyList()) }
    val now = rememberLoad(tick) { runCatching { Family.now() }.getOrDefault(emptyList()) }
    var blendWith by remember { mutableStateOf(setOf<String>()) }
    var creating by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    PoolBackground(tint = Pool.glass, strength = 0.1f) {
        Column {
            TopBar("Family")
            LazyColumn(contentPadding = PaddingValues(bottom = 30.dp)) {
                item {
                    SwitchRow("Share what I'm playing", me?.prefs?.shareListening ?: false) {
                        app.addresses.setPref(shareListening = it); tick++
                    }
                    Note("When on, the family can see the song you're playing right now. Off by default.")
                }
                val playing = now.value.orEmpty()
                if (playing.isNotEmpty()) {
                    item { SectionLabel("Playing now") }
                    items(playing) { e ->
                        SongRow(e.song, subtitle = "${e.member.name} · ${e.song.artistLine}") { PlayerConnection.play(listOf(e.song), context = "${e.member.name} is playing") }
                    }
                }
                item {
                    SectionLabel("Blend")
                    val others = people.value.orEmpty()
                    if (others.isEmpty()) Note(if (people.loading) "Loading…" else "Blend needs someone else in the family on Tidepool.")
                    LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(others) { m ->
                            FilterChip(selected = m.id in blendWith, onClick = { blendWith = if (m.id in blendWith) blendWith - m.id else blendWith + m.id }, label = { Text(m.name) },
                                leadingIcon = if (m.id in blendWith) ({ Icon(Icons.Rounded.Check, null) }) else null)
                        }
                    }
                    if (others.isNotEmpty()) {
                        OutlinedButton(enabled = blendWith.isNotEmpty(), modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp), onClick = {
                            scope.launch {
                                runCatching { Family.blend(blendWith.toList()) }.onSuccess { mix ->
                                    val songs = familySongs(mix.songs, "from").map { it.song }
                                    if (songs.isEmpty()) Toasts.show("Not enough favorites yet to blend.")
                                    else PlayerConnection.play(songs, context = "Blend · " + mix.members.joinToString(" + ") { it.name })
                                }.onFailure { Toasts.show(it.message ?: "Couldn't make a Blend.") }
                            }
                        }) { Text("Play Blend", color = Pool.glass) }
                    }
                    Note("A mix of songs you and the people you pick love, with what you share in common first.")
                }
                item {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box1 { SectionLabel("Family playlists") }
                        IconButton(onClick = { creating = true }) { Icon(Icons.Rounded.Add, "New family playlist", tint = Pool.glass) }
                    }
                }
                items(lists.value.orEmpty()) { p ->
                    Column(Modifier.fillMaxWidth().clickable { Nav.go("familyPlaylist/${p.id}") }.padding(horizontal = 20.dp, vertical = 10.dp)) {
                        Text(p.name, color = Pool.ink)
                        Text("${p.songCount} songs" + (p.contributors?.takeIf { it.isNotEmpty() }?.joinToString(", ", " · ") { it.name } ?: ""), color = Pool.ink3, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                item { Note("Everyone can add songs. Each song shows who added it.") }
                if (lists.value == null) item { StateBox(loading = lists.loading, error = lists.error, retry = lists.reload) }
            }
        }
    }
    if (creating) NamePrompt("New family playlist", onDone = { creating = false }) { name ->
        scope.launch { runCatching { Family.create(name, emptyList()) }.onSuccess { tick++ }.onFailure { Toasts.show(it.message ?: "Couldn't create it.") } }
    }
}

@Composable
private fun Box1(content: @Composable () -> Unit) { Column(Modifier.fillMaxWidth(0.85f)) { content() } }

@Composable
fun NamePrompt(title: String, initial: String = "", onDone: () -> Unit, onName: (String) -> Unit) {
    var name by remember { mutableStateOf(initial) }
    AlertDialog(
        onDismissRequest = onDone,
        containerColor = Pool.surface,
        title = { Text(title) },
        text = { OutlinedTextField(name, { name = it }, label = { Text("Name") }, singleLine = true) },
        confirmButton = { TextButton(enabled = name.isNotBlank(), onClick = { onName(name.trim()); onDone() }) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDone) { Text("Cancel") } },
    )
}

@Composable
fun FamilyPlaylistScreen(id: String, song: String? = null) {
    var tick by remember { mutableStateOf(0) }
    val data = rememberLoad(id to tick) { Family.playlist(id) }
    val rows = data.value?.let { familySongs(it.songs, "addedBy") }.orEmpty()
    var who by remember { mutableStateOf<String?>(null) }
    val adders = rows.mapNotNull { it.by }.distinctBy { it.id }
    var gone by remember(data.value) { mutableStateOf(emptySet<Int>()) }
    val places = rows.indices.filter { it !in gone && (who == null || rows[it].by?.id == who) }
    val shown = places.map { rows[it] }
    val songs = shown.map { it.song }
    val scope = rememberCoroutineScope()
    var removing by remember { mutableStateOf(0) }
    ReloadOnPlaylistChange { if (removing == 0) data.reload() }
    val sel = rememberSelection()
    fun remove(picked: List<Int>) {
        val out = picked.mapNotNull { places.getOrNull(it) }
        gone = gone + out
        removing++
        TidepoolApp.instance.scope.launch {
            val done = SongPlaylists.removeAt(id, data.value?.name ?: "this playlist", out.map { it to rows[it].song.id })
            if (!done) gone = gone - out.toSet()
            if (--removing == 0) data.reload()
        }
    }
    val list = rememberLazyListState()
    val lit = rememberFoundRow(list, song, songs, 1)

    PoolBackground(tint = Pool.glass, strength = 0.12f) {
      Box(Modifier.fillMaxSize()) {
        Column {
            TopBar(data.value?.name ?: "Family playlist") {
                IconButton(onClick = {
                    scope.launch { runCatching { Family.delete(id) }.onSuccess { Toasts.show("Deleted"); Nav.back() }.onFailure { Toasts.show(it.message ?: "Couldn't delete it.") } }
                }) { Icon(Icons.Rounded.Delete, "Delete playlist", tint = Pool.ink2) }
            }
            LazyColumn(state = list, contentPadding = PaddingValues(bottom = if (sel.on) 150.dp else 30.dp)) {
                item {
                    Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                        CircleIcon(Icons.Rounded.Shuffle, description = "Shuffle") { PlayerConnection.play(songs, shuffle = true, context = data.value?.name) }
                        Spacer(Modifier.width(18.dp))
                        BigPlayButton(false, 64.dp) { PlayerConnection.play(songs, context = data.value?.name) }
                    }
                    if (adders.size > 1) {
                        LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            item { FilterChip(selected = who == null, onClick = { who = null }, label = { Text("Everyone") }) }
                            items(adders) { m -> FilterChip(selected = who == m.id, onClick = { who = m.id }, label = { Text(m.name) }) }
                        }
                    }
                }
                itemsIndexed(shown) { i, r ->
                    SongRow(
                        r.song, subtitle = r.by?.let { "Added by ${it.name}" } ?: r.song.artistLine, selecting = sel.on, selected = i in sel.picked,
                        onLongPress = { sel.hold(i) }, removeHere = { remove(listOf(i)) }, lit = lit == i,
                    ) { if (sel.on) sel.toggle(i) else PlayerConnection.play(songs, i, context = data.value?.name) }
                }
                if (data.value == null) item { StateBox(loading = data.loading, error = data.error, retry = data.reload) }
                else if (rows.isEmpty()) item { StateBox(empty = "Nothing here yet. Add songs from any song's menu.") }
            }
        }
        if (sel.on) Box(Modifier.align(Alignment.BottomCenter)) { SelectionBar(sel, songs, ::remove) }
      }
    }
}

/** Internet radio stations saved in Navidrome. */
@Composable
fun RadioScreen() {
    val app = TidepoolApp.instance
    var tick by remember { mutableStateOf(0) }
    val data = rememberLoad(tick) { Radio.list() }
    val current by PlayerConnection.current.collectAsState()
    var finding by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val admin = app.prefs.me.collectAsState().value?.isAdmin == true

    PoolBackground(tint = Pool.glass, strength = 0.1f) {
        Column {
            TopBar("Radio") { IconButton(onClick = { finding = true }) { Icon(Icons.Rounded.Add, "Find stations", tint = Pool.glass) } }
            LazyColumn(contentPadding = PaddingValues(bottom = 30.dp)) {
                val stations = data.value.orEmpty()
                if (stations.isEmpty() && !data.loading) item { StateBox(error = data.error, empty = "No stations yet. Find one to add it for everyone.") }
                items(stations) { st ->
                    Row(Modifier.fillMaxWidth().clickable { PlayerConnection.play(listOf(Song.radio(st)), context = "Radio") }.padding(horizontal = 20.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Artwork(ArtRef.Url(Radio.iconUrl(st.id)), 48.dp, shape = RoundedCornerShape(10.dp))
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(st.name, color = if (current?.id == "radio:${st.id}") Pool.glass else Pool.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(listOfNotNull(st.country, st.tags?.take(3)?.joinToString(", ")?.ifEmpty { null }, st.codec?.uppercase()).joinToString(" · ").ifEmpty { "Internet radio" },
                                color = Pool.ink3, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        if (admin) IconButton(onClick = { scope.launch { runCatching { Radio.remove(st.id) }.onSuccess { tick++ } } }) { Icon(Icons.Rounded.Delete, "Remove", tint = Pool.ink3) }
                    }
                }
            }
        }
    }
    if (finding) FindStations(onDone = { finding = false; tick++ })
}

@Composable
private fun FindStations(onDone: () -> Unit) {
    var q by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<RadioSearchResult>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    fun search(tag: String? = null) = scope.launch {
        runCatching { Radio.search(q, tag) }.onSuccess { results = it; error = null }.onFailure { error = it.message }
    }
    AlertDialog(
        onDismissRequest = onDone,
        containerColor = Pool.surface,
        title = { Text("Find stations") },
        text = {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(q, { q = it }, label = { Text("Station name") }, singleLine = true, modifier = Modifier.weight(1f))
                    TextButton(onClick = { search() }) { Text("Search") }
                }
                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(vertical = 6.dp)) {
                    items(listOf("jazz", "classical", "ambient", "rock", "pop", "news", "lofi", "country")) { g ->
                        FilterChip(selected = false, onClick = { search(g) }, label = { Text(g.replaceFirstChar { it.uppercase() }) })
                    }
                }
                error?.let { Text(it, color = Pool.coral, fontSize = 12.sp) }
                LazyColumn(Modifier.height(280.dp)) {
                    items(results) { r ->
                        Column(Modifier.fillMaxWidth().clickable {
                            scope.launch { runCatching { Radio.add(r) }.onSuccess { Toasts.show("Added ${r.name}") }.onFailure { Toasts.show(it.message ?: "Couldn't add it.") } }
                        }.padding(vertical = 8.dp)) {
                            Text(r.name, color = Pool.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(listOfNotNull(r.country, r.codec?.uppercase()).joinToString(" · "), color = Pool.ink3, fontSize = 12.sp)
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDone) { Text("Done") } },
    )
}

/** Equalizer: AutoEq headphone corrections or ten sliders. */
@Composable
fun EqualizerScreen() {
    val eq by Equalizer.state.collectAsState()
    var q by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<EqSearchResult>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    PoolBackground(tint = Pool.glass, strength = 0.1f) {
        Column {
            TopBar("Equalizer")
            LazyColumn(contentPadding = PaddingValues(bottom = 30.dp)) {
                item {
                    SwitchRow("Equalizer", eq.enabled) { Equalizer.setEnabled(it) }
                    Note("Profile: ${eq.profile}. Applies to everything this phone plays, streamed or downloaded. Not to speakers or Chromecasts.")
                    SectionLabel("Custom")
                }
                itemsIndexed(Equalizer.bands) { i, f ->
                    Row(Modifier.padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(if (f >= 1000) "${(f / 1000).toInt()}k" else "${f.toInt()}", color = Pool.ink2, fontSize = 12.sp, modifier = Modifier.width(36.dp))
                        Slider(value = eq.custom.getOrElse(i) { 0.0 }.toFloat(), onValueChange = { Equalizer.setBand(i, (it * 2).toInt() / 2.0) }, valueRange = -12f..12f, modifier = Modifier.weight(1f))
                        Text("%+.1f".format(eq.custom.getOrElse(i) { 0.0 }), color = Pool.ink3, fontSize = 12.sp, modifier = Modifier.width(44.dp))
                    }
                }
                item {
                    TextButton(onClick = { Equalizer.flat() }, modifier = Modifier.padding(horizontal = 12.dp)) { Text("Flat", color = Pool.glass) }
                    HorizontalDivider(color = Pool.line)
                    SectionLabel("Headphones (AutoEq)")
                    Row(Modifier.padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                        OutlinedTextField(q, { q = it }, label = { Text("AirPods Pro, HD 600…") }, singleLine = true, modifier = Modifier.weight(1f))
                        TextButton(onClick = {
                            scope.launch {
                                runCatching { Equalizer.search(q.trim()) }.onSuccess { results = it; error = if (it.isEmpty()) "No measurements found." else null }.onFailure { error = it.message }
                            }
                        }) { Text("Search") }
                    }
                    error?.let { Note(it) }
                }
                items(results) { r ->
                    Column(Modifier.fillMaxWidth().clickable {
                        scope.launch { runCatching { Equalizer.profile(r) }.onSuccess { Equalizer.apply(it); Toasts.show("Using ${r.name}") }.onFailure { Toasts.show(it.message ?: "Couldn't load it.") } }
                    }.padding(horizontal = 20.dp, vertical = 10.dp)) {
                        Text(r.name, color = Pool.ink)
                        Text("Measured by ${r.source}", color = Pool.ink3, fontSize = 12.sp)
                    }
                }
                item { Note("Search for your headphones or earbuds to apply a correction measured for them, so they sound closer to neutral.") }
            }
        }
    }
}
