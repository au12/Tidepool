# Changelog

## v2.2.0 — 2026-12-14

Play your music on the speakers around the house, let playlists build themselves from rules, and drag to reorder anything you can reorder.

### Added
- **Play on speakers and receivers.** Tap **Play on** in the player (web, iPhone and Android) and pick a speaker. Works with UPnP/DLNA gear such as Denon and Marantz receivers, many TVs and streamers. Tidepool itself plays to the speaker, so the music keeps going when your phone is locked or leaves the house, songs flow into each other without a gap, and plays still count. An admin adds speakers once in **Admin → Speakers**, by IP address or with **Find**. A Denon waking from standby takes 10 to 20 seconds to start, and Tidepool waits for it.
- **Google Cast.** Chromecasts, Nest speakers and TVs with Chromecast built in show up under **Play on** in Chrome and Edge, and in the iPhone and Android apps.
- **AirPlay from the web.** In Safari, pick an AirPlay device under **Play on**. The iPhone app's Play on sheet also opens the AirPlay and Bluetooth picker.
- **Smart playlists.** **New playlist → Smart playlist** makes a playlist that fills and updates itself from rules: genre, artist, year, length, plays, last played, rating, loved, date added, other playlists, library, file type and more. Mix "all" and "any" with groups, sort by several fields (drag to order them) or shuffle, keep the first N songs or a percentage, start from presets like Rediscover or Most played lately, and watch the matching songs update as you edit. They're Navidrome's own smart playlists, so they work in every app that uses your Navidrome.

### Changed
- **Drag to reorder everywhere.** Up next and your playlists reorder by dragging a grip, with a mouse, a finger, or the arrow keys on a focused grip. The Android queue drags too. There are no more Move up or Move down buttons anywhere.

### Notes
- AirPlay isn't available on Android: Android has no AirPlay sending, and the workarounds break with many speakers. Most AirPlay receivers (Denon included) also work as Speakers.
- Smart playlists need the Navidrome service account in Admin → Settings to be a Navidrome admin.
- Casting and smart playlists were tested against simulated devices and a simulated Navidrome, not yet a real Denon, Chromecast or Navidrome. The apps were built in CI, not tried on phones yet. See [docs/casting.md](docs/casting.md) and [docs/smart-playlists.md](docs/smart-playlists.md).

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
