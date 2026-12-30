package app.tidepool.android.ui.screens

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.tidepool.android.core.Song
import app.tidepool.android.core.SongPlaylists
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.theme.Pool
import kotlinx.coroutines.delay

class Loadable<T>(val value: T?, val loading: Boolean, val error: String?, val reload: () -> Unit)

/** Loads [block] when [key] changes, keeping the last value while reloading. */
@Composable
fun <T> rememberLoad(key: Any?, block: suspend () -> T): Loadable<T> {
    var value by remember(key) { mutableStateOf<T?>(null) }
    var loading by remember(key) { mutableStateOf(true) }
    var error by remember(key) { mutableStateOf<String?>(null) }
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(key, tick) {
        loading = true
        try {
            value = block()
            error = null
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "Something went wrong."
        }
        loading = false
    }
    return Loadable(value, loading, error) { tick++ }
}

/** Calls [reload] when a playlist was changed anywhere in the app since the page opened. */
@Composable
fun ReloadOnPlaylistChange(reload: () -> Unit) {
    val changes by SongPlaylists.changes.collectAsState()
    var seen by remember { mutableIntStateOf(changes) }
    LaunchedEffect(changes) {
        if (changes != seen) { seen = changes; reload() }
    }
}

/**
 * Opens a list at one song: scrolls to it once, with a few rows above it, and says which row to
 * mark for a moment. [before] is how many items the list has above the songs.
 */
@Composable
fun rememberFoundRow(list: LazyListState, song: String?, songs: List<Song>, before: Int): Int? {
    var found by rememberSaveable(song) { mutableStateOf(song == null) }
    var lit by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(song, songs.isNotEmpty()) {
        if (found || songs.isEmpty()) return@LaunchedEffect
        found = true
        val i = songs.indexOfFirst { it.id == song }
        if (i < 0) return@LaunchedEffect
        list.scrollToItem(before + i, -list.layoutInfo.viewportSize.height / 3)
        lit = i
        delay(2_200)
        lit = null
    }
    return lit
}

@Composable
fun TopBar(title: String = "", back: Boolean = true, actions: @Composable () -> Unit = {}) {
    Row(Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 4.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        if (back) IconButton(onClick = { Nav.back() }) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Back", tint = Pool.ink) }
        Text(title, style = MaterialTheme.typography.titleLarge, color = Pool.ink, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f).padding(start = if (back) 4.dp else 16.dp))
        actions()
    }
}
