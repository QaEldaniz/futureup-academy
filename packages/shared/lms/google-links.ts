/**
 * Google Docs / Sheets / Forms / Slides / Drive links: what can be embedded, and the
 * «Открыть» / «Сделать копию» card for what can't (edit links 401 inside an iframe for students).
 * Used by the lesson materials viewer and by assignment templates.
 */

export type GoogleKind = 'document' | 'spreadsheets' | 'forms' | 'presentation' | 'file';

/** Parse a Google Docs/Sheets/Forms/Slides/Drive link into its kind + file id. */
export function parseGoogleUrl(url: string): { kind: GoogleKind; id: string | null; isCopy: boolean } | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const isCopy = /\/copy\/?$/.test(u.pathname);
  if (u.hostname === 'docs.google.com') {
    // /d/<id>/... or published /d/e/<pubId>/... (id keeps the "e/" so derived URLs stay valid)
    const m = u.pathname.match(/^\/(document|spreadsheets|forms|presentation)\/(?:u\/\d+\/)?d\/((?:e\/)?[\w-]+)/);
    if (m) return { kind: m[1] as GoogleKind, id: m[2], isCopy };
    const k = u.pathname.match(/^\/(document|spreadsheets|forms|presentation)\//);
    if (k) return { kind: k[1] as GoogleKind, id: null, isCopy };
    return null;
  }
  if (u.hostname === 'drive.google.com') {
    const m = u.pathname.match(/\/file\/d\/([\w-]+)/);
    const id = m?.[1] || u.searchParams.get('id'); // also /open?id=<id>
    return { kind: 'file', id, isCopy };
  }
  return null;
}

export function getEmbedUrl(url: string): string | null {
  // YouTube embed
  if (url.includes('youtube.com')) {
    const match = url.match(/[?&]v=([^&]+)/) || url.match(/youtube\.com\/(?:embed|shorts|live)\/([\w-]+)/);
    if (match) return `https://www.youtube.com/embed/${match[1]}`;
  }
  if (url.includes('youtu.be')) {
    const match = url.match(/youtu\.be\/([^?&/]+)/);
    if (match) return `https://www.youtube.com/embed/${match[1]}`;
  }
  const g = parseGoogleUrl(url);
  if (g) {
    // /copy links force the "make a copy" flow and 401 inside an iframe — never embed.
    if (g.isCopy || !g.id) return null;
    // Google Slides embed well
    if (g.kind === 'presentation') return `https://docs.google.com/presentation/d/${g.id}/embed`;
    // Drive files (PDF etc.): /file/d/<id>/preview embeds
    if (g.kind === 'file') return `https://drive.google.com/file/d/${g.id}/preview`;
    // Docs / Sheets / Forms: embedding edit links shows 401 for students → card instead
    return null;
  }
  return null;
}

export interface GoogleCard { kind: GoogleKind; openUrl: string; copyUrl: string | null }

/** For Google Docs/Sheets/Forms/Slides/Drive links that aren't embedded: open + copy URLs. */
export function getGoogleCard(url: string): GoogleCard | null {
  const g = parseGoogleUrl(url);
  if (!g) return null;
  if (!g.id) return { kind: g.kind, openUrl: url, copyUrl: null };
  if (g.kind === 'file') {
    return { kind: g.kind, openUrl: `https://drive.google.com/file/d/${g.id}/view`, copyUrl: null };
  }
  const base = `https://docs.google.com/${g.kind}/d/${g.id}`;
  const published = g.id.startsWith('e/'); // published-to-web: can't be copied
  // Forms are filled in, not copied; /viewform is the student-facing page.
  if (g.kind === 'forms') return { kind: g.kind, openUrl: g.isCopy ? `${base}/viewform` : url, copyUrl: null };
  return { kind: g.kind, openUrl: g.isCopy ? `${base}/edit` : url, copyUrl: published ? null : `${base}/copy` };
}

/** lms-translations key of the card label per kind. */
export const googleKindLabel: Record<GoogleKind, string> = {
  document: 'materialGoogleDoc',
  spreadsheets: 'materialGoogleSheet',
  forms: 'materialGoogleForm',
  presentation: 'materialGoogleSlides',
  file: 'materialGoogleFile',
};

/**
 * Google links mentioned in a markdown text (assignment description): `[name](url)` links keep their
 * name, bare URLs get none. One entry per Google file (the same template is often linked twice).
 */
export function extractGoogleLinks(markdown: string | null | undefined): Array<GoogleCard & { name: string | null }> {
  if (!markdown) return [];
  const found: Array<{ url: string; name: string | null }> = [];
  const mdLink = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  for (const m of markdown.matchAll(mdLink)) found.push({ name: m[1].replace(/[*_`]/g, '').trim() || null, url: m[2] });
  const withoutMd = markdown.replace(mdLink, ' ');
  for (const m of withoutMd.matchAll(/https?:\/\/[^\s)\]<>"']+/g)) found.push({ name: null, url: m[0].replace(/[.,;:!?]+$/, '') });

  const out: Array<GoogleCard & { name: string | null }> = [];
  const seen = new Set<string>();
  for (const f of found) {
    const g = parseGoogleUrl(f.url);
    const card = g ? getGoogleCard(f.url) : null;
    if (!g || !card) continue;
    const key = `${g.kind}:${g.id ?? f.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...card, name: f.name });
  }
  return out;
}
