# Smart playlists

A smart playlist fills itself from rules, like "loved rock from the 90s" or "songs I haven't played in six months", and stays up to date as your library and listening change.

They are Navidrome's own smart playlists, so they show up and update in every app that uses your Navidrome (Tidepool, the iPhone and Android apps, Feishin, Symfonium...), and they use your plays, ratings, loves and the libraries you can see.

![The smart playlist editor with a live preview](screenshots/desktop-smart.png)

## Making one

**New playlist → Smart playlist** on the web. Start from a preset (Recently added, Most played lately, Rediscover, Never played, Top rated, Deep cuts) or from scratch.

- **Rules.** Pick a field, a condition and a value: Genre is Rock; Year is between 1990 and 1999; Last played is not in the last 6 months; Rating is more than 3 stars; Playlist is in "Road trip".
- **All or any.** The playlist takes songs that match all of the rules or any of them. Add a **group** to mix the two, like "Genre is Rock *and* (Loved *or* Rating more than 3 stars)". Groups go up to four deep.
- **Order.** Sort by one field, then by others (drag to change which comes first), or shuffle.
- **Limit.** Keep the first N songs, or a percentage of the matches.
- **Preview.** The right-hand side shows exactly which songs Navidrome picks, as you type.

Fields: title, artist, album artist, album, genre, year, length, track and disc number, BPM, compilation, comment, lyrics, date added, loved, rating, plays, last played, date loved, playlist, library, file type, bitrate, bit depth, sample rate, cover art, file path and date modified.

On the playlist's page, **Edit rules** changes them. The line under the title says what the rules are in plain words.

## Needs

- The **Navidrome service account** in Admin → Settings must be a Navidrome admin. Tidepool uses it to save the rules (Navidrome only takes smart playlist rules through its own API), then hands the playlist to you.
- While you edit, the live preview uses a temporary playlist called "⏳ Tidepool preview". Tidepool hides it and deletes it when you leave the editor (or within ten minutes); other apps may show it briefly.

## Limits

- Smart playlists can't be edited by hand (add, remove or reorder songs): change the rules instead.
- Navidrome refreshes a smart playlist when its owner opens it, so in another person's app a shared smart playlist shows the list as of the owner's last visit.
- Tested against a simulated Navidrome so far, not a real one.
