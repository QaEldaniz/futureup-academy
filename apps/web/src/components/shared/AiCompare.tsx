'use client';

/**
 * «Сравнение ИИ» — blind comparison of AI-tutor models (shared by /admin/ai-compare and
 * /lms/teacher/ai-compare). API: /api/ai-compare/* (apps/api/src/routes/ai-compare.routes.ts).
 * Strings: lib/lms-translations.ts (aic* keys), looked up with the locale passed in.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Scale, Star, Loader2, ArrowLeft, Send, Sparkles, Info, Clock, ChevronLeft, ChevronRight, MessageSquare } from 'lucide-react';
import { authFetch } from '@/lib/auth-fetch';
import translations, { type LmsLocale } from '@/lib/lms-translations';
import MarkdownRenderer from '@/components/shared/MarkdownRenderer';
import { cn } from '@/lib/utils';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
const API = `${API_URL}/api/ai-compare`;

type Titled = { titleAz: string; titleRu: string; titleEn: string };
type Lesson = Titled & { id: string; order: number };
type Course = Titled & { id: string; slug: string; isActive: boolean; lessons: Lesson[] };

interface Answer {
  id: string;
  label: string;
  text: string;
  latencyMs: number;
  myScore: number | null;
  myComment: string | null;
  model?: string;
  costUsd?: number | null;
  estCostUsd?: number | null;
  avgScore?: number | null;
  ratingsCount?: number;
  ratings?: Array<{ score: number; comment: string | null; raterRole: string; raterName: string; isMe: boolean }>;
}
interface RunDetail {
  id: string;
  course: Titled | null;
  lesson: (Titled & { order: number }) | null;
  question: string;
  locale: string;
  source: string;
  createdAt: string;
  asker: { name: string; nameRu?: string; nameEn?: string; role: string; type: string };
  revealed: boolean;
  answers: Answer[];
}
interface RunItem {
  id: string;
  question: string;
  locale: string;
  source: string;
  createdAt: string;
  course: Titled | null;
  lesson: (Titled & { order: number }) | null;
  asker: { name: string; nameRu?: string; nameEn?: string; role: string };
  ratersCount: number;
  myRated: number;
  answersCount: number;
  revealed: boolean;
  scores: Array<{ label: string; model: string; avgScore: number | null; ratingsCount: number }> | null;
}
interface SummaryModel {
  model: string;
  avgScore: number | null;
  ratingsCount: number;
  answersCount: number;
  avgLatencyMs: number | null;
  avgCostUsd: number | null;
  apiAnswers: number;
  estCostUsd: number | null;
  estAnswers: number;
  wins: number;
  byRole: Record<string, { avgScore: number; count: number }>;
  byLocale: Record<string, { avgScore: number | null; count: number; wins: number; answers: number }>;
}
interface Config { generateEnabled: boolean; dailyRunLimit: number; runsToday: number }

const SUGGESTED: Record<'az' | 'ru', string[]> = {
  ru: [
    'Чем тест-кейс отличается от чек-листа?',
    'Объясни классы эквивалентности на примере',
    'Что такое анализ граничных значений и зачем он нужен?',
  ],
  az: [
    'Test-keys yoxlama siyahısından nə ilə fərqlənir?',
    'Ekvivalentlik siniflərini nümunə ilə izah et',
    'Sərhəd dəyərlərinin analizi nədir və nə üçün lazımdır?',
  ],
};

const MODEL_NAMES: Record<string, string> = {
  'claude-opus-5': 'Claude Opus 5',
  'claude-sonnet-5': 'Claude Sonnet 5',
  'claude-haiku-4-5': 'Claude Haiku 4.5',
};
const modelName = (id?: string) => (id ? MODEL_NAMES[id] || id : '—');
const usd = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `$${v < 0.01 ? v.toFixed(4) : v.toFixed(3)}`);
const secs = (ms: number | null | undefined) => (ms === null || ms === undefined ? '—' : (ms / 1000).toFixed(1));

export function AiCompare({ locale: uiLocale }: { locale: string }) {
  const loc: LmsLocale = uiLocale === 'ru' || uiLocale === 'en' ? uiLocale : 'az';
  const t = useCallback((key: string, params?: Record<string, string | number>) => {
    const e = translations[key];
    let s = e ? e[loc] || e.en : key;
    if (params) for (const [k, v] of Object.entries(params)) s = s.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    return s;
  }, [loc]);
  const tf = useCallback((item: Partial<Titled> | null | undefined) => {
    if (!item) return '—';
    if (loc === 'ru') return item.titleRu || item.titleEn || item.titleAz || '—';
    if (loc === 'en') return item.titleEn || item.titleAz || item.titleRu || '—';
    return item.titleAz || item.titleEn || item.titleRu || '—';
  }, [loc]);
  const personName = (p: { name: string; nameRu?: string; nameEn?: string }) =>
    (loc === 'ru' && p.nameRu) || (loc === 'en' && p.nameEn) || p.name;

  const [config, setConfig] = useState<Config | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [tab, setTab] = useState<'compare' | 'rate' | 'summary'>('rate');
  const [openRun, setOpenRun] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [c, cs] = await Promise.all([
          authFetch(`${API}/config`).then((r) => r.json()),
          authFetch(`${API}/courses`).then((r) => r.json()),
        ]);
        if (c.success) {
          setConfig(c.data);
          if (c.data.generateEnabled) setTab('compare');
        } else setError(c.message || t('aicError'));
        if (cs.success) setCourses(cs.data);
      } catch {
        setError(t('aicError'));
      }
    })();
  }, [t]);

  const openById = async (id: string) => {
    setError(null);
    const r = await authFetch(`${API}/runs/${id}`).then((x) => x.json()).catch(() => null);
    if (r?.success) setOpenRun(r.data);
    else setError(r?.message || t('aicError'));
  };

  const tabs = [
    ...(config?.generateEnabled ? [{ key: 'compare' as const, label: t('aicTabCompare') }] : []),
    { key: 'rate' as const, label: t('aicTabRate') },
    { key: 'summary' as const, label: t('aicTabSummary') },
  ];

  return (
    <div className="space-y-5 max-w-7xl mx-auto">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center shrink-0">
            <Scale className="w-5 h-5 text-white" />
          </span>
          {t('aicTitle')}
        </h1>
        <p className="mt-3 text-sm text-gray-600 dark:text-gray-300 flex gap-2 items-start bg-violet-50 dark:bg-violet-500/10 border border-violet-200 dark:border-violet-500/20 rounded-xl px-4 py-3">
          <Info className="w-4 h-4 mt-0.5 shrink-0 text-violet-500" />
          <span>{t('aicNote')}</span>
        </p>
        {config && !config.generateEnabled && (
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{t('aicReadonly')}</p>
        )}
      </div>

      {error && (
        <div className="text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-xl px-4 py-2">{error}</div>
      )}

      {openRun ? (
        <RunView run={openRun} onBack={() => setOpenRun(null)} onUpdate={setOpenRun} t={t} tf={tf} personName={personName} />
      ) : (
        <>
          <div className="flex gap-1 overflow-x-auto border-b border-gray-200 dark:border-gray-800">
            {tabs.map((x) => (
              <button
                key={x.key}
                onClick={() => setTab(x.key)}
                className={cn(
                  'px-4 py-2 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition-colors',
                  tab === x.key
                    ? 'border-violet-500 text-violet-600 dark:text-violet-400'
                    : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white',
                )}
              >
                {x.label}
              </button>
            ))}
          </div>
          {!config ? (
            !error && <div className="flex justify-center py-16"><Loader2 className="w-7 h-7 animate-spin text-violet-500" /></div>
          ) : tab === 'compare' && config.generateEnabled ? (
            <CompareForm
              courses={courses} config={config} t={t} tf={tf}
              onDone={(run) => { setOpenRun(run); setConfig({ ...config, runsToday: config.runsToday + 1 }); }}
              onError={setError}
            />
          ) : tab === 'summary' ? (
            <SummaryView t={t} />
          ) : null}
          {config && tab !== 'compare' && (
            <RunsList t={t} tf={tf} personName={personName} onOpen={openById} defaultUnrated={tab === 'rate'} key={tab} />
          )}
        </>
      )}
    </div>
  );
}

type T = (key: string, params?: Record<string, string | number>) => string;
type TF = (item: Partial<Titled> | null | undefined) => string;

/* ------------------------------------------------------------------ */

