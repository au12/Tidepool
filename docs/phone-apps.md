# Phone apps: layout, Discover, playlists and the car

What the iPhone and Android apps do beyond playing music. Installing them is in the [README](../README.md#phone-apps).

## Layout

Since 3.2 the apps are laid out like Tidepool on a phone's web browser, so moving between them feels the same:

- Every tab has the Tidepool bar at the top. The round button with your initial opens your account: Settings, Downloads, On its way, Family, Radio and Sign out.
- **Home** greets you, shows **Jump back in** (the last album you played, with Play and Shuffle my library), then your shelves: Recently added, Recently played, Your playlists, On repeat, Favorite albums, Today's finds and Rediscover. **Find something new** at the bottom opens the swipe deck.
- **Search** has one box for your library and all of Tidal. **Paste link** takes a Spotify, Apple Music, YouTube or Tidal link from the clipboard and opens what it points to. While the box is empty you see your recent searches and moods and genres to browse.
- **Library** lists Playlists, Albums, Artists, Songs, Genres, Favorites, Family, Radio and Downloads, then what was added lately.
- Album, artist and playlist pages have the web's big Play, Shuffle and Mix buttons, with Favorite, Play next, Add to queue, Add to playlist and Download underneath.

## Picking several songs

Press and hold a song to start picking. Tap more songs to add them (tap again to take one out), and use the bar at the bottom to play them, queue them, add them to a playlist or a family playlist, favorite or download them. The ✕ on the bar, or unpicking the last song, stops. This works the same on the web (press and hold with a finger or the mouse) and in both phone apps; the Mac app uses the usual click, Shift-click and Command-click.

## Themes

Settings → Appearance shows the four themes as small previews: Samurai (cobalt), Midnight (true black), Steel (light) and Tidepool classic, plus **Match phone**, which uses Samurai when the phone is in dark mode and Steel in light mode.

The choice is saved on the server with your account, so it is the same on the web, the iPhone and Android. Change it on one and the others follow the next time they open.

## Discover

Discover is the same page as on the web:

- At the top, your greeting, how many songs washed up for you today, and the first find with **Dive in** (opens the swipe deck) and a play button (from the catchy part if **Start at the catchy part** is on).
- **Today's finds** to scroll through, **On its way** for what's downloading, **New from your artists**, "Because you like…" rows (**More like this** opens the deck on that artist), **Moods and genres**, and Tidal's editors' picks.
- Tap any Tidal artist, album, playlist or mix to open it, and Get what you want.

The swipe deck:

- Each song plays as its card comes up. Turn that off with **Settings → Discover → Play each song as it comes up**; then a play button starts each card.
- With **Start at the catchy part** on, songs start about a third of the way in (between 20 seconds and a minute) instead of at the intro. With it off, they start at the beginning.
- Swipe right (or tap the heart) to love a song, left (or ✕) to skip, up to get it. Loved songs teach For you what you like; with **Get songs I love** on, a loved song is downloaded straight away.
- Tap the title to swipe through something else: For you, New releases, or "More like" one of your saved songs.

## Albums: In my library / Full album

When an album is in your library and also on Tidal, its page has a switch at the top. **In my library** shows the songs you have; **Full album** shows the whole album on Tidal, with the songs you're missing ready to get (Get the rest). If you only have part of an album, the library side says how many songs you're missing. The same switch is on the web and the Mac app.

## Playlists

- **Add to playlist** lists your playlists with the ones that already have the song checked and greyed out ("Already in Road Trip and Gym"). For several songs it says how many are already in each playlist and adds only the rest.
- A playlist never holds the same song twice. The server drops a repeat from any add, from any app (including other Navidrome apps that go through Tidepool).
- **Check for duplicates** (in the playlist's menu, or the note on the page when there are any) removes extra copies of songs that got in before.
- **Edit playlist** renames it, reorders songs by dragging the handles, and takes songs out. **Delete playlist** removes the playlist; the songs stay in your library.
- Smart playlists play like any other; their rules are edited in Tidepool on the web.

## The car playlist

In Android Auto, **Add to playlist** on the Now Playing screen is one tap, so it adds the song to your car playlist. The first time, Tidepool makes a playlist called "From the car"; you can pick another one in Settings → Car playlist (on the web, iPhone or Android).

Later, at home, open the car playlist and add its songs to the playlists they belong in. Each song you add somewhere else leaves the car playlist by itself, so it works as an inbox.

## Android Auto

- Tabs: **Home** (Shuffle all, Shuffle favorites, recently played, recently added and most played albums), **Library** (artists, albums, favorite songs, genres, downloads), **Playlists** and **Discover** (Fresh finds, Favorites mix, New music mix, your radio stations).
- Every artist, album, playlist, genre and favorites list starts with **Shuffle**.
- Now Playing has **Favorite** (the heart), **Shuffle**, **Repeat** and **Add to car playlist** next to the usual controls.
- Search works by voice or keyboard.
- Album art shows in the car, on the lock screen, in the notification and in the widget.

## Android home-screen widget

Long-press the home screen → Widgets → Tidepool. It shows the album art, the song and the artist, with previous, play/pause and next. Tap the art or the title to open the app.

## Other touches

- **Genres** in Library: shuffle a genre or pick one of its albums.
- **Star ratings** from any song's menu (Rate).
- **Home sections** (Settings): drag Home's rails into your order and switch off the ones you don't use.
- On Android, swipe a song right to play it next or left to add it to the queue.

## Not tried yet

These were built and checked in CI (and on the iPhone simulator and Android emulator for the 3.2 layout) but not yet on a real iPhone, Android phone or car: the themes on the phones, the deck, Android Auto, the widget and the art fix.
