import type { SmartRule, SmartRules } from '@tidepool/shared';

/**
 * The smart playlist editor's model, and the conversion to and from Navidrome's rules JSON.
 * Navidrome evaluates the rules; this only has to describe them well.
 */

export type Kind = 'text' | 'number' | 'duration' | 'rating' | 'bool' | 'date' | 'playlist' | 'library';

export interface FieldDef {
  key: string;
  label: string;
  kind: Kind;
  /** Offered as a sort key. */
  sort?: boolean;
  group: 'Song' | 'Listening' | 'File';
}

export const FIELDS: FieldDef[] = [
  { key: 'title', label: 'Title', kind: 'text', sort: true, group: 'Song' },
  { key: 'artist', label: 'Artist', kind: 'text', sort: true, group: 'Song' },
  { key: 'albumartist', label: 'Album artist', kind: 'text', sort: true, group: 'Song' },
  { key: 'album', label: 'Album', kind: 'text', sort: true, group: 'Song' },
  { key: 'genre', label: 'Genre', kind: 'text', sort: true, group: 'Song' },
  { key: 'year', label: 'Year', kind: 'number', sort: true, group: 'Song' },
  { key: 'duration', label: 'Length', kind: 'duration', sort: true, group: 'Song' },
  { key: 'tracknumber', label: 'Track number', kind: 'number', sort: true, group: 'Song' },
  { key: 'discnumber', label: 'Disc number', kind: 'number', sort: true, group: 'Song' },
  { key: 'bpm', label: 'BPM', kind: 'number', sort: true, group: 'Song' },
  { key: 'compilation', label: 'Compilation', kind: 'bool', group: 'Song' },
  { key: 'comment', label: 'Comment', kind: 'text', group: 'Song' },
  { key: 'lyrics', label: 'Lyrics', kind: 'text', group: 'Song' },
  { key: 'dateadded', label: 'Date added', kind: 'date', sort: true, group: 'Song' },
  { key: 'loved', label: 'Loved', kind: 'bool', group: 'Listening' },
  { key: 'rating', label: 'Rating', kind: 'rating', sort: true, group: 'Listening' },
  { key: 'playcount', label: 'Plays', kind: 'number', sort: true, group: 'Listening' },
  { key: 'lastplayed', label: 'Last played', kind: 'date', sort: true, group: 'Listening' },
  { key: 'dateloved', label: 'Date loved', kind: 'date', sort: true, group: 'Listening' },
  { key: 'id', label: 'Playlist', kind: 'playlist', group: 'Listening' },
  { key: 'library_id', label: 'Library', kind: 'library', group: 'File' },
  { key: 'filetype', label: 'File type', kind: 'text', group: 'File' },
  { key: 'bitrate', label: 'Bitrate (kbps)', kind: 'number', sort: true, group: 'File' },
  { key: 'bitdepth', label: 'Bit depth', kind: 'number', group: 'File' },
  { key: 'samplerate', label: 'Sample rate (Hz)', kind: 'number', group: 'File' },
  { key: 'hascoverart', label: 'Has cover art', kind: 'bool', group: 'File' },
  { key: 'filepath', label: 'File path', kind: 'text', group: 'File' },
  { key: 'datemodified', label: 'Date modified', kind: 'date', sort: true, group: 'File' },
];

const byKey = new Map(FIELDS.map((f) => [f.key, f]));

export function field(key: string): FieldDef {
  return byKey.get(key) ?? { key, label: key, kind: 'text', group: 'Song' };
}

export const OPS: Record<Kind, { op: string; label: string }[]> = {
  text: [
    { op: 'is', label: 'is' },
    { op: 'isNot', label: 'is not' },
    { op: 'contains', label: 'contains' },
    { op: 'notContains', label: 'doesn’t contain' },
    { op: 'startsWith', label: 'starts with' },
    { op: 'endsWith', label: 'ends with' },
  ],
  number: [
    { op: 'is', label: 'is' },
    { op: 'isNot', label: 'is not' },
    { op: 'gt', label: 'is more than' },
    { op: 'lt', label: 'is less than' },
    { op: 'inTheRange', label: 'is between' },
  ],
  duration: [
    { op: 'gt', label: 'is longer than' },
    { op: 'lt', label: 'is shorter than' },
    { op: 'inTheRange', label: 'is between' },
  ],
  rating: [
    { op: 'is', label: 'is' },
    { op: 'gt', label: 'is more than' },
    { op: 'lt', label: 'is less than' },
  ],
  bool: [
    { op: 'is', label: 'is' },
  ],
  date: [
    { op: 'inTheLast', label: 'is in the last' },
    { op: 'notInTheLast', label: 'is not in the last' },
    { op: 'after', label: 'is after' },
    { op: 'before', label: 'is before' },
    { op: 'inTheRange', label: 'is between' },
  ],
  playlist: [
    { op: 'inPlaylist', label: 'is in' },
    { op: 'notInPlaylist', label: 'is not in' },
  ],
  library: [
    { op: 'is', label: 'is' },
    { op: 'isNot', label: 'is not' },
  ],
};

