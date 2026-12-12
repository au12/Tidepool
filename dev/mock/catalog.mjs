// A fictional Tidal catalog for local development and screenshots.
// Every artist, album and song here is made up.

const DAY = 86400000;
const today = Date.now();

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function uuidFrom(n) {
  const r = rng(n * 7919 + 13);
  const hex = () => Math.floor(r() * 16).toString(16);
  const part = (len) => Array.from({ length: len }, hex).join('');
  return `${part(8)}-${part(4)}-4${part(3)}-a${part(3)}-${part(12)}`;
}

const ARTISTS = [
  ['Marigold Static', 'indie'],
  ['The Low Tides', 'indie'],
  ['Juniper Vale', 'folk'],
  ['Coral Atlas', 'electronic'],
  ['Neon Harbor', 'electronic'],
  ['Saltwater Saints', 'rock'],
  ['Lumen Drift', 'electronic'],
  ['Paper Lanterns Club', 'pop'],
  ['Velvet Undertow', 'rnb'],
  ['Kestrel & Fox', 'folk'],
  ['Odessa Bloom', 'pop'],
  ['Hollow Pines', 'folk'],
  ['Satellite Gardens', 'indie'],
  ['Ivory Shoreline', 'jazz'],
  ['Mara Quinn', 'pop'],
  ['Tidewater Choir', 'folk'],
  ['Sunday Arcade', 'indie'],
  ['Northbound Static', 'rock'],
  ['Ruby Monsoon', 'rnb'],
  ['Glass Lagoon', 'chill'],
  ['Copper Moth', 'rock'],
  ['Elio Marsh', 'jazz'],
  ['Pale Comet', 'chill'],
  ['Wren Halloway', 'folk'],
  ['Midnight Orchard', 'rnb'],
  ['Atlas Bloom', 'pop'],
  ['Seafoam Radio', 'chill'],
  ['The Lantern Keepers', 'indie'],
];

const ADJ = ['Paper', 'Silver', 'Quiet', 'Golden', 'Electric', 'Velvet', 'Hollow', 'Neon', 'Salt', 'Amber', 'Glass', 'Northern', 'Slow', 'Wild', 'Little', 'Blue', 'Restless', 'Summer', 'Lunar', 'Coastal', 'Soft', 'Faded', 'Bright', 'Midnight'];
const NOUN = ['Moons', 'Tides', 'Lanterns', 'Harbor', 'Radio', 'Echoes', 'Gardens', 'Satellites', 'Fireflies', 'Weather', 'Postcards', 'Shoreline', 'Static', 'Heartbeat', 'Orchards', 'Comets', 'Daydreams', 'Afterglow', 'Undertow', 'Tidepools', 'Driftwood', 'Signals', 'Sparrows', 'Horizons'];
const PHRASE = ['Out of Reach', 'Call It Home', 'Before the Rain', 'Keep the Light On', 'Somewhere Warm', 'All the Way Down', 'Into the Blue', 'Hold Still', 'Never Say Never Again', 'Say It Slow', 'Back to the Water', 'Where We Started', 'Over the Hill', 'Little by Little', 'Run With Me', 'Fall Awake', 'Stay a While', 'Ocean Eyes Open', 'Make It Last', 'Gone by Morning'];
const GENRE_NAMES = { indie: 'Indie', folk: 'Folk', electronic: 'Electronic', rock: 'Rock', pop: 'Pop', rnb: 'R&B', jazz: 'Jazz', chill: 'Chill' };
const COLORS = ['#e8a87c', '#41b3a3', '#c38d9e', '#85dcb0', '#e27d60', '#5d9cec', '#f6c90e', '#a06cd5', '#ff7f50', '#2ec4b6', '#ef476f', '#118ab2'];

