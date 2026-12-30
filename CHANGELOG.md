# Changelog

## v3.7.0 — 2026-12-30

### Added
- **Classic shuffle**, now the default on the web, iPhone, Mac and Android: songs are mixed exactly the way the original iPod did it, from its own firmware's method. To go back to the shuffle Tidepool had before, pick **Modern** under Settings → Playback → Shuffle. The choice follows you to all your devices.

### Changed
- **One Playlists sheet for everything**, on the web, iPhone, Android and Mac. Add to a playlist, Show in playlist and Remove from playlist in a song's menu now open the same list: the playlists the song is on at the top, the ones it could go on below, the ones you used last first. Tap the check to add or remove the song right away; tap a playlist's name to open it. The menu itself already says where the song is.
- **Playlists open at the song.** Going to a playlist from there scrolls to the song and lights it up, instead of leaving you at the top.
- **Undo** after taking songs off a playlist puts them back exactly where they were.
- Family playlists are in the same list as your own, and New playlist asks whether it's for the family. The separate Add to family playlist is gone.
- Several songs at once: hold a song to pick more, then **Playlists** opens the same sheet for all of them, and inside a playlist **Remove** takes them all out. The whole queue can go on a playlist the same way.
- The phone and Mac apps remember which playlists your songs are on, so menus are right as soon as the app opens and without a signal.
- With classic shuffle, **Shuffle all** mixes your whole library and plays from the top, instead of asking Navidrome for some random songs.
- On Android, turning on classic shuffle puts every other song in the queue after the one playing. Before, some could land behind it and be missed.

### Fixed
- A song counts as on a playlist when another copy of it is, from a best-of or a single for example. Before, it said "isn't on any playlist yet".
- A playlist Navidrome didn't answer for was taken as empty, so songs seemed to be missing from it and removing one could say it worked when it hadn't. Now it's an error you can see and try again.
- iPhone and Android: messages such as "Removed from Road trip" were hidden behind Now Playing.
- Web, iPhone and Android: a menu or the Playlists list opened from the player stays about the song you opened it for when the next song starts, so a tap can't add the wrong one.
- Android: opening a playlist, album or artist from another one of the same kind now keeps the first, so Back returns to it.

## v3.6.2 — 2026-12-25

### Added
- **Show in playlist**, in every song's menu on the web, iPhone, Android and Mac. It lists the playlists the song is on, yours and the family's; tap one to open it. From the same list you can add the song to another playlist or remove it from one.
- **Remove from playlist**, in the menu of any song that's on a playlist you can change, wherever you see the song. Uncheck the playlists it should leave, one or several, then confirm. While you're looking at a playlist, **Remove from this playlist** takes the song off that one right away.

### Changed
- A song you remove from a playlist that mirrors one on Tidal or Spotify stays out: the next sync no longer brings it back. Adding it again undoes that.

## v3.6.1 — 2026-12-22

### Added
- **Artwork is saved with songs ready ahead**, on every app and the web, so covers show where there's no signal. When a song is cleared to make room, its cover goes too, unless another saved song has the same one.

### Changed
- **Songs you just played stay ready.** The last 10 songs that finished or were skipped are kept, using up to a quarter of the space for streamed songs, and are the last to be cleared. Going back or playing one again starts right away. In the web player this goes for songs that were saved ahead.
- Covers you see while browsing on iPhone and Mac now keep to about 200 MB instead of growing without end.

## v3.6.0 — 2026-12-22

Music that starts quickly and keeps playing where the signal doesn't.

### Added
- **Songs ready ahead** (iPhone, Android, Mac). A song starts as soon as its first seconds arrive, and while it plays the rest of it and the next songs in your queue are saved in the background. Skipping one or several songs starts the next right away, and a dead zone no longer stops the music. In Settings you choose how many songs, separately for Wi-Fi (10 unless you change it) and mobile data (5), and how much space they may use (2 GB). The oldest songs make room by themselves.
- The web player keeps the next songs in your queue ready too: 3 unless you change it in Settings, per device.

