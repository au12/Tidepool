/**
 * Forward-only migrations, applied in order and tracked with PRAGMA user_version.
 * Never edit a shipped migration — append a new one.
 */
export const MIGRATIONS: string[] = [
  /* 1: initial schema */ `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,                -- Navidrome user id
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    nd_salt TEXT,                       -- sealed subsonic salt
    nd_token TEXT,                      -- sealed subsonic token (md5(password+salt))
    creds_valid INTEGER NOT NULL DEFAULT 1,
    totp_secret TEXT,                   -- sealed
    totp_enabled INTEGER NOT NULL DEFAULT 0,
    totp_last_step INTEGER NOT NULL DEFAULT 0,
    recovery_codes TEXT,                -- JSON array of sha256 hashes
    prefs TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    last_login_at TEXT,
    last_seen_at TEXT
  );

  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,                -- sha256(token)
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf TEXT NOT NULL,
    method TEXT NOT NULL,               -- password | password+totp | passkey
    kind TEXT NOT NULL DEFAULT 'cookie',
    device TEXT,
    ip TEXT,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    absolute_expires_at TEXT NOT NULL,
    reauth_at TEXT
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE pending_auth (
    id TEXT PRIMARY KEY,                -- sha256(token)
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL,              -- mfa | enroll | totp-setup
    data TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE passkeys (
    id TEXT PRIMARY KEY,                -- credential id (base64url)
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key BLOB NOT NULL,
    counter INTEGER NOT NULL DEFAULT 0,
    transports TEXT,
    device_type TEXT,
    backed_up INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT
  );
  CREATE INDEX passkeys_user ON passkeys(user_id);

  CREATE TABLE webauthn_challenges (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    challenge TEXT NOT NULL,
    type TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE login_throttle (
    key TEXT PRIMARY KEY,               -- u:<username> or i:<ip>
    failures INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT,
    last_failure_at TEXT
  );

  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    user_id TEXT,
    username TEXT,
    ip TEXT,
    action TEXT NOT NULL,
    detail TEXT
  );
  CREATE INDEX audit_ts ON audit_log(ts);

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    secret INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    tidal_id TEXT NOT NULL,
    title TEXT NOT NULL,
    subtitle TEXT,
    image TEXT,
    url TEXT NOT NULL,
    status TEXT NOT NULL,
    progress_current INTEGER,
    progress_total INTEGER,
    error TEXT,
    reason TEXT,
    track_count INTEGER,
    source TEXT NOT NULL DEFAULT 'manual',
    meta TEXT,
    tidarr_id TEXT,
    decided_by TEXT,
    navidrome_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    dispatched_at TEXT,
    finished_at TEXT,
    completed_at TEXT
  );
  CREATE INDEX requests_user ON requests(user_id, created_at);
  CREATE INDEX requests_tidal ON requests(kind, tidal_id);
  CREATE INDEX requests_status ON requests(status);

  CREATE TABLE library_tracks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    artist TEXT,
    album TEXT,
    album_artist TEXT,
    album_id TEXT,
    artist_id TEXT,
    duration INTEGER,
    track_no INTEGER,
    disc_no INTEGER,
    year INTEGER,
    isrc TEXT,
    mbid TEXT,
    n_title TEXT NOT NULL,
    n_artist TEXT NOT NULL,
    n_album TEXT NOT NULL,
    n_album_artist TEXT NOT NULL,
    seen_at TEXT NOT NULL
  );
  CREATE INDEX lt_isrc ON library_tracks(isrc);
  CREATE INDEX lt_artist_title ON library_tracks(n_artist, n_title);
  CREATE INDEX lt_title ON library_tracks(n_title);
  CREATE INDEX lt_album ON library_tracks(n_album_artist, n_album);
  CREATE INDEX lt_album_id ON library_tracks(album_id);

  CREATE TABLE library_artists (
    n_name TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    navidrome_id TEXT,
    tracks INTEGER NOT NULL DEFAULT 0,
    albums INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    expires_at INTEGER
  );

  CREATE TABLE feedback (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL,
    verdict TEXT NOT NULL,              -- love | skip
    source TEXT,
    artist_ids TEXT,
    track TEXT,                         -- JSON snapshot for the Saved list
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, track_id)
  );
  CREATE INDEX feedback_user ON feedback(user_id, verdict, created_at);

  CREATE TABLE foryou (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    generated_at TEXT NOT NULL
  );

  CREATE TABLE seen_tracks (
    user_id TEXT NOT NULL,
    track_id TEXT NOT NULL,
    seen_at TEXT NOT NULL,
    PRIMARY KEY (user_id, track_id)
  );

  CREATE TABLE follows (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    artist_id TEXT NOT NULL,
    name TEXT NOT NULL,
    picture TEXT,
    auto_grab INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    last_checked_at TEXT,
    known_albums TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (user_id, artist_id)
  );

  CREATE TABLE artist_map (
    n_name TEXT PRIMARY KEY,
    tidal_id TEXT,
    name TEXT,
    picture TEXT,
    checked_at TEXT NOT NULL
  );

  CREATE TABLE releases (
    album_id TEXT PRIMARY KEY,
    artist_id TEXT NOT NULL,
    release_date TEXT,
    data TEXT NOT NULL,
    first_seen_at TEXT NOT NULL
  );
  CREATE INDEX releases_artist ON releases(artist_id);

  CREATE TABLE mirrors (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                 -- tidal | import
    source_id TEXT NOT NULL,            -- tidal playlist uuid or import id
    title TEXT NOT NULL,
    image TEXT,
    navidrome_playlist_id TEXT,
    track_ids TEXT NOT NULL DEFAULT '[]',
    available_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'waiting',
    error TEXT,
    created_at TEXT NOT NULL,
    last_synced_at TEXT,
    UNIQUE (user_id, kind, source_id)
  );

  CREATE TABLE imports (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    image TEXT,
    status TEXT NOT NULL,
    error TEXT,
    items TEXT NOT NULL DEFAULT '[]',
    mirror_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE discogs_accounts (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    username TEXT NOT NULL,
    token TEXT,                         -- sealed personal access token
    status TEXT NOT NULL DEFAULT 'new',
    error TEXT,
    last_sync_at TEXT
  );

  CREATE TABLE collection_items (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    release_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    year INTEGER,
    format TEXT,
    cover TEXT,
    barcode TEXT,
    track_count INTEGER,
    match_album TEXT,                   -- JSON Album
    match_confidence REAL NOT NULL DEFAULT 0,
    match_status TEXT NOT NULL DEFAULT 'pending', -- pending|matched|review|none|manual
    details_fetched INTEGER NOT NULL DEFAULT 0,
    added_at TEXT,
    PRIMARY KEY (user_id, release_id)
  );

  CREATE TABLE push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    device TEXT,
    created_at TEXT NOT NULL,
    last_success_at TEXT,
    failures INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX push_user ON push_subscriptions(user_id);

  CREATE TABLE jobs (
    name TEXT PRIMARY KEY,
    last_run_at TEXT,
    last_status TEXT,
    last_error TEXT
  );
  `,
  /* 2: add a Tidal playlist's songs to an existing Navidrome playlist */ `
  CREATE TABLE playlist_appends (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tidal_playlist_id TEXT NOT NULL,
    title TEXT NOT NULL,
    image TEXT,
    navidrome_playlist_id TEXT NOT NULL,
    navidrome_playlist_name TEXT NOT NULL,
    track_ids TEXT NOT NULL DEFAULT '[]',   -- JSON lite Tidal tracks, in playlist order
    handled TEXT NOT NULL DEFAULT '{}',     -- JSON { tidalTrackId: 'added' | 'there' }
    request_id TEXT,
    status TEXT NOT NULL DEFAULT 'waiting', -- waiting | done | error
    error TEXT,
    created_at TEXT NOT NULL,
    last_synced_at TEXT,
    finished_at TEXT,
    UNIQUE (user_id, tidal_playlist_id, navidrome_playlist_id)
  );
  CREATE INDEX playlist_appends_status ON playlist_appends(status);
  `,
  /* 3: more than one tidarr (each with its own download folder), chosen per person */ `
  CREATE TABLE tidarr_instances (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    api_key TEXT,                           -- sealed
    is_default INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  ALTER TABLE users ADD COLUMN tidarr_instance_id TEXT;     -- NULL = the default instance
  ALTER TABLE requests ADD COLUMN tidarr_instance_id TEXT;  -- where it was (or will be) downloaded
  CREATE INDEX requests_instance ON requests(tidarr_instance_id, status);
  `,
  /* 4: Navidrome libraries, so "in your library" only counts music each person can see */ `
  ALTER TABLE library_tracks ADD COLUMN library_id INTEGER;  -- Navidrome library (music folder) id; NULL = unknown
  CREATE INDEX lt_library ON library_tracks(library_id);
  ALTER TABLE users ADD COLUMN library_ids TEXT;             -- JSON array of library ids they can see; NULL = unknown (all)
  `,
  /* 5: Tidepool decides who its admins are; Navidrome's admin role is only the starting point */ `
  ALTER TABLE users ADD COLUMN nd_admin INTEGER NOT NULL DEFAULT 0;  -- admin in Navidrome (service account fallback)
  ALTER TABLE users ADD COLUMN admin_override INTEGER;               -- NULL = follow Navidrome, 1 = admin, 0 = member
  UPDATE users SET nd_admin = is_admin;
  `,
  /* 6: speakers Tidepool can play to (UPnP / DLNA renderers such as a Denon receiver) */ `
  CREATE TABLE cast_devices (
    id TEXT PRIMARY KEY,
    udn TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    location TEXT NOT NULL,
    manufacturer TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    av_transport TEXT NOT NULL,
    rendering_control TEXT,
    can_next INTEGER NOT NULL DEFAULT 0,
    sinks TEXT NOT NULL DEFAULT '[]',     -- JSON: protocolInfo entries the speaker accepts
    format TEXT NOT NULL DEFAULT 'auto',  -- auto | original | mp3
    created_at TEXT NOT NULL
  );
  `,
  /* 7: Tidepool 3.0: library tools journal (undo), genre rules, smarter auto-grab, family playlists */ `
  CREATE TABLE lib_ops (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,                 -- merge | genre | retag | upgrade
    summary TEXT NOT NULL,
    status TEXT NOT NULL,               -- running | done | failed | undone
    detail TEXT,                        -- JSON: what it touched, carried stars/ratings, errors
    user_id TEXT,
    auto INTEGER NOT NULL DEFAULT 0,    -- run by Tidepool on its own (after a download)
    created_at TEXT NOT NULL,
    finished_at TEXT,
    undone_at TEXT
  );
  CREATE INDEX lib_ops_created ON lib_ops(created_at);
  CREATE TABLE lib_op_files (
    op_id TEXT NOT NULL REFERENCES lib_ops(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    action TEXT NOT NULL,               -- retag | move | trash
    library_id INTEGER NOT NULL,
    from_path TEXT NOT NULL,            -- absolute, inside the container
    to_path TEXT,
    before TEXT,                        -- JSON tag values before a retag
    after TEXT,                         -- JSON tag values written
    song_id TEXT,                       -- Navidrome song id before the change
    PRIMARY KEY (op_id, seq)
  );
  CREATE TABLE genre_rules (
    from_name TEXT PRIMARY KEY COLLATE NOCASE,
    to_name TEXT NOT NULL,              -- '' = remove the genre
    created_at TEXT NOT NULL
  );
  ALTER TABLE follows ADD COLUMN grab_types TEXT NOT NULL DEFAULT 'all';   -- albums | albums_eps | all
  ALTER TABLE follows ADD COLUMN keep_complete INTEGER NOT NULL DEFAULT 0;  -- also fill gaps in the back catalog
  ALTER TABLE follows ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';     -- manual | starred
  CREATE TABLE lib_dismissed (
    key TEXT PRIMARY KEY,               -- a duplicate group or suggestion the admin said to ignore
    created_at TEXT NOT NULL
  );
  CREATE TABLE family_playlists (
    id TEXT PRIMARY KEY,                -- Navidrome playlist id (owned by the service account, public)
    name TEXT NOT NULL,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE family_playlist_items (
    playlist_id TEXT NOT NULL REFERENCES family_playlists(id) ON DELETE CASCADE,
    song_id TEXT NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    added_at TEXT NOT NULL
  );
  CREATE INDEX fpi_playlist ON family_playlist_items(playlist_id, song_id);
  `,
  /* 8: speakers are found by themselves; hide the unwanted ones, and switch receivers off after casting */ `
  ALTER TABLE cast_devices ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;       -- removed by an admin: not listed, not re-added
  ALTER TABLE cast_devices ADD COLUMN power TEXT NOT NULL DEFAULT '';          -- '' | denon | yamaha | onkyo (power control that answered)
  ALTER TABLE cast_devices ADD COLUMN power_off TEXT NOT NULL DEFAULT 'woken'; -- never | woken | always: standby when casting stops
  ALTER TABLE cast_devices ADD COLUMN last_seen TEXT;
  `,
  /* 9: library change batches and redo, discovery variety, diagnostics packets */ `
  ALTER TABLE lib_ops ADD COLUMN batch_id TEXT;                -- changes made together by "Fix all"
  ALTER TABLE lib_ops ADD COLUMN undoes TEXT;                  -- for an undo: the change it undid (undo the undo to redo)
  CREATE INDEX lib_ops_batch ON lib_ops(batch_id);
  CREATE TABLE discovery_seen (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL,
    artist_id TEXT,
    seen_at TEXT NOT NULL,
    PRIMARY KEY (user_id, track_id)
  );
  CREATE INDEX discovery_seen_user ON discovery_seen(user_id, seen_at);
  CREATE TABLE diagnostics (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    platform TEXT NOT NULL,             -- web | ios | android | mac | server
    app_version TEXT,
    device TEXT,
    note TEXT,
    size INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  `,
];
