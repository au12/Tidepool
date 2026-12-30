<p align="center">
  <img src="assets/icon-512.png" width="112" alt="Tidepool icon">
</p>

<h1 align="center">Tidepool</h1>
<p align="center"><em>Little discoveries, washed up daily.</em></p>

Tidepool is a calm, mobile-first music player for [Navidrome](https://www.navidrome.org/) that can also find and fetch new music through [tidarr](https://github.com/cstaelen/tidarr). Play your whole library with a proper queue, lyrics and playlists, search everything on Tidal, preview whole songs, and grab a track, album or playlist into your library with one tap. Everyone signs in with their own Navidrome account, and Tidepool always shows what's already on your shelf.

It's built for the people in your house who just want to find music, not manage a downloader.

<p align="center">
  <img src="docs/screenshots/phone-home.png" width="24%" alt="Home: your library on a phone">
  <img src="docs/screenshots/phone-album.png" width="24%" alt="Album page with the mini player">
  <img src="docs/screenshots/phone-player.png" width="24%" alt="Full-screen player">
  <img src="docs/screenshots/phone-today.png" width="24%" alt="Today: daily finds">
</p>

<p align="center">
  <img src="docs/screenshots/desktop-home.png" width="100%" alt="Home on desktop with the queue panel and player bar">
</p>

<p align="center">
  <img src="docs/screenshots/desktop-album.png" width="49%" alt="Album page on desktop">
  <img src="docs/screenshots/desktop-today.png" width="49%" alt="Today on desktop">
</p>

<p align="center">
  <img src="docs/screenshots/phone-library.png" width="24%" alt="Library sections">
  <img src="docs/screenshots/phone-search.png" width="24%" alt="Search: your library first, then Tidal">
  <img src="docs/screenshots/phone-discover.png" width="24%" alt="Discover: swipe deck">
  <img src="docs/screenshots/phone-home-light.png" width="24%" alt="Steel, the light theme">
</p>

## What it does

**Listen**
- A full Navidrome player: browse albums (sort by newest, most played, rating, year and more), artists, songs, genres, favorites and playlists, filtered to one library or all you can see.
- A real queue: play next, add to queue, drag to reorder, shuffle, repeat, and it picks up where you left off on any device (saved to Navidrome).
- Synced lyrics you can tap to jump, a sleep timer, star ratings, favorites, artist radio, artist bios and similar artists.
- Make, edit and delete playlists, and reorder them by dragging. Every song's menu says which playlists it's on and opens one sheet to add it, take it off (with Undo) or jump to it in a playlist. Plays count in Navidrome and on Last.fm or ListenBrainz if Navidrome sends them on.
- Smart playlists that fill themselves from rules (genre, year, plays, ratings, last played, other playlists...), with any/all groups, sorting, limits and a live preview. [More](docs/smart-playlists.md)
- Play on your speakers, receivers (Denon and other UPnP/DLNA gear), Chromecasts and AirPlay, from the web and the apps. [More](docs/casting.md)
- **Tidepool Connect**: see what your other devices are playing, control them, and move the music between your phone, the web and the Mac in one tap.
- Song, album and artist mixes, and **Autoplay**: when the queue runs out, similar songs keep it going (marked ∞ in Up next).
- Tap any of a song's artists, artist pages grouped into albums, EPs, singles, live, compilations and appears-on, and press and hold a song to pick several at once to queue, add to a playlist or download.
- Word-by-word lyrics where Navidrome has them, quality details for every song (format, bit depth, sample rate, bitrate, what you're actually streaming), put the whole queue on a playlist, and a warning before a tap replaces a queue you built.
- Long tracks (audiobooks, DJ sets, anything over 10 minutes) resume where you stopped, on any device.
- **Internet radio**: find stations by name or genre and play them next to your music.
- **Family**: shared family playlists that show who added each song, **Blend** (a mix of your favorites and someone else's), and an opt-in "playing now" for the household.
- Gapless playback: the next song loads in the background and starts the moment the current one ends, so live albums and DJ mixes flow without a break.
- Songs ready ahead: the next songs in your queue are saved while one plays, so skipping starts right away and a dead zone doesn't stop the music. You choose how many.
- Separate streaming quality for Wi-Fi and mobile data, and ReplayGain volume leveling.
- Four themes: Samurai (cobalt), Midnight (true black), Steel (light) and Tidepool classic, or match your device.
- Keyboard shortcuts on desktop: space to play or pause, arrow keys to seek, Shift with arrows for previous and next, M to mute.

**Find**
- Search Tidal for songs, albums, artists and playlists. Every result shows whether you already have it, have part of it, or it's on its way. "Have it" only counts the Navidrome libraries you can see, so separate libraries stay separate.
- Paste or share any Tidal, Spotify, Apple Music, YouTube Music or Deezer link and land on the matching music.
- Browse Tidal's editorial pages, moods and genres.

**Discover**
- **Today**: a fresh set of songs every morning, picked from what you actually play in Navidrome (plus ListenBrainz or Last.fm if you add them), with a reason for each pick. Picks spread across many of your artists, reach further out from them, and skip what you've already been shown.
- **Fans also like** at the bottom of every artist page: similar artists from Tidal.
- **Swipe deck**: songs play as soon as a card appears. Swipe right to love, left to skip, up to get it. Swipe through your picks, an artist's radio, a mix, or any playlist.
- **New from your artists**: fresh releases from the artists in your library, and automatic grabs from the ones you follow.
- **Push notifications** for your daily finds and when something you asked for is ready.

**Get**
- One tap to get a song, album or playlist. Downloads go to tidarr, Tidepool watches them through to Navidrome and gives you a Play button when they land.
- More than one tidarr: give someone their own tidarr (and music folder) so their downloads stay out of your library.
- Guardrails for family members: very large requests and whole discographies wait for an admin to approve (approve from your phone, anywhere).
- Duplicate-safe: asking for something already in the library or already on its way just joins it.
- Follow artists (or have favoriting them follow them) to get their new releases automatically: pick which kinds of releases, optionally fill in the back catalog, with a monthly limit.

**Fix library** (admins)
- Merge albums that show up twice even though the name and cover match (different MusicBrainz releases, dates or album artists), from the Duplicates list or from an album page with **Merge with another album**. Every merge is previewed, says why the albums were split, and puts the songs in one folder named just the album.
- Tag an album from MusicBrainz, and pick genres for an album or artist from MusicBrainz and Last.fm suggestions (never guessed from the sound).
- Nothing changes on its own: fix one at a time or tick several and **Fix all**. Clean up genre spellings and give genre-less albums one.
- Complete albums you only have part of, upgrade lossy albums to lossless, and fill in missing lyrics from LRCLIB.
- Artists with no picture in Navidrome get their photo from Tidal, nightly and after downloads (Navidrome 0.61+; nothing is added to your music folders).
- Point Tidepool at each library's folder with any container path (like `/adam-music`). Files are written to a copy and checked before they replace the original, and every change can be undone (and redone), however old. [More](docs/library-tools.md)

**Downloads and playlists**
- Import Spotify and Apple Music playlists, review the matches, and get the missing songs.
- Mirror a Tidal playlist into Navidrome and keep it in sync.
- Add a Tidal playlist's songs to one of your existing Navidrome playlists: missing songs are downloaded first, songs already in it are skipped.
- Connect your Discogs collection to see which of your CDs and records are still missing from the digital library, and fill the gaps.

**Safe to put on the internet**
- Sign in with Navidrome credentials, then optionally a passkey. Admins must use two-step sign-in (an authenticator app or passkey), first set up from your home network.
- Server settings, integrations and people management only work from your home network (configurable).
- Nightly backups of settings and data, a passphrase-locked download, and one-click restore (Admin → Backups).
- Strict CSP, CSRF protection, signed audio links, an image proxy locked to known hosts, login throttling, secrets encrypted at rest, a read-only container that drops root.

## Install on Unraid

1. In Unraid, open **Docker**, then **Add Container**, and paste this into **Template**:
   ```
   https://raw.githubusercontent.com/au12/Tidepool/main/unraid/tidepool.xml
   ```
2. Pick the port and the appdata folder, then Apply. That's all the template asks for.
3. Open the web UI from your home network. The first time, Tidepool asks where Navidrome is (for example `http://192.168.1.10:4533`).
4. Sign in with your Navidrome admin account. You'll be asked to set up two-step sign-in, which you can only do from your home network.
5. Open **Admin, Settings** and add your tidarr (address and API key), plus your **Public address** (the https address you'll use, like `https://music.example.com`; passkeys and notifications need it). Get tidarr's key with:
   ```sh
   docker exec tidarr cat /shared/.tidarr-api-key
   ```

To use **Fix library**, also give Tidepool your music folders: fill in the template's **Music folders** path with the share that holds your music (for example `/mnt/user/Media`), or add a path per library, like container `/adam-music` → host `/mnt/user/Media/Music` ([steps](docs/library-tools.md#setup-show-tidepool-your-music-folders)). It's optional; everything else works without it.

Settings are saved in the database under `/config`, so they survive updates and you never have to edit the container to change them.

> The image is `ghcr.io/au12/tidepool:latest` (amd64 and arm64). If the package is private on GitHub, make it public under the package settings or log Unraid in to GHCR.

### Docker Compose

```yaml
services:
  tidepool:
    image: ghcr.io/au12/tidepool:latest
    container_name: tidepool
    restart: unless-stopped
    ports: ["8433:8433"]
    volumes:
      - ./tidepool:/config
      - /path/to/music:/adam-music   # optional, one per library, any name: lets Fix library edit files
    environment:
      TZ: America/New_York
    read_only: true
    tmpfs: ["/tmp:size=64m"]
    security_opt: ["no-new-privileges:true"]
    cap_drop: [ALL]
    cap_add: [CHOWN, SETUID, SETGID]
```

## Reverse proxy

Point your proxy at port 8433. No special settings are needed: live updates use server-sent events and Tidepool already tells nginx not to buffer them.

**Nginx Proxy Manager:** add a proxy host for your domain, forward to the Unraid IP and port 8433, turn on **Block Common Exploits**, request an SSL certificate, and turn on **Force SSL** and **HTTP/2**. Websockets support isn't required.

Tidepool trusts `X-Forwarded-For` only from loopback and private addresses by default, so the real client address is used for the home-network checks and login throttling. If your proxy runs somewhere else, set **Trusted proxies**.

## On your iPhone

Open your Tidepool address in Safari, tap **Share**, then **Add to Home Screen**. It opens full screen like an app, and notifications work from there (iOS 16.4 or later). Settings also explains how to add a Share Sheet shortcut so links from Spotify or Apple Music open straight in Tidepool.

## Phone apps

Native apps for iPhone and Android live in `apps/ios` (SwiftUI) and `apps/android` (Jetpack Compose). They add a full music player on top of Tidepool:

- Lossless and hi-res FLAC streaming from Navidrome, with gapless playback, lock screen and headphone controls, AirPlay or Bluetooth, CarPlay and Android Auto.
- Play on your speakers, receivers and Chromecasts, and on AirPlay from Android too. The apps find them on any Wi-Fi with nothing to set up ([casting](docs/casting.md)).
- Streaming quality for Wi-Fi and for mobile data, and a separate download quality: Original, FLAC, MP3 (320/256/192/128), AAC (256/192/128), plus Opus on Android.
- Offline downloads for songs, albums and playlists, Wi-Fi only by default, with a storage limit, auto-download Favorites and an offline mode.
- Songs start within moments and keep playing through bad signal: the rest of the song and the next ones in your queue (you choose how many on Wi-Fi and on mobile data) are saved while you listen, and a dropped connection carries on where it stopped.
- Synced lyrics, volume leveling (ReplayGain), sleep timer, play counts sent to Navidrome (queued while offline), and the queue picks up where you left off.
- Laid out like Tidepool in a phone browser: the same Home, Search (with Paste link), Library and Discover pages, and press and hold a song to pick several. [More](docs/phone-apps.md)
- The web's four themes (or match the phone), shared with the web so one choice applies everywhere.
- Discover is the web's Today page, with Dive in for the swipe deck: each song plays as its card comes up.
- Flip any album between the songs you have and the full album on Tidal; add songs to playlists, take them off and jump to them from one sheet; check a playlist for duplicates; edit, reorder and delete playlists; genres, star ratings and a Home you can rearrange.
- Android Auto with Home, Library, Playlists and Discover, Shuffle on every artist, album and playlist, and Favorite, Shuffle and Add to car playlist on Now Playing; plus a home-screen widget. [More](docs/phone-apps.md)
- Tidepool Connect, Autoplay and mixes, family playlists and Blend, internet radio, and long tracks that resume.
- An equalizer with a 10-band custom curve or a correction profile for your headphones from AutoEq (thousands of models).
- Downloaded playlists keep themselves up to date, and favorites made offline are sent later.
- Uses Tidepool's home address on your Wi-Fi and the public one away (Admin → Settings → Home address).
- An A–Z bar on Songs, Albums, Artists and Favorites to jump straight to a letter.
- Siri, Shortcuts and widgets on iPhone; Google Assistant ("Hey Google, play the album Harvest on Tidepool") and app shortcuts on Android. [More](docs/voice-and-shortcuts.md)

The apps sign in to Tidepool (two-step sign-in rules still apply) and stream through it, so Navidrome never needs to be reachable from the internet and the app never stores your Navidrome password.

**Getting the apps**

- **Android:** download `Tidepool.apk` from the latest GitHub release (or the "Tidepool-Android" artifact of an Android workflow run started by hand) and open it on the phone. Tidepool shows an update banner in Settings when a newer release is out. For updates to install over the old version, add the signing secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` to the repository.
- **iPhone:** each release is signed and uploaded to TestFlight (the "Upload to TestFlight" job in `ios.yml`, using the `APPLE_*` App Store Connect secrets; start the iOS workflow by hand to upload in between), so invited testers get each version from the TestFlight app. The unsigned IPA (release asset or "Tidepool-iOS-unsigned" artifact) still works with Sideloadly or AltStore. CarPlay needs Apple's CarPlay audio entitlement: once it's granted, add `Tidepool/CarPlay.entitlements` to the target (`CODE_SIGN_ENTITLEMENTS`).

**Quality options and Navidrome.** "Original" always works. The converted formats use Navidrome's transcoding, which needs ffmpeg (included in the official image). Navidrome ships with MP3 and Opus entries (recent versions add AAC). Add any that are missing under Settings, Transcoding in Navidrome; for FLAC use target format `flac` and a command like `ffmpeg -i %s -ss %t -map 0:a:0 -v 0 -c:a flac -f flac -`. If a format isn't set up there, choose Original instead.

## Mac app

A native Mac app lives in `apps/mac` (SwiftUI, sharing the iPhone app's player engine), in the traditional macOS look: a sidebar, iTunes-style song tables with the columns you choose, a column browser, Get Info and tag editing for one song or many, find and replace, a duplicate finder, playlist export, Up Next and a track inspector, a mini player, menu bar controls and shortcuts that work in any app. It's not yet tried on a real Mac. Each release has `Tidepool-<version>-mac.zip`; see [apps/mac/README.md](apps/mac/README.md) for what works, installing and signing.

<img src="docs/screenshots/mac-songs.png" alt="Tidepool for Mac: Songs with the column browser" width="800">

## Settings

Everything is set in the app under **Admin, Settings**, from your home network: Navidrome and tidarr addresses, the public address, guardrails for family members, admin networks, preview quality, and the optional Spotify, Last.fm, TIDAL and Discogs keys.

### More than one tidarr

Tidepool can send downloads to several tidarr instances. Each tidarr usually saves into its own music folder, so one person's downloads don't fill up someone else's library.

1. Run another tidarr container with its own download folder.
2. In **Admin, Settings**, tap **Add another tidarr** and give it a name, its address and its API key. Tap **Test** to check it.
3. In **Admin, People**, choose where each person's downloads go. Anyone you don't choose for uses the **default** tidarr, which also handles searching and previews.

A download that someone else already asked for is only shared when you're both on the same tidarr. A tidarr can't be removed while it still has downloads going.

### Who's an admin

Navidrome admins start out as Tidepool admins. In **Admin, People** you can make anyone a Tidepool admin (or a member) without changing Navidrome, so you can use an everyday Navidrome account and keep the Navidrome admin account for fixes. Someone made an admin is signed out and sets up two-step sign-in the next time they sign in. You can't change your own role, and there's always at least one admin.

When your Tidepool admins aren't Navidrome admins, set **Navidrome service user** in Admin, Settings to a Navidrome admin account. Tidepool uses it to read every library and to ask Navidrome to scan after downloads.

### Container settings

Only the things the container needs before the app starts:

| Variable | What it's for |
| --- | --- |
| `TZ` | Time zone for daily picks and the weekly digest. Default UTC. |
| `PUID`, `PGID` | User and group the app runs as. Defaults: 99, 100. |
| `LOG_LEVEL` | `debug`, `info`, `warn` or `error`. Default info. |
| `TRUST_PROXY` | Proxies whose `X-Forwarded-For` is trusted. Defaults to loopback and private ranges. |
| `SECRET_KEY` | Optional. Encryption key for secrets at rest. By default one is generated in `/config/secret.key`. |
| `ADMIN_CIDRS` | Emergency only. If a network change locks you out of Admin, Settings, set this to your network (for example `192.168.1.0/24`), fix the setting in the app, then remove it. |

**Upgrading from an older version?** Variables like `TIDARR_URL`, `NAVIDROME_URL` or `PUBLIC_URL` are copied into Admin, Settings the first time the new version starts (your old `TIDARR_URL` becomes the first tidarr). After that they're ignored, and the log tells you which ones you can delete from the container.

### Something not working?

**Settings → Send diagnostics** in any app sends recent errors, crash reports and device details (no passwords) to your server; an admin downloads everything as one file from **Admin → Diagnostics**. [More](docs/diagnostics.md)

Good to know:
- Spotify playlist import reads the public embed, so very long playlists import their first 100 or so songs.
- Apple Music import is best effort and depends on Apple's public playlist pages.
- Music videos are left out on purpose.

## Development

```sh
npm install
npm run dev:mock     # fake tidarr, Navidrome, Tidal images and audio on :9400
env $(grep -v '^#' dev/mock.env | xargs) npm run dev:server   # API on :8433
npm run dev:web      # Vite on :5173
```

Mock sign-ins: `adam` / `tidepool` (admin) and `sarah` / `tidepool`. The mock catalog, artists and cover art are all made up.

`dev/mock.env` still uses the old variables on purpose, so a fresh dev database shows the one-time import. The mock also runs a second tidarr at `http://localhost:9400/tidarr2` (API key `mock-tidarr2-key`) for trying more than one.

`python3 dev/scripts/screens.py` takes the screenshots in this README.

## License

MIT
