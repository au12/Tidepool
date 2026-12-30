package app.tidepool.android.core

import android.os.Build
import app.tidepool.android.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.serializer
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

sealed class ApiException(message: String) : Exception(message) {
    class Unauthorized(message: String) : ApiException(message)
    class Server(message: String, val code: Int = 0) : ApiException(message)
    class Offline : ApiException("You're offline. Downloaded music still plays.")
}

val json = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    explicitNulls = false
    isLenient = true
}

/** Talks to the Tidepool server: its own API and the Subsonic passthrough at /api/subsonic. */
class Api(val base: String, val token: String?) {
    companion object {
        val userAgent = "Tidepool/${BuildConfig.VERSION_NAME} (Android ${Build.VERSION.RELEASE}; Tidepool app)"

        val client: OkHttpClient by lazy {
            OkHttpClient.Builder()
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(30, TimeUnit.SECONDS)
                .build()
        }

        fun normalize(input: String): String? {
            var s = input.trim()
            if (s.isEmpty()) return null
            if (!s.startsWith("http://", true) && !s.startsWith("https://", true)) s = "https://$s"
            s = s.trimEnd('/')
            return if (s.toHttpUrlOrNull() != null) s else null
        }
    }

    val headers: Map<String, String>
        get() = buildMap {
            put("X-Tidepool-Client", "native")
            put("User-Agent", userAgent)
            token?.let { put("Authorization", "Bearer $it") }
        }

    fun url(path: String, query: Map<String, String> = emptyMap()): HttpUrl {
        val b = (base.trimEnd('/') + path).toHttpUrlOrNull()!!.newBuilder()
        query.toSortedMap().forEach { (k, v) -> b.addQueryParameter(k, v) }
        return b.build()
    }

    fun absolute(pathOrUrl: String): String =
        if (pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")) pathOrUrl else base.trimEnd('/') + pathOrUrl

    fun subsonicUrl(method: String, params: Map<String, String> = emptyMap()) = url("/api/subsonic/$method", params)
    fun coverArtUrl(id: String, size: Int) = subsonicUrl("getCoverArt", mapOf("id" to id, "size" to size.toString())).toString()
    fun imageUrl(ref: String, size: Int) = base.trimEnd('/') + "/img/" + java.net.URLEncoder.encode(ref, "UTF-8").replace("+", "%20") + "/" + size

    fun request(url: HttpUrl, method: String = "GET", body: String? = null): Request {
        val b = Request.Builder().url(url)
        headers.forEach { (k, v) -> b.header(k, v) }
        b.header("Accept", "application/json")
        if (body != null) b.method(method, body.toRequestBody("application/json".toMediaType()))
        else if (method != "GET") b.method(method, "".toRequestBody(null))
        return b.build()
    }

    suspend fun raw(req: Request): String = withContext(Dispatchers.IO) {
        val resp = try {
            client.newCall(req).execute()
        } catch (e: IOException) {
            Diagnostics.note("request", "${req.method} ${req.url.encodedPath} couldn't reach the server", mapOf("error" to "${e.javaClass.simpleName}: ${e.message ?: ""}", "host" to req.url.host))
            throw ApiException.Offline()
        }
        resp.use {
            val text = it.body?.string() ?: ""
            if (it.isSuccessful) {
                if (SongPlaylists.isChange(req.method, req.url.encodedPath)) SongPlaylists.changed()
                return@withContext text
            }
            val msg = runCatching { json.decodeFromString(ErrorBody.serializer(), text).message }.getOrNull()
            if (it.code >= 500 || it.code == 429) Diagnostics.note("request", "${req.method} ${req.url.encodedPath} → ${it.code}", mapOf("message" to (msg ?: "")))
            if (it.code == 401) throw ApiException.Unauthorized(msg ?: "Please sign in again.")
            throw ApiException.Server(msg ?: "The server returned an error (${it.code}).", it.code)
        }
    }

    suspend inline fun <reified T> get(path: String, query: Map<String, String> = emptyMap()): T =
        json.decodeFromString(serializer<T>(), raw(request(url(path, query))))

    suspend inline fun <reified T> post(path: String, body: String): T =
        json.decodeFromString(serializer<T>(), raw(request(url(path), "POST", body)))

    suspend inline fun <reified T> send(path: String, method: String, body: String? = null, query: Map<String, String> = emptyMap()): T =
        json.decodeFromString(serializer<T>(), raw(request(url(path, query), method, body)))

    /** A Tidepool call whose answer doesn't matter. */
    suspend fun call(path: String, method: String = "POST", body: String? = null) {
        raw(request(url(path), method, body ?: if (method == "DELETE") null else "{}"))
    }

    /** For Subsonic calls that repeat a key (songId=1&songId=2). */
    suspend inline fun <reified T> subsonicItems(method: String, items: List<Pair<String, String>>): T {
        val b = (base.trimEnd('/') + "/api/subsonic/$method").toHttpUrlOrNull()!!.newBuilder()
        items.forEach { (k, v) -> b.addQueryParameter(k, v) }
        return decodeSubsonic(serializer(), raw(request(b.build())))
    }

    suspend fun subsonicRaw(method: String, params: Map<String, String> = emptyMap()): String =
        raw(request(subsonicUrl(method, params)))

    suspend inline fun <reified T> subsonic(method: String, params: Map<String, String> = emptyMap()): T =
        decodeSubsonic(serializer(), subsonicRaw(method, params))
}

fun <T> decodeSubsonic(ser: KSerializer<T>, text: String): T {
    val root = json.parseToJsonElement(text).jsonObject["subsonic-response"]?.jsonObject
        ?: throw ApiException.Server("The server sent something unexpected.")
    val status = root["status"]?.jsonPrimitive?.content
    if (status != "ok") {
        val msg = (root["error"] as? JsonObject)?.get("message")?.jsonPrimitive?.content
        throw ApiException.Server(msg ?: "Navidrome returned an error.")
    }
    return json.decodeFromJsonElement(ser, root)
}
