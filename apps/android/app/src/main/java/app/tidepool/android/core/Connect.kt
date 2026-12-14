package app.tidepool.android.core

import android.os.Build
import app.tidepool.android.TidepoolApp
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.util.UUID

/**
 * Tidepool Connect. The playback service reports what's playing every few seconds and runs the
 * commands that come back (pause, skip, "play here" from another device). This class keeps the
 * device id, the list of the person's other devices, and sends commands to them.
 */
class ConnectClient(private val app: TidepoolApp) {
    val deviceId: String = app.prefs.getString("connect.device") ?: "android-${UUID.randomUUID()}".also { app.prefs.putString("connect.device", it) }
    private val _devices = MutableStateFlow<List<ConnectDevice>>(emptyList())
    val devices: StateFlow<List<ConnectDevice>> = _devices.asStateFlow()

    val deviceName: String
        get() {
            val model = Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android"
            val first = app.prefs.me.value?.name?.split(" ")?.firstOrNull()?.takeIf { it.isNotBlank() }
            return if (first != null) "$first’s $model" else model
        }

    fun others(list: List<ConnectDevice>) = list.filter { it.id != deviceId && it.online }

    @Serializable private data class StateRequest(val device: String, val name: String, val kind: String, val state: ConnectState, val queue: List<Song>? = null)

    /** Sends this device's state; returns commands that were waiting for it. */
    suspend fun report(state: ConnectState, queue: List<Song>?): List<ConnectCommand> {
        if (app.prefs.token.value == null || app.offline) return emptyList()
        val body = json.encodeToString(StateRequest.serializer(), StateRequest(deviceId, deviceName, "android", state, queue))
        return runCatching { app.api.send<ConnectCommands>("/api/connect/state", "POST", body).commands }.getOrDefault(emptyList())
    }

    suspend fun refreshDevices() {
        if (app.prefs.token.value == null || app.offline) return
        runCatching { app.api.get<List<ConnectDevice>>("/api/connect/devices") }.onSuccess { _devices.value = it }
    }

    @Serializable private data class CommandRequest(val target: String, val from: String, val action: String, val positionMs: Double? = null, val volume: Double? = null)
    @Serializable private data class TransferRequest(val from: String, val to: String, val by: String)

    fun send(action: String, to: String, positionMs: Double? = null, volume: Double? = null) {
        app.scope.launch {
            runCatching { app.api.call("/api/connect/command", "POST", json.encodeToString(CommandRequest.serializer(), CommandRequest(to, deviceId, action, positionMs, volume))) }
                .onFailure { Toasts.show(it.message ?: "Couldn't reach that device.") }
            delay(600)
            refreshDevices()
        }
    }

    /** Asks the service to report right away (after a transfer to here). */
    var reportNow: (() -> Unit)? = null

    fun transfer(from: String, to: String) {
        app.scope.launch {
            if (from == deviceId) reportNow?.invoke()
            delay(if (from == deviceId) 400 else 0)
            runCatching { app.api.call("/api/connect/transfer", "POST", json.encodeToString(TransferRequest.serializer(), TransferRequest(from, to, deviceId))) }
                .onFailure { Toasts.show(it.message ?: "Couldn't move the music.") }
            if (to == deviceId) reportNow?.invoke()
            delay(800)
            refreshDevices()
        }
    }
}
