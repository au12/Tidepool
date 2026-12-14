# Tidepool: notes for agents

**Goal:** a calm, mobile-first Navidrome player that also finds and fetches new music from Tidal through tidarr, for a non-technical family.

## Settled
- Everyone signs in with their own Navidrome account; Subsonic calls run as that person, so Navidrome enforces library access. "In your library" only counts libraries the person can see.
- Container variables are for bootstrap only (TZ, PUID/PGID, LOG_LEVEL, TRUST_PROXY, SECRET_KEY, ADMIN_CIDRS). Everything else is a setting in Admin.
- More than one tidarr is supported; each person is assigned one.
- Web layout: sidebar + right Up next/Lyrics panel + bottom player bar (desktop); mini player + tabs (phone). Themes: Samurai (default), Midnight, Steel (light), Tidepool classic.
- Gapless on the web uses two audio elements: the spare loads the next song 30 s before the end and is started a few ms before the current one ends (the lead is learned per browser). Falls back to loading on `ended` if the spare isn't ready or iOS won't start it in the background. Setting: Gapless playback (on by default). The apps are gapless through AVQueuePlayer / ExoPlayer playlists.
- Exact gapless needs Original quality (or downloads). Navidrome converts to MP3/AAC through a pipe, so those streams carry no encoder-delay info and keep a tiny gap; that is a Navidrome/ffmpeg limit.
- Native apps: SwiftUI (apps/ios) and Compose (apps/android), stream through Tidepool with a bearer token.
- Mac app: SwiftUI in apps/mac (own XcodeGen project, macOS 15+, bundle ID com.au12.tidepool, not sandboxed so it can self-update later). It compiles the iPhone engine files (Core, Player, NowPlaying, Scrobbler, Downloads, TidepoolMark, Toast) by path, listed one by one in apps/mac/project.yml; anything iPhone-only in those files goes in `#if os(iOS)`. Its screens are its own and look like a traditional Mac app (system colours, light and dark, no Liquid Glass: `UIDesignRequiresCompatibility` plus building on the macos-26 runner with Xcode 26). Files go through `AppPaths`, never straight to Application Support or Caches.
- Lists people reorder (Up Next, playlists) are reordered by dragging, never Move Up / Move Down buttons.
- Web writes to Navidrome go through `POST /api/subsonic/:method` (CSRF); apps may use GET with a bearer token.
- Casting: UPnP/DLNA speakers are driven by the server (`server/src/cast/`), not the client, so they keep playing with the phone asleep; clients only call `/api/cast/devices/:id/play|queue|control` and follow `/state` (web also gets SSE `cast` events). Speakers and Chromecasts fetch media through signed `/api/cast/s/:key/...` links (24 h key per user). Denon needs DIDL-Lite metadata and refuses Play (701) while waking, hence the retries; gapless uses SetNextAVTransportURI. Google Cast uses the Default Media Receiver. The iPhone Player hands off through the platform-neutral `RemotePlayback` protocol; Android swaps the media session's player (ExoPlayer, `SpeakerPlayer`, media3 `CastPlayer`). No AirPlay on Android: there is no supported sender.
- Smart playlists are Navidrome's own: created through Navidrome's native API (`/api/playlist`) as the service account (must be a Navidrome admin), then `ownerId` is set to the person, because Navidrome evaluates rules only for the owner. The editor's live preview is a temporary playlist named "⏳ Tidepool preview" (hidden in lists, swept on start).
- `dev/mock` includes a fake Denon renderer on :9410 and Navidrome's native playlist API, so casting and smart playlists can be tested end to end without hardware.
- Fix library (`server/src/services/libtools/`) edits music files, so the container mounts the music share at `/media` (optional; Unraid template "Music folders"). Each Navidrome library is matched to a folder under it. Every change is planned first (preview), logged with what it touched, and undoable for 30 days; removed files go to `<library>/.tidepool-trash`. Tag rewrites keep paths so Navidrome ids survive; merges move files and Tidepool moves stars/ratings/playlist spots. Never merge across libraries.
- Backups: nightly to `/config/backups`; restore swaps the database and exits with code 75, which `dist/supervisor.js` (the container CMD) restarts.
- Connect: every client reports its state to `POST /api/connect/state` (about every 4 s while playing) and gets queued commands back; the web also gets SSE. Hand-off is `POST /api/connect/transfer`. No websockets.
- Clients pick an address with a 2.5 s `/healthz` probe: the home address (from `/api/me`) on unmetered networks, else the typed one, else away.
- Equalizer: AutoEq profiles come through `/api/eq/autoeq` (index paths only). iPhone/Mac apply biquads in an `MTAudioProcessingTap` on each `AVPlayerItem`; Android uses an `AudioProcessor` in the ExoPlayer sink. The web has no EQ.
- Voice: iPhone uses App Intents (App Shortcuts) plus `INPlayMediaIntent` (needs a signed build). Widgets share `group.com.au12.tidepool`; `PlaybackIntents.swift` and `WidgetStore.swift` compile into both the app and the widget extension (`WIDGET_EXTENSION`). Android handles `MEDIA_PLAY_FROM_SEARCH` and media-session search through `core/MusicActions.kt`.
- Radio stations are Navidrome's internet radio entries; clients play them through `/api/radio/:id/stream` (relay, audio content types only, LAN addresses admin-only). Song ids `radio:<id>` mark them in the players: no scrobble, bookmark or autoplay.
- Phone themes follow the server pref `theme` (shared with the web): iPhone reads colours through `ThemeStore` (observable, so views redraw), Android through `Pool` (backed by `ThemeState`). Mac keeps system colours.
- A playlist never holds a song twice: the Subsonic passthrough drops repeats from `createPlaylist`/`updatePlaylist` for every client (`server/src/services/playlistSongs.ts`); pickers use `/api/playlists/membership` to show where songs already are. Duplicates are only removed on request (Check for duplicates, `POST /api/playlists/:id/dedupe`).
- Car playlist (pref `carPlaylistId`): Android Auto's Add to playlist goes there ("From the car" on first use); adding one of its songs to another playlist removes it from the car playlist (server `afterAdd`).
- Album switch (In my library / Full album) uses `GET /api/library/album/:id/tidal`, cached with Fix library's Tidal matches.
- Android art for the system (lock screen, notification, widget, Android Auto) goes through `ArtProvider` content URIs, because those callers can't send the bearer token.
- Discover on the phones opens on the deck (`/api/deck`); autoplay is a local setting, the catchy part follows the server pref `skipIntro`.
- Long tracks (10 min+) save Navidrome bookmarks; Autoplay appends `getSimilarSongs` when the queue ends (pref `autoplay`, on by default).

## Releases
The version lives in the root `package.json` (workspace versions follow it via `npm version X.Y.Z --no-git-tag-version --workspaces --include-workspace-root`).
A release is one commit on `main` titled `vX.Y.Z: summary` that bumps the version and adds a `## vX.Y.Z — YYYY-MM-DD` section to `CHANGELOG.md`, with README and screenshots updated for UI changes.
`build.yml` sees the untagged version, publishes `ghcr.io/au12/tidepool` as `latest`, `X.Y.Z`, `X.Y` and `X`, builds the APK, unsigned IPA and Mac zip (`mac.yml`, Developer ID signed and notarized when the `DEVELOPER_ID_*` secrets exist), then creates the tag and GitHub release with all three attached and the changelog section as notes. A chat can't push tags, so never plan a release around one.

## Dev
`npm run dev:mock` (fake tidarr/Navidrome on :9400), `npm run dev`. `python3 dev/scripts/screens.py` retakes screenshots against the mock (copy the ones the README uses into docs/screenshots at 600 px / 1600 px wide).
