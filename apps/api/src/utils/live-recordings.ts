import { promises as fs } from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import type { PrismaClient, LessonRecording } from '@prisma/client';

/**
 * Lesson audio recordings on disk.
 *
 * The browser's MediaRecorder emits one continuous stream (WebM/Opus, or fragmented MP4/AAC on Safari)
 * in timeslices; the chunks are uploaded in order and appended to `<RECORDINGS_DIR>/<courseId>/<id>.<ext>`.
 * Concatenated MediaRecorder output plays, but has no duration/cues (WebM) so seeking is unreliable:
 * on finish the file is remuxed with ffmpeg (`-c copy`, no re-encoding) when ffmpeg is installed.
 */

export const RECORDINGS_DIR = path.resolve(process.env.RECORDINGS_DIR || './data/recordings');
export const MAX_CHUNK_BYTES = 950 * 1024; // each upload request stays under nginx's 1 MB body limit
export const MAX_RECORDING_BYTES = 3 * 1024 * 1024 * 1024; // audio ~25 h at 32 kbps per 360 MB; screen ~10 h at ~650 kbps
/** RECORDING rows without a chunk for this long are finalized automatically (tab closed, crash). */
export const STALE_MS = Number(process.env.RECORDING_STALE_MIN || 15) * 60_000;
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';

export const ALLOWED_MIMES: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  // screen recording («Экран + голос»)
  'video/webm': 'webm',
  'video/mp4': 'mp4',
};

export const isVideoMime = (mime: string) => mime.startsWith('video/');

/** Free space (bytes) on the disk of RECORDINGS_DIR (null when unknown). */
export async function freeDiskBytes(): Promise<number | null> {
  try {
    await fs.mkdir(RECORDINGS_DIR, { recursive: true });
    const st = await fs.statfs(RECORDINGS_DIR);
    return st.bavail * st.bsize;
  } catch {
    return null;
  }
}
/** New recordings are refused below this much free space (RECORDINGS_MIN_FREE_GB, default 5). */
export const MIN_FREE_BYTES = () => Number(process.env.RECORDINGS_MIN_FREE_GB || 5) * 1024 ** 3;

/** "audio/webm;codecs=opus" → "audio/webm" (null when not allowed). */
export function baseMime(mime: unknown): string | null {
  if (typeof mime !== 'string') return null;
  const b = mime.split(';')[0].trim().toLowerCase();
  return ALLOWED_MIMES[b] ? b : null;
}

export const absPath = (rel: string) => {
  const p = path.resolve(RECORDINGS_DIR, rel);
  if (!p.startsWith(RECORDINGS_DIR + path.sep)) throw new Error('Bad recording path');
  return p;
};

export interface TimelineEntry { slide: number; t: number }

/** Sanitized slide timeline: [{slide >= 1, t >= 0 ms}] sorted by t, at most 5000 entries. */
export function cleanTimeline(v: unknown): TimelineEntry[] | null {
  if (!Array.isArray(v) || v.length > 5000) return null;
  const out: TimelineEntry[] = [];
  for (const e of v) {
    const slide = Number((e as any)?.slide);
    const t = Number((e as any)?.t);
    if (!Number.isInteger(slide) || slide < 1 || slide > 10_000 || !Number.isFinite(t) || t < 0 || t > 48 * 3600_000) return null;
    out.push({ slide, t: Math.round(t) });
  }
  return out.sort((a, b) => a.t - b.t);
}

// Chunk appends are serialized per recording (retries and parallel requests can't interleave).
const locks = new Map<string, Promise<unknown>>();
export function withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(id) || Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  locks.set(id, next);
  next.finally(() => { if (locks.get(id) === next) locks.delete(id); }).catch(() => undefined);
  return next;
}

let ffmpegOk: boolean | null = null;
export function hasFfmpeg(): Promise<boolean> {
  if (ffmpegOk !== null) return Promise.resolve(ffmpegOk);
  return new Promise((resolve) => {
    execFile(FFMPEG, ['-version'], { timeout: 10_000 }, (err) => {
      ffmpegOk = !err;
      resolve(ffmpegOk);
    });
  });
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(err, { stderr }));
      else resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

