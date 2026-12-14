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

## Releases
The version lives in the root `package.json` (workspace versions follow it via `npm version X.Y.Z --no-git-tag-version --workspaces --include-workspace-root`).
A release is one commit on `main` titled `vX.Y.Z: summary` that bumps the version and adds a `## vX.Y.Z — YYYY-MM-DD` section to `CHANGELOG.md`, with README and screenshots updated for UI changes.
`build.yml` sees the untagged version, publishes `ghcr.io/au12/tidepool` as `latest`, `X.Y.Z`, `X.Y` and `X`, builds the APK, unsigned IPA and Mac zip (`mac.yml`, Developer ID signed and notarized when the `DEVELOPER_ID_*` secrets exist), then creates the tag and GitHub release with all three attached and the changelog section as notes. A chat can't push tags, so never plan a release around one.

## Dev
`npm run dev:mock` (fake tidarr/Navidrome on :9400), `npm run dev`. `python3 dev/scripts/screens.py` retakes screenshots against the mock (copy the ones the README uses into docs/screenshots at 600 px / 1600 px wide).
