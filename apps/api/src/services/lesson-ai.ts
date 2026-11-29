/**
 * AI lesson summary from a lesson recording (docs/live-lesson.md → "AI lesson summary").
 *
 * 1. Transcription — Groq Whisper (GROQ_API_KEY), always on the server (the audio lives on its disk).
 *    Files over GROQ_MAX_MB are split with ffmpeg (stream copy, 20-minute parts) and the timestamps are offset.
 *    Every segment is mapped to the slide shown at that moment (recorded slide timeline).
 * 2. Conspect — Claude (utils/claude.ts), one call per recording: overview + key points + per-slide notes with
 *    timecodes. "Heavy" job: with AI_OFFLOAD_HEAVY=true the server stops at AWAITING_LOCAL and the owner's local
 *    runner (scripts/ai-analytics-run.mjs --only lessons) writes the conspect with the Claude subscription.
 * 3. The conspect + the transcript (with "[slide N · mm:ss]" markers) are stored as an AiTutorMaterial of the
 *    lesson, so the AI tutor can answer "see slide 12, minute 34".
 *
 * Every function takes the Prisma client explicitly (the runner points it at any database).
 */
import { promises as fs, createReadStream } from 'fs';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import type { PrismaClient, LessonRecording } from '@prisma/client';
import { getClaudeClient, buildQuizGenerationPrompt } from '../utils/claude.js';
import { absPath, hasFfmpeg } from '../utils/live-recordings.js';
import { isAiOffloadHeavy } from './ai-heavy.js';

const DEFAULT_MODEL = 'claude-opus-5';
const WHISPER_MODEL = process.env.GROQ_WHISPER_MODEL || 'whisper-large-v3-turbo';
const GROQ_MAX_BYTES = Number(process.env.GROQ_MAX_MB || 24) * 1024 * 1024;
const PART_SECONDS = 20 * 60;
/** A job not updated for this long is considered interrupted (API restart). */
const STALE_JOB_MS = 30 * 60_000;

export type AiStatus = 'TRANSCRIBING' | 'SUMMARIZING' | 'AWAITING_LOCAL' | 'READY' | 'FAILED';

export interface TranscriptSegment { start: number; end: number; text: string; slide: number }
export interface Transcript { language: string | null; segments: TranscriptSegment[] }
export interface LessonSummary {
  language: string;
  overview: string;
  keyPoints: string[];
  slides: Array<{ slide: number; start: number; title: string; points: string[] }>;
}

export class LessonAiError extends Error {
  constructor(public code: 'NO_GROQ_KEY' | 'TOO_LARGE_NO_FFMPEG' | 'EMPTY_TRANSCRIPT' | 'BAD_AI_OUTPUT' | 'AI_REFUSED' | 'NOT_READY', message: string) {
    super(message);
  }
}

const timelineOf = (rec: Pick<LessonRecording, 'slideTimeline'>) =>
  (Array.isArray(rec.slideTimeline) ? (rec.slideTimeline as Array<{ slide: number; t: number }>) : []).slice().sort((a, b) => a.t - b.t);

export function slideAtSec(timeline: Array<{ slide: number; t: number }>, sec: number) {
  let slide = timeline[0]?.slide ?? 1;
  for (const e of timeline) {
    if (e.t <= sec * 1000) slide = e.slide;
    else break;
  }
  return slide;
}

export const mmss = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

async function setStatus(prisma: PrismaClient, id: string, status: AiStatus, extra: Record<string, unknown> = {}) {
  await prisma.lessonRecording.update({
    where: { id },
    data: { aiStatus: status, aiUpdatedAt: new Date(), ...(status !== 'FAILED' ? { aiError: null } : {}), ...extra } as any,
  });
}

/* ------------------------------------------------------------------ */
/* 1. Transcription                                                    */
/* ------------------------------------------------------------------ */

function run(cmd: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err) => (err ? reject(err) : resolve()));
  });
}

