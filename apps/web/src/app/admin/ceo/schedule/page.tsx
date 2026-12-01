'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';
import { getLocalized } from '@/lib/admin-locale';
import { cn } from '@/lib/utils';
import { ChevronLeft, ChevronRight, Clock, Loader2, MapPin, User, Users } from 'lucide-react';
import { CeoPageHeader } from '@/components/admin/ceo/CeoPageHeader';
import { intlLocale, type LocalizedTitle } from '@/components/admin/ceo/shared';

interface Lesson {
  id: string;
  startTime: string;
  endTime: string;
  room: string | null;
  course: LocalizedTitle;
  teacher: { id: string; nameAz: string; nameRu: string; nameEn: string } | null;
  groups: Array<{ id: string; name: string }>;
  students: number;
}
interface Day { date: string; dayOfWeek: number; lessons: Lesson[] }

const bakuToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baku' }).format(new Date());
/** Monday of the week of `date` (YYYY-MM-DD). */
function mondayOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const shift = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - shift * 86400_000).toISOString().slice(0, 10);
}
const addDays = (date: string, n: number) => new Date(new Date(`${date}T00:00:00Z`).getTime() + n * 86400_000).toISOString().slice(0, 10);

export default function CeoSchedulePage() {
  const { token, adminLocale } = useAuthStore();
  const t = getAdminT('ceo', adminLocale);
  const today = bakuToday();
  const [from, setFrom] = useState(() => mondayOf(today));
  const [days, setDays] = useState<Day[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setDays(null);
    api.get<{ success: boolean; data: { days: Day[] } }>(`/admin/ceo/schedule?from=${from}&days=7`, { token: token || undefined })
      .then((r) => { setDays(r.data.days); setError(''); })
      .catch((e) => { setError((e as Error).message || t.error); setDays([]); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, token]);

  const fmtDay = (date: string) => new Intl.DateTimeFormat(intlLocale(adminLocale), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`));
  const fmtRange = () => {
    const f = new Intl.DateTimeFormat(intlLocale(adminLocale), { day: 'numeric', month: 'short', timeZone: 'UTC' });
    return `${f.format(new Date(`${from}T00:00:00Z`))} – ${f.format(new Date(`${addDays(from, 6)}T00:00:00Z`))}`;
  };
  const isThisWeek = from === mondayOf(today);
  const empty = days !== null && days.every((d) => d.lessons.length === 0);
  const btn = 'p-2 rounded-xl border border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:text-primary-500 hover:border-primary-500/40';

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <CeoPageHeader title={t.scheduleTitle} hint={t.scheduleHint}>
        <div className="flex items-center gap-2">
          <button type="button" className={btn} onClick={() => setFrom(addDays(from, -7))} aria-label={t.prevWeek} title={t.prevWeek}><ChevronLeft className="w-4 h-4" /></button>
          <button
            type="button" onClick={() => setFrom(mondayOf(today))}
            className={cn('px-3 py-2 rounded-xl text-sm border', isThisWeek ? 'border-primary-500/40 text-primary-500' : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300')}
          >
            {isThisWeek ? t.thisWeek : fmtRange()}
          </button>
          <button type="button" className={btn} onClick={() => setFrom(addDays(from, 7))} aria-label={t.nextWeek} title={t.nextWeek}><ChevronRight className="w-4 h-4" /></button>
        </div>
      </CeoPageHeader>
      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      {days === null ? (
        <Loader2 className="w-6 h-6 animate-spin text-primary-500" />
      ) : empty ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">{t.scheduleEmpty}</p>
      ) : (
        <div className="space-y-3">
          {days.map((d) => (
            <div
              key={d.date}
              className={cn(
                'bg-white dark:bg-[#141927]/60 border rounded-2xl p-4',
                d.date === today ? 'border-primary-500/50' : 'border-gray-200 dark:border-gray-800/50',
                d.date < today && 'opacity-60',
              )}
            >
              <div className="flex items-center gap-2 mb-2">
                <h2 className="font-semibold text-gray-900 dark:text-white capitalize">{fmtDay(d.date)}</h2>
                {d.date === today && <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary-500/15 text-primary-500">{t.today}</span>}
              </div>
              {d.lessons.length === 0 ? (
                <p className="text-xs text-gray-500 dark:text-gray-400">{t.noLessons}</p>
              ) : (
                <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                  {d.lessons.map((l) => (
                    <li key={l.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-white w-32 shrink-0">
                        <Clock className="w-4 h-4 text-primary-500" /> {l.startTime}–{l.endTime}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-gray-900 dark:text-white">{getLocalized(l.course, 'title', adminLocale)}</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 flex flex-wrap gap-x-3 gap-y-0.5 mt-0.5">
                          {l.teacher && <span className="inline-flex items-center gap-1"><User className="w-3 h-3" /> {getLocalized(l.teacher, 'name', adminLocale)}</span>}
                          {l.room && <span className="inline-flex items-center gap-1"><MapPin className="w-3 h-3" /> {l.room}</span>}
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3 h-3" /> {l.groups.length ? l.groups.map((g) => g.name).join(', ') : t.noGroup} · {l.students} {t.studentsShort}
                          </span>
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