### Fixed
- **Dropouts on bad signal.** When a connection drops partway through a song, the apps carry on from the exact spot where it stopped, as many times as it takes, instead of giving up on the song. The web player reloads the song and carries on too.
- The Android app no longer loses the songs in your queue when you leave home or switch between Wi-Fi and mobile data. Each song now looks up the right address and quality when it's needed, not when it was queued.
- With no signal at all, the player moves on to the next song that's ready instead of running through the queue with "Skipping" messages.

### Changed
- Songs fetched ahead wait their turn behind music that's playing, so Navidrome never converts more than a few at a time.
- **Android Auto shows playlists as a plain list**, names and song counts without covers, instead of a grid of pictures. Android Auto's A–Z button still jumps to a letter.

## v3.5.1 — 2026-12-17

Previews now play straight through.

### Fixed
- **Previews keep playing.** Tap a song you don't have yet on a Tidal album, in search results or on Discover, and the songs after it play on by themselves, with no gap between them. Back restarts the song, or goes to the one before in the first few seconds. This works on the web, iPhone, Mac and Android. The iPhone, Mac and Android apps used to stop after the one song.
- Songs that Tidal won't stream are skipped instead of stopping the list, and the search top result plays on into the other songs found.
- The Android app's Tidal album page has a **Play** button, like the web and iPhone.

## v3.5.0 — 2026-12-16

A safer, fuller Fix library built around albums that show up twice, Discover with far more variety, Fans also like on artist pages, A–Z bars in the phone apps, and one-tap diagnostics from every app.

### Added
- **Merge with another album, from the album page.** Admins get **Fix this album** on every album: pick the other copy from that artist's albums, see exactly what will change, and merge. The Duplicates list now says in plain words why Navidrome split each album (a different MusicBrainz release, release date, edition or album artist), which is why two albums with the same name and cover showed up separately.
- **Fix one or fix all.** Every duplicate group can be fixed on its own, or tick several and **Fix all**; a batch undoes in one go with **Undo all**.
- **Tag from MusicBrainz.** Match an album to a MusicBrainz release (date, country, format and track count shown) and Tidepool writes the album details, ids, label, catalogue number and dates the way MusicBrainz Picard does. Your song titles stay unless you ask for MusicBrainz's.
- **Pick genres for an album or artist.** Suggestions come from MusicBrainz and Last.fm with vote counts and sources; you choose, preview and apply. Nothing is guessed from the sound.
- **Folders per library.** Give each library its own container path (like `/adam-music` for `/mnt/user/Media/Music`); Tidepool finds which Navidrome library lives where, or you type it on the Setup tab and **Check** it first.
- **Fans also like** at the bottom of artist pages on the web and in the phone apps, from Tidal's similar artists.
- **A–Z bar** in the iPhone and Android apps on Songs, Albums (sorted by title or artist), Artists and Favorites. Songs now list A to Z, and Favorites can be sorted by title or artist.
- **Send diagnostics** in Settings on the web, iPhone, Android and Mac: recent errors, crash reports and device details (no passwords) go to your server. **Admin → Diagnostics** downloads everything as one file, shows problems and crashes, marks moments in the log and has a Debug mode. [More](docs/diagnostics.md)

### Changed
- **Nothing in Fix library happens on its own.** Automatic merging after downloads and automatic genre rules are off unless you turn them on.
- **Undo has no time limit, and undos can be redone.** Removed files stay in the library's hidden trash until you empty it (or set it to empty itself after so many days). History shows every file and tag a change touched.
- **Merges put the songs in one folder named just the album**, like `Daft Punk/Random Access Memories`, without tidarr's `[5RA0e1]` codes. Shown in the preview; turn it off to only fix tags.
- **Discover has far more variety.** Picks spread across many of your artists instead of a handful, reach further out from them, add artist radio, and skip songs you were shown in the last two weeks.
- **Autoplay and mixes keep working on Navidrome 0.65**, which no longer asks Last.fm for similar songs by default: Tidepool fills in from Tidal.
- **The server restarts itself after a crash** (a few times, with a pause between), and notes it for diagnostics.

