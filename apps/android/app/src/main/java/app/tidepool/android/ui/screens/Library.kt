package app.tidepool.android.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.itemsIndexed as gridItemsIndexed
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.QueueMusic
import androidx.compose.material.icons.automirrored.rounded.Sort
import androidx.compose.material.icons.rounded.Album
import androidx.compose.material.icons.rounded.Category
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.DownloadForOffline
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.Radio
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Album
import app.tidepool.android.downloads.DownloadRecord
import app.tidepool.android.downloads.DownloadedCollection
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.components.AlbumCard
import app.tidepool.android.ui.components.Artwork
import app.tidepool.android.ui.components.PillButton
import app.tidepool.android.ui.components.SongRow
import app.tidepool.android.ui.components.StateBox
import app.tidepool.android.ui.components.TideDownloadButton
import app.tidepool.android.ui.components.formatBytes
import app.tidepool.android.ui.components.formatLong
import app.tidepool.android.ui.components.navArt
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.theme.PoolBackground
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope
import app.tidepool.android.ui.components.AlphaIndex
import app.tidepool.android.ui.components.AlphaScrubber
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material3.HorizontalDivider
import app.tidepool.android.core.Song
import app.tidepool.android.ui.components.PageTitle
import app.tidepool.android.ui.components.PillStyle
import app.tidepool.android.ui.components.SelectionBar
import app.tidepool.android.ui.components.ShelfHeader
import app.tidepool.android.ui.components.TidepoolBar
import app.tidepool.android.ui.components.WebPill
import app.tidepool.android.ui.components.rememberSelection

@Composable
fun LibraryScreen() {
    val app = TidepoolApp.instance
    val favs by app.favorites.songs.collectAsState()
    val records by app.downloads.records.collectAsState()
    val active = records.values.count { it.state == DownloadRecord.State.QUEUED || it.state == DownloadRecord.State.DOWNLOADING }
    val newest = rememberLoad(Unit) { app.library.albums("newest", 12) }
    PoolBackground(tint = Pool.glass, strength = 0.1f) {
        Column {
            TidepoolBar()
            LazyVerticalGrid(GridCells.Fixed(2), Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                item(span = { GridItemSpan(maxLineSpan) }) { PageTitle("Library", Modifier.padding(top = 4.dp)) }
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Column(Modifier.padding(horizontal = 16.dp)) {
                        LibRow("Playlists", Icons.AutoMirrored.Rounded.QueueMusic) { Nav.go("playlists") }
                        LibRow("Albums", Icons.Rounded.Album) { Nav.albumList("alphabeticalByName", "Albums") }
                        LibRow("Artists", Icons.Rounded.Mic) { Nav.go("artists") }
                        LibRow("Songs", Icons.Rounded.MusicNote) { Nav.go("songs") }
                        LibRow("Genres", Icons.Rounded.Category) { Nav.go("genres") }
                        LibRow("Favorites", Icons.Rounded.FavoriteBorder, if (favs.isEmpty()) null else "${favs.size}") { Nav.go("favorites") }
                        LibRow("Family", Icons.Rounded.Groups) { Nav.go("family") }
                        LibRow("Radio", Icons.Rounded.Radio) { Nav.go("radio") }
                        LibRow("Downloads", Icons.Rounded.DownloadForOffline, if (active > 0) "$active in progress" else null, last = true) { Nav.go("downloads") }
                    }
                }
                if (!newest.value.isNullOrEmpty()) item(span = { GridItemSpan(maxLineSpan) }) {
                    Box(Modifier.padding(top = 16.dp)) { ShelfHeader("Recently added") { Nav.albumList("newest", "Recently added") } }
                }
                gridItemsIndexed(newest.value.orEmpty(), key = { _, a -> a.id }) { i, a ->
                    Box(Modifier.padding(start = if (i % 2 == 0) 16.dp else 0.dp, end = if (i % 2 == 1) 16.dp else 0.dp)) { AlbumCard(a, width = null) }
                }
            }
        }
    }
}

