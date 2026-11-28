'use client';

import { useEffect, useRef, useState } from 'react';
import { Eye, Loader2, AlertTriangle, X } from 'lucide-react';
import { authFetch } from '@/lib/auth-fetch';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import { markViewAsTab, clearViewAsTab, safeReturnPath, isViewAsTab } from '@/lib/view-as';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

/**
 * Start page of a read-only "view as student" tab (opened in a NEW tab by the "View as student" buttons).
 * ?studentId=… | ?courseId=…&groupId=…  &return=<page of the viewer>
 * Starts the view with the viewer's own session, marks this tab, then loads the student LMS.
 */
export default function ViewAsStartPage() {
  const { t } = useLmsT();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const q = new URLSearchParams(window.location.search);
    const studentId = q.get('studentId') || undefined;
    const courseId = q.get('courseId') || undefined;
    const groupId = q.get('groupId') || undefined;
    const returnTo = safeReturnPath(q.get('return'));

    // A tab that is already in view mode starts over cleanly
    if (isViewAsTab()) clearViewAsTab({ ending: false });

    authFetch(`${API_URL}/api/view-as/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(studentId ? { studentId } : { courseId, groupId }),
    })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d?.success) {
          setError(d?.code === 'GROUP_EMPTY' ? t('vaGroupEmpty') : d?.code === 'VIEW_AS_DENIED' || r.status === 403 ? t('vaDenied') : (d?.message || t('vaError')));
          return;
        }
        const s = d.data.student as { id: string; name: string; email: string; photo?: string | null };
        markViewAsTab(s.id, returnTo);
        // Written to this tab's sessionStorage (the store switches storage in a view-as tab)
        useAuthStore.getState().login({
          id: s.id, email: s.email, name: s.name, photo: s.photo ?? null, role: 'student', type: 'student',
        });
        window.location.replace('/lms/student');
      })
      .catch(() => setError(t('vaError')));
  }, [t]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-950 p-4">
      <div className="max-w-md w-full rounded-2xl bg-gray-900 border border-gray-800 p-8 text-center space-y-4">
        {error ? (
          <>
            <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto" />
            <p className="text-white">{error}</p>
            <button onClick={() => window.close()} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gray-800 text-gray-200 hover:bg-gray-700 text-sm">
              <X className="w-4 h-4" /> {t('vaCloseTab')}
            </button>
          </>
        ) : (
          <>
            <Eye className="w-10 h-10 text-amber-400 mx-auto" />
            <p className="text-gray-200 flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {t('vaStarting')}</p>
          </>
        )}
      </div>
    </div>
  );
}
