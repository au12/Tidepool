package app.tidepool.android.cast

import android.content.Context
import android.net.wifi.WifiManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.w3c.dom.Element
import org.xml.sax.InputSource
import java.io.StringReader
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.SocketTimeoutException
import java.net.URI
import java.util.concurrent.TimeUnit
import javax.xml.parsers.DocumentBuilderFactory

/** A UPnP/DLNA renderer the phone found on its own network. */
data class PhoneRenderer(
    val udn: String,
    val name: String,
    val manufacturer: String,
    val model: String,
    val location: String,
    val avTransport: String,
    val renderingControl: String?,
    val connectionManager: String?,
    val canNext: Boolean = false,
    val sinks: List<String> = emptyList(),
) {
    val host: String get() = runCatching { URI(location).host ?: "" }.getOrDefault("")
    val icon: String
        get() {
            val s = "$manufacturer $model $name".lowercase()
            return when {
                Regex("avr|receiver|denon|marantz|yamaha|onkyo|pioneer|integra|nad|arcam|cambridge").containsMatchIn(s) -> "receiver"
                Regex("tv|bravia|samsung|lg |webos|android tv|tizen").containsMatchIn(s) -> "tv"
                else -> "speaker"
            }
        }
}

class UpnpFault(val code: Int?, message: String) : Exception(message)

/**
 * The phone's own UPnP control point: SSDP to find renderers (multicast, plus an address-by-address
 * search of the phone's /24 for renderers that ignore multicast) and SOAP to drive them. This is
 * what lets Play on find speakers with nothing typed in, wherever the phone is.
 */
object PhoneUpnp {
    const val AVT = "urn:schemas-upnp-org:service:AVTransport:1"
    const val RC = "urn:schemas-upnp-org:service:RenderingControl:1"
    const val CM = "urn:schemas-upnp-org:service:ConnectionManager:1"
    private const val RENDERER = "urn:schemas-upnp-org:device:MediaRenderer:1"
    private const val SSDP = "239.255.255.250"

    private val http: OkHttpClient by lazy {
        OkHttpClient.Builder().connectTimeout(3, TimeUnit.SECONDS).readTimeout(10, TimeUnit.SECONDS).build()
    }
    private val quick: OkHttpClient by lazy {
        http.newBuilder().connectTimeout(1500, TimeUnit.MILLISECONDS).callTimeout(3, TimeUnit.SECONDS).build()
    }

    /** Find renderers on the phone's network (about four seconds). */
    suspend fun discover(context: Context, timeoutMs: Int = 3500): List<PhoneRenderer> = withContext(Dispatchers.IO) {
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val lock = runCatching { wifi?.createMulticastLock("tidepool-ssdp")?.apply { setReferenceCounted(false); acquire() } }.getOrNull()
        val locations = try {
            search(timeoutMs)
        } finally {
            runCatching { lock?.release() }
        }
        describeAll(locations)
    }

    private suspend fun describeAll(locations: Collection<String>): List<PhoneRenderer> = coroutineScope {
        locations.map { loc -> async(Dispatchers.IO) { runCatching { describe(loc) }.getOrNull() } }
            .awaitAll()
            .filterNotNull()
            .distinctBy { it.udn.ifBlank { it.location } }
            .sortedBy { it.name.lowercase() }
    }

    private fun mSearch(host: String, mx: Int) = (
        "M-SEARCH * HTTP/1.1\r\nHOST: $host:1900\r\nMAN: \"ssdp:discover\"\r\nMX: $mx\r\nST: $RENDERER\r\n" +
            "USER-AGENT: Android UPnP/1.1 Tidepool\r\n\r\n"
        ).toByteArray()

