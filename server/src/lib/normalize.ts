/**
 * Normalisation for fuzzy catalog ↔ library matching.
 * "Wish You Were Here (2011 Remastered Version)" and "wish you were here"
 * should compare equal; so should "Beyoncé" and "Beyonce".
 */

/** Qualifiers that only describe a release edition, not a different recording. */
const EDITION_WORDS =
  /\b(remaster(ed)?|deluxe|expanded|anniversary|edition|version|bonus( track)?s?|reissue|mono|stereo|explicit|clean|single|radio edit|super deluxe)\b/;
/** Qualifiers that mark a genuinely different recording — never strip these. */
const SIGNIFICANT_WORDS = /\b(live|acoustic|instrumental|demo|remix|mix|karaoke|cover|unplugged|orchestral|piano|sped up|slowed)\b/;

function stripAccents(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

function isEditionNote(fragment: string): boolean {
  const f = fragment.toLowerCase();
  if (SIGNIFICANT_WORDS.test(f)) return false;
  return EDITION_WORDS.test(f) || /\b(19|20)\d{2}\b/.test(f);
}

/** Remove "(feat. X)", "[2011 Remaster]", "- 2011 Remastered Version" style qualifiers. */
export function stripQualifiers(s: string): string {
  let out = s;
  // Featured artists in brackets
  out = out.replace(/[([{]\s*(feat\.?|ft\.?|featuring|with)\s+[^)\]}]*[)\]}]/gi, '');
  // Bracketed edition/remaster notes
  out = out.replace(/[([{][^)\]}]*[)\]}]/g, (m) => (isEditionNote(m) ? '' : m));
  // Trailing " - 2011 Remastered Version" etc.
  out = out.replace(/\s+[-–—]\s+[^-–—]*$/g, (m) => (isEditionNote(m) ? '' : m));
  return out;
}

export function normText(s: string | null | undefined): string {
  if (!s) return '';
  return stripAccents(stripQualifiers(s))
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Artist names: also drop "feat." tails and split on common joiners so the primary artist compares. */
export function normArtist(s: string | null | undefined): string {
  if (!s) return '';
  const primary = s.split(/\s+(?:feat\.?|ft\.?|featuring|with|x|vs\.?)\s+|\s*[,;/]\s*/i)[0] ?? s;
  return normText(primary);
}

export function normIsrc(s: string | null | undefined): string {
  return (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Barcodes: digits only, no leading zeros (UPC-A vs EAN-13 compare equal). */
export function normBarcode(s: string | null | undefined): string {
  return (s ?? '').replace(/\D/g, '').replace(/^0+/, '');
}

/** Token-set similarity in [0,1] (Jaccard on word tokens, with a containment bonus). */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = new Set(a.split(' ').filter(Boolean));
  const tb = new Set(b.split(' ').filter(Boolean));
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const jaccard = inter / (ta.size + tb.size - inter);
  const containment = inter / Math.min(ta.size, tb.size);
  return Math.max(jaccard, containment * 0.9);
}
