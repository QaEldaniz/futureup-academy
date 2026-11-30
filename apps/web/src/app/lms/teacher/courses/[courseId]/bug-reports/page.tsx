'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Bug, Download } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { useAuthStore } from '@/stores/auth';
import { authFetch } from '@/lib/auth-fetch';
import { fmFetch, fmUrl, verdictCls } from '@/lib/futuremart';

interface Item {
  id: string;
  student: { id: string; name: string; email: string };
  group: { id: string; name: string } | null;
  lesson: { id: string; title: string; code: string | null } | null;
  title: string; steps: string; expected: string; actual: string; environment: string | null;
  severity: string | null; priority: string | null; attachments: string | null; release: string | null;
  autoVerdict: string; bugId: string | null; score: number | null; reasons: string[] | null; candidates: Array<{ bugId: string; score: number }> | null;
  qualityScore: number | null; qualityFeedback: { summary?: string } | null;
  teacherVerdict: string | null; teacherBugId: string | null; teacherNote: string | null;
  verdict: string; effectiveBugId: string | null; createdAt: string;
}
interface StudentRow { studentId: string; name: string; group: string | null; total: number; found: number; duplicate: number; notABug: number; unknown: number; avgQuality: number | null }

const VERDICTS = ['found', 'duplicate', 'not_a_bug', 'unknown'];
const T = {
  ru: {
    title: 'Баг-репорты FutureMart', back: 'К курсу', all: 'Все вердикты', allGroups: 'Все группы', csv: 'Скачать CSV', students: 'Студенты',
    student: 'Студент', group: 'Группа', total: 'Всего', found: 'Найдено', dup: 'Дубли', nab: 'Ложные', unk: 'К учителю', quality: 'Качество',
    empty: 'Репортов пока нет', auto: 'авто', override: 'Вердикт учителя', reset: '— как у автопроверки —', note: 'Комментарий', save: 'Сохранить',
    steps: 'Шаги', expected: 'Ожидаемый', actual: 'Фактический', env: 'Окружение', reasons: 'Почему так решила автопроверка', candidates: 'Кандидаты',
    verdict: { found: 'Найден', duplicate: 'Дубликат', not_a_bug: 'Не баг', unknown: 'К учителю' } as Record<string, string>,
  },
  az: {
    title: 'FutureMart bag-reportları', back: 'Kursa', all: 'Bütün verdiktlər', allGroups: 'Bütün qruplar', csv: 'CSV yüklə', students: 'Tələbələr',
    student: 'Tələbə', group: 'Qrup', total: 'Cəmi', found: 'Tapılıb', dup: 'Dublikat', nab: 'Yanlış', unk: 'Müəllimə', quality: 'Keyfiyyət',
    empty: 'Hələ report yoxdur', auto: 'avto', override: 'Müəllimin verdikti', reset: '— avtoyoxlama kimi —', note: 'Şərh', save: 'Saxla',
    steps: 'Addımlar', expected: 'Gözlənilən', actual: 'Faktiki', env: 'Mühit', reasons: 'Avtoyoxlamanın izahı', candidates: 'Namizədlər',
    verdict: { found: 'Tapılıb', duplicate: 'Dublikat', not_a_bug: 'Bag deyil', unknown: 'Müəllimə' } as Record<string, string>,
  },
  en: {
    title: 'FutureMart bug reports', back: 'Back to course', all: 'All verdicts', allGroups: 'All groups', csv: 'Download CSV', students: 'Students',
    student: 'Student', group: 'Group', total: 'Total', found: 'Found', dup: 'Duplicates', nab: 'False', unk: 'To review', quality: 'Quality',
    empty: 'No reports yet', auto: 'auto', override: 'Teacher verdict', reset: '— as auto-check —', note: 'Comment', save: 'Save',
    steps: 'Steps', expected: 'Expected', actual: 'Actual', env: 'Environment', reasons: 'Auto-check reasons', candidates: 'Candidates',
    verdict: { found: 'Found', duplicate: 'Duplicate', not_a_bug: 'Not a bug', unknown: 'To review' } as Record<string, string>,
  },
};