export function buildCatalog() {
  const r = rng(42);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const artists = [];
  const albums = [];
  const tracks = [];
  let trackId = 91000001;
  let albumId = 48000001;
  const titleSeen = new Set();
  const songTitle = () => {
    for (let i = 0; i < 50; i++) {
      const t = r() < 0.45 ? pick(PHRASE) : r() < 0.5 ? `${pick(ADJ)} ${pick(NOUN)}` : `${pick(NOUN)} of ${pick(NOUN)}`;
      if (!titleSeen.has(t)) {
        titleSeen.add(t);
        return t;
      }
    }
    return `${pick(ADJ)} ${pick(NOUN)} ${trackId % 97}`;
  };

  ARTISTS.forEach(([name, genre], i) => {
    const id = 3500001 + i;
    artists.push({
      id,
      name,
      genre,
      picture: uuidFrom(id),
      popularity: Math.round(30 + r() * 65),
      url: `http://www.tidal.com/artist/${id}`,
      mixes: { ARTIST_MIX: `0a${id.toString(16)}mix` },
    });
  });

  for (const a of artists) {
    const nAlbums = 2 + Math.floor(r() * 3);
    for (let k = 0; k < nAlbums; k++) {
      const recent = k === 0 && r() < 0.55;
      const daysAgo = recent ? Math.floor(3 + r() * 50) : Math.floor(200 + r() * 3200);
      const isSingle = k === nAlbums - 1 && r() < 0.35;
      const nTracks = isSingle ? 1 + Math.floor(r() * 2) : 8 + Math.floor(r() * 5);
      const id = albumId++;
      const title = isSingle ? songTitle() : r() < 0.5 ? `${pick(ADJ)} ${pick(NOUN)}` : pick(PHRASE);
      const hires = r() < 0.45;
      const album = {
        id,
        title,
        version: !isSingle && !recent && r() < 0.12 ? 'Remastered' : null,
        artistId: a.id,
        cover: uuidFrom(id),
        vibrantColor: pick(COLORS),
        releaseDate: new Date(today - daysAgo * DAY).toISOString().slice(0, 10),
        type: isSingle ? 'SINGLE' : nTracks < 7 ? 'EP' : 'ALBUM',
        numberOfTracks: nTracks,
        numberOfVolumes: 1,
        explicit: r() < 0.15,
        upc: `0${String(196000000000 + id).slice(0, 11)}`,
        popularity: Math.round(20 + r() * 75),
        audioQuality: hires ? 'HI_RES_LOSSLESS' : 'LOSSLESS',
        mediaMetadata: { tags: hires ? ['LOSSLESS', 'HIRES_LOSSLESS'] : ['LOSSLESS'] },
        audioModes: ['STEREO'],
        copyright: `℗ ${new Date(today - daysAgo * DAY).getFullYear()} Tidepool Fictional Records`,
        url: `http://www.tidal.com/album/${id}`,
        trackIds: [],
        duration: 0,
      };
      for (let n = 1; n <= nTracks; n++) {
        const tid = trackId++;
        const dur = Math.round(140 + r() * 140);
        const feat = r() < 0.12 ? pick(artists.filter((x) => x.id !== a.id)) : null;
        const t = {
          id: tid,
          title: isSingle && n === 1 ? title : songTitle(),
          version: r() < 0.06 ? 'Acoustic' : null,
          albumId: id,
          artistIds: feat ? [a.id, feat.id] : [a.id],
          duration: dur,
          trackNumber: n,
          volumeNumber: 1,
          isrc: `QZTP${String(26000000 + tid).slice(-8)}`,
          popularity: Math.round(10 + r() * 89),
          explicit: album.explicit && r() < 0.5,
          url: `http://www.tidal.com/track/${tid}`,
          mixes: { TRACK_MIX: `0b${tid.toString(16)}mix` },
        };
        tracks.push(t);
        album.trackIds.push(tid);
        album.duration += dur;
      }
      albums.push(album);
    }
  }

  const byGenre = (g) => tracks.filter((t) => artists.find((a) => a.id === t.artistIds[0]).genre === g);
  const shuffle = (arr, seed) => {
    const rr = rng(seed);
    return [...arr].sort(() => rr() - 0.5);
  };
  const playlistDefs = [
    ['Tidal Rising', 'The best new sounds, washed ashore every Friday.', null, 40],
    ['Sunday Slowdown', 'Warm, unhurried songs for slow mornings.', 'folk', 30],
    ['Indie Shorelines', 'Guitars, hooks and sea breeze.', 'indie', 35],
    ['Night Swim', 'Electronic textures for after dark.', 'electronic', 30],
    ['Soft Focus', 'Gentle R&B and slow-burning soul.', 'rnb', 25],
    ['Kitchen Disco', 'Feel-good pop for cooking and dancing badly.', 'pop', 30],
    ['Low Light Jazz', 'Late-night jazz, candles optional.', 'jazz', 20],
    ['Drift & Unwind', 'Chill tracks to breathe out to.', 'chill', 30],
  ];
  const playlists = playlistDefs.map(([title, description, genre, n], i) => {
    const pool = genre ? byGenre(genre) : tracks.filter((t) => t.popularity > 60);
    const chosen = shuffle(pool, 100 + i).slice(0, n);
    const uuid = uuidFrom(777000 + i);
    return {
      uuid,
      title,
      description,
      genre,
      squareImage: uuidFrom(778000 + i),
      image: uuidFrom(779000 + i),
      type: 'EDITORIAL',
      creator: { id: 0 },
      trackIds: chosen.map((t) => t.id),
      numberOfTracks: chosen.length,
      duration: chosen.reduce((s, t) => s + t.duration, 0),
      lastUpdated: new Date(today - (i + 1) * DAY).toISOString(),
      url: `http://www.tidal.com/playlist/${uuid}`,
      popularity: 80 - i * 5,
    };
  });

  return { artists, albums, tracks, playlists, genres: GENRE_NAMES };
}
