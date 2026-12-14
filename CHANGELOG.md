# Changelog

## v2.1.0 — 2026-12-14

Songs now flow straight into each other in the web player, the way they already did in the iPhone and Android apps.

### Added
- **Gapless playback in the web player.** The next song loads in the background near the end of each one and starts the moment the current one ends, so live albums, classical movements and DJ mixes play without a break. It's on by default; turn it off under Settings, Playback.

### Changed
- **Original quality always streams the file as it is**, even if Navidrome has a default conversion set up for web players. Converted streams now ask Navidrome for an estimated size, which helps browsers seek in them.

### Notes
- Gapless is exact with Original quality and with downloaded songs in the apps. Converted MP3 and AAC streams can still have a tiny gap, because Navidrome converts them on the fly and can't include the timing information players use to trim it.
- In the iPhone browser, if the screen is locked when a song ends, Safari may not let the next song start early; it then starts the normal way, with a short pause.

## v2.0.0 — 2026-12-14

Tidepool is now a full music player for your Navidrome library, not just a way to find and fetch new music. It also gets a new look and icon, room for more than one tidarr, and settings that live in the app instead of container variables.

### Added
- **Your whole library, playable.** Browse albums (newest, recently played, most played, A to Z, by artist, by year, top rated, random, by genre), artists, songs, genres, favorites and playlists, with album, artist and playlist pages. Pick one library or all you can see.
- **A home page for your music.** Jump back in, recently added, recently played, your playlists, on repeat, favorite albums, today's finds and albums to rediscover.
- **A real queue.** Play next, add to queue, drag to reorder, remove, shuffle and repeat. The queue is saved to Navidrome, so it picks up where you left off on another device.
- **Synced lyrics** you can tap to jump to a line, a **sleep timer**, **star ratings**, **favorites**, **artist radio**, artist bios and similar artists.
- **Playlists you can manage:** create, rename, describe, make public, reorder, remove songs and delete.
- **Play counts** go to Navidrome (and on to Last.fm or ListenBrainz if Navidrome is set up for them). You can turn this off in Settings.
- **Streaming quality** for Wi-Fi and mobile data set separately, and **ReplayGain** volume leveling (track or album).
- **Four themes:** Samurai (cobalt, the new default), Midnight, Steel (light) and Tidepool classic, or match your device.
- **Keyboard shortcuts** on desktop: space to play or pause, arrow keys to seek, Shift with the arrows for previous and next, M to mute.
- **More than one tidarr.** Add another tidarr in Admin, Settings and choose in Admin, People which one each person downloads through, so their music lands in its own folder.
- **Add a Tidal playlist to one of your Navidrome playlists.** Missing songs are downloaded first, and songs already in it are skipped.
- **Tidepool admins separate from Navidrome admins.** In Admin, People, make someone an admin or a member without changing their Navidrome account.

### Changed
- **New layout.** On desktop: a sidebar with your library and playlists, an Up next, Lyrics and About panel on the right, and a player bar along the bottom. On phones: a mini player, a full-screen player, and Home, Search, Library and Discover tabs.
- **New icon.** Ocean blues deepening to navy with a lume-white play button, replacing the starfish. The iPhone and Android apps use the new mark too.
- **Search shows your library first**, then Tidal.
- **"In your library" is per person.** It only counts the Navidrome libraries you can see, so a copy in someone else's library doesn't stop you getting it.
- **Settings live in the app.** Everything except TZ, PUID/PGID, LOG_LEVEL, TRUST_PROXY, SECRET_KEY and ADMIN_CIDRS moved to Admin, Settings. Older container variables are copied into settings once on upgrade, then ignored.
- **Library is now Downloads**, and "Listen" buttons open the album right in Tidepool. Old links still work.

## v1.0.0 — 2026-12-12

First release: Tidal search and previews, one-tap downloads through tidarr into Navidrome, Today's finds, the swipe deck, playlist import and mirroring, and the first iPhone and Android apps.
