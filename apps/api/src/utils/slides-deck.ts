import { promises as fs } from 'fs';
import path from 'path';

/**
 * Google Slides decks for the live lesson, rendered by the web with pdf.js from the deck's PDF export.
 *
 * Why not the Google /embed iframe: setting `#slide=N` on the embed is NOT an in-page navigation — the
 * embed rewrites its URL to `?slide=id.pN`, so every change reloads the whole iframe (measured 0.7–1.1 s +
 * re-render, a white flash, every student's browser re-downloads the Slides viewer), `id.pN` only works for
 * decks whose slide object ids happen to be p1..pN, and the parent page cannot read the slide a student
 * navigated to (cross-origin). The PDF export gives exact page numbers, instant local page switches and a
 * known page count. Requirement: the deck is shared "anyone with the link can view" (same as the embed).
 *
 * The PDF is fetched server-side (only for file ids that are materials of the lesson — no arbitrary URLs),
 * cached under DECKS_DIR (default ./data/decks) and served to authorized users only.
 */

const DECKS_DIR = path.resolve(process.env.DECKS_DIR || './data/decks');
const TTL_MS = Number(process.env.DECK_CACHE_TTL_MIN || 10) * 60_000;
const MAX_BYTES = 60 * 1024 * 1024;
const FILE_ID_RE = /^[\w-]{10,200}$/;

const inflight = new Map<string, Promise<DeckFile>>();

export interface DeckFile { file: string; size: number; fetchedAt: Date }

export class DeckError extends Error {
  constructor(public code: 'DECK_NOT_PUBLIC' | 'DECK_UNAVAILABLE' | 'DECK_TOO_LARGE', message: string) {
    super(message);
  }
}

/** Google Slides file id of a material URL (null for published "/d/e/" links, other kinds, or invalid). */
export function slidesFileId(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.hostname !== 'docs.google.com') return null;
  const m = u.pathname.match(/^\/presentation\/(?:u\/\d+\/)?d\/([\w-]+)/);
  if (!m || m[1] === 'e' || !FILE_ID_RE.test(m[1])) return null;
  return m[1];
}

/** First Google Slides material of a lesson that can be exported (or the one with `materialId`). */
export function pickDeck(materials: Array<{ id: string; url: string; order: number }>, materialId?: string | null) {
  const sorted = [...materials].sort((a, b) => a.order - b.order);
  for (const m of sorted) {
    if (materialId && m.id !== materialId) continue;
    const fileId = slidesFileId(m.url);
    if (fileId) return { materialId: m.id, fileId };
  }
  return null;
}

async function download(fileId: string): Promise<DeckFile> {
  await fs.mkdir(DECKS_DIR, { recursive: true });
  const res = await fetch(`https://docs.google.com/presentation/d/${fileId}/export/pdf`, { redirect: 'follow' });
  const type = res.headers.get('content-type') || '';
  if (res.status === 401 || res.status === 403 || (res.ok && !type.includes('pdf'))) {
    throw new DeckError('DECK_NOT_PUBLIC', 'The presentation is not shared "anyone with the link"');
  }
  if (!res.ok) throw new DeckError('DECK_UNAVAILABLE', `Google export failed (${res.status})`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_BYTES) throw new DeckError('DECK_TOO_LARGE', 'The presentation PDF is too large');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new DeckError('DECK_TOO_LARGE', 'The presentation PDF is too large');
  if (buf.subarray(0, 5).toString() !== '%PDF-') throw new DeckError('DECK_NOT_PUBLIC', 'Not a PDF');
  const file = path.join(DECKS_DIR, `${fileId}.pdf`);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, buf);
  await fs.rename(tmp, file);
  return { file, size: buf.length, fetchedAt: new Date() };
}

/** Cached deck PDF; re-downloaded when older than the TTL or when `refresh` is set. Concurrent calls share one download. */
export async function getDeck(fileId: string, refresh = false): Promise<DeckFile> {
  if (!FILE_ID_RE.test(fileId)) throw new DeckError('DECK_UNAVAILABLE', 'Bad file id');
  const file = path.join(DECKS_DIR, `${fileId}.pdf`);
  if (!refresh) {
    const st = await fs.stat(file).catch(() => null);
    if (st && Date.now() - st.mtimeMs < TTL_MS) return { file, size: st.size, fetchedAt: st.mtime };
  }
  let p = inflight.get(fileId);
  if (!p) {
    p = download(fileId).catch(async (err) => {
      // Google hiccup: keep serving the stale copy if there is one
      const st = await fs.stat(file).catch(() => null);
      if (st && !(err instanceof DeckError && err.code === 'DECK_NOT_PUBLIC')) return { file, size: st.size, fetchedAt: st.mtime };
      throw err;
    }).finally(() => inflight.delete(fileId));
    inflight.set(fileId, p);
  }
  return p;
}
