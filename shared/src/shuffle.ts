/**
 * Shuffle, for the web player and the server. The apps have the same code in
 * `Core/Shuffle.swift` and `core/Shuffle.kt`; keep the three alike.
 *
 * Classic is the iPod's own Shuffle Songs (iPod 5.5G, firmware 1.3), ported from the
 * reconstruction Adam supplied, which was checked against Apple's routine in an ARM emulator.
 * Given the same seed and list it gives the same order as the iPod.
 */
export const SHUFFLE_STYLES = ['classic', 'modern'] as const;
export type ShuffleStyle = (typeof SHUFFLE_STYLES)[number];

/** Park–Miller "minimal standard" generator, mapped to a range in single-precision floats. */
export class IpodRandom {
  state: number;

  constructor(seed: number) {
    const s = seed | 0;
    // These three seeds lock the generator on one value.
    this.state = s === 0 || s === 0x7fffffff || s === (0x80000001 | 0) ? 1 : s;
  }

  private step(): number {
    const q = Math.trunc(this.state / 127773);
    const r = this.state % 127773;
    let x = 16807 * r - 2836 * q;
    if (x <= 0) x += 0x7fffffff;
    this.state = x;
    return x;
  }

  /**
   * A position from 0 to n - 1. For 63 states the float rounds up and the iPod got n: it then
   * swapped with the slot after, which is kept as long as that slot is in the list (`last`).
   */
  pick(n: number, last = n - 1): number {
    const u = Math.fround(Math.fround(this.step()) * 2 ** -31);
    const j = Math.trunc(Math.fround(Math.fround(n) * u));
    return j > last ? n - 1 : j;
  }

  /** The play order of a list of `count` songs. The current song moves to the front. */
  order(count: number, current: number | null = null): number[] {
    const a = Array.from({ length: count }, (_, i) => i);
    for (let i = count - 1; i > 0; i--) {
      const j = this.pick(i + 1, count - 1);
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return toFront(a, current);
  }
}

function toFront(order: number[], current: number | null): number[] {
  const at = current === null ? -1 : order.indexOf(current);
  if (at > 0) order.unshift(...order.splice(at, 1));
  return order;
}

function modernOrder(count: number, current: number | null): number[] {
  const a = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return toFront(a, current);
}

/** Like the iPod: seeded once, at the first shuffle, then carried on from shuffle to shuffle. */
let ipod: IpodRandom | null = null;

/** The list in shuffled order. With `current` (a position in the list), that song comes first. */
export function shuffleList<T>(list: readonly T[], style: ShuffleStyle, current: number | null = null): T[] {
  const order = style === 'modern' ? modernOrder(list.length, current) : (ipod ??= new IpodRandom(Math.floor(Math.random() * 2 ** 32))).order(list.length, current);
  return order.map((i) => list[i]!);
}
