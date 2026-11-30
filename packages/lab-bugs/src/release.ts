/** "v1.1" / "1.1" / 1.1 / " V1.10 " → "1.1" / "1.10". */
export function normalizeRelease(input: string): string {
  const s = String(input).trim().replace(/^v/i, '');
  if (!/^\d+(\.\d+){0,2}$/.test(s)) throw new Error(`Invalid release "${input}" (expected e.g. "1.2")`);
  return s;
}

/** Numeric, segment-wise comparison: 1.2 < 1.10 < 2.0. Returns <0, 0, >0. */
export function compareReleases(a: string, b: string): number {
  const pa = normalizeRelease(a).split('.').map(Number);
  const pb = normalizeRelease(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
