package app.tidepool.android.ui

import android.net.Uri
import androidx.navigation.NavHostController
import kotlinx.coroutines.flow.MutableStateFlow

object Nav {
    var controller: NavHostController? = null
    val playerOpen = MutableStateFlow(false)

    fun go(route: String) {
        playerOpen.value = false
        controller?.navigate(route) { launchSingleTop = true }
    }

    fun albumList(type: String, title: String) = go("albums/$type/${Uri.encode(title)}")
    fun back() { controller?.popBackStack() }
}
