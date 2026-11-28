'use client';

import { useCallback, useEffect, useState } from 'react';
import { Eye, LogOut, Lock, AlertTriangle } from 'lucide-react';
import { authFetch } from '@/lib/auth-fetch';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import {
  viewAsStudentId, viewAsReturnPath, VIEW_AS_READONLY_EVENT, VIEW_AS_ENDED_EVENT,
} from '@/lib/view-as';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

/** Height of the banner; the LMS layout shifts its sidebar/content by it. */
export const VIEW_AS_BANNER_H = 48;

interface Status {
  active: boolean;
  student?: { id: string; name: string; email: string };
  viewer?: { type: 'admin' | 'teacher' } | null;
  expiresAt?: string | null;
}

/**
 * Top bar of a read-only "view as student" tab: whose eyes, read-only, exit.
 * Exit ends the view (deletes the view-as cookie) and returns to the page the viewer came from.
 */
export function ViewAsBanner() {
  const { t } = useLmsT();
  const [status, setStatus] = useState<Status | null>(null);
  const [ended, setEnded] = useState(false);
  const [toast, setToast] = useState(false);

  useEffect(() => {
    authFetch(`${API_URL}/api/view-as/status`)
      .then((r) => r.json())
      .then((d) => {
        const s: Status = d?.data || { active: false };
        setStatus(s);
        if (!s.active || s.student?.id !== viewAsStudentId()) setEnded(true);
      })
      .catch(() => setStatus({ active: false }));
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onReadOnly = () => {
      setToast(true);
      clearTimeout(timer);
      timer = setTimeout(() => setToast(false), 3500);
    };
    const onEnded = () => setEnded(true);
    window.addEventListener(VIEW_AS_READONLY_EVENT, onReadOnly);
    window.addEventListener(VIEW_AS_ENDED_EVENT, onEnded);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(VIEW_AS_READONLY_EVENT, onReadOnly);
      window.removeEventListener(VIEW_AS_ENDED_EVENT, onEnded);
    };
  }, []);

  // Expire on the client as well (the API refuses the token after 60 min anyway)
  useEffect(() => {
    if (!status?.expiresAt) return;
    const ms = new Date(status.expiresAt).getTime() - Date.now();
    if (ms <= 0) { setEnded(true); return; }
    const timer = setTimeout(() => setEnded(true), Math.min(ms, 2_147_000_000));
    return () => clearTimeout(timer);
  }, [status?.expiresAt]);

  const exit = useCallback(() => {
    const back = viewAsReturnPath() || (status?.viewer?.type === 'teacher' ? '/lms/teacher' : '/admin');
    // In a view-as tab logout() only ends the view (POST /api/view-as/stop) — the viewer stays signed in
    useAuthStore.getState().logout();
    window.location.replace(back);
  }, [status]);

  const name = status?.student?.name || '…';
  const until = status?.expiresAt
    ? new Date(status.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <>
      <div
        role="status"
        style={{ height: VIEW_AS_BANNER_H }}
        className="fixed top-0 inset-x-0 z-[70] flex items-center gap-3 px-3 sm:px-6 bg-amber-400 text-amber-950 shadow-lg"
        data-track-ignore
      >
        <Eye className="w-5 h-5 shrink-0" />
        <p className="flex-1 min-w-0 text-xs sm:text-sm leading-tight truncate">
          <b>{t('vaBannerTitle')}:</b> {t('vaBannerText', { name })}
          <span className="hidden sm:inline"> · <Lock className="inline w-3.5 h-3.5 -mt-0.5" /> {t('vaReadOnly')}</span>
          {until && <span className="hidden md:inline"> · {t('vaUntil', { time: until })}</span>}
        </p>
        <button
          onClick={exit}
          data-viewas-exit
          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-950 text-amber-50 text-xs sm:text-sm font-semibold hover:bg-black"
        >
          <LogOut className="w-4 h-4" /> {t('vaExit')}
        </button>
      </div>

      {toast && (
        <div className="fixed left-1/2 -translate-x-1/2 z-[71] px-4 py-2 rounded-xl bg-gray-900 text-white text-sm shadow-xl border border-amber-400"
          style={{ top: VIEW_AS_BANNER_H + 8 }}>
          {t('vaReadOnlyToast')}
        </div>
      )}

      {ended && (
        <div className="fixed inset-0 z-[80] bg-black/70 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl bg-gray-900 border border-gray-700 p-6 text-center space-y-4">
            <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto" />
            <p className="text-white">{t('vaEnded')}</p>
            <button onClick={exit} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-400 text-amber-950 font-semibold">
              <LogOut className="w-4 h-4" /> {t('vaExit')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
