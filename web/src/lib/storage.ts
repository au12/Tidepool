/** Light per-device conveniences only. Storage can be missing or throw (private mode). */
export function load<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(`tidepool:${key}`);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(`tidepool:${key}`, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}
