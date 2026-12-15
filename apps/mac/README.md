# Tidepool for Mac

A native Mac app for your Navidrome library, through your Tidepool server. It's a proper Mac app: a sidebar, the page you're on, Up Next on the right, and a player bar along the bottom, with menus and keyboard shortcuts. It follows the system's light or dark appearance and keeps the traditional macOS look.

**Status:** it builds and its tests pass in CI, and its screens are checked against a simulated server, but it hasn't been tried on a real Mac yet.

What works now:

- Sign in with your Tidepool address and music account (two-step codes included). The app gets its own token, listed with your other devices in Tidepool.
- Home (recently played, recently added, most played, rediscover), Albums with sorting, Artists, Songs, Favorites, Playlists, and Search from the sidebar's search field (⌘F).
- Album, artist and playlist pages, with Play, Shuffle and Radio.
- Song tables like iTunes everywhere songs are listed: show, hide, drag and resize columns (right-click the headings or the Columns button), click a heading to sort. Each kind of list remembers its columns. Double-click or Return plays from that song, right-click for Play Next, Add to Up Next, Start Radio, Favorites, Add to Playlist, Get Info, Find and Replace, Go to Album and Go to Artist.
- Column browser on Songs (Genres, Artists, Albums; ⌘B).
- Get Info (⌘I) for one song or many, with tag editing, and Find and Replace in tags (⌥⌘F, regular expressions too). Every change is previewed, logged in Fix library and can be undone for 30 days (Edit → Undo). Needs a Tidepool admin and Fix library's music folders; others see Get Info read-only.
- Track inspector beside Up Next (⌥⌘I).
- Duplicate song finder (Tools → Duplicates, admins) and playlist export to M3U or a folder of copies.
- Mini player (opens when you minimize the window, or ⌥⌘M), menu bar controls, and shortcuts that work in any app (Settings → Controls).
- Play on for speakers and receivers.
- Gapless playback, the same engine as the iPhone app, with streaming quality, ReplayGain and scrobbling in Settings (⌘,).
- Up Next on the right (⌥⌘U): drag songs to reorder them, Delete removes them, double-click jumps to one.
- Media keys, Control Center and the menu bar's Now Playing, AirPlay from the player bar, and a Dock menu.
- The queue and position are kept when you quit.

Keyboard: Space plays and pauses, ⌘→ and ⌘← skip, ⌘↑ and ⌘↓ change the volume, ⌥⌘S shuffles, ⌘L goes to the song that's playing, ⌘1 to ⌘6 open Home, Albums, Artists, Songs, Playlists and Favorites.

Coming next: Discover and requests, lyrics, editing playlists by dragging, smart playlists, downloads for offline listening and Check for Updates.

## Installing

Each [release](https://github.com/au12/Tidepool/releases/latest) has `Tidepool-<version>-mac.zip` (Apple silicon and Intel, macOS 15 or later). Unzip it and drag Tidepool to Applications.

Until the release is signed and notarized (see below), macOS stops it the first time: open **System Settings, Privacy & Security**, and click **Open Anyway** beside the message about Tidepool. For a build between releases, start the "Mac app" workflow by hand (Actions, Run workflow) and download its "Tidepool-macOS" artifact.

## Signing

CI signs the Mac app with a Developer ID and has Apple notarize it, so it opens like any other app, when the repository has these secrets (the same ones as the other au12 Mac apps; without them the app is built unsigned and nothing fails):

```sh
base64 -i DeveloperIDApplication.p12 | gh secret set DEVELOPER_ID_APP_P12 --repo au12/Tidepool
base64 -i DeveloperIDInstaller.p12 | gh secret set DEVELOPER_ID_INSTALLER_P12 --repo au12/Tidepool
gh secret set DEVELOPER_ID_P12_PASSWORD --repo au12/Tidepool
```

Notarizing uses the App Store Connect key that's already there for TestFlight (`APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID`, `APPLE_API_KEY_P8`). Releases and runs started by hand are signed; pull requests aren't.

## Building

You need Xcode 26 and [XcodeGen](https://github.com/yonaskolb/XcodeGen).

```sh
cd apps/mac
brew install xcodegen
xcodegen generate
open TidepoolMac.xcodeproj
```

What's where:

- `Tidepool/Sources/Views/` is the Mac app's own screens, and `Tidepool/Sources/App/` the app, its menus and what the shared code expects from a platform.
- The engine is shared with the iPhone app: `project.yml` compiles files from `apps/ios/Tidepool/Sources` (Core, the player, scrobbling, downloads, the Tidepool mark) one by one. Code in those files that only works on iPhone goes inside `#if os(iOS)`.
- `scripts/build-mac.sh` builds the release zip, and `scripts/apple-sign.sh` (the same script as the other au12 Mac apps) signs and notarizes it.
- `Tests/` checks the shared engine's logic as the Mac app builds it.

The app isn't sandboxed, so a later version can update itself in place; it keeps its files in `~/Library/Application Support/com.au12.tidepool` and `~/Library/Caches/com.au12.tidepool`.
