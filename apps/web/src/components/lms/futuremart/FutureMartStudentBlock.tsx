'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bug, ChevronDown, ExternalLink, FileCode2, KeyRound, RotateCcw, Store } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { fmFetch, fmTexts, openStand, PRIORITIES, SEVERITIES, verdictCls } from '@/lib/futuremart';

interface MyTeam {
  id: string;
  name: string;
  release: string;
  members: number;
}

interface TestAccount {
  email: string;
  password: string;
  role: string;
  name: string;
  note?: { az?: string; ru?: string; en?: string };
}

interface MyReport {
  id: string;
  title: string;
  verdict: string;
  reviewedByTeacher: boolean;
  qualityScore: number | null;
  qualityFeedback: { summary?: string; criteria?: Array<{ id: string; label: string; score: number; max: number; feedback: string[] }> } | null;
  createdAt: string;
}

const EMPTY = { title: '', steps: '', expected: '', actual: '', environment: '', severity: '', priority: '', attachments: '' };

/** «Стенд FutureMart» on the student lesson page: shown only for lessons with FutureMart tasks. */
export default function FutureMartStudentBlock({ courseId, lessonId, readOnly }: { courseId: string; lessonId: string; readOnly?: boolean }) {
  const { locale } = useLmsT();
  const tx = fmTexts[locale as keyof typeof fmTexts] || fmTexts.az;
  const [info, setInfo] = useState<{ enabled: boolean; configured: boolean; docsUrl?: string } | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [reports, setReports] = useState<MyReport[]>([]);
  const [last, setLast] = useState<MyReport | null>(null);
  // «Моя песочница / Команда: …» — team sandboxes the teacher put the student in (empty = no selector)
  const [teams, setTeams] = useState<MyTeam[]>([]);
  const [teamId, setTeamId] = useState<string>('');

  const loadReports = useCallback(async () => {
    const r = await fmFetch<MyReport[]>(`/reports/my?courseId=${encodeURIComponent(courseId)}&lessonId=${encodeURIComponent(lessonId)}`);
    if (r.ok && r.data) setReports(r.data);
  }, [courseId, lessonId]);

  useEffect(() => {
    let alive = true;
    fmFetch(`/lessons/${lessonId}?locale=${locale}`).then((r) => {
      if (!alive) return;
      setInfo(r.ok && r.data ? r.data : { enabled: false, configured: false });
      if (r.ok && r.data?.enabled) {
        loadReports();
        if (r.data.configured && !readOnly) {
          fmFetch<MyTeam[]>(`/teams/my?courseId=${encodeURIComponent(courseId)}`).then((t) => {
            if (alive && t.ok && Array.isArray(t.data)) setTeams(t.data);
          });
        }
      }
    });
    return () => { alive = false; };
  }, [lessonId, locale, loadReports, courseId, readOnly]);

  if (!info?.enabled) return null;

  const errText = (code: string | null) => (code === 'FUTUREMART_DISABLED' ? tx.notConfigured : tx.error);
  const team = teams.find((t) => t.id === teamId) || null;

  const onOpen = async (prod = false) => {
    setMsg(null);
    const err = await openStand(courseId, locale, { prod, teamId: team?.id });
    if (err) setMsg({ kind: 'err', text: errText(err) });
  };

  const onReset = async () => {
    if (!window.confirm(team ? tx.resetTeamConfirm.replace('{name}', team.name) : tx.resetConfirm)) return;
    setBusy(true);
    setMsg(null);
    const r = await fmFetch('/reset', { method: 'POST', body: JSON.stringify({ courseId, ...(team ? { teamId: team.id } : {}) }) });
    setBusy(false);
    setMsg(r.ok ? { kind: 'ok', text: tx.resetDone } : { kind: 'err', text: errText(r.body?.code) });
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim() || !form.steps.trim() || !form.expected.trim() || !form.actual.trim()) {
      setMsg({ kind: 'err', text: tx.required });
      return;
    }
    setBusy(true);
    setMsg(null);
    const r = await fmFetch<MyReport>('/reports', { method: 'POST', body: JSON.stringify({ ...form, courseId, lessonId }) });
    setBusy(false);
    if (!r.ok || !r.data) {
      setMsg({ kind: 'err', text: r.body?.message || tx.error });
      return;
    }
    setLast(r.data);
    setForm(EMPTY);
    setFormOpen(false);
    loadReports();
  };

  const input = 'w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white';
  const btn = 'inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

  return (
    <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-6 space-y-4" data-testid="futuremart-block">
      <div className="flex items-start gap-3">
        <Store className="w-6 h-6 text-orange-700 dark:text-orange-500 shrink-0" />
        <div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">{tx.blockTitle}</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">{tx.blockHint}</p>
        </div>
      </div>

      {!info.configured && <p className="text-sm text-amber-600">{tx.notConfigured}</p>}

      {teams.length > 0 && (
        <label className="flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
          {tx.sandbox}:
          <select value={teamId} onChange={(e) => setTeamId(e.target.value)} data-testid="futuremart-sandbox-select"
            className="px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white max-w-full">
            <option value="">{tx.mySandbox}</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{tx.team}: {t.name} (v{t.release})</option>)}
          </select>
        </label>
      )}

      <div className="flex flex-wrap gap-2">
        <button onClick={() => onOpen(false)} disabled={!info.configured || readOnly} data-testid="futuremart-open"
          className={`${btn} bg-orange-500 hover:bg-orange-600 text-white`}>
          <ExternalLink className="w-4 h-4" /> {tx.open}
        </button>
        <button onClick={() => onOpen(true)} disabled={!info.configured || readOnly}
          className={`${btn} border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-orange-300`}>
          {tx.openProd}
        </button>
        {info.docsUrl && (
          <a href={info.docsUrl} target="_blank" rel="noopener noreferrer"
            className={`${btn} border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-orange-300`}>
            <FileCode2 className="w-4 h-4" /> {tx.swagger}
          </a>
        )}
        <button onClick={onReset} disabled={busy || !info.configured || readOnly} data-testid="futuremart-reset"
          className={`${btn} border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-red-300`}>
          <RotateCcw className="w-4 h-4" /> {tx.reset}
        </button>
        <button onClick={() => setFormOpen((v) => !v)} disabled={readOnly} data-testid="futuremart-report-toggle"
          className={`${btn} bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 hover:opacity-90`}>
          <Bug className="w-4 h-4" /> {tx.report}
        </button>
      </div>

      {msg && <p className={`text-sm ${msg.kind === 'ok' ? 'text-green-600' : 'text-red-600'}`} role="status">{msg.text}</p>}

      {info.configured && <TestAccounts tx={tx} />}

      {formOpen && (
        <form onSubmit={onSubmit} className="space-y-3 border-t border-gray-100 dark:border-gray-800 pt-4" data-testid="futuremart-report-form">
          <label className="block text-xs text-gray-500 dark:text-gray-400">{tx.fTitle}
            <input className={input} maxLength={300} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} name="title" required />
          </label>
          <label className="block text-xs text-gray-500 dark:text-gray-400">{tx.fSteps}
            <textarea className={input} rows={4} maxLength={5000} value={form.steps} onChange={(e) => setForm({ ...form, steps: e.target.value })} name="steps" required />
          </label>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block text-xs text-gray-500 dark:text-gray-400">{tx.fExpected}
              <textarea className={input} rows={3} maxLength={3000} value={form.expected} onChange={(e) => setForm({ ...form, expected: e.target.value })} name="expected" required />
            </label>
            <label className="block text-xs text-gray-500 dark:text-gray-400">{tx.fActual}
              <textarea className={input} rows={3} maxLength={3000} value={form.actual} onChange={(e) => setForm({ ...form, actual: e.target.value })} name="actual" required />
            </label>
          </div>
          <label className="block text-xs text-gray-500 dark:text-gray-400">{tx.fEnv}
            <input className={input} maxLength={300} value={form.environment} onChange={(e) => setForm({ ...form, environment: e.target.value })} name="environment" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs text-gray-500 dark:text-gray-400">{tx.fSeverity}
              <select className={input} value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })} name="severity">
                <option value="">—</option>
                {SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label className="block text-xs text-gray-500 dark:text-gray-400">{tx.fPriority}
              <select className={input} value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} name="priority">
                <option value="">—</option>
                {PRIORITIES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>
          <label className="block text-xs text-gray-500 dark:text-gray-400">{tx.fAttach}
            <input className={input} type="url" maxLength={1000} value={form.attachments} onChange={(e) => setForm({ ...form, attachments: e.target.value })} name="attachments" placeholder="https://" />
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={`${btn} bg-orange-500 hover:bg-orange-600 text-white`} data-testid="futuremart-report-submit">
              {busy ? tx.sending : tx.submit}
            </button>
            <button type="button" onClick={() => setFormOpen(false)} className={`${btn} text-gray-500 dark:text-gray-400`}>{tx.cancel}</button>
          </div>
        </form>
      )}

      {last && <ReportCard r={last} tx={tx} highlight />}

      {reports.filter((r) => r.id !== last?.id).length > 0 && (
        <div className="space-y-2 border-t border-gray-100 dark:border-gray-800 pt-4">
          <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-200">{tx.myReports}</h3>
          {reports.filter((r) => r.id !== last?.id).map((r) => <ReportCard key={r.id} r={r} tx={tx} />)}
        </div>
      )}
    </div>
  );
}