### Fixed
- **Merges now stick.** A merge only set some of the tags Navidrome groups albums by, so a merged album could split again after a rescan. It now sets the MusicBrainz release, original and release dates, edition and totals on every song, and no longer overwrote the full date with just the year.
- **Safer writes.** Each file is written to a copy and read back (tags and audio) before it replaces the original; covers left in emptied folders go to the trash instead of being deleted.
- **Android tabs.** Tapping a tab always goes back to that section's first page, even from deep inside it, and the tab stays highlighted on its sub-pages.

## v3.4.0 — 2026-12-16

Casting with nothing to set up, on every app: phones and Macs find speakers themselves, Tidepool decides whether the server or your phone plays to them, and Android gets AirPlay.

### Added
- **The apps find speakers themselves.** Opening Play on in the iPhone, Android or Mac app searches the Wi-Fi for DLNA / UPnP speakers, receivers and TVs (the way Tempus does), so a Denon shows up with nothing typed in, even when Tidepool runs on Docker's bridge network where the server can't see it. Every speaker the apps find at home is added for the whole household, web included.
- **Play to speakers away from home.** When Tidepool's server can't reach a speaker (a friend's house, a hotel), your phone or Mac plays to it directly; it shows "from this phone" in the list. At home the server keeps playing to speakers as before, so the music goes on with your phone locked. There's no home Wi-Fi to mark: Tidepool simply checks whether the server can reach the speaker.
- **AirPlay on Android.** AirPlay receivers appear under Play on. Tidepool sends the sound over AirPlay 1 with the open-source sender from Lampan (MIT). Works with most AV receivers, TVs, Sonos and IKEA speakers; HomePods and other AirPlay 2-only speakers can't be reached from Android apps.

### Changed
- **No speaker address to set.** Tidepool learns its home address from the apps and gives speakers that, so **Address speakers use to reach Tidepool** in Admin is only an override now. Adding speakers by IP in Admin still works but shouldn't be needed.
- **Friendlier song descriptions for receivers.** Formats are named the way each speaker names them (`audio/x-flac` and so on), and `.m4a` files no longer carry an AAC profile that made Denons refuse ALAC.

### Fixed
- **Casting to a receiver from Android.** Speakers fetch songs straight from Tidepool, and Tidepool used to give them the address the phone had used. An Android phone often reaches Tidepool through the public address (Android counts most VPNs as mobile data, so it skipped the home address), and a receiver like a Denon can't open that, so nothing played, while an iPhone on the home address worked. Speakers now get Tidepool's home address from Admin whenever the phone's own address isn't on the speaker's network, and the Android app tries the home address on any Wi-Fi, VPN or not, like the iPhone does.
- **No more giving up while a receiver wakes.** Switching a receiver on from standby can take half a minute. Tidepool now answers the apps after a few seconds and keeps starting the receiver, and the apps follow along, instead of timing out and moving the music back to the phone while the receiver started anyway. If it really doesn't start, Android now says so.

## v3.3.0 — 2026-12-15

The Mac app works like a proper music library app, in the spirit of iTunes and Swinsian: song tables with the columns you choose, a column browser, Get Info and tag editing for one song or many, find and replace, a duplicate finder, playlist export, a mini player, menu bar controls and shortcuts that work in any app. Also: downloads no longer overwhelm Navidrome, artists get their pictures from Tidal, speakers find themselves and receivers switch off when casting stops.

### Added
- **Artist pictures from Tidal.** Artists with no picture in Navidrome get their photo from Tidal (through tidarr), every night and a few minutes after each download, so they stop showing as blank in Navidrome, Tidepool and every other app. The picture is uploaded to Navidrome the way its own Upload button does it, so nothing is added to your music folders and no scan is needed. Pictures someone uploaded by hand are never replaced. Needs Navidrome 0.61 or newer and the Navidrome service account. Turn it off in Admin, Settings, Library; see how it went (or run it now) under Admin, Status, Artist pictures.
- **Receivers switch off when casting stops.** Denon and Marantz (HTTP or telnet network control), Yamaha MusicCast and Onkyo / Pioneer / Integra receivers go to standby when you stop casting to them, and are switched on before the first song (a faster wake-up). By default Tidepool only switches a receiver off if it was the one that switched it on, and never if someone has changed its input to something else, like the TV. Each receiver has a **When casting stops** setting (switch off if Tidepool switched it on, always, or never) and **Switch on** / **Standby** buttons in Admin → Speakers to check it works.
- **Play on for the Mac app**, for speakers and receivers, next to the AirPlay button.

### Fixed
- **Downloads go a few at a time.** The iPhone, Mac and Android apps used to ask for a whole album or playlist at once. When the songs needed converting (FLAC to MP3 320, say), Navidrome started an ffmpeg for every one of them and could crash. Now the apps convert two songs at a time (four at a time when no converting is needed) and work through the rest in order.
- **Failed downloads try again by themselves.** A busy server or a dropped connection gets three more tries (after 10 s, 30 s and 90 s) before a song shows as failed, and the error now says what the server said.
- **The server keeps Navidrome safe for every device.** Tidepool lets at most four conversions run at once for everyone together, and downloads can use only two of those, so music that's playing always goes first. Anything that waits too long is told to try again shortly, which the apps do.
- **The now playing bar is back on iPhone.** Since the apps went back to the classic iOS look, iPhone stopped showing the bar above the tabs (iPad was fine). It now sits above the tabs again on every page.

### Changed
- **Speakers and receivers find themselves.** Tidepool now looks for UPnP / DLNA speakers, receivers and TVs on your home network every ten minutes and whenever someone opens Play on, and adds them for everyone. It searches your home network address by address, so this works even when the container uses Docker's default bridge network. A receiver that gets a new address from the router is found again by itself. In Admin → Speakers, removing a speaker hides it (and **Show again** brings it back); adding one by its IP address is still there for anything that doesn't answer.
- **One list of places to play.** Play on (web, iPhone, Android and now Mac) shows your speakers, receivers, TVs and Chromecasts together under **Speakers and TVs**, with an icon for each kind and **Look again**.
- **Clear Stop on Now Playing.** While casting, Now Playing on the web, iPhone and Android (and the Mac's Play on panel) shows where the music is playing, the speaker's volume, and a big **Stop** button. Stopping keeps the queue here, paused.
- **The volume buttons control the speaker.** While casting, the iPhone's volume buttons, Control Center and the lock screen change the speaker's volume (and the phone's own volume comes back afterwards). On Android the volume buttons do the same in the app and with the screen off, with a small volume pill in the app. On the Mac, the player bar's slider, ⌘↑ / ⌘↓ and the keyboard's volume keys (after allowing Accessibility once) change the speaker's volume. On the web the volume slider already did.
- **Builds run only for releases.** Pull requests and everyday pushes no longer start the iPhone, Android, Mac or server builds; a release still builds everything, attaches the apps to the GitHub release, publishes the image and uploads to TestFlight. The `latest` image now changes only when there's a release. Any build can still be started by hand from GitHub Actions.

### Fixed (Mac)
- **The sidebar works.** Clicking Home, Albums, Songs, a playlist or anything else in the Mac app's sidebar did nothing; now it opens that page.
- **New Playlist moved to the bottom of the sidebar**, like Music and iTunes, instead of a cramped + at the far right of the Playlists heading. It's also File → New Playlist (⌘N) and a + on the Playlists page. The Playlists section folds away, and smart playlists show a gear.

### Added (Mac)
- **Song lists with columns you choose, like iTunes.** Every list of songs on the Mac (Songs, Favorites, albums, playlists, search results and an artist's top songs) is a table whose columns you can show or hide (right-click the column headings, or the Columns button in the toolbar), drag into a different order and resize. Click a heading to sort by it; click # to go back to album or playlist order. New columns: Album Artist, Composer, Genre, Year, Track and Disc Number, Plays, Last Played, Date Added, Rating (click the stars to rate), Quality, Kind, Bit Rate, Sample Rate, Size, BPM and Comment. Each kind of list remembers its own columns and sort.
- Double-clicking a song in a sorted list plays the list in the order you see it.

### Added (Mac and server)
- **Get Info and tag editing on the Mac.** Select one song or many and press ⌘I (or right-click → Get Info) to see and change Title, Artist, Album, Album Artist, Composer, Genre, Year, Track and Disc (with totals), BPM, Comment and Label. With several songs, fields that differ show Mixed, and only the fields you change (ticked) are written, so the rest keep their own values. A File tab shows the format, quality, size, plays, dates and where the file lives.
- **Find and Replace in tags** (⌥⌘F): fix a typo in one tag across any number of songs, with match case and regular expressions ($1 puts back a group), and a live list of every change before you replace.
- Every tag edit is shown first (old → new for each song), logged in Fix library, and can be undone for 30 days, from Edit → Undo on the Mac too. Tidepool writes the files and has Navidrome re-read them, so the new tags show up everywhere. Editing needs a Tidepool admin and the music folders set up for Fix library; everyone else gets Get Info read-only.
- Server: `POST /api/libtools/tags/read`, `/api/libtools/tags/preview` and `/api/libtools/tags` (admins), and library tools now read and write Composer, Comment and BPM.

### Added (Mac browsing)
- **Column browser on Songs**, like iTunes and Swinsian: Genres, Artists and Albums lists above your songs. Pick one or several (⌘-click) in each and the songs below narrow to match. Drag the divider to make it taller, or hide it with ⌘B or the toolbar button. Songs now loads your whole library in the background instead of 500 at a time.
- **Track inspector.** The right-hand panel switches between Up Next and Info: the selected song's (or the playing song's) artwork, album artist, composer, genre, year, plays, dates added and last played, quality, size, BPM, comment and ReplayGain, with a Get Info button to edit. Select several songs for their total time and size. ⌥⌘I or the ⓘ toolbar button.
- Long song lists stay quick to click around in: their sorted order is worked out once, not on every click.

### Added (Mac controls)
- **Mini player.** A small floating window with the artwork, song, Previous / Play / Next, a heart and progress. It opens by itself when you minimize the main window and closes when you bring the window back (Settings → Controls), and Window → Mini Player (⌥⌘M) opens it any time. Click the artwork to bring Tidepool back.
- **Tidepool in the menu bar**: the same controls from the menu bar, plus Open Tidepool and Mini Player. Turn it off in Settings → Controls.
- **Keyboard shortcuts that work in any app**: Play / Pause (⌃⌥⌘P), Next (⌃⌥⌘→), Previous (⌃⌥⌘←), Favorite the song playing (⌃⌥⌘L) and the mini player (⌃⌥⌘M), plus Volume Up / Down and Show Tidepool to set yourself. Change or clear any of them in Settings → Controls; a warning shows if another app already uses one.

### Added (Mac library tools)
- **Duplicate song finder** (Tools → Duplicates in the sidebar, admins): songs that are in a library more than once, with the same title, artist and length (within 1, 3 or 10 seconds; or only on albums of the same name). The best copy (lossless and higher resolution first) is marked Keep; pick another if you like, then remove the extra copies one song at a time or all at once. Removed files go to the library's trash and can be put back for 30 days, and stars, ratings and playlist spots move to the copy that stays. Copies in different libraries are never touched.
- **Export a playlist** (right-click it, or the … on its page): as an M3U playlist file, or as a folder with a copy of every song (numbered in playlist order, original files) plus the playlist, ready for a USB stick in the car or another player.
- Server: `GET /api/libtools/song-duplicates` and `POST /api/libtools/song-duplicates/remove` (admins).

### Notes
- The Mac app builds and its tests pass in CI, and its screens were checked against the simulated Navidrome; it hasn't been tried on a real Mac or a real library yet. Tag editing, Find and Replace and the duplicate finder change music files, so try them on a few songs first (everything can be undone for 30 days in Fix library).

## v3.2.0 — 2026-12-15

The iPhone and Android apps now look and work like Tidepool in a phone's browser, with the web's Discover page, and picking several songs is a press and hold everywhere.

### Changed
- **Phone apps laid out like the web.** The Tidepool bar with your account button on every tab; Home with a greeting, Jump back in and the web's shelves (Recently added, Recently played, Your playlists, On repeat, Favorite albums, Today's finds, Rediscover) and Find something new; Library as a list of places (now with Songs) and Recently added; album, artist and playlist pages with the web's Play, Shuffle and Mix buttons and Favorite, Play next, Add to queue, Add to playlist and Download underneath.
- **Discover on the phones is the web's Discover page.** Your greeting and today's finds with Dive in (the swipe deck) and a play button, On its way, New from your artists, "Because you like…" rows with More like this, Moods and genres, and editors' picks. Tidal artists, playlists and mixes open in the app.
- **Search like the web's.** One box for your library and Tidal, a Top result, **Paste link** for Spotify, Apple Music, YouTube and Tidal links, recent searches, and moods and genres to browse.
- **Press and hold to pick several songs**, on the web (finger or mouse), iPhone and Android. Tap more songs to add them, and the ✕ on the bar or unpicking the last song stops. The Select buttons are gone. The Mac app keeps the usual click, Shift-click and Command-click.

### Added
- **Songs** in the phones' Library: every song, with Shuffle all.
- Picking several songs also works in Favorites, search results and an artist's top songs on the phones.

### Notes
- Built in CI and checked on the iPhone simulator and Android emulator against the simulated Navidrome; not yet tried on a real phone.

## v3.1.0 — 2026-12-14

The phone apps catch up with the web: the same themes, the swipe deck, playlist tools and a much better Android Auto. Playlists also never hold the same song twice anymore, on any device.

### Added
- **Themes on the phones.** Samurai, Midnight, Steel and Tidepool classic (or Match phone) on iPhone and Android, picked from rendered previews in Settings. Your choice is shared with the web, so changing it anywhere changes it everywhere.
- **Discover swipe deck on the phones.** Discover opens on the deck: each song plays as its card comes up, from the catchy part if **Start at the catchy part** is on (now in the apps' Settings too). Swipe right to love, left to skip, up to get it. Search and Fresh finds are one tap away.
- **In my library / Full album.** Flip between your copy of an album and the whole album on Tidal, with the songs you're missing ready to get, on the web, iPhone, Android and Mac. Albums you only have part of say how many songs you're missing.
- **See where a song already is.** Add to playlist shows which playlists already have the song (or how many of the selected songs), so you can see what's where before adding.
- **Check for duplicates** in any playlist you own: one tap removes the extra copies.
- **Car playlist.** Add to playlist in Android Auto drops the song into a car playlist ("From the car", or one you pick in Settings). Later, add it from there to a real playlist and it leaves the car playlist by itself.
- **Android Auto, rebuilt.** Home, Library, Playlists and Discover tabs; a Shuffle item at the top of every artist, album, playlist, genre and favorites list; Favorite, Shuffle, Repeat and Add to car playlist right on the Now Playing screen; and search.
- **Android home-screen widget** with the album art, play/pause and skip.
- **Playlist editing on the phones.** Rename, drag songs into a new order, take songs out, and delete a playlist. Smart playlists play on the phones (their rules are edited on the web).
- **Genres** in the phones' Library: shuffle a genre or pick an album from it.
- **Star ratings** from any song's menu on the phones.
- **Home sections.** Drag Home's rails into your own order and hide the ones you don't use (Settings → Home sections).
- **Swipe a song** on Android: right to play next, left to add to the queue.
- **Add to Playlist on Mac** opens a picker that shows where the songs already are.

### Changed
- Adding to a playlist never adds a song that's already there, whichever app or device does it (the server drops repeats). Adding several songs at once is a single request.

### Fixed
- **Album art on Android's lock screen, notification, home-screen widget and Android Auto.** The art needed Tidepool's sign-in, which Android and the car can't send; the app now hands it over itself.

### Notes
- Built and checked in CI, and the server and web against the simulated Navidrome. The apps, Android Auto and the widget haven't been tried on a real phone or car yet.

## v3.0.0 — 2026-12-14

Fix the library itself (albums that show up twice, messy genres, half-finished albums), move music between your devices, ask Siri or Google for anything in your library, and share playlists with the family.

### Added
- **Fix library** (Admin → Fix library). Merge albums that show up twice because tidarr saved a song before the whole album: preview every file first, keep the better copy of any song you had twice, and the album details (title, artist, year, genre, cover) are made the same on every song. Stars, ratings and playlist spots move with the songs. Turn on **Merge split albums after downloads** and it happens on its own. [More](docs/library-tools.md)
- **Genre clean-up.** Suggested merges for spellings of the same genre, rename or combine any genres, give albums without a genre one or two, and apply your fixes to new downloads automatically.
- **Complete and upgrade.** Get the rest of albums you only have part of, and replace lossy (MP3, AAC) albums with lossless from Tidal.
- **Lyrics from LRCLIB.** Missing lyrics, synced where available, are saved next to the songs nightly and after each download, so every Navidrome app shows them.
- **Undo for 30 days.** Every change to your files is in History; Undo puts files and tags back exactly as they were. Removed copies wait in a hidden trash folder.
- **Tidepool Connect.** See what your other devices are playing, control them, and move the music (queue and position) to another device or pull it to this one, from Play on.
- **Mixes and Autoplay.** Song, album and artist mixes. When the queue ends, Autoplay keeps going with similar songs (marked ∞ in Up next; Settings → Autoplay).
- **Family.** Family playlists everyone can add to, showing who added each song; **Blend**, a mix of your favorites and someone else's; and an opt-in "playing now" (Settings → Share my listening with the family).
- **Internet radio.** Find stations by name or genre (radio-browser.info), save them, and play them in the web and the apps with the current song shown.
- **Equalizer** in the iPhone, Mac and Android apps: a 10-band curve or a correction profile for your headphones from AutoEq.
- **Siri, Shortcuts and widgets** on iPhone: "Play Road Trip in Tidepool", "Shuffle my favorites in Tidepool", "Ask Tidepool to get music", Shortcuts actions to play anything or get music, and Now playing and Quick play widgets. [More](docs/voice-and-shortcuts.md)
- **Google Assistant** on Android: "Hey Google, play Harvest Moon / music by Neil Young / the album Harvest / my Road Trip playlist on Tidepool", or "shuffle …" any of them. Long-press the icon for Shuffle Favorites, Shuffle all and Radio.
- **Home and away addresses.** Set a home address in Admin → Settings and the apps use it on your Wi-Fi and the public address everywhere else.
- **Offline that keeps up.** Downloaded playlists add new songs and drop removed ones by themselves, the iPhone app saves the next few songs ahead on Wi-Fi, and hearts made offline are sent when you're back.
- **Select several songs** on albums and playlists to queue, add to a playlist, or download.
- **Resume long tracks.** Songs of 10 minutes or more (DJ sets, audiobooks) pick up where you stopped, on any device.
- **Quality details.** Tap the quality badge for format, bit depth, sample rate, bitrate and what you're actually streaming.
- **Backups.** Nightly backups of Tidepool's settings and data, a passphrase-locked download, and restore that restarts Tidepool on its own (Admin → Backups, home network only).
- **Smarter auto-grab.** Choose which releases a followed artist downloads automatically (albums, EPs, singles, live, compilations), optionally fill in the back catalog, cap automatic downloads per month, and follow artists you favorite (Settings).

### Changed
- Artists on a song are each tappable, and artist pages are grouped into albums, EPs, singles, live, compilations, soundtracks and appears on.
- Lyrics highlight word by word where Navidrome has word timing.
- Swipe the cover in the player to skip, save Up next as a playlist, and get asked before a tap replaces a queue you built (Settings → Ask before replacing my queue).

### Notes
- **Fix library needs your music folder.** Add the template's **Music folders** path (container `/media`, for example `/mnt/user/Media`) and make sure Admin → Settings → Navidrome service account is a Navidrome admin.
- Siri's "Play … in Tidepool" for any song or album needs a signed build (Apple Developer account); the App Shortcuts phrases work in the sideloaded build too. Widgets need the app group `group.com.au12.tidepool` on a signed build.
- Tested against the simulated Navidrome and tidarr, not yet a real library. Try a merge on one album first; Undo is there if it isn't right. The apps were built in CI, not yet tried on phones.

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
