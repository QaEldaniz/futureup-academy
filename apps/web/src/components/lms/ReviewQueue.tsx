'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import { ClipboardCheck, CheckCircle2, ArrowRight } from 'lucide-react';
import { OptionalBadge } from '@/components/lms/OptionalBadge';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

interface Title { id: string; titleAz: string; titleRu: string; titleEn: string }
interface QueueItem {
  submissionId: string;
  status: 'SUBMITTED' | 'LATE';
  submittedAt: string | null;
  student: { id: string; name: string; photo: string | null };
  assignment: { id: string; title: string; maxScore: number; isOptional?: boolean };
  course: Title;
  lesson: Title | null;
  group: { id: string; name: string; selfPaced?: boolean } | null;
  /** self-paced groups (admins only): AI grading state of this version */
  aiState?: 'PENDING' | 'FAILED' | null;
  link: string;
}

/** "3 дня назад" in the LMS language. */
function ago(iso: string | null, locale: string) {
  if (!iso) return '';
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const sec = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
  const abs = Math.abs(sec);
  if (abs < 3600) return rtf.format(Math.round(sec / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(sec / 3600), 'hour');
  return rtf.format(Math.round(sec / 86400), 'day');
}

/**
 * Teacher dashboard «На проверку / Yoxlanılmalı / To review»: submissions waiting for a grade across the
 * teacher's courses (admins: every course), oldest first; each row opens the grading dialog.
 * API: GET /api/teacher/review-queue.
 */
export function ReviewQueue() {
  const { token } = useAuthStore();
  const { t, tField, locale } = useLmsT();
  const [data, setData] = useState<{ total: number; items: QueueItem[] } | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!token) return;
    authFetch(`${API_URL}/api/teacher/review-queue?limit=20`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => { if (d.success) setData(d.data); else setError(true); })
      .catch(() => setError(true));
  }, [token]);

  const total = data?.total ?? 0;

  return (
    <section className="bg-white dark:bg-gray-900 rounded-2xl border-2 border-primary-200 dark:border-primary-800 p-5" data-testid="review-queue">
      <div className="flex items-center justify-between gap-3 mb-1">
        <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
          <ClipboardCheck className="w-5 h-5 text-primary-600 dark:text-primary-300" />
          {t('rqTitle')}
          {data && (
            <span className={`px-2.5 py-0.5 rounded-full text-sm font-semibold ${total ? 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300' : 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400'}`}
              data-testid="review-queue-count">
              {total}
            </span>
          )}
        </h2>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">{t('rqHint')}</p>

      {error ? (
        <p className="text-sm text-red-600 dark:text-red-400">{t('rqError')}</p>
      ) : !data ? (
        <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-14 bg-gray-100 dark:bg-gray-800 rounded-xl animate-pulse" />)}</div>
      ) : data.items.length === 0 ? (
        <p className="flex items-center gap-2 text-sm font-medium text-green-700 dark:text-green-400" data-testid="review-queue-empty">
          <CheckCircle2 className="w-5 h-5" /> {t('rqEmpty')}
        </p>
      ) : (
        <>
          <ul className="divide-y divide-gray-100 dark:divide-gray-800">
            {data.items.map((it) => (
              <li key={it.submissionId}>
                <Link href={it.link} className="flex items-center gap-3 py-3 -mx-2 px-2 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-800/60 transition-colors" data-testid="review-queue-item">
                  <div className="w-9 h-9 rounded-full bg-primary-100 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300 flex items-center justify-center text-sm font-bold shrink-0">
                    {it.student.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-gray-900 dark:text-white truncate">
                      <span className="font-semibold">{it.student.name}</span> · {it.assignment.title}
                      {it.assignment.isOptional && <OptionalBadge className="ml-1.5 align-middle" />}
                      {it.group?.selfPaced && (
                        <span className="ml-1.5 align-middle px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                          {it.aiState === 'FAILED' ? t('aiFailedBadge') : it.aiState === 'PENDING' ? t('aiPendingBadge') : t('selfPacedBadge')}
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                      {tField(it.course, 'title')}{it.group ? ` · ${it.group.name}` : ''}
                      {' · '}{ago(it.submittedAt, locale)}
                      {it.status === 'LATE' && <span className="text-amber-700 dark:text-amber-400"> · {t('rqLate')}</span>}
                    </p>
                  </div>
                  <span className="hidden sm:inline-flex items-center gap-1 text-sm font-medium text-primary-600 dark:text-primary-300 shrink-0">
                    {t('rqGrade')} <ArrowRight className="w-4 h-4" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {total > data.items.length && (
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">{t('rqShown', { n: data.items.length, total })}</p>
          )}
        </>
      )}
    </section>
  );
}
