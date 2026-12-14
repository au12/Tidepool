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
) {
    @Serializable data class Busy(val username: String, val mine: Boolean)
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

    suspend fun loadCastKey(): CastKey? {
        castKey?.let { return it }
        return runCatching { app.api.get<CastKey>("/api/cast/key") }.getOrNull()?.also { castKey = it }
    }

    fun playOn(device: CastDevice) = PlaybackService.instance?.playOnSpeaker(device)
    fun playHere() = PlaybackService.instance?.playHere(resume = true)
    fun setVolume(v: Int) = PlaybackService.instance?.setRemoteVolume(v)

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

internal fun songJson(s: app.tidepool.android.core.Song): String = json.encodeToString(app.tidepool.android.core.Song.serializer(), s)
