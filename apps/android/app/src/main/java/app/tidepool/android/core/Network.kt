package app.tidepool.android.core

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

class NetworkMonitor(context: Context, private val onChange: () -> Unit = {}, private val onReconnect: () -> Unit) {
    private val cm = context.getSystemService(ConnectivityManager::class.java)
    val connected = MutableStateFlow(true)
    val metered = MutableStateFlow(false)

    init {
        update()
        cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = update()
            override fun onLost(network: Network) = update()
            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) = update()
        })
    }

    private fun update() {
        val was = connected.value
        val wasMetered = metered.value
        val caps = cm.activeNetwork?.let { cm.getNetworkCapabilities(it) }
        connected.value = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
        metered.value = cm.isActiveNetworkMetered
        if (!was && connected.value) onReconnect()
        // Joined or left Wi-Fi: the home address may have started or stopped answering.
        if (connected.value && (!was || wasMetered != metered.value)) onChange()
    }
}

val StateFlow<Boolean>.now get() = value
