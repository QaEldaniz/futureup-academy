/** GEN-4: "2026-12-01T09:05:00+04:00" (the API sends Baku time) → "01.12.2026 09:05". */
export function bakuDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const [d, time] = iso.split('T');
  return `${d.split('-').reverse().join('.')} ${(time ?? '').slice(0, 5)}`.trim();
}
