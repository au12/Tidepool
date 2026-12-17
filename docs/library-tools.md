# Fix library

**Admin → Fix library** (`/admin/library`) tidies the music files themselves: albums that show up twice, messy genres, albums you only have part of, and missing lyrics. It's built to be careful with your files:

- **Nothing happens on its own.** Tidepool only lists what it found. You look at each one and fix it, or tick the ones you want and fix them together.
- **Every change is a dry run first.** The preview shows every file that would move and every tag that would change, before and after.
- **Every change can be undone, however old**, and an undo can be redone. Files a change removes wait in a hidden trash folder until you empty it.
- **Files are written safely.** Tidepool writes to a copy next to the song, reads the copy back to check the new tags and the audio are right, and only then swaps it in. If anything doesn't match, the original stays as it was.

## Setup: show Tidepool your music folders

Fix library edits the files Navidrome reads, so the Tidepool container needs to see the same folders. You can add one folder per library, with any name you like inside the container.

### On Unraid

Docker → Tidepool → **Edit**. For each library:

1. Click **Add another Path, Port, Variable, Label or Device**.
2. **Config Type:** Path.
3. **Name:** something you'll recognise, like `Adam's music`.
4. **Container Path:** the name Tidepool will see, like `/adam-music`.
5. **Host Path:** the share, like `/mnt/user/Media/Music`.
6. **Access Mode:** Read/Write.
7. Click **Add**, then **Apply**.

For example, with two libraries:

| Name | Container Path | Host Path |
|---|---|---|
| Adam's music | `/adam-music` | `/mnt/user/Media/Music` |
| Allison's music | `/allison-music` | `/mnt/user/Media/Music-Allison` |

If you'd rather, the template's **Music folders** path (container `/media`) still works: point it at the share that holds all of them (like `/mnt/user/Media`).

### With Docker Compose

```yaml
    volumes:
      - ./tidepool:/config
      - /mnt/user/Media/Music:/adam-music
      - /mnt/user/Media/Music-Allison:/allison-music
```

The container stays read-only everywhere else; only these folders can be written.

### In Tidepool

Open **Fix library**. Tidepool looks in every folder you added (and anything under `/media` and `/mnt`) for the songs each Navidrome library holds, and links each library to the folder that has them. The **Setup** tab shows the result. If a library isn't linked, type its folder (it suggests what it can see), press **Check** to see how many of the library's songs it finds there, then **Use this folder**. **Unlink** forgets a folder.

Using the same container path Navidrome uses (for example `/music`) is fine too, and gets picked up straight away.

The Navidrome service account (Admin → Settings) must be a Navidrome admin so Tidepool can start scans. Folders can only be changed from your home network.

## Albums listed twice

Navidrome decides which songs make one album from their tags. Two copies with the same name and cover can still show as two albums when:

- they carry **different MusicBrainz releases** (say the 2013 CD and the 2023 anniversary edition), or one has a MusicBrainz release and the other none,
- their **album artist** differs, or one has none,
- their **release date** or **edition** (album version) differs.

**Duplicates** lists every group, says in plain words why each was split, and shows each copy's folder, song count and tags.

### Fix one

Open a group (or, from any album page, **Fix this album → Merge with another album** and pick the other album from that artist's list).

1. Tick the copies to merge. Names that only differ by an edition note ("Deluxe", "Drumless Edition") are unticked, so separate editions stay separate unless you say otherwise.
2. Pick whose tags to keep (by default the most complete copy).
3. Leave **Put the files in one folder** on to move every song into one folder named just the album, like `Daft Punk/Random Access Memories`, without tidarr's `[5RA0e1]` codes.
4. **Preview** shows every field that changes on every song, which songs are duplicates (the better copy is kept), and where each file goes.
5. **Merge.** The songs get the same album tags (title, album artist, MusicBrainz release, dates, edition, disc and track totals), Navidrome rescans, and stars, ratings and playlist spots move with the songs. A toast offers **Undo** straight away.

Albums in different people's libraries are never merged.

### Fix several

Tick groups in the list and press **Fix all…**. You see the list once more, then they're merged one after another as a single batch that **Undo all** puts back in one go.

## Tag an album from MusicBrainz

From an album page, **Fix this album → Match with MusicBrainz** searches MusicBrainz for the album, shows the releases it found (date, country, format, track count) and which one the files say they are now. Pick one and the preview shows what changes: album title, album artist, MusicBrainz ids, label, catalogue number, dates written the way MusicBrainz Picard writes them, track and disc numbers. Song titles only change if you turn on **Also use MusicBrainz song titles**. Songs it can't match to the release are listed and left alone.

Tagging every copy of an album from the same release is the most reliable way to make Navidrome see one album.

## Genres

You choose every genre; nothing is guessed from the sound.

- **From an album or artist page:** **Fix this album → Genres**, or the genre button on an artist page. Tidepool suggests genres from MusicBrainz (album and artist) and Last.fm (if you added a Last.fm key), with how many people voted for each and where it came from. Tap to add, type your own, preview, apply. On an artist you choose which of their albums get it.
- **Genres tab:** every genre with its song count. **Suggested clean-ups** groups spellings of the same genre ("Hip-Hop", "Hip Hop", "hiphop"). Rename or merge any genres; type two genres with a comma to give songs both. Every change shows a preview first. **Albums without a genre** lists them so you can set one or two.
- **Remember for new music** (off by default) uses the fixes you made on what's downloaded later.

## Complete and upgrade

- **Albums you only have part of**: pick any and Tidepool asks tidarr for the full album.
- **Albums to upgrade to lossless**: albums with lossy files (MP3, AAC, Opus) that Tidal has; the lossless download replaces them.
- **Missing lyrics** are filled in from LRCLIB (synced where available) as `.lrc` files next to the songs, nightly and right after each download.

## Automatic fixes

All off unless you turn them on in **Setup → Automatic fixes**: merging split albums after downloads, and applying your genre rules to new music. Automatic changes appear in History like any other and undo the same way.

## History, undo and redo

**History** lists every change to your files, newest first. **Details** shows each file it touched and each tag before and after. **Undo** puts the files and tags back exactly as they were and rescans; **Redo** does the change again. A batch (Fix all) has **Undo all**. A change that fails halfway is rolled back on its own ("Didn't finish, rolled back"). If a tag was changed by something else since, the undo leaves it alone and says so.

## Trash

Songs a merge replaces, and covers left in emptied folders, go to a hidden `.tidepool-trash` folder in that library (Navidrome ignores it). **Setup → Trash** shows how much space it takes. By default it's kept forever so every change can be undone; you can set it to empty itself after a number of days, or empty it now (type EMPTY to confirm). Once the trash of a change is emptied, the songs it removed can't come back.

## Navidrome's own album grouping

Navidrome 0.65 can also be told, per library, to group albums by name and album artist only and ignore MusicBrainz ids ([persistent IDs](https://www.navidrome.org/docs/usage/configuration/persistent-ids/)). That hides splits without touching files, but changes album ids (playlists and stars survive, play counts per album may not). Fixing the tags here keeps every app and an iPod in agreement.

## Smarter auto-grab

Following an artist (or favoriting them, with **Follow artists I favorite** on) can download their new releases automatically. On the artist page choose **Which releases** (albums, EPs, singles, live, compilations) and **Keep the whole catalog** to fill in older albums a couple a day. **Admin → Settings → Most automatic downloads a month** caps it; after that you get a notification instead.
