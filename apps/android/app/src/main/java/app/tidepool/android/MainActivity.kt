package app.tidepool.android

import android.Manifest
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

class MainActivity : ComponentActivity() {
    private val notifPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= 33) notifPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        setContent {
            TidepoolTheme {
                TidepoolRoot()
            }
        }
    }

    override fun onStart() {
        super.onStart()
        val app = TidepoolApp.instance
        if (app.prefs.token.value != null) {
            PlayerConnection.connect()
            app.scrobbler.flush()
            app.downloads.resumePending()
        }
    }
}
