package app.tidepool.android.core

import android.app.ActivityManager
import android.app.Application
import android.app.ApplicationExitInfo
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.Debug
import android.os.PowerManager
import android.os.StatFs
import app.tidepool.android.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * A small, always-on record of what went wrong on this phone (failed requests, songs that wouldn't
 * play, crashes with their stack, launches), plus Android's own record of why the app last stopped
 * (crash, ANR, out of memory, killed in the background). Nothing leaves the phone until someone
 * presses Send diagnostics in Settings; then it goes to the Tidepool server for the admin.
 */
object Diagnostics {
    private data class Event(val at: String, val kind: String, val message: String, val detail: Map<String, String>?)

    private const val MAX = 400
    private val events = ArrayDeque<Event>()
    private lateinit var app: Application
    private lateinit var file: File
    @Volatile private var saveQueued = false
    private val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }

    fun init(application: Application) {
        app = application
        file = File(app.filesDir, "diagnostics-events.json")
        runCatching {
            val arr = json.parseToJsonElement(file.readText()).jsonArray
            for (e in arr) {
                val o = e.jsonObject
                events.addLast(
                    Event(
                        o["at"]?.jsonPrimitive?.content ?: "",
                        o["kind"]?.jsonPrimitive?.content ?: "",
                        o["message"]?.jsonPrimitive?.content ?: "",
                        o["detail"]?.jsonObject?.mapValues { it.value.jsonPrimitive.content },
                    ),
                )
            }
        }
        val prefs = app.getSharedPreferences("diagnostics", Context.MODE_PRIVATE)
        prefs.edit().putInt("launches", prefs.getInt("launches", 0) + 1).apply()
        // Crashes: write the stack down before Android ends the process, then let it carry on as usual.
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, err ->
            runCatching {
                prefs.edit().putInt("crashes", prefs.getInt("crashes", 0) + 1).commit()
                note("crash", "${err.javaClass.simpleName}: ${err.message ?: ""}", mapOf("thread" to thread.name, "stack" to err.stackTraceToString().take(6000)))
                save()
            }
            previous?.uncaughtException(thread, err)
        }
        note("launch", "Opened Tidepool ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
        recordExitReasons(prefs)
    }

    /** Android 11+: why each earlier run ended. Only the ones since we last looked are noted. */
    private fun recordExitReasons(prefs: android.content.SharedPreferences) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        runCatching {
            val am = app.getSystemService(ActivityManager::class.java)
            val seen = prefs.getLong("exitSeen", 0L)
            val exits = am.getHistoricalProcessExitReasons(app.packageName, 0, 10).filter { it.timestamp > seen }
            exits.sortedBy { it.timestamp }.forEach { e ->
                val reason = exitReason(e.reason)
                val interesting = e.reason in setOf(ApplicationExitInfo.REASON_CRASH, ApplicationExitInfo.REASON_CRASH_NATIVE, ApplicationExitInfo.REASON_ANR, ApplicationExitInfo.REASON_LOW_MEMORY, ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE, ApplicationExitInfo.REASON_INITIALIZATION_FAILURE, ApplicationExitInfo.REASON_SIGNALED)
                val detail = mutableMapOf(
                    "reason" to reason,
                    "when" to iso.format(Date(e.timestamp)),
                    "importance" to e.importance.toString(),
                    "pssMb" to (e.pss / 1024).toString(),
                    "rssMb" to (e.rss / 1024).toString(),
                    "description" to (e.description ?: ""),
                    "status" to e.status.toString(),
                )
                if (e.reason == ApplicationExitInfo.REASON_ANR || e.reason == ApplicationExitInfo.REASON_CRASH_NATIVE) {
                    runCatching { e.traceInputStream?.use { s -> detail["trace"] = s.readBytes().decodeToString().take(24_000) } }
                }
                note(if (interesting) "exit" else "exit-normal", "Last run ended: $reason", detail)
            }
            exits.maxOfOrNull { it.timestamp }?.let { prefs.edit().putLong("exitSeen", it).apply() }
        }
    }

    private fun exitReason(r: Int): String = when (r) {
        ApplicationExitInfo.REASON_ANR -> "not responding (ANR)"
        ApplicationExitInfo.REASON_CRASH -> "crash"
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "native crash"
        ApplicationExitInfo.REASON_LOW_MEMORY -> "low memory"
        ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "too much battery or CPU"
        ApplicationExitInfo.REASON_EXIT_SELF -> "closed itself"
        ApplicationExitInfo.REASON_SIGNALED -> "killed by a signal"
        ApplicationExitInfo.REASON_USER_REQUESTED -> "closed by you"
        ApplicationExitInfo.REASON_USER_STOPPED -> "force stopped"
        ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "something it needed stopped"
        ApplicationExitInfo.REASON_OTHER -> "stopped by the system"
        ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "failed to start"
        ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "a permission changed"
        else -> "unknown ($r)"
    }

    /** Note something worth knowing later. Cheap; safe from any thread. */
    fun note(kind: String, message: String, detail: Map<String, String>? = null) {
        if (!::app.isInitialized) return
        val now = synchronized(iso) { iso.format(Date()) }
        synchronized(events) {
            val last = events.lastOrNull()
            if (last != null && last.kind == kind && last.message == message) {
                val d = (last.detail ?: emptyMap()).toMutableMap()
                d["repeats"] = ((d["repeats"]?.toIntOrNull() ?: 1) + 1).toString()
                events[events.size - 1] = last.copy(at = now, detail = d)
            } else {
                events.addLast(Event(now, kind, message.take(2000), detail))
                while (events.size > MAX) events.removeFirst()
            }
        }
        if (!saveQueued) {
            saveQueued = true
            Thread { Thread.sleep(2000); save() }.apply { isDaemon = true }.start()
        }
    }

    val count: Int get() = synchronized(events) { events.size }

    private fun eventsJson(): JsonArray = synchronized(events) {
        buildJsonArray {
            events.forEach { e ->
                add(
                    buildJsonObject {
                        put("at", e.at); put("kind", e.kind); put("message", e.message)
                        e.detail?.let { d -> put("detail", JsonObject(d.mapValues { JsonPrimitive(it.value) })) }
                    },
                )
            }
        }
    }

    @Synchronized fun save() {
        saveQueued = false
        runCatching { file.writeText(eventsJson().toString()) }
    }

    private fun device(): JsonObject = buildJsonObject {
        put("model", "${Build.MANUFACTURER} ${Build.MODEL}")
        put("os", "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
        put("device", Build.DEVICE)
        put("abi", Build.SUPPORTED_ABIS.firstOrNull() ?: "")
        put("locale", Locale.getDefault().toLanguageTag())
        val am = app.getSystemService(ActivityManager::class.java)
        val mi = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
        put("memoryMb", mi.totalMem / 1_048_576)
        put("lowRamDevice", am.isLowRamDevice)
        put("cores", Runtime.getRuntime().availableProcessors())
    }

    private fun metrics(): JsonObject = buildJsonObject {
        val prefs = app.getSharedPreferences("diagnostics", Context.MODE_PRIVATE)
        put("launches", prefs.getInt("launches", 0))
        put("crashes", prefs.getInt("crashes", 0))
        val rt = Runtime.getRuntime()
        put("heapUsedMb", (rt.totalMemory() - rt.freeMemory()) / 1_048_576)
        put("heapMaxMb", rt.maxMemory() / 1_048_576)
        put("nativeHeapMb", Debug.getNativeHeapAllocatedSize() / 1_048_576)
        val am = app.getSystemService(ActivityManager::class.java)
        val mi = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
        put("deviceFreeMemoryMb", mi.availMem / 1_048_576)
        put("deviceLowMemory", mi.lowMemory)
        runCatching {
            val st = StatFs(app.filesDir.absolutePath)
            put("storageFreeMb", st.availableBytes / 1_048_576)
            put("storageTotalMb", st.totalBytes / 1_048_576)
        }
        runCatching {
            val b = app.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            val level = b?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
            val scale = b?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
            if (level >= 0 && scale > 0) put("batteryPercent", level * 100 / scale)
            put("charging", (b?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0)
        }
        val pm = app.getSystemService(PowerManager::class.java)
        put("powerSaver", pm.isPowerSaveMode)
        put("ignoringBatteryOptimizations", pm.isIgnoringBatteryOptimizations(app.packageName))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) put("backgroundRestricted", am.isBackgroundRestricted)
    }

    /** Sends the packet to POST /api/diagnostics. Throws the server's message if it refuses. */
    suspend fun send(api: Api, noteText: String, state: Map<String, Any?>) = withContext(Dispatchers.IO) {
        save()
        val body = buildJsonObject {
            put("platform", "android")
            put("appVersion", BuildConfig.VERSION_NAME)
            put("build", BuildConfig.VERSION_CODE.toString())
            if (noteText.isNotBlank()) put("note", noteText.trim())
            put("device", device())
            put("events", eventsJson())
            put("metrics", metrics())
            put(
                "state",
                JsonObject(
                    state.mapValues { (_, v) ->
                        when (v) {
                            null -> JsonPrimitive(null as String?)
                            is Boolean -> JsonPrimitive(v)
                            is Number -> JsonPrimitive(v)
                            else -> JsonPrimitive(v.toString())
                        }
                    },
                ),
            )
        }
        api.raw(api.request(api.url("/api/diagnostics"), "POST", body.toString()))
        note("diagnostics", "Sent diagnostics")
    }
}
