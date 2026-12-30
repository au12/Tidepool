package app.tidepool.android.core

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SongPlaylistsTest {
    private val lists = json.decodeFromString<List<SongPlaylist>>(
        """
        [{"id":"a","name":"Road trip","kind":"own","owner":null,"coverArt":null,"songCount":2,"removable":true,"songIds":["s1","s2","s1b"],"changed":"2026-12-30","copies":{"s1b":"s1"}},
         {"id":"b","name":"Hers","kind":"shared","owner":"allison","coverArt":"c1","songCount":1,"removable":false,"songIds":["s1"],"problem":null},
         {"id":"c","name":"Dinner","kind":"family","owner":null,"coverArt":null,"songCount":1,"removable":true,"songIds":["s3"]}]
        """,
    )
    private val a = lists[0]

    /** Records what was sent; each call waits until [go] when [slow]. */
    private class Server(val slow: Boolean = false) {
        val calls = mutableListOf<String>()
        var go = CompletableDeferred<Unit>()
        var fail: Exception? = null

        suspend fun change(songs: List<String>, add: List<String>, remove: List<String>): PlaylistChange {
            calls += if (add.isNotEmpty()) "add $songs" else "remove $songs"
            if (slow) go.await()
            fail?.let { throw it }
            return PlaylistChange(undo = if (remove.isNotEmpty()) "u${calls.size}" else null)
        }

        suspend fun undo(token: String): PlaylistChange { calls += "undo $token"; if (slow) go.await(); return PlaylistChange() }
    }

    private fun editor(server: Server, vararg songs: String) = PlaylistEditor(songs.toList(), CoroutineScope(Dispatchers.Unconfined), server::change, server::undo)

    @Test fun `which playlists a song is on`() {
        val e = editor(Server(), "s1", "s3")
        assertEquals(PlaylistEditor.Held.SOME, e.held(a))
        assertEquals(PlaylistEditor.Held.ALL, editor(Server(), "s1").held(a))
        assertEquals(PlaylistEditor.Held.ALL, editor(Server(), "s1b").held(a))
        assertEquals(PlaylistEditor.Held.NONE, editor(Server(), "s9").held(a))
        assertEquals("By allison · 1 song", lists[1].about)
    }

    @Test fun `unchecking and checking again puts the song back where it was`() {
        val s = Server()
        val e = editor(s, "s1")
        e.toggle(a); assertEquals(PlaylistEditor.Held.NONE, e.held(a))
        e.toggle(a); assertEquals(PlaylistEditor.Held.ALL, e.held(a))
        assertEquals(listOf("remove [s1]", "undo u1"), s.calls)
    }

    @Test fun `quick taps end as they look`() {
        val s = Server(slow = true)
        val e = editor(s, "s1")
        // Off, on, off, on while the first is still on its way: only the last one counts.
        repeat(4) { e.toggle(a) }
        assertEquals(listOf("remove [s1]"), s.calls)
        s.go.complete(Unit)
        assertEquals(listOf("remove [s1]", "undo u1"), s.calls)
        assertEquals(PlaylistEditor.Held.ALL, e.held(a))
    }

    @Test fun `a failure goes back and says why`() {
        val s = Server().apply { fail = ApiException.Server("Navidrome said no.") }
        val e = editor(s, "s1")
        e.toggle(a)
        assertEquals(PlaylistEditor.Held.ALL, e.held(a))
        assertEquals("Navidrome said no.", e.problems.value["a"])
        s.fail = null
        e.toggle(a)
        assertEquals(PlaylistEditor.Held.NONE, e.held(a))
        assertTrue(e.problems.value.isEmpty())
    }

    @Test fun `an older server is named as the reason`() {
        assertEquals("Your Tidepool server needs an update for this.", SongPlaylists.explain(ApiException.Server("Not found.", 404)))
        assertEquals("Playlist not found.", SongPlaylists.explain(ApiException.Server("Playlist not found.", 404)))
    }

    @Test fun `playlist changes are noticed`() {
        assertTrue(SongPlaylists.isChange("GET", "/api/subsonic/updatePlaylist"))
        assertTrue(SongPlaylists.isChange("POST", "/tide/api/playlists/change"))
        assertTrue(SongPlaylists.isChange("DELETE", "/api/household/playlists/f1/songs/s1"))
        assertFalse(SongPlaylists.isChange("GET", "/api/subsonic/getPlaylists"))
        assertFalse(SongPlaylists.isChange("GET", "/api/playlists/songs"))
    }
}