@Composable
private fun LibRow(title: String, icon: ImageVector, detail: String? = null, last: Boolean = false, onClick: () -> Unit) {
    Column {
        Row(Modifier.fillMaxWidth().height(56.dp).clickable(onClick = onClick), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, tint = Pool.ink, modifier = Modifier.size(24.dp))
            Spacer(Modifier.width(16.dp))
            Text(title, color = Pool.ink, fontSize = 19.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            detail?.let { Text(it, color = Pool.ink3, fontSize = 14.sp, modifier = Modifier.padding(end = 6.dp)) }
            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = Pool.ink3)
        }
        if (!last) HorizontalDivider(color = Pool.line)
    }
}

/** Every song in the library this session, sorted like Navidrome (kept so coming back is instant). */
private object AllSongsCache {
    var songs: List<Song> = emptyList()
    var done = false
    var loadedAt = 0L
}

/** Pick the item to jump to for a letter: that letter, else the next one that has something, else the end. */
private fun jumpIndex(letter: String, entries: List<Pair<String, Int>>): Int? {
    if (entries.isEmpty()) return null
    entries.firstOrNull { it.first == letter }?.let { return it.second }
    val r = AlphaIndex.rank(letter)
    return (entries.firstOrNull { AlphaIndex.rank(it.first) >= r } ?: entries.last()).second
}

/** Every song in the library, A to Z with the scrub bar. Hold a song to pick several. */
@Composable
fun SongsScreen() {
    val app = TidepoolApp.instance
    var songs by remember { mutableStateOf(AllSongsCache.songs) }
    var loaded by remember { mutableStateOf(AllSongsCache.songs.size) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableStateOf(0) }
    val state = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val sel = rememberSelection()
    val sortName: (Song) -> String = { it.title }
    val letters = remember(songs) { songs.mapIndexed { i, s -> AlphaIndex.letter(s.title) to i }.distinctBy { it.first } }
    // Picks are positions in the list, so a re-sort while loading starts picking over.
    LaunchedEffect(songs) { sel.end() }

    LaunchedEffect(attempt) {
        if (attempt == 0 && AllSongsCache.done && System.currentTimeMillis() - AllSongsCache.loadedAt < 3_600_000) return@LaunchedEffect
        loading = true
        val all = ArrayList<Song>()
        val seen = HashSet<String>()
        var offset = 0
        try {
            while (true) {
                val page = app.library.allSongs(offset, 500)
                offset += page.size
                page.forEach { if (seen.add(it.id)) all += it }
                loaded = all.size
                // Show the first pages straight away; afterwards update every few pages.
                if (all.size <= 1000 || all.size % 2500 < 500) songs = AlphaIndex.sorted(all, sortName)
                if (page.size < 500) break
            }
            songs = AlphaIndex.sorted(all, sortName)
            AllSongsCache.songs = songs; AllSongsCache.done = true; AllSongsCache.loadedAt = System.currentTimeMillis()
            error = null
        } catch (e: Exception) {
            if (all.isNotEmpty()) songs = AlphaIndex.sorted(all, sortName)
            error = e.message
        }
        loading = false
    }

    PoolBackground(tint = Pool.glass, strength = 0.08f) {
      Box(Modifier.fillMaxSize()) {
        Column {
            TopBar()
            Box(Modifier.fillMaxSize()) {
                LazyColumn(state = state, contentPadding = PaddingValues(end = 18.dp, bottom = if (sel.on) 150.dp else 24.dp)) {
                    item { PageTitle("Songs") }
                    item {
                        Row(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                            WebPill("Shuffle all", Icons.Rounded.Shuffle, PillStyle.Lume) { PlayerConnection.shuffleAll() }
                            if (loading) Text("Loading $loaded songs…", color = Pool.ink3, fontSize = 12.sp)
                        }
                    }
                    itemsIndexed(songs, key = { _, s -> s.id }) { i, s ->
                        SongRow(s, selecting = sel.on, selected = i in sel.picked, onLongPress = { sel.hold(i) }) {
                            if (sel.on) sel.toggle(i) else PlayerConnection.play(songs, i, context = "Songs")
                        }
                    }
                    if (loading && songs.isEmpty()) item { StateBox(loading = true) }
                    if (error != null && songs.isEmpty()) item { StateBox(error = error, retry = { attempt++ }) }
                }
                if (songs.size > 30) AlphaScrubber(letters.map { it.first }.toSet(), Modifier.align(Alignment.CenterEnd)) { l ->
                    jumpIndex(l, letters)?.let { scope.launch { state.scrollToItem(it + 2) } }
                }
            }
        }
        if (sel.on) Box(Modifier.align(Alignment.BottomCenter)) { SelectionBar(sel, songs) }
      }
    }
}

