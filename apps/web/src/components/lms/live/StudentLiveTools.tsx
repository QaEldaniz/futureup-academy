'use client';

import { useEffect, useState } from 'react';
import { HelpCircle } from 'lucide-react';
import { liveFetch, type LiveSession } from '@/lib/live';
import { useLmsT } from '@/hooks/useLmsT';
import { StudentPoll } from './LivePolls';
import { StudentQuestions } from './LiveQuestions';
import { StudentTimer } from './LiveTimer';

export type LiveOn = (fn: (ev: string, data: any) => void) => () => void;

/** Student's interactive tools in a live lesson (below the deck). */
export default function StudentLiveTools({ session, snapshot, page, on }: {
  session: LiveSession; snapshot: any; page: number; on: LiveOn;
}) {
  const { t } = useLmsT();
  // B. «Не понял»
  const [confused, setConfused] = useState<Set<number>>(() => new Set(snapshot?.myConfused || []));
  useEffect(() => { setConfused(new Set(snapshot?.myConfused || [])); }, [snapshot]);
  const isConfused = confused.has(page);
  const toggleConfused = async () => {
    const next = !isConfused;
    setConfused((s) => { const n = new Set(s); if (next) n.add(page); else n.delete(page); return n; });
    const r = await liveFetch(`/sessions/${session.id}/confused`, { method: 'POST', body: JSON.stringify({ slide: page, on: next }) });
    if (!r.ok) setConfused((s) => { const n = new Set(s); if (next) n.delete(page); else n.add(page); return n; });
  };

  return (
    <div className="p-3 space-y-3">
      <StudentTimer snapshot={snapshot} on={on} />
      <StudentPoll snapshot={snapshot} on={on} />
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={toggleConfused} data-testid="live-confused" aria-pressed={isConfused}
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold border transition-colors ${
            isConfused ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white dark:bg-gray-900 border-amber-300 text-amber-700 dark:text-amber-400'
          }`}>
          <HelpCircle className="w-4 h-4" /> {isConfused ? t('liveConfusedOn') : t('liveConfused')}
        </button>
        <span className="text-[11px] text-gray-500 dark:text-gray-400">{t('liveConfusedHint', { n: page })}</span>
      </div>
      <StudentQuestions sessionId={session.id} page={page} snapshot={snapshot} on={on} />
    </div>
  );
}
