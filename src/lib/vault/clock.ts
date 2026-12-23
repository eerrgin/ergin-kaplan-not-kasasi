export type VectorClock = Record<string, number>;

export function emptyClock(): VectorClock {
  return {};
}

export function tick(clock: VectorClock, replica: string): VectorClock {
  return { ...clock, [replica]: (clock[replica] ?? 0) + 1 };
}

export function mergeClock(a: VectorClock, b: VectorClock): VectorClock {
  const out: VectorClock = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = Math.max(out[k] ?? 0, v);
  }
  return out;
}

export function dominates(a: VectorClock, b: VectorClock): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  let strict = false;
  for (const k of keys) {
    const av = a[k] ?? 0;
    const bv = b[k] ?? 0;
    if (av < bv) return false;
    if (av > bv) strict = true;
  }
  return strict;
}

export function compareClock(a: VectorClock, b: VectorClock): -1 | 0 | 1 | null {
  if (dominates(a, b)) return 1;
  if (dominates(b, a)) return -1;
  const same =
    Object.keys({ ...a, ...b }).every((k) => (a[k] ?? 0) === (b[k] ?? 0));
  return same ? 0 : null;
}

/** Wall-clock skew gate. Returns true when sync must pause. */
export function skewTooLarge(localMs: number, remoteMs: number, limitMs = 5 * 60 * 1000) {
  return Math.abs(localMs - remoteMs) > limitMs;
}
