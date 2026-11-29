/** Compares SemVer "x.y.z" strings (pre-release / build parts are ignored). Returns -1, 0 or 1. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const parse = (v: string) => v.trim().replace(/^v/i, '').split(/[-+]/)[0].split('.').map((x) => parseInt(x, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

export function isUpdateRequired(appVersion: string, minVersion: string | null | undefined): boolean {
  if (!minVersion) return false;
  return compareVersions(appVersion, minVersion) < 0;
}
