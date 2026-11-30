'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Bot } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { apiGet } from '@/components/lms/insights/shared';
import { AiMessageList } from '@/components/lms/insights/AiConversations';

/**
 * Parent: read-only feed of the child's AI-tutor conversations. Available only when the school
 * (SUPER_ADMIN) enabled access for this parent–child link; the API returns 403 otherwise.
 */
export default function ParentChildAiChats() {
  const router = useRouter();
  const params = useParams();
  const studentId = params.studentId as string;
  const { t, tField } = useLmsT();
  const [courseId, setCourseId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [messages, setMessages] = useState<any[] | null>(null);
  const [courses, setCourses] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [denied, setDenied] = useState(false);

  const load = useCallback((p: number) => {
    const qs = new URLSearchParams({ page: String(p), limit: '100', order: 'desc' });
    if (courseId) qs.set('courseId', courseId);
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    apiGet(`/api/ai-tutor/parent/children/${studentId}/messages?${qs}`)
      .then((r: any) => {
        // newest page first from the API; show chronologically
        const chunk = [...r.data].reverse();
        setMessages((prev) => (p === 1 ? chunk : [...chunk, ...(prev || [])]));
        setCourses(r.courses || []);
        setPage(p);
        setTotalPages(r.totalPages);
      })
      .catch(() => { setDenied(true); setMessages([]); });
  }, [studentId, courseId, from, to]);

  useEffect(() => { load(1); }, [load]);

  const input = 'px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs text-gray-700 dark:text-gray-300';

  return (
    <div className="space-y-6">
      <button onClick={() => router.push(`/lms/parent/children/${studentId}`)} className="flex items-center gap-2 py-2.5 -my-2.5 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-600 transition-colors">
        <ArrowLeft className="w-4 h-4" /> {t('back')}
      </button>
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2"><Bot className="w-6 h-6" /> {t('aiConvTitle')}</h1>

      {denied ? (
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-8 text-center text-sm text-gray-500 dark:text-gray-400">{t('aiConvNoAccess')}</div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <select value={courseId} onChange={(e) => setCourseId(e.target.value)} className={input} aria-label="course">
              <option value="">{t('aiConvAllCourses')}</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{tField(c, 'title')}</option>)}
            </select>
            <label className="text-xs text-gray-500 dark:text-gray-400">{t('aiConvFrom')} <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={input} /></label>
            <label className="text-xs text-gray-500 dark:text-gray-400">{t('aiConvTo')} <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={input} /></label>
          </div>
          {page < totalPages && (
            <button onClick={() => load(page + 1)} className="text-xs text-primary-600 dark:text-primary-300 hover:underline">{t('evMore')}</button>
          )}
          {messages === null ? <div className="h-32 rounded-2xl bg-gray-100 dark:bg-gray-800 animate-pulse" /> : <AiMessageList messages={messages} />}
        </>
      )}
    </div>
  );
}
