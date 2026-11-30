'use client';

import { useEffect, useRef, useState } from 'react';
import { BellRing, CheckCircle2, Loader2, Send, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { type MobileT, type StudentDevicesRow, PLATFORM_LABEL, btnGhost, btnPrimary, errorText, fill, input, mobileApi } from './shared';

const MAX_TITLE = 120;
const MAX_MESSAGE = 240;

/** "Send a test push" to one student (POST /api/admin/mobile/test-push → utils/notify.ts). */
export function TestPushDialog({ t, row, onClose, onSent }: {
  t: MobileT;
  row: StudentDevicesRow;
  onClose: () => void;
  /** After a send: the device list may have changed (tokens Expo no longer knows are removed). */
  onSent: () => void;
}) {
  const [title, setTitle] = useState('FutureUp');
  const [message, setMessage] = useState(t.pushDefaultMessage);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ devices: number; removed: number } | null>(null);
  const [error, setError] = useState('');
  const firstField = useRef<HTMLInputElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });

  // once: focus the first field, Escape closes (the parent re-renders after a send — keep the focus)
  useEffect(() => {
    firstField.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const send = async () => {
    setSending(true);
    setError('');
    setResult(null);
    try {
      const r = await mobileApi<{ data: { notificationId: string; devices: number; removed: number } }>('/admin/mobile/test-push', {
        method: 'POST',
        json: { studentId: row.student.id, title: title.trim(), message: message.trim() },
      });
      setResult(r.data);
      onSent();
    } catch (e) {
      setError(errorText(e, t, {
        NO_DEVICES: t.errNoDevices, STUDENT_INACTIVE: t.errInactive, STUDENT_NOT_FOUND: t.errStudentNotFound, 429: t.errRateLimit,
      }));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-labelledby="test-push-title" className="relative w-full max-w-md bg-white dark:bg-[#111827] border border-gray-200 dark:border-gray-800 rounded-2xl p-5 shadow-2xl max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h2 id="test-push-title" className="font-semibold text-gray-900 dark:text-white flex items-center gap-2">
              <BellRing className="w-4 h-4 text-primary-500" /> {t.testPushTitle}
            </h2>
            <p className="text-sm text-gray-700 dark:text-gray-300 mt-1 truncate">{row.student.name} · {row.student.email}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              {row.devices.map((d) => `${PLATFORM_LABEL[d.platform] || d.platform} ${d.appVersion || t.unknownVersion}`).join(', ')}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={t.cancel} className="p-2.5 sm:p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label htmlFor="tp-title" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">{t.pushTitle}</label>
            <input id="tp-title" ref={firstField} value={title} maxLength={MAX_TITLE} onChange={(e) => setTitle(e.target.value)} className={input} />
          </div>
          <div>
            <label htmlFor="tp-message" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">{t.pushMessage}</label>
            <textarea id="tp-message" value={message} maxLength={MAX_MESSAGE} rows={3} onChange={(e) => setMessage(e.target.value)} className={cn(input, 'resize-none')} />
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">{t.pushHint}</p>
        </div>

        {result && (
          <div role="status" className="mt-4 text-sm rounded-xl px-3 py-2 bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-500">
            <p className="flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> {fill(t.pushSent, { n: result.devices })}</p>
            {result.removed > 0 && <p className="text-amber-700 dark:text-amber-500 mt-1">{fill(t.pushRemoved, { n: result.removed })}</p>}
          </div>
        )}
        {error && <p role="alert" className="mt-4 text-sm text-red-600 dark:text-red-500">{error}</p>}

        <div className="flex justify-end gap-2 mt-5">
          <button type="button" onClick={onClose} className={btnGhost}>{t.cancel}</button>
          <button type="button" onClick={send} disabled={sending} className={btnPrimary}>
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {sending ? t.sending : t.send}
          </button>
        </div>
      </div>
    </div>
  );
}