export default function BugReportsPage() {
  const params = useParams();
  const router = useRouter();
  const courseId = params.courseId as string;
  const { locale } = useLmsT();
  const tx = T[locale as keyof typeof T] || T.ru;
  const { user } = useAuthStore();
  const readOnly = user?.type === 'admin' && (user?.role === 'EDITOR' || user?.role === 'CEO');
  const [verdict, setVerdict] = useState('');
  const [groupId, setGroupId] = useState('');
  const [data, setData] = useState<{ items: Item[]; students: StudentRow[]; groups: Array<{ id: string; name: string }> } | null>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const qs = useCallback((extra: Record<string, string> = {}) => {
    const p = new URLSearchParams({ ...(verdict ? { verdict } : {}), ...(groupId ? { groupId } : {}), ...extra });
    const s = p.toString();
    return s ? `?${s}` : '';
  }, [verdict, groupId]);

  const load = useCallback(async () => {
    const r = await fmFetch(`/courses/${courseId}/reports${qs()}`);
    setStatus(r.status);
    if (r.ok) setData(r.data);
  }, [courseId, qs]);
  useEffect(() => { load(); }, [load]);

  const downloadCsv = async () => {
    const res = await authFetch(fmUrl(`/courses/${courseId}/reports${qs({ format: 'csv' })}`));
    if (!res.ok) return;
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bug-reports-${courseId}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (status && status !== 200) return <div className="text-center py-20 text-gray-500 dark:text-gray-400">{status === 403 ? 'Access denied' : 'Error'}</div>;

  const sel = 'px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white';
  return (
    <div className="space-y-6">
      <button onClick={() => router.push(`/lms/teacher/courses/${courseId}`)} className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-600">
        <ArrowLeft className="w-4 h-4" /> {tx.back}
      </button>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl lg:text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2"><Bug className="w-6 h-6 text-orange-700 dark:text-orange-500" /> {tx.title}</h1>
        <div className="flex flex-wrap gap-2 ml-auto">
          <select value={groupId} onChange={(e) => setGroupId(e.target.value)} className={sel} data-testid="br-group">
            <option value="">{tx.allGroups}</option>
            {data?.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <select value={verdict} onChange={(e) => setVerdict(e.target.value)} className={sel} data-testid="br-verdict">
            <option value="">{tx.all}</option>
            {VERDICTS.map((v) => <option key={v} value={v}>{tx.verdict[v]}</option>)}
          </select>
          <button onClick={downloadCsv} className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm text-gray-700 dark:text-gray-200 hover:border-orange-300"><Download className="w-4 h-4" /> {tx.csv}</button>
        </div>
      </div>

      {data && data.students.length > 0 && (
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 overflow-x-auto">
          <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-200 mb-2">{tx.students}</h2>
          <table className="w-full text-sm text-gray-800 dark:text-gray-200" data-testid="br-students">
            <thead><tr className="text-left text-xs text-gray-500 dark:text-gray-400">
              <th className="py-1 pr-3">{tx.student}</th><th className="pr-3">{tx.group}</th><th className="pr-3">{tx.total}</th><th className="pr-3">{tx.found}</th>
              <th className="pr-3">{tx.dup}</th><th className="pr-3">{tx.nab}</th><th className="pr-3">{tx.unk}</th><th>{tx.quality}</th>
            </tr></thead>
            <tbody>
              {data.students.map((s) => (
                <tr key={s.studentId} className="border-t border-gray-100 dark:border-gray-800">
                  <td className="py-1.5 pr-3">{s.name}</td><td className="pr-3 text-gray-500 dark:text-gray-400">{s.group ?? '—'}</td><td className="pr-3">{s.total}</td>
                  <td className="pr-3 text-green-600 font-semibold">{s.found}</td><td className="pr-3">{s.duplicate}</td><td className="pr-3 text-red-600">{s.notABug}</td>
                  <td className="pr-3">{s.unknown}</td><td>{s.avgQuality ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="space-y-2">
        {data && data.items.length === 0 && <p className="text-center py-10 text-gray-500 dark:text-gray-400">{tx.empty}</p>}
        {data?.items.map((r) => (
          <ReportRow key={r.id} r={r} tx={tx} open={openId === r.id} onToggle={() => setOpenId(openId === r.id ? null : r.id)} readOnly={!!readOnly} onSaved={load} />
        ))}
      </div>
    </div>
  );
}

function ReportRow({ r, tx, open, onToggle, readOnly, onSaved }: { r: Item; tx: (typeof T)['ru']; open: boolean; onToggle: () => void; readOnly: boolean; onSaved: () => void }) {
  const [tv, setTv] = useState(r.teacherVerdict || '');
  const [bugId, setBugId] = useState(r.teacherBugId || '');
  const [note, setNote] = useState(r.teacherNote || '');
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setErr(null);
    const res = await fmFetch(`/reports/${r.id}`, { method: 'PATCH', body: JSON.stringify({ teacherVerdict: tv || null, teacherBugId: bugId.trim() || null, teacherNote: note }) });
    if (!res.ok) setErr(res.body?.message || 'Error');
    else onSaved();
  };
  return (
    <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4" data-testid="br-item">
      <button onClick={onToggle} className="w-full flex flex-wrap items-center gap-2 text-left">
        <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${verdictCls[r.verdict] || verdictCls.unknown}`}>{tx.verdict[r.verdict] || r.verdict}</span>
        {r.effectiveBugId && <span className="font-mono text-xs text-gray-500 dark:text-gray-400">{r.effectiveBugId}</span>}
        <span className="text-sm font-medium text-gray-900 dark:text-white flex-1 min-w-0 [overflow-wrap:anywhere]">{r.title}</span>
        <span className="text-xs text-gray-500 dark:text-gray-400">{r.student.name}{r.group ? ` · ${r.group.name}` : ''}{r.lesson?.code ? ` · ${r.lesson.code}` : ''} · {new Date(r.createdAt).toLocaleString()}</span>
      </button>
      {open && (
        <div className="mt-3 grid gap-3 text-sm text-gray-700 dark:text-gray-300">
          <div><b>{tx.steps}:</b><p className="whitespace-pre-line">{r.steps}</p></div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div><b>{tx.expected}:</b><p className="whitespace-pre-line">{r.expected}</p></div>
            <div><b>{tx.actual}:</b><p className="whitespace-pre-line">{r.actual}</p></div>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {tx.env}: {r.environment || '—'} · Severity: {r.severity || '—'} · Priority: {r.priority || '—'} · v{r.release || '?'} · {tx.quality}: {r.qualityScore ?? '—'}
            {r.attachments && <> · <a href={r.attachments} target="_blank" rel="noopener noreferrer nofollow" className="text-primary-600 underline">link</a></>}
          </p>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            <b>{tx.reasons}</b> ({tx.auto}: {tx.verdict[r.autoVerdict] || r.autoVerdict}{r.bugId ? `, ${r.bugId}` : ''}{r.score !== null ? `, ${r.score.toFixed(2)}` : ''}):
            <ul className="list-disc pl-5">{(r.reasons || []).map((x, i) => <li key={i}>{x}</li>)}</ul>
            {r.candidates?.length ? <p>{tx.candidates}: {r.candidates.map((c) => `${c.bugId} ${c.score.toFixed(2)}`).join(', ')}</p> : null}
          </div>
          {!readOnly && (
            <div className="flex flex-wrap items-end gap-2 border-t border-gray-100 dark:border-gray-800 pt-3">
              <label className="text-xs text-gray-500 dark:text-gray-400 flex flex-col gap-1">{tx.override}
                <select value={tv} onChange={(e) => setTv(e.target.value)} className="px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" data-testid="br-override">
                  <option value="">{tx.reset}</option>
                  {VERDICTS.map((v) => <option key={v} value={v}>{tx.verdict[v]}</option>)}
                </select>
              </label>
              <label className="text-xs text-gray-500 dark:text-gray-400 flex flex-col gap-1">Bug ID
                <input value={bugId} onChange={(e) => setBugId(e.target.value.toUpperCase())} placeholder="BUG-CAT-07" className="px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm w-32" />
              </label>
              <label className="text-xs text-gray-500 dark:text-gray-400 flex flex-col gap-1 flex-1 min-w-[12rem]">{tx.note}
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} className="px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
              </label>
              <button onClick={save} className="px-3 py-1.5 rounded-lg bg-primary-500 hover:bg-primary-600 text-white text-sm font-semibold" data-testid="br-save">{tx.save}</button>
              {err && <span className="text-xs text-red-600">{err}</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
