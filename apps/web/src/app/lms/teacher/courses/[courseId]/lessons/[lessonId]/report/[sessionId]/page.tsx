'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Users, Eye, HelpCircle, MessageCircleQuestion, BarChart3, Clock, Mic, MonitorPlay, ClipboardCheck } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { liveFetch, fmtDuration } from '@/lib/live';
import { PollBars } from '@/components/lms/live/LivePolls';

/** Post-lesson report of a live session (teacher; read-only for admins incl. EDITOR / CEO). */
export default function LiveReportPage() {
  const { courseId, lessonId, sessionId } = useParams() as { courseId: string; lessonId: string; sessionId: string };
  const { t, tField, locale } = useLmsT();
  const [r, setR] = useState<any>(null);
  const [status, setStatus] = useState<number | null>(null);
  useEffect(() => {
    liveFetch(`/sessions/${sessionId}/report`).then((x) => { setStatus(x.status); if (x.ok) setR(x.data); });
  }, [sessionId]);
  if (status && status !== 200) return <div className="py-20 text-center text-gray-500 dark:text-gray-400">HTTP {status}</div>;
  if (!r) return <div className="animate-pulse h-96 bg-gray-200 dark:bg-gray-800 rounded-2xl" />;

  const dl = locale === 'ru' ? 'ru-RU' : locale === 'en' ? 'en-US' : 'az-AZ';
  const time = (d: string) => new Date(d).toLocaleTimeString(dl, { hour: '2-digit', minute: '2-digit' });
  const maxSlideMs = Math.max(1, ...r.timePerSlide.map((x: any) => x.ms));
  const maxConf = Math.max(1, ...r.confusion.map((x: any) => x.count));
  const card = 'bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-6';
  const stat = (icon: React.ReactNode, label: string, value: React.ReactNode, testid?: string) => (
    <div className="rounded-xl bg-gray-50 dark:bg-gray-800/60 p-3" data-testid={testid}>
      <p className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">{icon} {label}</p>
      <p className="mt-1 text-xl font-bold text-gray-900 dark:text-white">{value}</p>
    </div>
  );

  return (
    <div className="space-y-5" data-testid="live-report">
      <Link href={`/lms/teacher/courses/${courseId}/lessons/${lessonId}?group=${r.session.groupId}`} className="inline-flex items-center gap-2 py-2.5 -my-2.5 text-sm text-gray-500 hover:text-primary-600 dark:text-primary-300">
        <ArrowLeft className="w-4 h-4" /> {t('liveBackToLesson')}
      </Link>
      <div className={card}>
        <p className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">{t('liveReport')}</p>
        <h1 className="text-xl font-bold text-gray-900 dark:text-white">{tField(r.lesson, 'title')}</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
          {r.group?.name} · {new Date(r.session.startedAt).toLocaleDateString(dl)} {time(r.session.startedAt)}–{r.session.endedAt ? time(r.session.endedAt) : '…'}
          {' · '}{fmtDuration(r.session.durationMs / 1000)}{r.session.teacher ? ` · ${r.session.teacher[locale] || r.session.teacher.az}` : ''}
        </p>
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
          {stat(<Users className="w-3.5 h-3.5" />, t('liveRepJoined'), `${r.stats.joined} / ${r.stats.groupSize}`, 'rep-joined')}
          {stat(<Eye className="w-3.5 h-3.5" />, t('liveRepFollowed'), `${r.stats.followed} · ${r.stats.avgFollowPct}%`, 'rep-followed')}
          {stat(<HelpCircle className="w-3.5 h-3.5" />, t('liveRepConfused'), r.stats.confusedTotal)}
          {stat(<MessageCircleQuestion className="w-3.5 h-3.5" />, t('liveQuestions'), `${r.stats.questionsAnswered} / ${r.stats.questions}`)}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className={card}>
          <h2 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 mb-3"><Clock className="w-4 h-4 text-primary-500 dark:text-primary-300" /> {t('liveRepTimePerSlide')}</h2>
          {r.timePerSlide.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">—</p>}
          <div className="space-y-1" data-testid="rep-time-per-slide">
            {r.timePerSlide.map((x: any) => {
              const conf = r.confusion.find((c: any) => c.slide === x.slide)?.count || 0;
              return (
                <div key={x.slide} className="flex items-center gap-2 text-xs">
                  <span className="w-14 shrink-0 text-gray-500 dark:text-gray-400">{t('liveSlide')} {x.slide}</span>
                  <div className="flex-1 h-3 rounded bg-gray-100 dark:bg-gray-800 overflow-hidden">
                    <div className="h-full bg-primary-500" style={{ width: `${(x.ms / maxSlideMs) * 100}%` }} />
                  </div>
                  <span className="w-12 shrink-0 text-right font-mono text-gray-600 dark:text-gray-300">{fmtDuration(x.ms / 1000)}</span>
                  <span className="w-10 shrink-0 text-right" title={t('liveConfusedCount', { n: conf })}>
                    {conf ? <span className="px-1.5 rounded text-white" style={{ background: `rgba(245,158,11,${0.35 + 0.65 * conf / maxConf})` }}>{conf}</span> : null}
                  </span>
                </div>
              );
            })}
          </div>
          {r.confusion.length > 0 && (
            <>
              <h3 className="mt-4 mb-2 text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-1.5"><HelpCircle className="w-4 h-4 text-amber-700 dark:text-amber-500" /> {t('liveRepHeatmap')}</h3>
              <div className="flex flex-wrap gap-1" data-testid="rep-heatmap">
                {r.confusion.map((c: any) => (
                  <span key={c.slide} className="px-2 py-1 rounded-md text-xs text-white" style={{ background: `rgba(245,158,11,${0.3 + 0.7 * c.count / maxConf})` }}>
                    {t('liveSlide')} {c.slide}: {c.count}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>

        <div className={card}>
          <h2 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 mb-3"><Users className="w-4 h-4 text-primary-500 dark:text-primary-300" /> {t('liveRepStudents')}</h2>
          {r.participants.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">—</p>}
          <table className="w-full text-sm" data-testid="rep-participants">
            <tbody>
              {r.participants.map((p: any) => (
                <tr key={p.studentId} className="border-t border-gray-100 dark:border-gray-800">
                  <td className="py-1.5 text-gray-900 dark:text-white">{p.name}</td>
                  <td className="py-1.5 text-xs text-gray-500 dark:text-gray-400">{time(p.joinedAt)}{p.late ? ` · ${t('liveRepLate')}` : ''}</td>
                  <td className="py-1.5 text-xs text-gray-500 dark:text-gray-400 text-right">{p.followPct}%</td>
                  <td className="py-1.5 text-xs text-right">{p.attendance ? <span className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800">{p.attendance}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Link href="/lms/teacher/attendance" className="mt-3 inline-flex items-center gap-1.5 text-xs text-primary-600 dark:text-primary-300 hover:underline">
            <ClipboardCheck className="w-3.5 h-3.5" /> {t('liveRepConfirmAttendance')}
          </Link>
        </div>
      </div>

      {r.polls.length > 0 && (
        <div className={card}>
          <h2 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 mb-3"><BarChart3 className="w-4 h-4 text-primary-500 dark:text-primary-300" /> {t('livePoll')}</h2>
          <div className="grid gap-4 md:grid-cols-2" data-testid="rep-polls">
            {r.polls.map((p: any) => (
              <div key={p.id} className="space-y-2">
                <p className="text-sm font-medium text-gray-900 dark:text-white">{p.question}</p>
                <PollBars poll={{ ...p, multiple: false, status: 'CLOSED', hasCorrect: !!p.correct }} results={{ pollId: p.id, counts: p.counts, total: p.total, correctCount: p.correctCount }} correct={p.correct} />
                <p className="text-xs text-gray-500 dark:text-gray-400">{t('livePollAnswered', { n: p.total, of: r.stats.joined })}{p.correct ? ` · ✓ ${p.correctCount}` : ''}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {r.questions.length > 0 && (
        <div className={card}>
          <h2 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 mb-3"><MessageCircleQuestion className="w-4 h-4 text-primary-500 dark:text-primary-300" /> {t('liveQuestions')}</h2>
          <div className="space-y-2" data-testid="rep-questions">
            {r.questions.map((q: any) => (
              <div key={q.id} className="text-sm">
                <span className="mr-1 px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 text-xs font-mono">{t('liveSlide')} {q.slide}</span>
                <span className="text-gray-800 dark:text-gray-100">{q.text}</span> <span className="text-xs text-gray-500 dark:text-gray-400">— {q.name}</span>
                {q.answeredAt && <p className="text-xs text-green-600">✓ {q.answer || t('liveQuestionAnswered')}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className={card}>
        <h2 className="font-semibold text-gray-900 dark:text-white mb-2">{t('liveRecordings')}</h2>
        {r.recordings.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">{t('liveNoRecordings')}</p>}
        {r.recordings.map((rec: any) => (
          <Link key={rec.id} href={`/lms/teacher/courses/${courseId}/lessons/${lessonId}?group=${r.session.groupId}`} className="flex items-center gap-2 text-sm text-primary-600 dark:text-primary-300 hover:underline" data-testid="rep-recording">
            {rec.kind === 'SCREEN' ? <MonitorPlay className="w-4 h-4" /> : <Mic className="w-4 h-4" />} {rec.title} · {fmtDuration(rec.durationSec)}
          </Link>
        ))}
      </div>
    </div>
  );
}
