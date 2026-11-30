'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { History, PlayCircle, HelpCircle } from 'lucide-react';
import { liveFetch } from '@/lib/live';
import { useLmsT } from '@/hooks/useLmsT';

/** «Догнать урок»: shown to a student who missed the live lesson that was recorded for their group. */
export default function CatchUpCard({ courseId, lessonId, onOpenRecording }: { courseId: string; lessonId: string; onOpenRecording: (id: string) => void }) {
  const { t } = useLmsT();
  const [data, setData] = useState<{ recordingId: string; title: string; hasNotes: boolean; quiz: { id: string; title: string } | null } | null>(null);
  useEffect(() => { liveFetch(`/lessons/${lessonId}/catch-up`).then((r) => setData(r.ok ? r.data : null)); }, [lessonId]);
  if (!data) return null;
  return (
    <div className="rounded-2xl border-2 border-violet-200 dark:border-violet-900/50 bg-violet-50/60 dark:bg-violet-900/10 p-4 sm:p-5 space-y-3" data-testid="catch-up">
      <p className="flex items-center gap-2 font-semibold text-gray-900 dark:text-white"><History className="w-5 h-5 text-violet-600 dark:text-violet-500" /> {t('liveCatchUp')}</p>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('liveCatchUpText')}</p>
      <div className="flex flex-wrap gap-2">
        <button onClick={() => onOpenRecording(data.recordingId)} data-testid="catch-up-recording"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold">
          <PlayCircle className="w-4 h-4" /> {data.hasNotes ? t('liveCatchUpWatchNotes') : t('liveCatchUpWatch')}
        </button>
        {data.quiz && (
          <Link href={`/lms/student/courses/${courseId}/quizzes`} data-testid="catch-up-quiz"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-violet-300 text-violet-700 dark:text-violet-300 text-sm font-semibold">
            <HelpCircle className="w-4 h-4" /> {data.quiz.title}
          </Link>
        )}
      </div>
    </div>
  );
}
