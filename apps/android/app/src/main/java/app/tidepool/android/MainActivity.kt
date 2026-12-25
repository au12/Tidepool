package app.tidepool.android

import android.view.KeyEvent
import app.tidepool.android.cast.Casting
import app.tidepool.android.core.SongPlaylists
import android.Manifest
import android.app.SearchManager
import android.content.Intent
import android.provider.MediaStore
import app.tidepool.android.playback.PlaybackService
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.TidepoolRoot
import app.tidepool.android.ui.theme.TidepoolTheme
import app.tidepool.android.ui.Nav

class MainActivity : ComponentActivity() {
    private val notifPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= 33) notifPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        ScreenshotMode.apply(intent)
        handle(intent)
        setContent {
            TidepoolTheme {
                TidepoolRoot()
            }
        }
    }

    /** While casting, the volume buttons set the speaker's volume, not the phone's. */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val up = event.keyCode == KeyEvent.KEYCODE_VOLUME_UP
        if ((up || event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN) && Casting.remoteVolume.value != null && Casting.remoteName.value != null) {
            if (event.action == KeyEvent.ACTION_DOWN) Casting.volumeKey(up)
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    /** "Hey Google, play … on Tidepool" and the app shortcuts on the launcher icon. */
    private fun handle(intent: Intent?) {
        val app = TidepoolApp.instance
        if (intent == null || app.prefs.token.value == null) return
        when (intent.action) {
            MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH -> {
                val query = intent.getStringExtra(SearchManager.QUERY)
                val extras = intent.extras
                withService { it.playFromSearch(query, extras) }
            }
            ACTION_SHUFFLE_ALL -> PlayerConnection.shuffleAll()
            ACTION_SHUFFLE_FAVORITES -> withService { it.playFromSearch("shuffle my favorites", null) }
            ACTION_RADIO -> Nav.go("radio")
            else -> return
        }
        intent.action = null
    }

    private fun withService(block: (PlaybackService) -> Unit) {
        PlayerConnection.connect()
        TidepoolApp.instance.scope.launch {
            repeat(40) {
                PlaybackService.instance?.let { block(it); return@launch }
                delay(150)
            }
        }
    }

    companion object {
        const val ACTION_SHUFFLE_ALL = "app.tidepool.android.SHUFFLE_ALL"
        const val ACTION_SHUFFLE_FAVORITES = "app.tidepool.android.SHUFFLE_FAVORITES"
        const val ACTION_RADIO = "app.tidepool.android.RADIO"
    }

    override fun onStart() {
        super.onStart()
        val app = TidepoolApp.instance
        if (app.prefs.token.value != null) {
            PlayerConnection.connect()
            app.scrobbler.flush()
            app.downloads.resumePending()
            app.pendingStars.flush()
            app.scope.launch {
                app.addresses.choose()
                app.addresses.refreshMe()
                app.addresses.choose()
                app.bookmarks.refresh()
                SongPlaylists.refreshIfStale(60_000)
                app.downloads.syncPlaylists()
            }
        }
    }
}