/** «Тестовые аккаунты стенда» (SRS §4): loaded from lab-api through the LMS on first open. */
function TestAccounts({ tx }: { tx: (typeof fmTexts)['ru'] }) {
  const { locale } = useLmsT();
  const [open, setOpen] = useState(false);
  const [accounts, setAccounts] = useState<TestAccount[] | null>(null);
  const [failed, setFailed] = useState(false);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && !accounts) {
      const r = await fmFetch<TestAccount[]>('/test-accounts');
      if (r.ok && Array.isArray(r.data)) {
        setAccounts(r.data);
        setFailed(false);
      } else setFailed(true);
    }
  };

  return (
    <div className="border-t border-gray-100 dark:border-gray-800 pt-3" data-testid="futuremart-test-accounts">
      <button type="button" onClick={toggle} aria-expanded={open} className="w-full flex items-center gap-2 text-left text-sm font-semibold text-gray-700 dark:text-gray-200">
        <KeyRound className="w-4 h-4 text-orange-700 dark:text-orange-500" /> {tx.accountsTitle}
        <ChevronDown className={`w-4 h-4 ml-auto transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-gray-500 dark:text-gray-400">{tx.accountsHint}</p>
          {failed && <p className="text-sm text-red-600">{tx.accountsError}</p>}
          {accounts && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
                    <th className="py-1 pr-3 font-medium">{tx.account}</th>
                    <th className="py-1 pr-3 font-medium">{tx.email}</th>
                    <th className="py-1 font-medium">{tx.password}</th>
                  </tr>
                </thead>
                <tbody>
                  {accounts.map((a) => (
                    <tr key={a.email} className="border-t border-gray-100 dark:border-gray-800 align-top" data-testid="futuremart-test-account">
                      <td className="py-1.5 pr-3 text-gray-900 dark:text-white">
                        <span className="font-medium">{a.name}</span>
                        <span className="block text-xs text-gray-500 dark:text-gray-400">
                          {tx.role[a.role] || a.role}{a.note?.[locale as 'az' | 'ru' | 'en'] || a.note?.ru ? ` — ${a.note?.[locale as 'az' | 'ru' | 'en'] || a.note?.ru}` : ''}
                        </span>
                      </td>
                      <td className="py-1.5 pr-3 font-mono text-xs text-gray-800 dark:text-gray-200 select-all [overflow-wrap:anywhere]">{a.email}</td>
                      <td className="py-1.5 font-mono text-xs text-gray-800 dark:text-gray-200 select-all">{a.password}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ReportCard({ r, tx, highlight }: { r: MyReport; tx: (typeof fmTexts)['ru']; highlight?: boolean }) {
  const [open, setOpen] = useState(!!highlight);
  const losses = (r.qualityFeedback?.criteria || []).filter((c) => c.feedback?.length);
  return (
    <div className={`rounded-xl border p-3 ${highlight ? 'border-orange-300' : 'border-gray-200 dark:border-gray-800'}`} data-testid="futuremart-report-card">
      <button onClick={() => setOpen((v) => !v)} className="w-full flex flex-wrap items-center justify-between gap-2 text-left">
        <span className="text-sm font-medium text-gray-900 dark:text-white min-w-0 [overflow-wrap:anywhere]">{r.title}</span>
        <span className="flex items-center gap-2">
          {r.qualityScore !== null && <span className="text-xs text-gray-500 dark:text-gray-400">{tx.quality}: {r.qualityScore}/100</span>}
          <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${verdictCls[r.verdict] || verdictCls.unknown}`} data-testid="futuremart-verdict">
            {tx.verdict[r.verdict] || r.verdict}{r.reviewedByTeacher ? ` (${tx.byTeacher})` : ''}
          </span>
        </span>
      </button>
      {open && (r.qualityFeedback?.summary || losses.length > 0) && (
        <div className="mt-2 text-xs text-gray-600 dark:text-gray-400 space-y-1">
          {r.qualityFeedback?.summary && <p>{r.qualityFeedback.summary}</p>}
          <ul className="list-disc pl-5">
            {losses.map((c) => c.feedback.map((f, i) => <li key={`${c.id}-${i}`}><b>{c.label}</b> ({c.score}/{c.max}): {f}</li>))}
          </ul>
        </div>
      )}
    </div>
  );
}