function CompareForm({ courses, config, t, tf, onDone, onError }: {
  courses: Course[]; config: Config; t: T; tf: TF; onDone: (r: RunDetail) => void; onError: (e: string | null) => void;
}) {
  const [courseId, setCourseId] = useState('');
  const [lessonId, setLessonId] = useState('');
  const [locale, setLocale] = useState<'az' | 'ru'>('az');
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!courseId && courses.length) {
      const qa = courses.find((c) => c.slug === 'qa-engineering') || courses[0];
      setCourseId(qa.id);
    }
  }, [courses, courseId]);
  const course = courses.find((c) => c.id === courseId);

  const submit = async () => {
    if (!courseId || !question.trim() || busy) return;
    setBusy(true);
    onError(null);
    try {
      const r = await authFetch(`${API}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseId, lessonId: lessonId || null, question: question.trim(), locale }),
      }).then((x) => x.json());
      if (r.success) onDone(r.data);
      else onError(r.message || t('aicError'));
    } catch {
      onError(t('aicError'));
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/40';
  return (
    <div className="bg-white dark:bg-gray-900/60 border border-gray-200 dark:border-gray-800 rounded-2xl p-4 sm:p-6 space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('aicCourse')}</span>
          <select className={field} value={courseId} onChange={(e) => { setCourseId(e.target.value); setLessonId(''); }}>
            {courses.map((c) => <option key={c.id} value={c.id}>{tf(c)}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('aicLesson')}</span>
          <select className={field} value={lessonId} onChange={(e) => setLessonId(e.target.value)}>
            <option value="">{t('aicCourseLevel')}</option>
            {(course?.lessons || []).map((l) => <option key={l.id} value={l.id}>#{l.order} {tf(l)}</option>)}
          </select>
        </label>
      </div>
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('aicLanguage')}</span>
        <div className="inline-flex rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
          {(['az', 'ru'] as const).map((l) => (
            <button key={l} onClick={() => setLocale(l)}
              className={cn('px-4 py-1.5 text-sm font-medium uppercase', locale === l ? 'bg-violet-600 text-white' : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800')}>
              {l}
            </button>
          ))}
        </div>
        <span className="ml-auto text-xs text-gray-500 dark:text-gray-400">{t('aicLimit', { n: config.runsToday, max: config.dailyRunLimit })}</span>
      </div>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('aicQuestion')}</span>
        <textarea className={cn(field, 'min-h-[96px]')} maxLength={2000} value={question}
          onChange={(e) => setQuestion(e.target.value)} placeholder={t('aicQuestionPh')} />
      </label>
      <div className="flex flex-wrap gap-2 items-center">
        <span className="text-xs text-gray-500 dark:text-gray-400">{t('aicSuggested')}</span>
        {SUGGESTED[locale].map((s) => (
          <button key={s} onClick={() => setQuestion(s)}
            className="text-xs px-3 py-1 rounded-full bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-500/20 text-left">
            {s}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3 flex-wrap">
        <button onClick={submit} disabled={busy || !question.trim() || !courseId}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-sm font-semibold">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          {t('aicCompareBtn')}
        </button>
        {busy && <span className="text-sm text-gray-500 dark:text-gray-400">{t('aicGenerating')}</span>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function Stars({ value, onChange, disabled }: { value: number | null; onChange: (n: number) => void; disabled?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value ?? 0;
  return (
    <div className="flex gap-1" onMouseLeave={() => setHover(null)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" disabled={disabled} aria-label={`${n}`}
          onMouseEnter={() => setHover(n)} onClick={() => onChange(n)}
          className="p-1 -m-0.5 disabled:opacity-50">
          <Star className={cn('w-6 h-6 transition-colors', n <= shown ? 'fill-amber-400 text-amber-400' : 'text-gray-300 dark:text-gray-600')} />
        </button>
      ))}
    </div>
  );
}

function AnswerCard({ runId, answer, revealed, source, onUpdate, t }: {
  runId: string; answer: Answer; revealed: boolean; source: string; onUpdate: (r: RunDetail) => void; t: T;
}) {
  const [comment, setComment] = useState(answer.myComment || '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState(false);
  useEffect(() => { setComment(answer.myComment || ''); }, [answer.myComment]);

  const rate = async (score: number) => {
    setSaving(true);
    setErr(false);
    try {
      const r = await authFetch(`${API}/rate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId, label: answer.label, score, comment }),
      }).then((x) => x.json());
      if (r.success) {
        onUpdate(r.data);
        setSaved(true);
        setTimeout(() => setSaved(false), 1500);
      } else setErr(true);
    } catch {
      setErr(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col bg-white dark:bg-gray-900/60 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden min-w-0">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-gray-100 dark:border-gray-800">
        <span className="font-semibold text-gray-900 dark:text-white">{t('aicAnswer', { label: answer.label })}</span>
        <span className="text-xs text-gray-500 dark:text-gray-400 inline-flex items-center gap-1">
          <Clock className="w-3.5 h-3.5" />{t('aicSeconds', { s: secs(answer.latencyMs) })}
        </span>
      </div>
      {revealed && (
        <div className="px-4 py-2 bg-violet-50 dark:bg-violet-500/10 text-sm flex flex-wrap gap-x-4 gap-y-1">
          <span className="font-semibold text-violet-700 dark:text-violet-300 inline-flex items-center gap-1"><Sparkles className="w-3.5 h-3.5" />{modelName(answer.model)}</span>
          <span className="text-gray-600 dark:text-gray-300">
            {t('aicCost')}: {source === 'subscription' ? t('aicSubscription') : usd(answer.costUsd)}
            {source === 'subscription' && answer.estCostUsd != null && <span className="text-gray-500 dark:text-gray-400"> · {t('aicApprox', { v: usd(answer.estCostUsd) })}</span>}
          </span>
          {answer.avgScore != null && (
            <span className="text-gray-600 dark:text-gray-300">{t('aicAvgScore')}: <b>{answer.avgScore}</b> ({answer.ratingsCount})</span>
          )}
        </div>
      )}
      <div className="px-4 py-3 flex-1 overflow-x-auto text-gray-800 dark:text-gray-200">
        <MarkdownRenderer content={answer.text} className="text-sm" />
      </div>
      <div className="px-4 py-3 border-t border-gray-100 dark:border-gray-800 space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('aicYourScore')}</span>
          <Stars value={answer.myScore} onChange={rate} disabled={saving} />
        </div>
        <textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} placeholder={t('aicCommentPh')}
          className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white px-3 py-2 text-sm min-h-[56px] focus:outline-none focus:ring-2 focus:ring-violet-500/40" />
        <div className="flex items-center gap-2 text-xs">
          {answer.myScore && comment !== (answer.myComment || '') && (
            <button onClick={() => rate(answer.myScore!)} disabled={saving}
              className="px-3 py-1 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700">
              {t('aicSaveComment')}
            </button>
          )}
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-500" />}
          {saved && <span className="text-green-700 dark:text-green-400">{t('aicSaved')}</span>}
          {err && <span className="text-red-500">{t('aicError')}</span>}
        </div>
        {revealed && answer.ratings && answer.ratings.some((r) => !r.isMe) && (
          <div className="pt-2 space-y-1.5">
            <div className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('aicColleagues')}</div>
            {answer.ratings.filter((r) => !r.isMe).map((r, i) => (
              <div key={i} className="text-xs text-gray-600 dark:text-gray-300">
                <span className="text-amber-500">{'★'.repeat(r.score)}</span> <b>{r.raterName}</b>
                <span className="text-gray-500 dark:text-gray-400"> · {t(`aicRole${r.raterRole}`)}</span>
                {r.comment && <div className="text-gray-500 dark:text-gray-400 whitespace-pre-wrap">{r.comment}</div>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function RunView({ run, onBack, onUpdate, t, tf, personName }: {
  run: RunDetail; onBack: () => void; onUpdate: (r: RunDetail) => void; t: T; tf: TF;
  personName: (p: { name: string; nameRu?: string; nameEn?: string }) => string;
}) {
  const rated = run.answers.filter((a) => a.myScore).length;
  return (
    <div className="space-y-4">
      <button onClick={onBack} className="inline-flex items-center gap-1.5 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white">
        <ArrowLeft className="w-4 h-4" />{t('aicBack')}
      </button>
      <div className="bg-white dark:bg-gray-900/60 border border-gray-200 dark:border-gray-800 rounded-2xl p-4 sm:p-5">
        <div className="text-xs text-gray-500 dark:text-gray-400 flex flex-wrap gap-x-3 gap-y-1">
          <span>{tf(run.course)}</span>
          <span>{run.lesson ? `#${run.lesson.order} ${tf(run.lesson)}` : t('aicCourseLevel')}</span>
          <span className="uppercase">{run.locale}</span>
          <span>{t('aicAsked', { name: personName(run.asker) })}</span>
          <span>{new Date(run.createdAt).toLocaleString()}</span>
        </div>
        <div className="mt-2 flex gap-2 items-start text-gray-900 dark:text-white font-medium">
          <MessageSquare className="w-4 h-4 mt-1 shrink-0 text-violet-500" />
          <span className="whitespace-pre-wrap">{run.question}</span>
        </div>
        <div className="mt-3 text-xs">
          {run.revealed
            ? <span className="text-green-700 dark:text-green-400">{t('aicRatedOf', { n: rated, total: run.answers.length })}</span>
            : <span className="text-amber-700 dark:text-amber-300">{t('aicRateAll')} · {t('aicRatedOf', { n: rated, total: run.answers.length })}</span>}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {run.answers.map((a) => (
          <AnswerCard key={a.id} runId={run.id} answer={a} revealed={run.revealed} source={run.source} onUpdate={onUpdate} t={t} />
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function RunsList({ t, tf, personName, onOpen, defaultUnrated }: {
  t: T; tf: TF; personName: (p: { name: string; nameRu?: string; nameEn?: string }) => string;
  onOpen: (id: string) => void; defaultUnrated: boolean;
}) {
  const [items, setItems] = useState<RunItem[] | null>(null);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [unrated, setUnrated] = useState(defaultUnrated);

  useEffect(() => {
    setItems(null);
    authFetch(`${API}/runs?page=${page}&limit=20${unrated ? '&unrated=1' : ''}`)
      .then((r) => r.json())
      .then((d) => { if (d.success) { setItems(d.data.items); setPages(d.data.pages || 1); } else setItems([]); })
      .catch(() => setItems([]));
  }, [page, unrated]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t('aicRecentRuns')}</h2>
        <label className="inline-flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300 cursor-pointer">
          <input type="checkbox" checked={unrated} onChange={(e) => { setUnrated(e.target.checked); setPage(1); }} className="rounded" />
          {t('aicOnlyUnrated')}
        </label>
      </div>
      {!items ? (
        <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-violet-500" /></div>
      ) : items.length === 0 ? (
        <div className="text-sm text-gray-500 dark:text-gray-400 py-10 text-center bg-white dark:bg-gray-900/60 border border-gray-200 dark:border-gray-800 rounded-2xl">{t('aicNoRuns')}</div>
      ) : (
        <div className="space-y-2">
          {items.map((r) => (
            <button key={r.id} onClick={() => onOpen(r.id)}
              className="w-full text-left bg-white dark:bg-gray-900/60 border border-gray-200 dark:border-gray-800 hover:border-violet-400 dark:hover:border-violet-500/60 rounded-2xl px-4 py-3 transition-colors">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-gray-900 dark:text-white line-clamp-2">{r.question}</div>
                  <div className="mt-1 text-xs text-gray-500 dark:text-gray-400 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span>{tf(r.course)}</span>
                    <span>{r.lesson ? `#${r.lesson.order} ${tf(r.lesson)}` : t('aicCourseLevel')}</span>
                    <span className="uppercase">{r.locale}</span>
                    <span>{t('aicAsked', { name: personName(r.asker) })}</span>
                    {r.source === 'subscription' && <span>{t('aicSourceSub')}</span>}
                    <span>{new Date(r.createdAt).toLocaleDateString()}</span>
                    <span>{t('aicRaters', { n: r.ratersCount })}</span>
                  </div>
                  {r.scores && (
                    <div className="mt-1.5 flex flex-wrap gap-2 text-xs">
                      {r.scores.map((s) => (
                        <span key={s.label} className="px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200">
                          {s.label} · {modelName(s.model)} · {s.avgScore ?? '—'}★
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <span className={cn('shrink-0 text-xs px-2 py-0.5 rounded-full',
                  r.revealed ? 'bg-green-100 dark:bg-green-500/15 text-green-700 dark:text-green-300' : 'bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300')}>
                  {r.myRated}/{r.answersCount}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg disabled:opacity-40 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800">
            <ChevronLeft className="w-4 h-4" />{t('aicPrev')}
          </button>
          <span className="text-gray-500 dark:text-gray-400">{page} / {pages}</span>
          <button disabled={page >= pages} onClick={() => setPage(page + 1)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg disabled:opacity-40 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800">
            {t('aicNext')}<ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function SummaryView({ t }: { t: T }) {
  const [data, setData] = useState<{ models: SummaryModel[]; runsCount: number; ratedRuns: number } | null>(null);
  useEffect(() => {
    authFetch(`${API}/summary`).then((r) => r.json()).then((d) => { if (d.success) setData(d.data); }).catch(() => {});
  }, []);
  const roles = useMemo(() => {
    const s = new Set<string>();
    data?.models.forEach((m) => Object.keys(m.byRole).forEach((r) => s.add(r)));
    return ['SUPER_ADMIN', 'ADMIN', 'CEO', 'TEACHER'].filter((r) => s.has(r));
  }, [data]);

  if (!data) return <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-violet-500" /></div>;
  const best = Math.max(...data.models.map((m) => m.avgScore ?? 0));
  const anyEstimate = data.models.some((m) => m.estAnswers > 0);
  const cell = 'px-3 py-2 whitespace-nowrap';

  return (
    <div className="space-y-3">
      <div className="text-xs text-gray-500 dark:text-gray-400">{t('aicRunsCount', { runs: data.runsCount, rated: data.ratedRuns })}</div>
      <div className="overflow-x-auto bg-white dark:bg-gray-900/60 border border-gray-200 dark:border-gray-800 rounded-2xl">
        <table className="w-full text-sm">
          <thead className="text-xs text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-gray-800">
            <tr>
              <th className={cn(cell, 'text-left')}>{t('aicModel')}</th>
              <th className={cn(cell, 'text-right')}>{t('aicAvgScore')}</th>
              <th className={cn(cell, 'text-right')}>{t('aicRatings')}</th>
              <th className={cn(cell, 'text-right')}>{t('aicWins')}</th>
              <th className={cn(cell, 'text-right')}>{t('aicAvgLatency')}</th>
              <th className={cn(cell, 'text-right')}>{t('aicAvgCost')}</th>
              {roles.map((r) => <th key={r} className={cn(cell, 'text-right')}>{t(`aicRole${r}`)}</th>)}
              <th className={cn(cell, 'text-right')}>AZ</th>
              <th className={cn(cell, 'text-right')}>RU</th>
            </tr>
          </thead>
          <tbody className="text-gray-800 dark:text-gray-200">
            {data.models.map((m) => (
              <tr key={m.model} className="border-b last:border-0 border-gray-100 dark:border-gray-800">
                <td className={cn(cell, 'font-medium')}>{modelName(m.model)}</td>
                <td className={cn(cell, 'text-right font-semibold', m.avgScore !== null && m.avgScore === best && best > 0 && 'text-green-700 dark:text-green-400')}>
                  {m.avgScore ?? '—'}{m.avgScore !== null && '★'}
                </td>
                <td className={cn(cell, 'text-right')}>{m.ratingsCount}</td>
                <td className={cn(cell, 'text-right')}>{m.wins}</td>
                <td className={cn(cell, 'text-right')}>{m.avgLatencyMs !== null ? t('aicSeconds', { s: secs(m.avgLatencyMs) }) : '—'}</td>
                <td className={cn(cell, 'text-right')}>
                  {m.apiAnswers > 0 && <div>{usd(m.avgCostUsd)}</div>}
                  {m.estAnswers > 0 && (
                    <div className="text-xs text-gray-500 dark:text-gray-400">{t('aicSubscription')} · {t('aicApprox', { v: usd(m.estCostUsd) })}</div>
                  )}
                  {m.apiAnswers === 0 && m.estAnswers === 0 && '—'}
                </td>
                {roles.map((r) => (
                  <td key={r} className={cn(cell, 'text-right')}>
                    {m.byRole[r] ? <>{m.byRole[r].avgScore}<span className="text-xs text-gray-500 dark:text-gray-400"> ({m.byRole[r].count})</span></> : '—'}
                  </td>
                ))}
                {(['az', 'ru'] as const).map((l) => (
                  <td key={l} className={cn(cell, 'text-right')}>
                    {m.byLocale[l]?.avgScore != null
                      ? <>{m.byLocale[l].avgScore}<span className="text-xs text-gray-500 dark:text-gray-400"> ({m.byLocale[l].count} · {t('aicWins').toLowerCase()} {m.byLocale[l].wins})</span></>
                      : '—'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {data.models.every((m) => m.ratingsCount === 0) && (
          <div className="text-sm text-gray-500 dark:text-gray-400 py-6 text-center">{t('aicNoRatings')}</div>
        )}
      </div>
      {anyEstimate && <p className="text-xs text-gray-500 dark:text-gray-400">{t('aicApproxNote')}</p>}
    </div>
  );
}

export default AiCompare;