/** Audio track of a screen recording (stream copy into an audio-only container); null without ffmpeg. */
async function extractAudio(file: string, dir: string): Promise<string | null> {
  if (!(await hasFfmpeg())) return null;
  const ext = path.extname(file) === '.mp4' ? '.m4a' : '.webm';
  const out = path.join(dir, `audio${ext}`);
  await run(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vn', '-map', '0:a:0', '-c', 'copy', out], 10 * 60_000);
  return out;
}

/** Splits the file into ~20-minute parts (stream copy). Returns [{file, offsetSec}] and a cleanup function. */
async function splitAudio(srcFile: string, video = false): Promise<{ parts: Array<{ file: string; offset: number }>; cleanup: () => Promise<void> }> {
  let file = srcFile;
  let extracted: string | null = null;
  if (video) {
    // Screen recording: transcribe its audio track. Without ffmpeg the webm/mp4 itself is sent (Groq accepts
    // webm/mp4 containers) — fine for short videos, larger ones hit the Groq size limit.
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lesson-ai-a-'));
    extracted = dir;
    file = (await extractAudio(srcFile, dir)) || srcFile;
  }
  const inner = await splitAudioFile(file);
  return { parts: inner.parts, cleanup: async () => { await inner.cleanup(); if (extracted) await fs.rm(extracted, { recursive: true, force: true }); } };
}

async function splitAudioFile(file: string): Promise<{ parts: Array<{ file: string; offset: number }>; cleanup: () => Promise<void> }> {
  const st = await fs.stat(file);
  if (st.size <= GROQ_MAX_BYTES) return { parts: [{ file, offset: 0 }], cleanup: async () => undefined };
  if (!(await hasFfmpeg())) throw new LessonAiError('TOO_LARGE_NO_FFMPEG', 'Recording is larger than the Groq limit and ffmpeg is not installed');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lesson-ai-'));
  const ext = path.extname(file) || '.webm';
  const list = path.join(dir, 'parts.csv');
  await run(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-i', file, '-map', '0:a', '-c', 'copy',
    '-f', 'segment', '-segment_time', String(PART_SECONDS), '-reset_timestamps', '1',
    '-segment_list', list, '-segment_list_type', 'csv', path.join(dir, `part%03d${ext}`),
  ], 10 * 60_000);
  const rows = (await fs.readFile(list, 'utf8')).trim().split('\n').filter(Boolean);
  const parts = rows.map((r) => {
    const [name, start] = r.split(',');
    return { file: path.join(dir, name), offset: Number(start) || 0 };
  });
  return { parts, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}

/**
 * LOCAL TESTING ONLY: TRANSCRIBE_PROVIDER=mlx-whisper runs the mlx_whisper CLI (Apple Silicon) instead of Groq.
 * Ignored when NODE_ENV=production.
 */
export const useLocalWhisper = () =>
  (process.env.TRANSCRIBE_PROVIDER || '').toLowerCase() === 'mlx-whisper' && process.env.NODE_ENV !== 'production';

async function mlxWhisper(file: string): Promise<any> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lesson-ai-mlx-'));
  try {
    await run(process.env.MLX_WHISPER_BIN || 'mlx_whisper', [
      file, '--model', process.env.MLX_WHISPER_MODEL || 'mlx-community/whisper-large-v3-turbo',
      '--output-format', 'json', '--output-dir', dir, '--output-name', 'out', '--verbose', 'False',
    ], 30 * 60_000);
    return JSON.parse(await fs.readFile(path.join(dir, 'out.json'), 'utf8'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

export function isTranscriptionConfigured() {
  return !!process.env.GROQ_API_KEY || useLocalWhisper();
}

export async function transcribeRecording(prisma: PrismaClient, rec: LessonRecording): Promise<Transcript> {
  const local = useLocalWhisper();
  const apiKey = process.env.GROQ_API_KEY;
  if (!local && !apiKey) throw new LessonAiError('NO_GROQ_KEY', 'GROQ_API_KEY is not set');
  const groq = local ? null : new (await import('groq-sdk')).default({ apiKey });
  const timeline = timelineOf(rec);
  const { parts, cleanup } = local
    ? { parts: [{ file: absPath(rec.filePath), offset: 0 }], cleanup: async () => undefined }
    : await splitAudio(absPath(rec.filePath), rec.mime.startsWith('video/'));
  const segments: TranscriptSegment[] = [];
  let language: string | null = null;
  try {
    for (const part of parts) {
      const res: any = local ? await mlxWhisper(part.file) : await groq!.audio.transcriptions.create({
        file: createReadStream(part.file),
        model: WHISPER_MODEL,
        response_format: 'verbose_json',
        timestamp_granularities: ['segment'],
        temperature: 0,
      } as any);
      language = language || res.language || null;
      for (const s of res.segments || []) {
        const text = String(s.text || '').trim();
        if (!text) continue;
        // Whisper hallucinates on silence: drop segments it marks as "no speech"
        if (typeof s.no_speech_prob === 'number' && s.no_speech_prob > 0.8) continue;
        const start = Math.round((Number(s.start) + part.offset) * 10) / 10;
        const end = Math.round((Number(s.end) + part.offset) * 10) / 10;
        segments.push({ start, end, text, slide: slideAtSec(timeline, start) });
      }
    }
  } finally {
    await cleanup();
  }
  const transcript: Transcript = { language, segments };
  await prisma.lessonRecording.update({ where: { id: rec.id }, data: { transcript: transcript as any, aiUpdatedAt: new Date() } });
  return transcript;
}

/* ------------------------------------------------------------------ */
/* 2. Conspect (Claude)                                                */
/* ------------------------------------------------------------------ */

const LANG_NAMES: Record<string, string> = { az: 'Azerbaijani', ru: 'Russian', en: 'English', azerbaijani: 'Azerbaijani', russian: 'Russian', english: 'English' };

/** Transcript grouped by consecutive slide: "[slide 3 · 2:15] text…" lines. */
export function transcriptBySlide(t: Transcript) {
  const blocks: Array<{ slide: number; start: number; text: string }> = [];
  for (const s of t.segments) {
    const last = blocks[blocks.length - 1];
    if (last && last.slide === s.slide) last.text += ' ' + s.text;
    else blocks.push({ slide: s.slide, start: s.start, text: s.text });
  }
  return blocks;
}

export function buildSummaryPrompt(p: { lessonTitle: string; courseTitle: string; transcript: Transcript; durationSec: number }) {
  const lang = LANG_NAMES[(p.transcript.language || '').toLowerCase()] || 'the language the teacher speaks';
  const body = transcriptBySlide(p.transcript)
    .map((b) => `[slide ${b.slide} · ${mmss(b.start)}] ${b.text}`)
    .join('\n');
  return `You are preparing a lesson conspect (study notes) for students of an online school, from the transcript of a recorded live lesson.

Course: ${p.courseTitle}
Lesson: ${p.lessonTitle}
Duration: ${mmss(p.durationSec)}

The transcript below is grouped by the presentation slide that was on screen; each block starts with "[slide N · mm:ss]" (time from the start of the recording). Speech recognition may contain errors — fix obvious ones from context, never invent content that was not said.

<transcript>
${body}
</transcript>

Write the notes in ${lang} (the language of the lesson). Return ONLY a JSON object, no markdown fences:
{
  "language": "<ISO 639-1 code of the notes>",
  "overview": "<3-5 sentences: what the lesson covered>",
  "keyPoints": ["<the 5-10 most important takeaways>"],
  "slides": [
    { "slide": <slide number>, "start": <seconds from the start where this part begins>, "title": "<short title of what was discussed>", "points": ["<1-5 concise notes>"] }
  ]
}
Rules: one "slides" entry per block of the transcript where something meaningful was said (merge tiny blocks into a neighbour, skip blocks with only noise); keep the order; "start" must be the block's time in seconds (convert mm:ss).`;
}

function parseSummary(text: string): LessonSummary {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new LessonAiError('BAD_AI_OUTPUT', 'AI answer has no JSON');
  let j: any;
  try { j = JSON.parse(m[0]); } catch { throw new LessonAiError('BAD_AI_OUTPUT', 'AI answer is not valid JSON'); }
  const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const slides = Array.isArray(j.slides) ? j.slides : [];
  return {
    language: str(j.language, 10) || 'ru',
    overview: str(j.overview, 4000),
    keyPoints: (Array.isArray(j.keyPoints) ? j.keyPoints : []).map((x: unknown) => str(x, 500)).filter(Boolean).slice(0, 20),
    slides: slides
      .map((s: any) => ({
        slide: Math.max(1, Math.round(Number(s.slide) || 1)),
        start: Math.max(0, Number(s.start) || 0),
        title: str(s.title, 300),
        points: (Array.isArray(s.points) ? s.points : []).map((x: unknown) => str(x, 500)).filter(Boolean).slice(0, 8),
      }))
      .filter((s: any) => s.title || s.points.length)
      .sort((a: any, b: any) => a.start - b.start),
  };
}

/** Conspect + transcript as the lesson's AI-tutor material (created or updated). */
async function upsertTutorMaterial(prisma: PrismaClient, rec: LessonRecording, summary: LessonSummary, t: Transcript) {
  const lesson = await prisma.lesson.findUnique({ where: { id: rec.lessonId }, select: { titleRu: true, titleAz: true } });
  const date = (rec.finishedAt || rec.createdAt).toISOString().slice(0, 10);
  const conspect = [
    `Конспект записи урока «${lesson?.titleRu || lesson?.titleAz}» (${date}). Ссылки вида [слайд N · мм:сс] — номер слайда презентации и время от начала записи.`,
    '',
    summary.overview,
    '',
    ...summary.keyPoints.map((k) => `- ${k}`),
    '',
    ...summary.slides.flatMap((s) => [`[слайд ${s.slide} · ${mmss(s.start)}] ${s.title}`, ...s.points.map((p) => `  - ${p}`)]),
    '',
    'Транскрипт:',
    ...transcriptBySlide(t).map((b) => `[слайд ${b.slide} · ${mmss(b.start)}] ${b.text}`),
  ].join('\n');
  const data = {
    courseId: rec.courseId,
    lessonId: rec.lessonId,
    title: `Запись урока: ${rec.title}`,
    content: conspect,
    tags: ['lesson_recording'] as any,
    notes: `recording:${rec.id}`,
  };
  if (rec.aiMaterialId) {
    const exists = await prisma.aiTutorMaterial.findUnique({ where: { id: rec.aiMaterialId }, select: { id: true } });
    if (exists) {
      await prisma.aiTutorMaterial.update({ where: { id: rec.aiMaterialId }, data });
      return rec.aiMaterialId;
    }
  }
  const created = await prisma.aiTutorMaterial.create({ data: { ...data, order: 1000 } });
  return created.id;
}

export async function summarizeRecording(prisma: PrismaClient, recordingId: string, opts: { model?: string } = {}) {
  const rec = await prisma.lessonRecording.findUnique({ where: { id: recordingId } });
  if (!rec) throw new LessonAiError('NOT_READY', 'Recording not found');
  const t = rec.transcript as unknown as Transcript | null;
  if (!t || !t.segments?.length) throw new LessonAiError('EMPTY_TRANSCRIPT', 'No speech was recognized in the recording');
  const lesson = await prisma.lesson.findUnique({
    where: { id: rec.lessonId },
    select: { titleRu: true, titleAz: true, titleEn: true, course: { select: { titleRu: true, titleAz: true, titleEn: true } } },
  });
  await setStatus(prisma, rec.id, 'SUMMARIZING');
  const prompt = buildSummaryPrompt({
    lessonTitle: lesson?.titleRu || lesson?.titleAz || '',
    courseTitle: lesson?.course?.titleRu || lesson?.course?.titleAz || '',
    transcript: t,
    durationSec: rec.durationSec,
  });
  const anthropic = getClaudeClient();
  const response = await anthropic.messages.create({
    model: opts.model || DEFAULT_MODEL,
    max_tokens: 16000,
    messages: [{ role: 'user', content: prompt }],
  });
  if (response.stop_reason === 'refusal') throw new LessonAiError('AI_REFUSED', 'AI declined to summarize this recording');
  const text = response.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
  const summary = parseSummary(text);
  const fresh = await prisma.lessonRecording.findUnique({ where: { id: rec.id } });
  const materialId = await upsertTutorMaterial(prisma, fresh || rec, summary, t);
  await setStatus(prisma, rec.id, 'READY', { summary: summary as any, aiMaterialId: materialId });
  // «Догнать урок»: a draft quiz from the same notes (once; the teacher can regenerate)
  if (!rec.catchUpQuizId) {
    await generateCatchUpQuiz(prisma, rec.id, { model: opts.model }).catch(async (err) => {
      await prisma.lessonRecording.update({ where: { id: rec.id }, data: { catchUpQuizStatus: 'FAILED', aiError: `quiz: ${String(err?.message || err).slice(0, 300)}` } });
    });
  }
  return summary;
}

/* ------------------------------------------------------------------ */
/* «Догнать урок»: 5 questions from the conspect + transcript          */
/* ------------------------------------------------------------------ */

const CATCH_UP_QUESTIONS = 5;

/**
 * Creates (or replaces, while still unpublished) a draft Quiz of the lesson from the recording's AI notes.
 * Quiz.isPublished = false: students see it only after the teacher reviews and publishes it
 * (the usual quizzes page). Returns the quiz id.
 */
export async function generateCatchUpQuiz(prisma: PrismaClient, recordingId: string, opts: { model?: string } = {}) {
  const rec = await prisma.lessonRecording.findUnique({ where: { id: recordingId } });
  if (!rec) throw new LessonAiError('NOT_READY', 'Recording not found');
  const summary = rec.summary as unknown as LessonSummary | null;
  const t = rec.transcript as unknown as Transcript | null;
  if (!summary || !t?.segments?.length) throw new LessonAiError('NOT_READY', 'The AI notes are not ready yet');
  const lesson = await prisma.lesson.findUnique({ where: { id: rec.lessonId }, select: { titleAz: true, titleRu: true, titleEn: true } });
  const locale = ['az', 'ru', 'en'].includes(summary.language) ? summary.language : 'ru';
  const lessonTitle = (locale === 'az' ? lesson?.titleAz : locale === 'en' ? lesson?.titleEn : lesson?.titleRu) || lesson?.titleRu || '';
  const notes = [
    summary.overview,
    ...summary.keyPoints.map((k) => `- ${k}`),
    ...summary.slides.flatMap((s) => [`[slide ${s.slide}] ${s.title}`, ...s.points.map((p) => `  - ${p}`)]),
  ].join('\n');
  const transcriptText = transcriptBySlide(t).map((b) => `[slide ${b.slide} · ${mmss(b.start)}] ${b.text}`).join('\n');
  const prompt = buildQuizGenerationPrompt({
    lessonTitle,
    materials: [
      { title: 'Lesson notes (from the recording)', content: notes, tags: ['important'] },
      { title: 'Transcript of the recorded lesson', content: transcriptText },
    ],
    questionCount: CATCH_UP_QUESTIONS,
    locale,
  });
  const response = await getClaudeClient().messages.create({
    model: opts.model || DEFAULT_MODEL,
    max_tokens: 16000,
    messages: [{ role: 'user', content: prompt }],
  });
  if (response.stop_reason === 'refusal') throw new LessonAiError('AI_REFUSED', 'AI declined to generate the quiz');
  const text = response.content.map((b: any) => (b.type === 'text' ? b.text : '')).join('');
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) throw new LessonAiError('BAD_AI_OUTPUT', 'AI answer has no JSON array');
  let questions: any[];
  try { questions = JSON.parse(m[0]); } catch { throw new LessonAiError('BAD_AI_OUTPUT', 'AI answer is not valid JSON'); }
  questions = questions.filter((q) => q && typeof q.question === 'string' && Array.isArray(q.options) && q.options.length >= 2).slice(0, CATCH_UP_QUESTIONS);
  if (!questions.length) throw new LessonAiError('BAD_AI_OUTPUT', 'No usable questions');

  const word = locale === 'az' ? 'Dərsə çat' : locale === 'en' ? 'Catch up' : 'Догнать урок';
  const date = (rec.finishedAt || rec.createdAt).toISOString().slice(0, 10);
  const data = {
    courseId: rec.courseId,
    lessonId: rec.lessonId,
    teacherId: rec.actorType === 'teacher' ? rec.actorId : null,
    title: `${lessonTitle} — ${word} (${date})`,
    description: locale === 'ru'
      ? 'Вопросы по записи урока для тех, кто его пропустил. Сгенерированы ИИ по конспекту записи; проверены преподавателем.'
      : locale === 'az' ? 'Dərsi buraxanlar üçün dərsin yazısı üzrə suallar (Sİ, müəllim tərəfindən yoxlanılıb).' : 'Questions on the lesson recording for students who missed it (AI-generated, reviewed by the teacher).',
    maxAttempts: 3,
    passingScore: 60,
    showResults: true,
    shuffleQuestions: true,
    isPublished: false, // the teacher reviews first
  };
  const qs = questions.map((q: any, idx: number) => {
    const opts = q.options.map((opt: string, i: number) => ({ id: String.fromCharCode(97 + i), text: String(opt) }));
    const raw = Array.isArray(q.correctAnswer) ? q.correctAnswer : [q.correctAnswer];
    const correct = raw.map((ans: string) => (/^[a-z]$/.test(ans) ? ans : opts.find((o: any) => o.text.toLowerCase().trim() === String(ans).toLowerCase().trim())?.id ?? ans));
    return {
      type: (['MULTIPLE_CHOICE', 'TRUE_FALSE', 'MULTIPLE_SELECT'].includes(q.type) ? q.type : 'MULTIPLE_CHOICE') as any,
      question: q.question, options: opts, correctAnswer: correct, points: q.points || 10, explanation: q.explanation || null, order: idx,
    };
  });
  // Replace an unpublished previous draft; never touch a quiz the teacher already published
  let quizId = rec.catchUpQuizId;
  const prev = quizId ? await prisma.quiz.findUnique({ where: { id: quizId }, select: { isPublished: true } }) : null;
  if (prev && !prev.isPublished) {
    await prisma.quizQuestion.deleteMany({ where: { quizId: quizId! } });
    await prisma.quiz.update({ where: { id: quizId! }, data: { ...data, questions: { create: qs } } });
  } else {
    const quiz = await prisma.quiz.create({ data: { ...data, questions: { create: qs } } });
    quizId = quiz.id;
  }
  await prisma.lessonRecording.update({ where: { id: rec.id }, data: { catchUpQuizId: quizId, catchUpQuizStatus: 'READY' } });
  return quizId!;
}

/* ------------------------------------------------------------------ */
/* Job orchestration                                                   */
/* ------------------------------------------------------------------ */

const running = new Set<string>();

export function isLessonAiConfigured() {
  return isTranscriptionConfigured();
}

/**
 * Runs the pipeline in the background (not awaited by the HTTP request). `force` re-transcribes.
 * Returns false when a job for the recording is already running in this process.
 */
export function startLessonAi(prisma: PrismaClient, recordingId: string, opts: { force?: boolean; log?: { warn: (o: unknown, m: string) => void } } = {}) {
  if (running.has(recordingId)) return false;
  running.add(recordingId);
  (async () => {
    try {
      const rec = await prisma.lessonRecording.findUnique({ where: { id: recordingId } });
      if (!rec || rec.status !== 'READY') throw new LessonAiError('NOT_READY', 'Recording is not finished');
      if (opts.force || !(rec.transcript as any)?.segments) {
        await setStatus(prisma, rec.id, 'TRANSCRIBING');
        await transcribeRecording(prisma, rec);
      }
      if (isAiOffloadHeavy()) {
        await setStatus(prisma, rec.id, 'AWAITING_LOCAL');
        return;
      }
      await summarizeRecording(prisma, rec.id);
    } catch (err: any) {
      opts.log?.warn({ err, recordingId }, 'lesson AI job failed');
      const msg = err instanceof LessonAiError ? `${err.code}: ${err.message}` : String(err?.message || err).slice(0, 500);
      await setStatus(prisma, recordingId, 'FAILED', { aiError: msg }).catch(() => undefined);
    } finally {
      running.delete(recordingId);
    }
  })();
  return true;
}

/** Jobs interrupted by a restart → FAILED (the teacher can regenerate). */
export async function sweepInterruptedLessonAi(prisma: PrismaClient) {
  const cutoff = new Date(Date.now() - STALE_JOB_MS);
  await prisma.lessonRecording.updateMany({
    where: { aiStatus: { in: ['TRANSCRIBING', 'SUMMARIZING'] }, aiUpdatedAt: { lt: cutoff } },
    data: { aiStatus: 'FAILED', aiError: 'Interrupted (server restart) — regenerate' },
  });
}

/** Owner's local runner: conspects of every recording waiting for it (AI_OFFLOAD_HEAVY). */
export async function processAwaitingLessonSummaries(
  prisma: PrismaClient,
  opts: { model?: string; dryRun?: boolean; onItem?: (r: { id: string; title: string; ok: boolean; error?: string }) => void } = {},
) {
  // catch-up quizzes requested while AI_OFFLOAD_HEAVY was on
  const quizzes = await prisma.lessonRecording.findMany({ where: { catchUpQuizStatus: 'AWAITING_LOCAL', aiStatus: 'READY' }, select: { id: true, title: true } });
  for (const r of quizzes) {
    if (opts.dryRun) { opts.onItem?.({ ...r, title: `${r.title} (quiz)`, ok: true }); continue; }
    try {
      await generateCatchUpQuiz(prisma, r.id, { model: opts.model });
      opts.onItem?.({ ...r, title: `${r.title} (quiz)`, ok: true });
    } catch (err: any) {
      opts.onItem?.({ ...r, title: `${r.title} (quiz)`, ok: false, error: String(err?.message || err).slice(0, 300) });
    }
  }
  const rows = await prisma.lessonRecording.findMany({ where: { aiStatus: 'AWAITING_LOCAL' }, orderBy: { createdAt: 'asc' }, select: { id: true, title: true } });
  for (const r of rows) {
    if (opts.dryRun) { opts.onItem?.({ ...r, ok: true }); continue; }
    try {
      await summarizeRecording(prisma, r.id, { model: opts.model });
      opts.onItem?.({ ...r, ok: true });
    } catch (err: any) {
      const msg = err instanceof LessonAiError ? `${err.code}: ${err.message}` : String(err?.message || err).slice(0, 500);
      await setStatus(prisma, r.id, 'AWAITING_LOCAL', { aiError: msg }).catch(() => undefined);
      opts.onItem?.({ ...r, ok: false, error: msg });
    }
  }
  return rows.length + quizzes.length;
}
