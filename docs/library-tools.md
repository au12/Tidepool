# Fix library

**Admin → Fix library** (`/admin/library`) tidies the music files themselves: albums that show up twice, messy genres, albums you only have part of, and missing lyrics. Every change is previewed first and can be undone for 30 days.

## Setup

Library tools edit the files Navidrome reads, so Tidepool needs the same folders.

1. Add your music share to the Tidepool container at `/media`. On Unraid: Docker → Tidepool → Edit → the **Music folders** path (new installs have it; on older installs click **Add another Path**, container path `/media`, host path `/mnt/user/Media`). In Compose, add `- /path/to/music:/media`.
2. Open **Fix library**. Tidepool matches each Navidrome library to a folder under `/media` by looking for the same songs. If it can't tell, pick the folder on the **Setup** tab.

The Navidrome service account (Admin → Settings) must be a Navidrome admin so Tidepool can start scans. Folders can only be changed from your home network.

## Albums listed twice

tidarr saves a single song into its own album folder. When the whole album arrives later, Navidrome shows two albums with the same name. **Duplicates** lists every such pair (and songs listed twice).

- Pick the copy to keep. The preview shows every file that moves, which songs are duplicates, and the album details (title, artist, year, genre, cover) every merged song will get.
- **Merge** moves the songs into one folder, rewrites their tags so Navidrome sees one album, keeps the better copy of any song you had twice, and starts a scan. Stars, ratings and playlist spots move with the songs. Albums in different people's libraries are never merged.
- Removed copies go to a hidden trash folder (`.tidepool-trash`) for 30 days.
- Names that differ only by an edition note ("Deluxe", "Remastered") are flagged **Different editions?** so you can decide.
- Turn on **Merge split albums after downloads** (Rules) and new downloads that land next to songs you already had are merged automatically.

## Genres

**Genres** shows every genre with its song count.

- **Suggested clean-ups** groups spellings of the same genre ("Hip-Hop", "Hip Hop", "hiphop") and proposes one name.
- Rename or merge any genres. Type two genres with a comma to give songs both.
- **Albums without a genre** lists them with a suggestion where one can be guessed; set one or two genres per album.
- **Apply genre rules to new music** uses the fixes you made on everything downloaded from now on.

## Complete and upgrade

- **Albums you only have part of**: pick any and Tidepool asks tidarr for the full album (then merges it with the songs you had, if that rule is on).
- **Albums to upgrade to lossless**: albums with lossy files (MP3, AAC, Opus) that Tidal has; the lossless download replaces them.
- **Missing lyrics** are filled in from LRCLIB (synced where available) as `.lrc` files next to the songs, nightly and right after each download.

## History and undo

**History** lists every change to your files, newest first. **Undo** puts the files and tags back exactly as they were and rescans. A change that fails halfway is rolled back on its own ("Didn't finish, rolled back").

## Smarter auto-grab

Following an artist (or favoriting them, with **Follow artists I favorite** on) can download their new releases automatically. On the artist page choose **Which releases** (albums, EPs, singles, live, compilations) and **Keep the whole catalog** to fill in older albums a couple a day. **Admin → Settings → Most automatic downloads a month** caps it; after that you get a notification instead.
