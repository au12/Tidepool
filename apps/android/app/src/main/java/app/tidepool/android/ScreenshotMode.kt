package app.tidepool.android

import android.content.Intent
import app.tidepool.android.core.Song
import app.tidepool.android.core.SongBody
import app.tidepool.android.playback.PlaybackService
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.components.PlaylistStep
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/**
 * Screenshots in CI (.github/workflows/screens.yml). Debug builds only: the workflow starts the app with
 * extras tp_server, tp_token and tp_route, and it signs in and opens that page by itself.
 */
object ScreenshotMode {
    /** A song and the playlist dialog to show for it (drawn by TidepoolRoot in debug builds). */
    val song = MutableStateFlow<Pair<Song, PlaylistStep>?>(null)

    fun apply(intent: Intent?) {
        if (!BuildConfig.DEBUG || intent == null) return
        val server = intent.getStringExtra("tp_server") ?: return
        val token = intent.getStringExtra("tp_token") ?: return
        val route = intent.getStringExtra("tp_route") ?: "home"
        val app = TidepoolApp.instance
        app.prefs.signIn(server, token, null)
        app.scope.launch {
            app.addresses.refreshMe()
            repeat(50) { if (Nav.controller != null) return@repeat; delay(100) }
            delay(1500)
            val parts = route.split(":", limit = 2)
            val arg = parts.getOrElse(1) { "" }
            when (parts[0]) {
                "home" -> Unit
                "search", "library", "discover", "settings" -> Nav.go(parts[0])
                "album", "artist", "playlist" -> Nav.go("${parts[0]}/$arg")
                // Holds a song open in Show in playlist or Remove from playlist.
                "showin", "removefrom" -> {
                    song.value = runCatching { app.api.subsonic<SongBody>("getSong", mapOf("id" to arg)).song }.getOrNull()
                        ?.let { it to if (parts[0] == "showin") PlaylistStep.SHOW else PlaylistStep.REMOVE }
                }
                "shufflecheck" -> {
                    val songs = app.library.randomSongs(20)
                    val c = PlayerConnection
                    suspend fun say(what: String) {
                        delay(2500)
                        val at = c.current.value?.let { x -> songs.indexOfFirst { it.id == x.id } }
                        android.util.Log.i("SHUFCHK", "$what shuffle=${c.shuffle.value} playing=${c.isPlaying.value} current=$at order=${PlaybackService.instance?.fullOrder()?.map { id -> songs.indexOfFirst { it.id == id } }}")
                    }
                    c.play(songs, startAt = 5, force = true); delay(1500); c.toggle(); say("play from 5")
                    c.toggleShuffle(); say("classic on")
                    c.toggleShuffle(); say("off")
                    c.play(songs, startAt = 7, shuffle = true, force = true); delay(1500); c.toggle(); say("new list from 7, shuffled")
                    c.play(songs, startAt = 9, shuffle = true, force = true); delay(1500); c.toggle(); say("new list from 9, shuffle already on")
                    app.addresses.setPref(shuffleStyle = "modern")
                    c.toggleShuffle(); delay(500); c.toggleShuffle(); say("modern on")
                    app.addresses.setPref(shuffleStyle = "classic")
                    c.toggleShuffle(); delay(500); c.toggleShuffle(); say("classic again")
                    c.play(songs, shuffle = true, force = true); delay(1500); c.toggle(); say("Shuffle button")
                }
                "player" -> {
                    PlayerConnection.shuffleAll()
                    delay(3000)
                    Nav.playerOpen.value = true
                }
                else -> Nav.go(route)
            }
        }
    }
}