@Composable
fun AlbumGridScreen(type: String, title: String) {
    val app = TidepoolApp.instance
    var sort by rememberSaveable { mutableStateOf(type) }
    val albums = remember(sort) { mutableStateListOf<Album>() }
    var loading by remember(sort) { mutableStateOf(false) }
    var done by remember(sort) { mutableStateOf(false) }
    var error by remember(sort) { mutableStateOf<String?>(null) }
    var menu by remember { mutableStateOf(false) }
    val state = rememberLazyGridState()
    val scope = rememberCoroutineScope()
    val nearEnd by remember { derivedStateOf { (state.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= state.layoutInfo.totalItemsCount - 6 } }
    val sorts = listOf("alphabeticalByName" to "Title", "alphabeticalByArtist" to "Artist", "newest" to "Recently added", "recent" to "Recently played", "frequent" to "Most played", "random" to "Random")
    val alpha = sort == "alphabeticalByName" || sort == "alphabeticalByArtist"
    val nameOf: (Album) -> String = { if (sort == "alphabeticalByArtist") it.artist ?: "" else it.name }
    val letters by remember(sort) { derivedStateOf { albums.mapIndexed { i, a -> AlphaIndex.letter(nameOf(a)) to i }.distinctBy { it.first } } }

    suspend fun more(size: Int = 60): Boolean {
        val page = app.library.albums(sort, size, albums.size)
        albums += page.filter { a -> albums.none { it.id == a.id } }
        done = page.size < size || sort == "random"
        return !done
    }

    LaunchedEffect(sort, nearEnd, albums.size) {
        if (loading || done || (!nearEnd && albums.isNotEmpty())) return@LaunchedEffect
        loading = true
        try { more() } catch (e: Exception) { error = e.message; done = true }
        loading = false
    }

    /** Load pages until the letter shows up (or the list ends), then scroll to it. */
    fun jump(letter: String) {
        scope.launch {
            val r = AlphaIndex.rank(letter)
            fun reached() = albums.isNotEmpty() && AlphaIndex.rank(AlphaIndex.letter(nameOf(albums.last()))) >= r
            if (!loading) {
                loading = true
                try { while (!done && !reached()) more(300) } catch (e: Exception) { error = e.message }
                loading = false
            }
            jumpIndex(letter, letters)?.let { state.scrollToItem(it) }
        }
    }

    PoolBackground(tint = Pool.glass, strength = 0.08f) {
        Column {
            TopBar(title) {
                Box {
                    IconButton(onClick = { menu = true }) { Icon(Icons.AutoMirrored.Rounded.Sort, "Sort", tint = Pool.ink) }
                    DropdownMenu(menu, { menu = false }, containerColor = Pool.surface2) {
                        sorts.forEach { (k, label) ->
                            DropdownMenuItem(text = { Text(label, color = if (k == sort) Pool.glass else Pool.ink) }, onClick = { sort = k; menu = false })
                        }
                    }
                }
            }
            Box(Modifier.fillMaxSize()) {
                LazyVerticalGrid(GridCells.Adaptive(150.dp), state = state, contentPadding = PaddingValues(start = 20.dp, top = 20.dp, bottom = 20.dp, end = if (alpha) 28.dp else 20.dp),
                    horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
                    items(albums, key = { it.id }) { AlbumCard(it, width = null) }
                    if (loading) item(span = { GridItemSpan(maxLineSpan) }) { StateBox(loading = true) }
                    if (error != null && albums.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) { StateBox(error = error) }
                }
                if (alpha && albums.size > 12) {
                    // Letters not loaded yet still work (they load on the way), so only dim when the whole list is in.
                    val have = letters.map { it.first }.toSet()
                    AlphaScrubber(if (done) have else AlphaIndex.letters.toSet(), Modifier.align(Alignment.CenterEnd)) { jump(it) }
                }
            }
        }
    }
}

@Composable
fun ArtistsScreen() {
    val app = TidepoolApp.instance
    val data = rememberLoad(Unit) { app.library.artists() }
    var filter by remember { mutableStateOf("") }
    val state = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val sections = remember(data.value, filter) { data.value.orEmpty().map { section -> section.name to section.artist.orEmpty().filter { filter.isBlank() || it.name.contains(filter, true) } }.filter { it.second.isNotEmpty() } }
    // Where each letter starts, in list positions (a section header counts as one item).
    val letters = remember(sections) {
        val out = ArrayList<Pair<String, Int>>()
        var i = 0
        sections.forEach { (_, list) ->
            val header = i
            i++
            list.forEachIndexed { j, a -> out += AlphaIndex.letter(a.name) to (if (j == 0) header else i); i++ }
        }
        out.distinctBy { it.first }
    }
    PoolBackground(tint = Pool.glass, strength = 0.08f) {
        Column {
            TopBar("Artists")
            OutlinedTextField(filter, { filter = it }, placeholder = { Text("Filter artists") }, singleLine = true, shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 4.dp))
            Box(Modifier.fillMaxSize()) {
                LazyColumn(state = state, contentPadding = PaddingValues(end = 18.dp, bottom = 24.dp)) {
                    sections.forEach { (name, list) ->
                        item(key = "h-$name") { Text(name, color = Pool.glass, fontWeight = FontWeight.Bold, modifier = Modifier.padding(start = 20.dp, top = 14.dp, bottom = 4.dp)) }
                        items(list, key = { it.id }) { a ->
                            Row(Modifier.fillMaxWidth().clickable { Nav.go("artist/${a.id}") }.padding(horizontal = 20.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                                Artwork(navArt(a.coverArt), 46.dp, shape = CircleShape)
                                Spacer(Modifier.width(12.dp))
                                Column {
                                    Text(a.name, color = Pool.ink)
                                    a.albumCount?.let { Text("$it album${if (it == 1) "" else "s"}", color = Pool.ink3, fontSize = 12.sp) }
                                }
                            }
                        }
                    }
                    if (data.value == null) item { StateBox(loading = data.loading, error = data.error, retry = data.reload) }
                }
                if (letters.size > 1) AlphaScrubber(letters.map { it.first }.toSet(), Modifier.align(Alignment.CenterEnd)) { l ->
                    jumpIndex(l, letters)?.let { scope.launch { state.scrollToItem(it) } }
                }
            }
        }
    }
}

@Composable
fun PlaylistsScreen() {
    val app = TidepoolApp.instance
    val data = rememberLoad(Unit) { app.library.playlists() }
    var creating by remember { mutableStateOf(false) }
    PoolBackground(tint = Pool.glass, strength = 0.08f) {
        Column {
            TopBar("Playlists") { TextButton(onClick = { creating = true }) { Text("New", color = Pool.glass, fontWeight = FontWeight.Bold) } }
            LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
                items(data.value.orEmpty(), key = { it.id }) { p ->
                    Row(Modifier.fillMaxWidth().clickable { Nav.go("playlist/${p.id}") }.padding(horizontal = 20.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Artwork(navArt(p.coverArt), 56.dp, shape = RoundedCornerShape(9.dp))
                        Spacer(Modifier.width(12.dp))
                        Column {
                            Text(p.name, color = Pool.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text("${p.songCount ?: 0} songs" + (p.duration?.let { " · ${formatLong(it)}" } ?: ""), color = Pool.ink3, fontSize = 12.sp)
                        }
                    }
                }
                if (data.value.isNullOrEmpty()) item { StateBox(loading = data.loading, error = data.error, empty = "No playlists yet.", retry = data.reload) }
            }
        }
    }
    if (creating) {
        var name by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { creating = false }, containerColor = Pool.surface,
            title = { Text("New playlist") },
            text = { OutlinedTextField(name, { name = it }, singleLine = true, label = { Text("Name") }) },
            confirmButton = {
                TextButton(enabled = name.isNotBlank(), onClick = {
                    creating = false
                    val n = name.trim()
                    app.scope.launch { app.library.action("createPlaylist", mapOf("name" to n)); data.reload() }
                }) { Text("Create") }
            },
            dismissButton = { TextButton(onClick = { creating = false }) { Text("Cancel") } },
        )
    }
}


@Composable
fun FavoritesScreen() {
    val app = TidepoolApp.instance
    val starred by app.favorites.songs.collectAsState()
    val records by app.downloads.records.collectAsState()
    val progress by app.downloads.progress.collectAsState()
    LaunchedEffect(Unit) { app.favorites.refresh() }
    val sel = rememberSelection()
    var sortBy by remember { mutableStateOf(app.prefs.getString("favorites.sort") ?: "recent") }
    var menu by remember { mutableStateOf(false) }
    val nameOf: (Song) -> String = { if (sortBy == "artist") it.artist ?: "" else it.title }
    val songs = remember(starred, sortBy) {
        when (sortBy) {
            "title" -> AlphaIndex.sorted(starred) { it.title }
            "artist" -> AlphaIndex.sorted(starred) { it.artist ?: "" }
            else -> starred
        }
    }
    val letters = remember(songs, sortBy) { if (sortBy == "recent") emptyList() else songs.mapIndexed { i, s -> AlphaIndex.letter(nameOf(s)) to i }.distinctBy { it.first } }
    val state = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val sorts = listOf("recent" to "Recently added", "title" to "Title", "artist" to "Artist")
    PoolBackground(tint = Pool.coral, strength = 0.22f) {
      Box(Modifier.fillMaxSize()) {
        Column {
            TopBar("Favorites") {
                Box {
                    IconButton(onClick = { menu = true }) { Icon(Icons.AutoMirrored.Rounded.Sort, "Sort", tint = Pool.ink) }
                    DropdownMenu(menu, { menu = false }, containerColor = Pool.surface2) {
                        sorts.forEach { (k, label) ->
                            DropdownMenuItem(text = { Text(label, color = if (k == sortBy) Pool.glass else Pool.ink) }, onClick = {
                                sortBy = k; menu = false; sel.end(); app.prefs.putString("favorites.sort", k)
                            })
                        }
                    }
                }
            }
            Box(Modifier.fillMaxSize()) {
                LazyColumn(state = state, contentPadding = PaddingValues(end = if (letters.isEmpty()) 0.dp else 18.dp, bottom = if (sel.on) 150.dp else 24.dp)) {
                    item {
                        Row(Modifier.padding(horizontal = 20.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            PillButton("Play", Icons.Rounded.PlayArrow, filled = true) { PlayerConnection.play(songs, context = "Favorites") }
                            PillButton("Shuffle", Icons.Rounded.Shuffle) { PlayerConnection.play(songs, shuffle = true, context = "Favorites") }
                            Spacer(Modifier.weight(1f))
                            TideDownloadButton(app.downloads.groupProgress(songs, records, progress), 42.dp) { app.downloads.download(songs) }
                        }
                    }
                    itemsIndexed(songs, key = { _, s -> s.id }) { i, s ->
                        SongRow(s, selecting = sel.on, selected = i in sel.picked, onLongPress = { sel.hold(i) }) {
                            if (sel.on) sel.toggle(i) else PlayerConnection.play(songs, i, context = "Favorites")
                        }
                    }
                    if (songs.isEmpty()) item { StateBox(empty = "Tap the heart on any song to keep it here.") }
                }
                if (letters.isNotEmpty() && songs.size > 20) AlphaScrubber(letters.map { it.first }.toSet(), Modifier.align(Alignment.CenterEnd)) { l ->
                    jumpIndex(l, letters)?.let { scope.launch { state.scrollToItem(it + 1) } }
                }
            }
        }
        if (sel.on) Box(Modifier.align(Alignment.BottomCenter)) { SelectionBar(sel, songs) }
      }
    }
}

@Composable
fun DownloadsScreen() {
    val app = TidepoolApp.instance
    val d = app.downloads
    val records by d.records.collectAsState()
    val progress by d.progress.collectAsState()
    val collections by d.collections.collectAsState()
    val limit by app.prefs.storageLimitGb.collectAsState()
    val quality by app.prefs.downloadQuality.collectAsState()
    var confirm by remember { mutableStateOf(false) }
    val total = records.values.sumOf { it.bytes }
    val songs = remember(records) { d.allSongs() }
    val albums = remember(records) { d.albums() }
    val playlists = remember(collections) { d.playlists() }
    val active = records.values.filter { it.state != DownloadRecord.State.DONE }.sortedBy { it.addedAt }

    PoolBackground(tint = Pool.glass, strength = 0.12f) {
        Column {
            TopBar("Downloads")
            LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
                item {
                    Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(verticalAlignment = Alignment.Bottom) {
                            Text(formatBytes(total), fontSize = 30.sp, fontWeight = FontWeight.ExtraBold, color = Pool.ink, modifier = Modifier.weight(1f))
                            Text("${songs.size} songs", color = Pool.ink2)
                        }
                        if (limit > 0) {
                            val frac = (total.toFloat() / (limit * 1_073_741_824f)).coerceIn(0f, 1f)
                            LinearProgressIndicator(progress = { frac }, color = if (frac > 0.9f) Pool.coral else Pool.glass, trackColor = Pool.ink.copy(alpha = 0.12f), modifier = Modifier.fillMaxWidth())
                            Text("of $limit GB limit", color = Pool.ink3, fontSize = 12.sp)
                        }
                        Text("Downloads use ${quality.label}. Change it in Settings.", color = Pool.ink3, fontSize = 12.sp)
                        if (songs.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            PillButton("Play", Icons.Rounded.PlayArrow, filled = true) { PlayerConnection.play(songs, context = "Downloads") }
                            PillButton("Shuffle", Icons.Rounded.Shuffle) { PlayerConnection.play(songs, shuffle = true, context = "Downloads") }
                        }
                    }
                }
                if (active.isNotEmpty()) {
                    item {
                        Row(Modifier.padding(start = 20.dp, end = 8.dp, top = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text("In progress", color = Pool.ink2, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                            if (active.any { it.state == DownloadRecord.State.FAILED }) TextButton(onClick = { d.retryFailed() }) { Text("Retry failed", color = Pool.glass) }
                        }
                    }
                    items(active, key = { "a-${it.id}" }) { r ->
                        Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Artwork(navArt(r.song.coverArt), 40.dp, shape = RoundedCornerShape(7.dp))
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(r.song.title, color = Pool.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                if (r.state == DownloadRecord.State.FAILED) Text(r.error ?: "Failed", color = Pool.coral, fontSize = 12.sp, maxLines = 1)
                                else LinearProgressIndicator(progress = { progress[r.id] ?: 0f }, color = Pool.glass, trackColor = Pool.ink.copy(alpha = 0.12f), modifier = Modifier.fillMaxWidth().padding(top = 6.dp))
                            }
                            IconButton(onClick = { d.remove(listOf(r.id)) }) { Icon(Icons.Rounded.Delete, "Cancel", tint = Pool.ink3) }
                        }
                    }
                }
                if (playlists.isNotEmpty()) {
                    item { Text("Playlists", color = Pool.ink2, fontWeight = FontWeight.Bold, modifier = Modifier.padding(start = 20.dp, top = 16.dp)) }
                    items(playlists, key = { "p-${it.id}" }) { c -> CollectionRow(c, "playlist/${c.id}") { d.removeCollection(c.id) } }
                }
                if (albums.isNotEmpty()) {
                    item { Text("Albums", color = Pool.ink2, fontWeight = FontWeight.Bold, modifier = Modifier.padding(start = 20.dp, top = 16.dp)) }
                    items(albums, key = { "al-${it.id}" }) { c -> CollectionRow(c, "album/${c.id}") { d.removeAlbum(c.id) } }
                }
                if (records.isEmpty()) item { StateBox(empty = "Tap the download button on any album, playlist or song to keep it on this phone.") }
                else item { TextButton(onClick = { confirm = true }, modifier = Modifier.padding(horizontal = 12.dp, vertical = 12.dp)) { Text("Remove all downloads", color = Pool.coral) } }
            }
        }
    }
    if (confirm) AlertDialog(
        onDismissRequest = { confirm = false }, containerColor = Pool.surface,
        title = { Text("Remove all downloads?") },
        text = { Text("This frees ${formatBytes(total)}. Your music stays on the server.") },
        confirmButton = { TextButton(onClick = { d.removeAll(); confirm = false }) { Text("Remove all", color = Pool.coral) } },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } },
    )
}

@Composable
private fun CollectionRow(c: DownloadedCollection, route: String, onRemove: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable { Nav.go(route) }.padding(start = 20.dp, end = 4.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Artwork(navArt(c.coverArt), 52.dp, shape = RoundedCornerShape(8.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(c.name, color = Pool.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(listOfNotNull(c.artist, "${c.songIds.size} songs").joinToString(" · "), color = Pool.ink3, fontSize = 12.sp, maxLines = 1)
        }
        IconButton(onClick = onRemove) { Icon(Icons.Rounded.Delete, "Remove", tint = Pool.ink3) }
    }
}
