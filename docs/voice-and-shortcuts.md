# Voice, Shortcuts and widgets

## Google Assistant (Android)

Say "Hey Google, play … on Tidepool". Tidepool looks the words up in your Navidrome library:

| Say | Plays |
| --- | --- |
| "play Harvest Moon on Tidepool" | that song, then similar songs (Autoplay) |
| "play music by Neil Young on Tidepool" / "play Neil Young on Tidepool" | the artist's top and other songs |
| "play the album Harvest on Tidepool" | the album from the first song to the last |
| "play my Road Trip playlist on Tidepool" | the playlist in order |
| "shuffle Neil Young on Tidepool", "shuffle the album Harvest…", "shuffle my Road Trip playlist…" | the same, shuffled |
| "play my favorites on Tidepool" / "shuffle my favorites…" | your favorite songs |
| "play music on Tidepool" / "shuffle Tidepool" | everything, shuffled |

Assistant's own hints (artist, album, playlist) are used when it sends them, and the same works from Android Auto. Long-press the app icon for **Shuffle Favorites**, **Shuffle all** and **Radio**.

## Siri and Shortcuts (iPhone)

The app adds Siri phrases on its own (no setup):

- "Play Road Trip in Tidepool", "Shuffle Road Trip in Tidepool" (your playlists)
- "Shuffle my favorites in Tidepool", "Shuffle Tidepool", "Play music in Tidepool"
- "Ask Tidepool to get music": Siri asks what to get (say "album" for a whole album), Tidepool finds it on Tidal and requests it through your tidarr. You get the usual "ready to play" notification when it lands.

In the Shortcuts app, **Play music** takes any song, artist, album or playlist name (with a shuffle switch) and **Get music** takes a search, so you can build your own. "Hey Siri, play Harvest in Tidepool" also works through Siri's media requests once the app is signed with an Apple Developer account (the unsigned sideloaded build can't use them; the App Shortcuts above still work).

## Widgets

- **Now playing** (small, medium, Lock Screen): art, song and play/pause/next buttons that work without opening the app.
- **Quick play**: Shuffle Favorites and Shuffle all.

Widgets share data with the app through the app group `group.com.au12.tidepool`, which a signed build needs registered on the Apple Developer account along with the widget's bundle ID `com.au12.tidepool.widgets`.