    /** Multicast M-SEARCH, then unicast to every address of the phone's /24, all answered on one socket. */
    private fun search(timeoutMs: Int): Set<String> {
        val found = LinkedHashSet<String>()
        val socket = runCatching { DatagramSocket() }.getOrNull() ?: return found
        try {
            val group = InetAddress.getByName(SSDP)
            val multicast = mSearch(SSDP, 2)
            repeat(2) { runCatching { socket.send(DatagramPacket(multicast, multicast.size, InetSocketAddress(group, 1900))) } }
            localPrefix()?.let { prefix ->
                for (i in 1..254) {
                    val host = "$prefix$i"
                    val msg = mSearch(host, 1)
                    runCatching { socket.send(DatagramPacket(msg, msg.size, InetSocketAddress(InetAddress.getByName(host), 1900))) }
                    if (i % 32 == 0) Thread.sleep(10)
                }
            }
            val buf = ByteArray(4096)
            val deadline = System.currentTimeMillis() + timeoutMs
            while (System.currentTimeMillis() < deadline) {
                socket.soTimeout = (deadline - System.currentTimeMillis()).coerceIn(1, timeoutMs.toLong()).toInt()
                val p = DatagramPacket(buf, buf.size)
                try {
                    socket.receive(p)
                } catch (_: SocketTimeoutException) {
                    break
                }
                val text = String(p.data, 0, p.length)
                val loc = text.lineSequence().firstOrNull { it.startsWith("location:", true) }?.substringAfter(':')?.trim()
                if (loc != null && (loc.startsWith("http://") || loc.startsWith("https://"))) found += loc
            }
        } catch (_: Exception) {
            // No network: nothing found.
        } finally {
            socket.close()
        }
        return found
    }

    /** "192.168.1." for the phone's Wi-Fi or Ethernet address, if it's a private one. */
    private fun localPrefix(): String? = runCatching {
        NetworkInterface.getNetworkInterfaces().toList()
            .filter { it.isUp && !it.isLoopback && !it.isVirtual && !it.name.startsWith("rmnet") && !it.name.startsWith("tun") }
            .flatMap { it.inetAddresses.toList() }
            .filterIsInstance<Inet4Address>()
            .map { it.hostAddress ?: "" }
            .firstOrNull { Regex("""^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)""").containsMatchIn(it) }
            ?.substringBeforeLast('.')?.plus('.')
    }.getOrNull()

    // MARK: Descriptions

    private fun text(url: String, client: OkHttpClient = quick): String? = runCatching {
        client.newCall(Request.Builder().url(url).build()).execute().use { r ->
            val body = r.body ?: return@use null
            if (!r.isSuccessful || (body.contentLength() > 1_000_000)) null else body.string()
        }
    }.getOrNull()

