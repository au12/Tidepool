package app.tidepool.android.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SongPlaylistsTest {
    private val lists = json.decodeFromString<List<SongPlaylist>>(
        """
        [{"id":"a","name":"Road trip","kind":"own","owner":null,"coverArt":null,"songCount":2,"removable":true,"songIds":["s1","s2"]},
         {"id":"b","name":"Hers","kind":"shared","owner":"allison","coverArt":"c1","songCount":1,"removable":false,"songIds":["s1"]},
         {"id":"c","name":"Dinner","kind":"family","owner":null,"coverArt":null,"songCount":1,"removable":true,"songIds":["s3"]}]
        """,
    )

    @Test fun `which playlists a song is on`() {
        assertEquals(listOf("a", "b"), SongPlaylists.containing(listOf("s1"), lists).map { it.id })
        assertEquals(listOf("a"), SongPlaylists.containing(listOf("s1"), lists, removable = true).map { it.id })
        assertTrue(SongPlaylists.containing(listOf("s9"), lists).isEmpty())
        assertEquals("By allison · 1 song", lists[1].about)
    }

    @Test fun `a row maps to its place in the playlist`() {
        // Offline the page shows fewer songs than the playlist has; copies keep their order.
        val all = listOf("a", "b", "a", "c")
        assertEquals(2, SongPlaylists.placeOf(1, listOf("a", "a", "c"), all))
        assertEquals(3, SongPlaylists.placeOf(2, listOf("a", "a", "c"), all))
        assertNull(SongPlaylists.placeOf(7, listOf("a"), all))
    }

    @Test fun `playlist changes are noticed`() {
        assertTrue(SongPlaylists.isChange("GET", "/api/subsonic/updatePlaylist"))
        assertTrue(SongPlaylists.isChange("POST", "/tide/api/playlists/remove-songs"))
        assertTrue(SongPlaylists.isChange("DELETE", "/api/household/playlists/f1/songs/s1"))
        assertFalse(SongPlaylists.isChange("GET", "/api/subsonic/getPlaylists"))
        assertFalse(SongPlaylists.isChange("GET", "/api/playlists/songs"))
    }
}
