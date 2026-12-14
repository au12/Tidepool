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

    /** Swaps the page on top for another (the album's Library / Full album switch), so Back still goes where it did. */
    fun replace(route: String) {
        val c = controller ?: return
        c.popBackStack()
        c.navigate(route) { launchSingleTop = true }
    }
}
