package app.tidepool.android.ui

import android.net.Uri
import androidx.navigation.NavHostController
import kotlinx.coroutines.flow.MutableStateFlow

object Nav {
    var controller: NavHostController? = null
    val playerOpen = MutableStateFlow(false)

    fun go(route: String) {
        playerOpen.value = false
        val c = controller ?: return
        val page = route.substringBefore('?')
        val on = c.currentBackStackEntry
        // A second tap on the same thing doesn't open it twice, but another album from an album does
        // get a page of its own, so Back returns to the first.
        val same = on?.destination?.route == route || (on != null && last == on.id to page)
        c.navigate(route) { launchSingleTop = same }
        last = c.currentBackStackEntry?.id?.let { it to page }
    }

    private var last: Pair<String, String>? = null

    fun albumList(type: String, title: String) = go("albums/$type/${Uri.encode(title)}")
    fun back() { controller?.popBackStack() }

    /** Swaps the page on top for another (the album's Library / Full album switch), so Back still goes where it did. */
    fun replace(route: String) {
        val c = controller ?: return
        c.popBackStack()
        c.navigate(route) { launchSingleTop = true }
    }
}
