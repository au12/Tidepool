<p align="center">
  <img src="assets/icon-512.png" width="112" alt="Tidepool icon">
</p>

<h1 align="center">Tidepool</h1>
<p align="center"><em>Little discoveries, washed up daily.</em></p>

Tidepool is a calm, mobile-first front end for [tidarr](https://github.com/cstaelen/tidarr) and [Navidrome](https://www.navidrome.org/). Search everything on Tidal, preview whole songs, and grab a track, album or playlist into your library with one tap. Everyone signs in with their own Navidrome account, and Tidepool always shows what's already on your shelf.

It's built for the people in your house who just want to find music, not manage a downloader.

<p align="center">
  <img src="docs/screenshots/phone-today.png" width="24%" alt="Today: daily finds on a phone">
  <img src="docs/screenshots/phone-discover.png" width="24%" alt="Discover: swipe deck">
  <img src="docs/screenshots/phone-album.png" width="24%" alt="Album page">
  <img src="docs/screenshots/phone-library.png" width="24%" alt="Library: what's on its way">
</p>

<p align="center">
  <img src="docs/screenshots/desktop-today.png" width="100%" alt="Today on desktop">
</p>

<p align="center">
  <img src="docs/screenshots/desktop-album.png" width="49%" alt="Album page on desktop">
  <img src="docs/screenshots/desktop-discover.png" width="49%" alt="Discover on desktop">
</p>

## What it does

**Find**
- Search Tidal for songs, albums, artists and playlists. Every result shows whether you already have it, have part of it, or it's on its way.
- Paste or share any Tidal, Spotify, Apple Music, YouTube Music or Deezer link and land on the matching music.
- Browse Tidal's editorial pages, moods and genres.

**Discover**
- **Today**: a fresh set of songs every morning, picked from what you actually play in Navidrome (plus ListenBrainz or Last.fm if you add them), with a reason for each pick.
- **Swipe deck**: songs play as soon as a card appears. Swipe right to love, left to skip, up to get it. Swipe through your picks, an artist's radio, a mix, or any playlist.
- **New from your artists**: fresh releases from the artists in your library, and automatic grabs from the ones you follow.
- **Push notifications** for your daily finds and when something you asked for is ready.

**Get**
- One tap to get a song, album or playlist. Downloads go to tidarr, Tidepool watches them through to Navidrome and gives you a Listen button when they land.
- Guardrails for family members: very large requests and whole discographies wait for an admin to approve (approve from your phone, anywhere).
- Duplicate-safe: asking for something already in the library or already on its way just joins it.

**Library**
- Import Spotify and Apple Music playlists, review the matches, and get the missing songs.
- Mirror a Tidal playlist into Navidrome and keep it in sync.
- Add a Tidal playlist's songs to one of your existing Navidrome playlists: missing songs are downloaded first, songs already in it are skipped.
- Connect your Discogs collection to see which of your CDs and records are still missing from the digital library, and fill the gaps.

**Safe to put on the internet**
- Sign in with Navidrome credentials, then optionally a passkey. Admins must use two-step sign-in (an authenticator app or passkey), first set up from your home network.
- Server settings, integrations and people management only work from your home network (configurable).
- Strict CSP, CSRF protection, signed audio links, an image proxy locked to known hosts, login throttling, secrets encrypted at rest, a read-only container that drops root.

## Install on Unraid

1. In Unraid, open **Docker**, then **Add Container**, and paste this into **Template**:
   ```
   https://raw.githubusercontent.com/au12/Tidepool/main/unraid/tidepool.xml
   ```
2. Fill in **tidarr URL**, **tidarr API key** and **Navidrome URL**. Get tidarr's key with:
   ```sh
   docker exec tidarr cat /shared/.tidarr-api-key
   ```
3. Set **Public URL** to the https address you'll use (for example `https://music.example.com`). Passkeys and notifications need it.
4. Apply, open the web UI, and sign in with your Navidrome admin account. You'll be asked to set up two-step sign-in, which you can only do from your home network.

You can also leave the integration fields empty and fill them in under **Admin, Server** after you sign in. Anything set in the template shows as locked in the app.

> The image is `ghcr.io/au12/tidepool:latest` (amd64 and arm64). If the package is private on GitHub, make it public under the package settings or log Unraid in to GHCR.

### Docker Compose

```yaml
services:
  tidepool:
    image: ghcr.io/au12/tidepool:latest
    container_name: tidepool
    restart: unless-stopped
    ports: ["8433:8433"]
    volumes: ["./tidepool:/config"]
    environment:
      PUBLIC_URL: https://music.example.com
      TIDARR_URL: http://tidarr:8484
      TIDARR_API_KEY: your-tidarr-key
      NAVIDROME_URL: http://navidrome:4533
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
- Streaming quality for Wi-Fi and for mobile data, and a separate download quality: Original, FLAC, MP3 (320/256/192/128), AAC (256/192/128), plus Opus on Android.
- Offline downloads for songs, albums and playlists, Wi-Fi only by default, with a storage limit, auto-download Favorites and an offline mode.
- Synced lyrics, volume leveling (ReplayGain), sleep timer, play counts sent to Navidrome (queued while offline), and the queue picks up where you left off.
- Discover: today's finds, Tidal search and the Get button, right in the app.

The apps sign in to Tidepool (two-step sign-in rules still apply) and stream through it, so Navidrome never needs to be reachable from the internet and the app never stores your Navidrome password.

**Getting the apps**

- **Android:** download `Tidepool.apk` from the latest GitHub release (or the "Tidepool-Android" artifact of a build) and open it on the phone. Tidepool shows an update banner in Settings when a newer release is out. For updates to install over the old version, add the signing secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` to the repository.
- **iPhone:** pushes to `main` that change the app are signed and uploaded to TestFlight (the "Upload to TestFlight" job in `ios.yml`, using the `APPLE_*` App Store Connect secrets), so invited testers get each build from the TestFlight app. The unsigned IPA (release asset or "Tidepool-iOS-unsigned" artifact) still works with Sideloadly or AltStore. CarPlay needs Apple's CarPlay audio entitlement: once it's granted, add `Tidepool/CarPlay.entitlements` to the target (`CODE_SIGN_ENTITLEMENTS`).

**Quality options and Navidrome.** "Original" always works. The converted formats use Navidrome's transcoding, which needs ffmpeg (included in the official image). Navidrome ships with MP3 and Opus entries (recent versions add AAC). Add any that are missing under Settings, Transcoding in Navidrome; for FLAC use target format `flac` and a command like `ffmpeg -i %s -ss %t -map 0:a:0 -v 0 -c:a flac -f flac -`. If a format isn't set up there, choose Original instead.

## Settings reference

All of these can also be set in the app under **Admin, Server**.

| Variable | What it's for |
| --- | --- |
| `PUBLIC_URL` | The https address people use. Needed for passkeys and push. |
| `TIDARR_URL`, `TIDARR_API_KEY` | Where tidarr is and its API key. |
| `NAVIDROME_URL` | Where Navidrome is. People sign in with their Navidrome accounts. |
| `NAVIDROME_PUBLIC_URL` | The Navidrome address Listen buttons open. |
| `NAVIDROME_LISTEN_URL_TEMPLATE` | Send Listen somewhere else, like Feishin: `https://feishin.example.com/library/albums/{albumId}` |
| `NAVIDROME_SERVICE_USER`, `NAVIDROME_SERVICE_PASSWORD` | Optional account used for background library syncs. Otherwise the most recent admin's saved sign-in is used. |
| `MEMBER_MAX_TRACKS`, `MEMBER_DAILY_REQUESTS`, `MEMBER_ARTIST_NEEDS_APPROVAL` | Guardrails for non-admins. |
| `ADMIN_CIDRS` | Networks allowed to change settings. Defaults to private ranges. |
| `TRUST_PROXY` | Proxies whose `X-Forwarded-For` is trusted. |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | Optional, for Spotify track links. Playlist import works without them. |
| `LASTFM_API_KEY` | Optional, so people can tune picks with Last.fm. ListenBrainz needs no key. |
| `TIDAL_CLIENT_ID`, `TIDAL_CLIENT_SECRET` | Optional TIDAL developer app for faster, exact ISRC and barcode matching. |
| `DISCOGS_USER_AGENT` | Optional custom user agent for Discogs. |
| `PUID`, `PGID`, `TZ`, `LOG_LEVEL` | The usual. Defaults: 99, 100, UTC, info. |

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

`python3 dev/scripts/screens.py` takes the screenshots in this README.

## License

MIT