/** Audio duration in seconds read by ffmpeg (null when unknown). */
export async function probeDuration(file: string): Promise<number | null> {
  if (!(await hasFfmpeg())) return null;
  try {
    // ffmpeg prints "time=HH:MM:SS.xx" while decoding to null; the last one is the duration
    // audio only (-vn): decoding a long screen video would take minutes
    const { stderr } = await run(FFMPEG, ['-hide_banner', '-nostats', '-i', file, '-vn', '-f', 'null', '-progress', 'pipe:2', '-'], 300_000);
    const all = [...stderr.matchAll(/out_time_ms=(\d+)/g)];
    if (all.length) return Math.round(Number(all[all.length - 1][1]) / 1_000_000);
  } catch { /* ignore */ }
  return null;
}

/** Remux in place (stream copy) so the file gets a duration and seek index. Keeps the original on failure. */
export async function remux(file: string): Promise<boolean> {
  if (!(await hasFfmpeg())) return false;
  const ext = path.extname(file);
  const tmp = `${file}.remux${ext}`;
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-map', '0', '-c', 'copy'];
  if (ext === '.m4a' || ext === '.mp4') args.push('-movflags', '+faststart');
  args.push(tmp);
  try {
    await run(FFMPEG, args, 10 * 60_000);
    const st = await fs.stat(tmp);
    if (st.size < 100) throw new Error('empty remux');
    await fs.rename(tmp, file);
    return true;
  } catch {
    await fs.rm(tmp, { force: true });
    return false;
  }
}

/** Finalizes a recording: remux, real size, duration (client value, else ffmpeg), status READY/FAILED. */
export async function finalizeRecording(
  prisma: PrismaClient,
  rec: LessonRecording,
  input: { durationMs?: number | null; timeline?: TimelineEntry[] | null } = {},
) {
  const file = absPath(rec.filePath);
  const st = await fs.stat(file).catch(() => null);
  if (!st || st.size === 0) {
    return prisma.lessonRecording.update({
      where: { id: rec.id },
      data: { status: 'FAILED', finishedAt: new Date(), sizeBytes: 0 },
    });
  }
  await remux(file);
  const st2 = await fs.stat(file);
  let durationSec = input.durationMs != null && Number.isFinite(input.durationMs) && input.durationMs > 0
    ? Math.round(input.durationMs / 1000)
    : rec.durationSec;
  const probed = await probeDuration(file);
  if (probed && (!durationSec || Math.abs(probed - durationSec) > 5)) durationSec = probed;
  return prisma.lessonRecording.update({
    where: { id: rec.id },
    data: {
      status: 'READY',
      finishedAt: new Date(),
      sizeBytes: st2.size,
      durationSec: durationSec || 0,
      ...(input.timeline ? { slideTimeline: input.timeline as any } : {}),
    },
  });
}

/** Finalizes recordings left in RECORDING state (tab closed mid-lesson, API restarted). */
export async function sweepStaleRecordings(prisma: PrismaClient, log?: { warn: (o: unknown, m: string) => void }) {
  const cutoff = new Date(Date.now() - STALE_MS);
  const stale = await prisma.lessonRecording.findMany({
    where: { status: 'RECORDING', OR: [{ lastChunkAt: { lt: cutoff } }, { lastChunkAt: null, createdAt: { lt: cutoff } }] },
    take: 20,
  });
  for (const rec of stale) {
    try {
      await withLock(rec.id, () => finalizeRecording(prisma, rec));
    } catch (err) {
      log?.warn({ err, id: rec.id }, 'stale recording finalize failed');
    }
  }
  return stale.length;
}

/**
 * Retention: recordings of courses with Course.recordingRetentionDays set are deleted (file, row, AI-tutor material)
 * that many days after they were made. Default (null) = keep forever.
 */
export async function sweepRetention(prisma: PrismaClient, log?: { info: (o: unknown, m: string) => void }) {
  const courses = await prisma.course.findMany({ where: { recordingRetentionDays: { not: null } }, select: { id: true, recordingRetentionDays: true } });
  let deleted = 0;
  for (const c of courses) {
    const cutoff = new Date(Date.now() - c.recordingRetentionDays! * 86_400_000);
    const old = await prisma.lessonRecording.findMany({ where: { courseId: c.id, createdAt: { lt: cutoff }, status: { not: 'RECORDING' } } });
    for (const r of old) {
      await withLock(r.id, async () => {
        await prisma.lessonRecording.delete({ where: { id: r.id } }).catch(() => undefined);
        if (r.aiMaterialId) await prisma.aiTutorMaterial.deleteMany({ where: { id: r.aiMaterialId } });
        if (r.filePath) await fs.rm(absPath(r.filePath), { force: true });
      });
      deleted++;
    }
  }
  if (deleted) log?.info({ deleted }, 'recording retention sweep');
  return deleted;
}
