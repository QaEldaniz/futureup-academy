'use client';

import { Fragment, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Users, Target, Award, Clock } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { apiGet, fmtDuration, fmtDateTime, scoreColor, saveBlob, toCsv } from './shared';

/** Per-quiz statistics for teachers/admins: aggregates, per-student first/best/last, question difficulty. */
export function QuizStatsPanel({ courseId, quizId }: { courseId: string; quizId: string }) {
  const { t } = useLmsT();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError('');
    apiGet(`/api/quizzes/courses/${courseId}/${quizId}/stats`)
      .then((r) => setData(r.data))
      .catch((e) => setError(e.message));
  }, [courseId, quizId]);

  if (error) return <p className="p-5 text-sm text-red-700 dark:text-red-400">{error}</p>;
  if (!data) return <div className="p-5"><div className="h-40 rounded-xl bg-gray-100 dark:bg-gray-800 animate-pulse" /></div>;

  const a = data.aggregates;
  const dur = (s: number | null) => fmtDuration(s, t('tsH'), t('tsM'));
  const pct = (v: number | null) => (v === null || v === undefined ? '—' : `${v}%`);

  const exportCsv = () => {
    const rows: unknown[][] = [[
      'student', 'email', 'attempts', 'finished', 'in_progress', 'first_score', 'best_score', 'last_score',
      'passed', 'total_time_sec', 'first_attempt_at', 'last_activity_at',
    ]];
    for (const s of data.students) {
      rows.push([
        s.student.name, s.student.email, s.attemptsCount, s.finishedCount, s.inProgressCount,
        s.firstScore, s.bestScore, s.lastScore, s.passed === null ? '' : s.passed ? 'yes' : 'no',
        s.totalTimeSec, s.firstAttemptAt || '', s.lastAttemptAt || '',
      ]);
    }
    rows.push([]);
    rows.push(['question', 'type', 'shown', 'answered', 'correct', 'wrong', 'pending', 'correct_pct']);
    for (const q of data.questions) {
      rows.push([q.question.replace(/\s+/g, ' ').slice(0, 300), q.type, q.shown, q.answered, q.correct, q.wrong, q.pending, q.correctPct ?? '']);
    }
    saveBlob(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }), `quiz-stats-${data.quiz.title.replace(/[^\w\-]+/g, '_').slice(0, 40)}.csv`);
  };

  const cards = [
    { label: t('qsEnrolled'), value: a.enrolledStudents, icon: Users },
    { label: t('qsStarted'), value: `${a.startedStudents}`, sub: `${t('qsNotStarted')}: ${a.notStartedStudents.length}`, icon: Users },
    { label: t('qsAvgFirst'), value: pct(a.avgFirstScore), icon: Target },
    { label: t('qsAvgBest'), value: pct(a.avgBestScore), icon: Award },
    { label: t('qsPassRate'), value: a.passRate === null ? '—' : `${a.passRate}%`, sub: `${a.passedStudents} / ${a.finishedStudents}`, icon: Award },
    { label: t('qsAttemptsTotal'), value: a.totalAttempts, sub: a.inProgressAttempts ? `${a.inProgressAttempts} ${t('qsInProgress')}` : undefined, icon: Clock },
  ];

  return (
    <div className="p-5 space-y-6">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-gray-900 dark:text-white">{t('qsTitle')}</h3>
        <button onClick={exportCsv} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">
          <Download className="w-3.5 h-3.5" /> {t('qsExportCsv')}
        </button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        {cards.map((c) => (
          <div key={c.label} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-gray-500 dark:text-gray-400"><c.icon className="w-3 h-3" />{c.label}</div>
            <div className="text-xl font-bold text-gray-900 dark:text-white mt-1">{c.value}</div>
            {c.sub && <div className="text-[11px] text-gray-500 dark:text-gray-400">{c.sub}</div>}
          </div>
        ))}
      </div>

      {a.notStartedStudents.length > 0 && (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          <span className="font-medium">{t('qsNotStarted')}:</span> {a.notStartedStudents.map((s: any) => s.name).join(', ')}
        </p>
      )}

      {/* Students */}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700">
              <th className="pb-2 font-medium">{t('qsStudent')}</th>
              <th className="pb-2 font-medium">{t('qsFirst')}</th>
              <th className="pb-2 font-medium">{t('qsBest')}</th>
              <th className="pb-2 font-medium">{t('qsLast')}</th>
              <th className="pb-2 font-medium">{t('qsTries')}</th>
              <th className="pb-2 font-medium">{t('qsTime')}</th>
              <th className="pb-2 font-medium">{t('qsPassedCol')}</th>
              <th className="pb-2 font-medium">{t('qsLastActivity')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
            {data.students.map((s: any) => (
              <Fragment key={s.student.id}>
                <tr
                  className={`hover:bg-gray-50 dark:hover:bg-gray-800/50 ${s.attemptsCount ? 'cursor-pointer' : 'opacity-60'}`}
                  onClick={() => s.attemptsCount && setOpen(open === s.student.id ? null : s.student.id)}
                >
                  <td className="py-2 text-xs text-gray-900 dark:text-white">
                    <span className="inline-flex items-center gap-1">
                      {s.attemptsCount ? (open === s.student.id ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />) : <span className="w-3" />}
                      {s.student.name}
                    </span>
                  </td>
                  <td className={`py-2 text-xs font-semibold ${scoreColor(s.firstScore)}`}>{pct(s.firstScore)}</td>
                  <td className={`py-2 text-xs font-semibold ${scoreColor(s.bestScore)}`}>{pct(s.bestScore)}</td>
                  <td className={`py-2 text-xs font-semibold ${scoreColor(s.lastScore)}`}>{pct(s.lastScore)}</td>
                  <td className="py-2 text-xs text-gray-500 dark:text-gray-400">{s.attemptsCount}{s.inProgressCount ? ` (${s.inProgressCount} ${t('qsInProgress')})` : ''}</td>
                  <td className="py-2 text-xs text-gray-500 dark:text-gray-400">{s.totalTimeSec ? dur(s.totalTimeSec) : '—'}</td>
                  <td className="py-2 text-xs">
                    {s.passed === null ? <span className="text-gray-500 dark:text-gray-400">—</span> : s.passed
                      ? <span className="text-green-700 dark:text-green-400 font-medium">{t('qsYes')}</span>
                      : <span className="text-red-700 dark:text-red-400 font-medium">{t('qsNo')}</span>}
                  </td>
                  <td className="py-2 text-xs text-gray-500 dark:text-gray-400">{s.lastAttemptAt ? fmtDateTime(s.lastAttemptAt) : '—'}</td>
                </tr>
                {open === s.student.id && (
                  <tr>
                    <td colSpan={8} className="pb-3">
                      <div className="ml-4 rounded-lg bg-gray-50 dark:bg-gray-800/60 p-3">
                        <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">{t('qsAttemptsOf', { name: s.student.name })}</p>
                        <table className="w-full text-xs">
                          <tbody>
                            {s.attempts.map((at: any, i: number) => (
                              <tr key={at.id} className="text-gray-600 dark:text-gray-400">
                                <td className="py-1 pr-3">#{i + 1}</td>
                                <td className="py-1 pr-3">{fmtDateTime(at.startedAt)}</td>
                                <td className={`py-1 pr-3 font-semibold ${scoreColor(at.score)}`}>{pct(at.score)}</td>
                                <td className="py-1 pr-3">{t(`qsStatus_${at.status}`)}</td>
                                <td className="py-1 pr-3">{at.correct}/{at.answered}{at.pendingGrading ? ` · ${t('qsPending', { n: at.pendingGrading })}` : ''}</td>
                                <td className="py-1">{at.timeSpentSec ? dur(at.timeSpentSec) : '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {/* Questions */}
      <div>
        <h4 className="font-semibold text-sm text-gray-900 dark:text-white mb-3">{t('qsHardest')}</h4>
        <div className="space-y-2">
          {data.questions.map((q: any) => (
            <div key={q.id} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3">
              <div className="flex items-start gap-3">
                <div className={`shrink-0 w-14 text-right text-sm font-bold ${scoreColor(q.correctPct)}`}>{q.correctPct === null ? '—' : `${q.correctPct}%`}</div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-gray-900 dark:text-white line-clamp-2">{q.question}</p>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                    {t('qsCorrectOf', { c: q.correct, n: q.shown })}
                    {q.skipped ? ` · ${t('qsSkipped', { n: q.skipped })}` : ''}
                    {q.pending ? ` · ${t('qsPending', { n: q.pending })}` : ''}
                  </p>
                  {q.correctPct !== null && (
                    <div className="mt-1.5 h-1.5 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
                      <div className="h-full bg-green-500" style={{ width: `${q.correctPct}%` }} />
                    </div>
                  )}
                  {Array.isArray(q.options) && q.answered > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {q.options.map((o: any) => {
                        const isRight = Array.isArray(q.correctAnswer) && q.correctAnswer.includes(o.id);
                        return (
                          <span key={o.id} className={`px-2 py-0.5 rounded text-[10px] ${isRight ? 'bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400' : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'}`}>
                            {String(o.text).slice(0, 40)}: {q.optionCounts[o.id] || 0}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