export type Value = string | number | boolean | [string | number, string | number] | null;

export interface Rule {
  type: 'rule';
  key: string;
  field: string;
  op: string;
  value: Value;
}

export interface Group {
  type: 'group';
  key: string;
  match: 'all' | 'any';
  items: (Rule | Group)[];
}

export interface SortKey {
  key: string;
  field: string;
  desc: boolean;
}

export interface Draft {
  root: Group;
  /** Empty with random = shuffled. */
  sort: SortKey[];
  random: boolean;
  limit: { on: boolean; n: number; unit: 'songs' | 'percent' };
}

let seq = 0;
export const uid = () => `k${++seq}`;

export function defaultValue(kind: Kind, op: string): Value {
  if (op === 'inTheRange') return kind === 'date' ? ['', ''] : ['', ''];
  switch (kind) {
    case 'bool':
      return true;
    case 'rating':
      return 4;
    case 'date':
      return op === 'inTheLast' || op === 'notInTheLast' ? 30 : '';
    case 'library':
    case 'playlist':
      return '';
    default:
      return '';
  }
}

export function newRule(fieldKey = 'genre'): Rule {
  const f = field(fieldKey);
  const op = OPS[f.kind][0]!.op;
  return { type: 'rule', key: uid(), field: f.key, op, value: defaultValue(f.kind, op) };
}

export const newGroup = (match: 'all' | 'any' = 'all', items: (Rule | Group)[] = [newRule()]): Group => ({ type: 'group', key: uid(), match, items });

export const blankDraft = (): Draft => ({ root: newGroup('all'), sort: [], random: false, limit: { on: false, n: 50, unit: 'songs' } });

/* ------------------------------------------------------------------ JSON <-> draft */

const filled = (v: unknown) => v !== '' && v !== null && v !== undefined && !(typeof v === 'number' && Number.isNaN(v));

function ruleValue(r: Rule): unknown | undefined {
  const f = field(r.field);
  const v = r.value;
  if (r.op === 'inTheRange') {
    if (!Array.isArray(v) || !filled(v[0]) || !filled(v[1])) return undefined;
    if (f.kind === 'date') return [String(v[0]), String(v[1])];
    const k = f.kind === 'duration' ? 60 : 1;
    return [Number(v[0]) * k, Number(v[1]) * k];
  }
  if (!filled(v)) return undefined;
  switch (f.kind) {
    case 'bool':
      return !!v;
    case 'number':
    case 'rating':
    case 'library':
      return Number(v);
    case 'duration':
      return Math.round(Number(v) * 60);
    case 'date':
      return r.op === 'inTheLast' || r.op === 'notInTheLast' ? Number(v) : String(v);
    case 'playlist':
      return { id: String(v) };
    default:
      return String(v);
  }
}

/** Rules for Navidrome, or null while a rule still needs a value. */
export function toRules(d: Draft): SmartRules | null {
  let incomplete = false;
  const group = (g: Group): SmartRule => ({
    [g.match]: g.items.map((it): SmartRule => {
      if (it.type === 'group') return group(it);
      const v = ruleValue(it);
      if (v === undefined) incomplete = true;
      return { [it.op]: { [it.field]: v } } as SmartRule;
    }),
  });
  if (!d.root.items.length) return null;
  const root = group(d.root) as { all?: SmartRule[]; any?: SmartRule[] };
  if (incomplete) return null;
  const out: SmartRules = { ...root };
  if (d.random) out.sort = 'random';
  else if (d.sort.length) out.sort = d.sort.map((s) => (s.desc ? '-' : '') + s.field).join(',');
  if (d.limit.on && d.limit.n > 0) {
    if (d.limit.unit === 'percent') out.limitPercent = Math.min(100, Math.round(d.limit.n));
    else out.limit = Math.round(d.limit.n);
  }
  return out;
}

function draftValue(fieldKey: string, op: string, v: unknown): Value {
  const f = field(fieldKey);
  if (op === 'inTheRange' && Array.isArray(v)) {
    const k = f.kind === 'duration' ? 60 : 1;
    return f.kind === 'date' ? [String(v[0] ?? ''), String(v[1] ?? '')] : [Number(v[0]) / k, Number(v[1]) / k];
  }
  if (f.kind === 'playlist') return v && typeof v === 'object' && 'id' in v ? String((v as { id: unknown }).id) : '';
  if (f.kind === 'duration') return Math.round((Number(v) / 60) * 100) / 100;
  if (f.kind === 'bool') return v === true || v === 'true';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  return '';
}

