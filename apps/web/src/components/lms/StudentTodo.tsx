'use client';

/**
 * «Сделать сейчас / İndi et / Do now» on the student dashboard: up to 5 required assignments (not handed in or
 * returned for revision) and unpassed quizzes of opened lessons, most urgent first (GET /api/student/todo).
 * Each item links to the existing single assignment / quiz page.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, ClipboardList, HelpCircle, ListChecks } from 'lucide-react';
import { authFetch } from '@/lib/auth-fetch';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

type Titled = { id: string; titleAz: string; titleRu: string; titleEn: string };

interface TodoItem {
  type: 'assignment' | 'quiz';
  id: string;
  title: string;
  course: Titled;
  lesson: (Titled & { number: string | null }) | null;
  dueDate: string | null;
  isOverdue: boolean;
  status: string;
  href: string;
}

const BAKU = 'Asia/Baku';
/** Calendar day "YYYY-MM-DD" in Baku (deadlines are 23:59 Baku). */
const bakuDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: BAKU });

export function StudentTodo() {
  const { token } = useAuthStore();
  const { t, tField, locale } = useLmsT();
  const [data, setData] = useState<{ items: TodoItem[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!token) return;
    authFetch(`${API_URL}/api/student/todo`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => { if (d.success) setData(d.data); else setFailed(true); })
      .catch(() => setFailed(true));
  }, [token]);

  if (failed) return null;

  const dateLocale = locale === 'ru' ? 'ru-RU' : locale === 'en' ? 'en-US' : 'az-AZ';
  const deadline = (it: TodoItem) => {
    if (!it.dueDate) return null;
    const due = new Date(it.dueDate);
    const time = due.toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit', timeZone: BAKU });
    if (it.isOverdue) {
      return { label: `${t('todoOverdue')} · ${due.toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', timeZone: BAKU })}`, cls: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200' };
    }
    const today = bakuDay(new Date());
    const tomorrow = bakuDay(new Date(Date.now() + 86400_000));
    const day = bakuDay(due);
    if (day === today) return { label: `${t('todoDue')} ${t('todoToday')} ${time}`, cls: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200' };
    if (day === tomorrow) return { label: `${t('todoDue')} ${t('todoTomorrow')} ${time}`, cls: 'bg-amber-50 text-amber-800 dark:bg-amber-900/20 dark:text-amber-300' };
    return {
      label: `${t('todoDue')} ${due.toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', timeZone: BAKU })}`,
      cls: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
    };
  };

  return (
    <section className="bg-white dark:bg-gray-900 rounded-2xl border-2 border-primary-200 dark:border-primary-700/60 p-4 sm:p-5" data-testid="student-todo" aria-labelledby="todo-title">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <div>
          <h2 id="todo-title" className="flex items-center gap-2 text-lg font-bold text-gray-900 dark:text-white">
            <ListChecks className="w-5 h-5 text-primary-600 dark:text-primary-300" /> {t('todoTitle')}
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{t('todoHint')}</p>
        </div>
        <Link href="/lms/student/assignments" className="text-sm font-medium text-primary-700 dark:text-primary-200 hover:underline py-1">
          {t('todoAllAssignments')} →
        </Link>
      </div>

      {data === null ? (
        <div className="space-y-2">
          {[1, 2].map((i) => <div key={i} className="h-14 bg-gray-100 dark:bg-gray-800 rounded-xl animate-pulse" />)}
        </div>
      ) : data.items.length === 0 ? (
        <p className="flex items-center gap-2 p-3 rounded-xl bg-green-50 dark:bg-green-900/20 text-sm font-medium text-green-800 dark:text-green-300" data-testid="todo-empty">
          <CheckCircle2 className="w-5 h-5 shrink-0" /> {t('todoEmpty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {data.items.map((it) => {
            const d = deadline(it);
            const Icon = it.type === 'quiz' ? HelpCircle : ClipboardList;
            return (
              <li key={`${it.type}-${it.id}`}>
                <Link
                  href={it.href}
                  data-testid="todo-item"
                  className={`flex items-center gap-3 p-3 rounded-xl border transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/60 ${it.isOverdue ? 'border-red-300 dark:border-red-800' : 'border-gray-200 dark:border-gray-800'}`}
                >
                  <Icon className={`w-5 h-5 shrink-0 ${it.isOverdue ? 'text-red-600 dark:text-red-400' : 'text-primary-600 dark:text-primary-300'}`} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-gray-900 dark:text-white truncate">{it.title}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                      {it.type === 'quiz' ? t('todoQuiz') : t('todoAssignment')}
                      {' · '}{tField(it.course, 'title')}
                      {it.lesson && <> · {t('lesson')} {it.lesson.number ? `${it.lesson.number}: ` : ''}{tField(it.lesson, 'title')}</>}
                    </p>
                    {(it.status === 'RETURNED' || it.status === 'FAILED') && (
                      <p className="text-xs font-medium text-amber-700 dark:text-amber-300">{it.status === 'RETURNED' ? t('todoReturned') : t('todoQuizFailed')}</p>
                    )}
                  </div>
                  {d && <span className={`hidden sm:inline-block px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${d.cls}`}>{d.label}</span>}
                  <ArrowRight className="w-4 h-4 text-gray-400 dark:text-gray-500 shrink-0" />
                </Link>
                {d && <span className={`sm:hidden inline-block mt-1 ml-11 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${d.cls}`}>{d.label}</span>}
              </li>
            );
          })}
          {data.total > data.items.length && (
            <li className="text-right">
              <Link href="/lms/student/assignments" className="text-xs font-medium text-primary-700 dark:text-primary-200 hover:underline">
                {t('todoMore', { n: data.total - data.items.length })}
              </Link>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
