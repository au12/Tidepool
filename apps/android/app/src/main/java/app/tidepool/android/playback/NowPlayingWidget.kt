package app.tidepool.android.playback

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.view.KeyEvent
import android.widget.RemoteViews
import app.tidepool.android.MainActivity
import app.tidepool.android.R

/**
 * The home-screen (and lock-screen, where the launcher allows it) widget: art, song, artist,
 * previous / play-pause / next. The playback service pushes every change; the buttons send
 * ordinary media-button presses to the service, so they work even when the app is closed.
 */
class NowPlayingWidget : AppWidgetProvider() {
    data class State(val title: String?, val artist: String?, val art: Bitmap?, val playing: Boolean)

    companion object {
        @Volatile private var last = State(null, null, null, false)

        fun push(context: Context, state: State) {
            last = state
            val mgr = AppWidgetManager.getInstance(context)
            val ids = mgr.getAppWidgetIds(ComponentName(context, NowPlayingWidget::class.java))
            if (ids.isEmpty()) return
            mgr.updateAppWidget(ids, views(context, state))
        }

        private fun views(context: Context, s: State): RemoteViews {
            val v = RemoteViews(context.packageName, R.layout.widget_now_playing)
            v.setTextViewText(R.id.widget_title, s.title ?: context.getString(R.string.app_name))
            v.setTextViewText(R.id.widget_artist, s.artist ?: if (s.title == null) "Tap play to pick up where you left off" else "")
            if (s.art != null) v.setImageViewBitmap(R.id.widget_art, s.art) else v.setImageViewResource(R.id.widget_art, R.mipmap.ic_launcher)
            v.setImageViewResource(R.id.widget_play, if (s.playing) R.drawable.widget_pause else R.drawable.widget_play)
            v.setContentDescription(R.id.widget_play, if (s.playing) "Pause" else "Play")
            v.setOnClickPendingIntent(R.id.widget_play, button(context, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, foreground = !s.playing))
            v.setOnClickPendingIntent(R.id.widget_next, button(context, KeyEvent.KEYCODE_MEDIA_NEXT, foreground = false))
            v.setOnClickPendingIntent(R.id.widget_previous, button(context, KeyEvent.KEYCODE_MEDIA_PREVIOUS, foreground = false))
            val open = PendingIntent.getActivity(
                context, 0,
                Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE,
            )
            v.setOnClickPendingIntent(R.id.widget_art, open)
            v.setOnClickPendingIntent(R.id.widget_title, open)
            return v
        }

        /** A media-button press for the playback service (as the notification's buttons send). */
        private fun button(context: Context, keyCode: Int, foreground: Boolean): PendingIntent {
            val intent = Intent(Intent.ACTION_MEDIA_BUTTON)
                .setComponent(ComponentName(context, PlaybackService::class.java))
                .putExtra(Intent.EXTRA_KEY_EVENT, KeyEvent(KeyEvent.ACTION_DOWN, keyCode))
            return if (foreground && Build.VERSION.SDK_INT >= 26) {
                PendingIntent.getForegroundService(context, 100 + keyCode, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            } else {
                PendingIntent.getService(context, 200 + keyCode, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            }
        }
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        manager.updateAppWidget(ids, views(context, last))
    }
}
