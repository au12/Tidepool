package app.tidepool.android.cast

import android.content.Context
import androidx.mediarouter.media.MediaRouteSelector
import androidx.mediarouter.media.MediaRouter
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.json
import app.tidepool.android.playback.PlaybackService
import com.google.android.gms.cast.CastMediaControlIntent
import com.google.android.gms.cast.framework.CastOptions
import com.google.android.gms.cast.framework.OptionsProvider
import com.google.android.gms.cast.framework.SessionProvider
import com.google.android.gms.cast.framework.media.CastMediaOptions
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import app.tidepool.android.core.Song

/** A UPnP/DLNA speaker or receiver an admin added in Tidepool (Admin → Speakers on the web). */
@Serializable
data class CastDevice(
    val id: String,
    val name: String,
    val manufacturer: String = "",
    val model: String = "",
    val host: String = "",
    val canNext: Boolean = false,
    val hasVolume: Boolean = false,
    val busy: Busy? = null,
    /** receiver, tv or speaker. */
    val icon: String = "speaker",
    val canPowerOff: Boolean = false,
    /** never, woken or always: what happens to the receiver when casting stops. */
    val powerOff: String = "woken",
) {
    @Serializable data class Busy(val username: String, val mine: Boolean)

    /** The receiver goes to standby when casting stops. */
    val switchesOff: Boolean get() = canPowerOff && powerOff != "never"
}

@Serializable
data class CastState(
    val deviceId: String,
    val deviceName: String = "",
    /** loading, playing, paused, stopped, ended, error */
    val state: String,
    val queue: List<String> = emptyList(),
    val index: Int = 0,
    val songId: String? = null,
    val position: Double = 0.0,
    val duration: Double = 0.0,
    val volume: Int? = null,
    val error: String? = null,
    val at: Double = 0.0,
)

@Serializable data class CastStateEnvelope(val state: CastState? = null)
@Serializable data class CastKey(val key: String, val base: String)

/** Where the music plays: this phone, a speaker through Tidepool, or a Google Cast device. */
object Casting {
    /** Name of the device playing right now, or null for this phone. */
    val remoteName = MutableStateFlow<String?>(null)
    /** Volume 0–100 on the speaker, when it has one. */
    val remoteVolume = MutableStateFlow<Int?>(null)
    /** The speaker playing right now (null for a Chromecast or this phone). */
    val remoteSpeaker = MutableStateFlow<CastDevice?>(null)
    /** Bumped when the volume buttons change the speaker's volume, for the little volume pill. */
    val volumeFlash = MutableStateFlow(0L)
    private val _scanning = MutableStateFlow(false)
    val scanning: StateFlow<Boolean> = _scanning.asStateFlow()

    private val _speakers = MutableStateFlow<List<CastDevice>>(emptyList())
    val speakers: StateFlow<List<CastDevice>> = _speakers.asStateFlow()
    private val _speakerError = MutableStateFlow<String?>(null)
    val speakerError: StateFlow<String?> = _speakerError.asStateFlow()

    /** Signed media links for Google Cast devices, fetched when a Cast session starts. */
    @Volatile var castKey: CastKey? = null

    private val app get() = TidepoolApp.instance

    suspend fun refreshSpeakers() {
        runCatching { app.api.get<List<CastDevice>>("/api/cast/devices") }
            .onSuccess { _speakers.value = it; _speakerError.value = null }
            .onFailure { _speakerError.value = it.message }
    }

    /** Ask Tidepool to look for speakers now (a few seconds). New ones show up for everyone. */
    suspend fun scan() {
        if (_scanning.value) return
        _scanning.value = true
        runCatching { app.api.post<List<CastDevice>>("/api/cast/scan", "{}") }
            .onSuccess { _speakers.value = it; _speakerError.value = null }
        _scanning.value = false
    }

    suspend fun loadCastKey(): CastKey? {
        castKey?.let { return it }
        return runCatching { app.api.get<CastKey>("/api/cast/key") }.getOrNull()?.also { castKey = it }
    }

    fun playOn(device: CastDevice) = PlaybackService.instance?.playOnSpeaker(device)
    fun playHere() = PlaybackService.instance?.playHere(resume = true)
    fun setVolume(v: Int) = PlaybackService.instance?.setRemoteVolume(v)
    /** Stop the music on the speaker (a receiver may switch off) and keep it here, paused. */
    fun stop() = PlaybackService.instance?.playHere(resume = false)

    /** The phone's volume buttons while casting: true when they went to the speaker. */
    fun volumeKey(up: Boolean): Boolean {
        if (remoteName.value == null) return false
        val now = remoteVolume.value ?: return false
        PlaybackService.instance?.setRemoteVolume((now + if (up) 4 else -4).coerceIn(0, 100)) ?: return false
        volumeFlash.value = System.currentTimeMillis()
        return true
    }

    // MARK: Google Cast devices, through MediaRouter (the same list the Cast button shows)

    val castSelector: MediaRouteSelector by lazy {
        MediaRouteSelector.Builder()
            .addControlCategory(CastMediaControlIntent.categoryForCast(CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID))
            .build()
    }

    fun castRoutes(router: MediaRouter): List<MediaRouter.RouteInfo> =
        router.routes.filter { !it.isDefault && it.isEnabled && it.matchesSelector(castSelector) }
}

/** Google Cast setup: Google's Default Media Receiver, and no second notification (ours covers it). */
class TidepoolCastOptions : OptionsProvider {
    override fun getCastOptions(context: Context): CastOptions =
        CastOptions.Builder()
            .setReceiverApplicationId(CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID)
            .setResumeSavedSession(true)
            .setStopReceiverApplicationWhenEndingSession(true)
            .setCastMediaOptions(CastMediaOptions.Builder().setNotificationOptions(null).setMediaSessionEnabled(false).build())
            .build()

    override fun getAdditionalSessionProviders(context: Context): List<SessionProvider>? = null
}

internal fun songJson(s: Song): String = json.encodeToString(Song.serializer(), s)