    private fun xml(s: String): Element? = runCatching {
        val f = DocumentBuilderFactory.newInstance()
        f.isNamespaceAware = false
        runCatching { f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true) }
        f.newDocumentBuilder().parse(InputSource(StringReader(s))).documentElement
    }.getOrNull()

    private fun Element.kids(name: String): List<Element> =
        (0 until childNodes.length).mapNotNull { childNodes.item(it) as? Element }.filter { it.tagName.substringAfter(':') == name }

    private fun Element.kid(name: String): Element? = kids(name).firstOrNull()
    private fun Element.kidText(name: String): String = kid(name)?.textContent?.trim().orEmpty()

    private fun resolve(base: String, rel: String): String = runCatching { URI(base).resolve(rel).toString() }.getOrDefault(rel)

    fun describe(location: String): PhoneRenderer? {
        val root = text(location)?.let { xml(it) } ?: return null
        val base = root.kidText("URLBase").ifBlank { location }
        val top = root.kid("device") ?: return null
        val all = mutableListOf<Element>()
        fun walk(d: Element) {
            all += d
            d.kid("deviceList")?.kids("device")?.forEach { walk(it) }
        }
        walk(top)
        fun services(d: Element) = d.kid("serviceList")?.kids("service").orEmpty()
        val renderer = all.firstOrNull { d -> services(d).any { it.kidText("serviceType").startsWith("urn:schemas-upnp-org:service:AVTransport:") } } ?: return null
        fun svc(prefix: String) = services(renderer).firstOrNull { it.kidText("serviceType").startsWith(prefix) }
        val avt = svc("urn:schemas-upnp-org:service:AVTransport:") ?: return null
        val rc = svc("urn:schemas-upnp-org:service:RenderingControl:")
        val cm = svc("urn:schemas-upnp-org:service:ConnectionManager:")
        var name = renderer.kidText("friendlyName").ifBlank { top.kidText("friendlyName") }.ifBlank { "Speaker" }
        if (Regex("^(media ?renderer|renderer|dmr)$", RegexOption.IGNORE_CASE).matches(name)) name = top.kidText("friendlyName").ifBlank { name }
        var r = PhoneRenderer(
            udn = renderer.kidText("UDN").ifBlank { top.kidText("UDN") }.ifBlank { location },
            name = name.take(80),
            manufacturer = renderer.kidText("manufacturer").ifBlank { top.kidText("manufacturer") },
            model = renderer.kidText("modelName").ifBlank { top.kidText("modelName") },
            location = location,
            avTransport = resolve(base, avt.kidText("controlURL")),
            renderingControl = rc?.let { resolve(base, it.kidText("controlURL")) },
            connectionManager = cm?.let { resolve(base, it.kidText("controlURL")) },
        )
        val scpd = avt.kidText("SCPDURL")
        if (scpd.isNotBlank()) r = r.copy(canNext = text(resolve(base, scpd))?.contains("SetNextAVTransportURI") == true)
        r.connectionManager?.let { cmUrl ->
            val sinks = runCatching { soap(cmUrl, CM, "GetProtocolInfo", emptyList())["Sink"] }.getOrNull()
            if (!sinks.isNullOrBlank()) r = r.copy(sinks = sinks.split(',').map { it.trim().lowercase() }.filter { it.isNotEmpty() })
        }
        return r
    }

    // MARK: SOAP

    private fun esc(v: String) = v.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

    fun soap(controlUrl: String, service: String, action: String, args: List<Pair<String, String>>): Map<String, String> {
        val body = "<?xml version=\"1.0\" encoding=\"utf-8\"?>" +
            "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body>" +
            "<u:$action xmlns:u=\"$service\">" + args.joinToString("") { (k, v) -> "<$k>${esc(v)}</$k>" } + "</u:$action></s:Body></s:Envelope>"
        val req = Request.Builder().url(controlUrl)
            .header("SOAPACTION", "\"$service#$action\"")
            .post(body.toRequestBody("text/xml; charset=\"utf-8\"".toMediaType()))
            .build()
        val (code, text) = try {
            http.newCall(req).execute().use { it.code to (it.body?.string() ?: "") }
        } catch (e: Exception) {
            throw UpnpFault(null, "The speaker didn't answer.")
        }
        val root = xml(text)
        val out = LinkedHashMap<String, String>()
        fun collect(e: Element) {
            val children = (0 until e.childNodes.length).mapNotNull { e.childNodes.item(it) as? Element }
            if (children.isEmpty()) out[e.tagName.substringAfter(':')] = e.textContent.orEmpty().trim()
            else children.forEach { collect(it) }
        }
        root?.let { collect(it) }
        if (code !in 200..299) {
            val desc = out["errorDescription"]
            throw UpnpFault(out["errorCode"]?.toIntOrNull(), if (desc.isNullOrBlank()) "$action failed ($code)" else "$action failed: $desc")
        }
        return out
    }

    fun av(r: PhoneRenderer, action: String, vararg args: Pair<String, String>) =
        soap(r.avTransport, AVT, action, listOf("InstanceID" to "0") + args)

    fun rc(r: PhoneRenderer, action: String, vararg args: Pair<String, String>): Map<String, String> {
        val url = r.renderingControl ?: throw UpnpFault(null, "No volume control.")
        return soap(url, RC, action, listOf("InstanceID" to "0", "Channel" to "Master") + args)
    }

    fun hms(sec: Double): String {
        val s = sec.coerceAtLeast(0.0).toLong()
        return "%d:%02d:%02d".format(s / 3600, (s % 3600) / 60, s % 60)
    }

    fun parseHms(v: String?): Double {
        if (v.isNullOrBlank() || v.contains("NOT_IMPLEMENTED", true)) return 0.0
        val parts = v.split(':').map { it.toDoubleOrNull() ?: return 0.0 }
        return parts.fold(0.0) { acc, p -> acc * 60 + p }
    }
}