export function fromRules(rules: SmartRules | null | undefined): Draft {
  const d = blankDraft();
  if (!rules) return d;
  const group = (match: 'all' | 'any', list: SmartRule[]): Group => ({
    type: 'group',
    key: uid(),
    match,
    items: list.map((n): Rule | Group => {
      const [op, body] = Object.entries(n)[0] ?? ['is', {}];
      if ((op === 'all' || op === 'any') && Array.isArray(body)) return group(op, body);
      const [f, v] = Object.entries((body ?? {}) as Record<string, unknown>)[0] ?? ['title', ''];
      return { type: 'rule', key: uid(), field: f, op, value: draftValue(f, op, v) };
    }),
  });
  d.root = rules.any ? group('any', rules.any) : group('all', rules.all ?? []);
  const sort = (rules.sort ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const flip = rules.order === 'desc';
  if (sort.includes('random')) d.random = true;
  else d.sort = sort.map((s) => ({ key: uid(), field: s.replace(/^[-+]/, ''), desc: s.startsWith('-') !== flip }));
  if (rules.limitPercent) d.limit = { on: true, n: rules.limitPercent, unit: 'percent' };
  else if (rules.limit) d.limit = { on: true, n: rules.limit, unit: 'songs' };
  return d;
}

/* ------------------------------------------------------------------ presets */

export interface Preset {
  id: string;
  label: string;
  hint: string;
  name: string;
  rules: SmartRules;
}

export const PRESETS: Preset[] = [
  { id: 'recent', label: 'Recently added', hint: 'Songs added in the last 30 days, newest first', name: 'Recently added', rules: { all: [{ inTheLast: { dateadded: 30 } }], sort: '-dateadded', limit: 200 } },
  { id: 'top', label: 'Most played lately', hint: 'Your top 50 from the last 90 days', name: 'On repeat', rules: { all: [{ inTheLast: { lastplayed: 90 } }, { gt: { playcount: 0 } }], sort: '-playcount', limit: 50 } },
  { id: 'rediscover', label: 'Rediscover', hint: 'Old favorites you haven’t played in six months', name: 'Rediscover', rules: { all: [{ gt: { playcount: 4 } }, { notInTheLast: { lastplayed: 180 } }], sort: 'random', limit: 100 } },
  { id: 'never', label: 'Never played', hint: 'Songs you haven’t listened to yet', name: 'Never played', rules: { all: [{ is: { playcount: 0 } }], sort: 'random', limit: 100 } },
  { id: 'rated', label: 'Top rated', hint: 'Four and five stars, or loved', name: 'Top rated', rules: { any: [{ gt: { rating: 3 } }, { is: { loved: true } }], sort: '-rating,-playcount' } },
  { id: 'long', label: 'Deep cuts', hint: 'Songs over 7 minutes', name: 'Deep cuts', rules: { all: [{ gt: { duration: 420 } }], sort: 'random' } },
];

/* ------------------------------------------------------------------ summary */

function valueText(r: Rule, playlists: Map<string, string>, folders: Map<number, string>): string {
  const f = field(r.field);
  const v = r.value;
  if (Array.isArray(v)) return f.kind === 'duration' ? `${v[0]}–${v[1]} min` : `${v[0]} and ${v[1]}`;
  switch (f.kind) {
    case 'bool':
      return v ? 'yes' : 'no';
    case 'rating':
      return `${v} star${v === 1 ? '' : 's'}`;
    case 'duration':
      return `${v} min`;
    case 'date':
      return r.op === 'inTheLast' || r.op === 'notInTheLast' ? `${v} days` : String(v);
    case 'playlist':
      return `“${playlists.get(String(v)) ?? 'a playlist'}”`;
    case 'library':
      return folders.get(Number(v)) ?? `library ${v}`;
    case 'number':
      return String(v);
    default:
      return `“${v}”`;
  }
}

/** A short plain-English line, e.g. “Genre is “Rock” and Loved is yes · random · 50 songs”. */
export function summary(rules: SmartRules, names: { playlists?: Map<string, string>; folders?: Map<number, string> } = {}): string {
  const d = fromRules(rules);
  const pl = names.playlists ?? new Map();
  const fo = names.folders ?? new Map();
  const g = (grp: Group, top: boolean): string => {
    const parts = grp.items.map((it) => {
      if (it.type === 'group') return g(it, false);
      const f = field(it.field);
      if (f.kind === 'bool') return it.value ? f.label : `not ${f.label.toLowerCase()}`;
      const op = OPS[f.kind].find((o) => o.op === it.op)?.label ?? it.op;
      return `${f.label} ${op} ${valueText(it, pl, fo)}`;
    });
    const s = parts.join(grp.match === 'all' ? ' and ' : ' or ');
    return top || parts.length < 2 ? s : `(${s})`;
  };
  const bits = [g(d.root, true)];
  if (d.random) bits.push('shuffled');
  else if (d.sort.length) bits.push(`by ${d.sort.map((s) => `${field(s.field).label.toLowerCase()}${s.desc ? ' ↓' : ''}`).join(', ')}`);
  if (d.limit.on) bits.push(d.limit.unit === 'percent' ? `top ${d.limit.n}%` : `${d.limit.n} songs`);
  return bits.join(' · ');
}
