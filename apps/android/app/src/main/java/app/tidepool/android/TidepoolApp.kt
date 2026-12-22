package app.tidepool.android

import app.tidepool.android.core.Diagnostics
import android.app.Application
import app.tidepool.android.core.Api
import app.tidepool.android.core.AudioQuality
import app.tidepool.android.core.Favorites
import app.tidepool.android.core.Library
import app.tidepool.android.core.NetworkMonitor
import app.tidepool.android.core.Prefs
import app.tidepool.android.core.Scrobbler
import app.tidepool.android.downloads.Downloads
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import app.tidepool.android.core.AddressPicker
import app.tidepool.android.core.Bookmarks
import app.tidepool.android.core.ConnectClient
import app.tidepool.android.core.PendingStars
import app.tidepool.android.playback.Equalizer
import app.tidepool.android.playback.SongStreams

class TidepoolApp : Application(), SingletonImageLoader.Factory {
    companion object {
        lateinit var instance: TidepoolApp
            private set
    }

    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    lateinit var prefs: Prefs
    lateinit var network: NetworkMonitor
    lateinit var library: Library
    lateinit var downloads: Downloads
    lateinit var favorites: Favorites
    lateinit var scrobbler: Scrobbler
    lateinit var addresses: AddressPicker
    lateinit var bookmarks: Bookmarks
    lateinit var pendingStars: PendingStars
    lateinit var connect: ConnectClient

    /** Library songs as the player reads them, with the ones coming up fetched ahead. */
    val streams: SongStreams by lazy { SongStreams(this) }

    val api: Api get() = prefs.api
    val offline: Boolean get() = !network.connected.value || prefs.offlineOnly.value
    val streamingQuality: AudioQuality get() = if (network.metered.value) prefs.cellularQuality.value else prefs.wifiQuality.value

    override fun onCreate() {
        super.onCreate()
        instance = this
        Diagnostics.init(this)
        prefs = Prefs(this)
        scrobbler = Scrobbler(this)
        addresses = AddressPicker(this)
        bookmarks = Bookmarks(this)
        pendingStars = PendingStars(this)
        network = NetworkMonitor(this, onChange = { scope.launch(Dispatchers.Main) { addresses.choose() } }) {
            scrobbler.flush(); downloads.resumePending(); pendingStars.flush()
        }
        library = Library(this)
        downloads = Downloads(this)
        favorites = Favorites(this)
        connect = ConnectClient(this)
        Equalizer.load(prefs)
    }

    /** OkHttp that adds the session's headers for requests to the Tidepool server. */
    val authedClient: OkHttpClient by lazy {
        Api.client.newBuilder().addInterceptor { chain ->
            val req = chain.request()
            val host = req.url.host
            val known = listOfNotNull(prefs.server.value, prefs.active.value).mapNotNull { it.toHttpUrlOrNull()?.host }
            if (host in known) {
                val b = req.newBuilder()
                api.headers.forEach { (k, v) -> b.header(k, v) }
                chain.proceed(b.build())
            } else chain.proceed(req)
        }.build()
    }

    override fun newImageLoader(context: PlatformContext): ImageLoader =
        ImageLoader.Builder(context)
            .components { add(OkHttpNetworkFetcherFactory(callFactory = { authedClient })) }
            .crossfade(true)
            .build()
}

