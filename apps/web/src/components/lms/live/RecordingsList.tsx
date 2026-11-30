'use client';

import { useCallback, useEffect, useState } from 'react';
import { Mic, Pencil, Trash2, Loader2, ChevronDown, ChevronRight, AlertTriangle, MonitorPlay } from 'lucide-react';
import { liveFetch, fmtDuration, fmtBytes, type Recording } from '@/lib/live';
import { useLmsT } from '@/hooks/useLmsT';
import RecordingPlayer from './RecordingPlayer';
import RecordingAiPanel from './RecordingAiPanel';
import { RecordingQuestionsAndBookmarks } from './LiveQuestions';

interface Props {
  lessonId: string;
  /** Teacher/admin: rename + delete, all groups (or `groupId`). */
  staff?: boolean;
  canEdit?: boolean;
  groupId?: string | null;
  refreshKey?: number;
  /** Rendered under the player of the open recording. */
  renderExtra?: (rec: Recording, seek: (ms: number) => void, currentMs: number) => React.ReactNode;
  /** Hide the whole section when there is nothing (students). */
  hideWhenEmpty?: boolean;
  initialOpenId?: string | null;
}

export default function RecordingsList({ lessonId, staff, canEdit, groupId, refreshKey, renderExtra, hideWhenEmpty, initialOpenId }: Props) {
  const { t, locale } = useLmsT();
  const [rows, setRows] = useState<Recording[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(initialOpenId || null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const qs = staff && groupId ? `?groupId=${encodeURIComponent(groupId)}` : '';
    const r = await liveFetch<Recording[]>(`/lessons/${lessonId}/recordings${qs}`);
    setRows(r.ok && r.data ? r.data : []);
  }, [lessonId, staff, groupId]);

  useEffect(() => { load(); }, [load, refreshKey]);

  const rename = async (rec: Recording) => {
    const title = window.prompt(t('liveRename'), rec.title);
    if (!title || !title.trim() || title === rec.title) return;
    setBusy(rec.id);
    await liveFetch(`/recordings/${rec.id}`, { method: 'PATCH', body: JSON.stringify({ title }) });
    setBusy(null);
    load();
  };

  const remove = async (rec: Recording) => {
    if (!window.confirm(t('liveDeleteRecordingConfirm', { title: rec.title }))) return;
    setBusy(rec.id);
    await liveFetch(`/recordings/${rec.id}`, { method: 'DELETE' });
    setBusy(null);
    if (openId === rec.id) setOpenId(null);
    load();
  };

  if (rows === null) return null;
  if (hideWhenEmpty && rows.length === 0) return null;
  const dateLocale = locale === 'ru' ? 'ru-RU' : locale === 'en' ? 'en-US' : 'az-AZ';

  return (
    <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-6" data-testid="recordings">
      <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-3 flex items-center gap-2">
        <Mic className="w-5 h-5 text-primary-500 dark:text-primary-300" /> {staff ? t('liveRecordings') : t('liveRecordingTitle')}
      </h2>
      {rows.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">{t('liveNoRecordings')}</p>}
      <div className="space-y-2">
        {rows.map((rec) => {
          const open = openId === rec.id;
          return (
            <div key={rec.id} className="rounded-xl border border-gray-200 dark:border-gray-800">
              <div className="flex items-center gap-2 p-3">
                <button
                  onClick={() => setOpenId(open ? null : rec.id)}
                  disabled={rec.status !== 'READY'}
                  className="flex items-center gap-2 flex-1 min-w-0 text-left disabled:cursor-default"
                  data-testid="recording-row"
                >
                  {open ? <ChevronDown className="w-4 h-4 shrink-0 text-gray-500 dark:text-gray-400" /> : <ChevronRight className="w-4 h-4 shrink-0 text-gray-500 dark:text-gray-400" />}
                  {rec.mime.startsWith('video/') ? <MonitorPlay className="w-4 h-4 shrink-0 text-primary-500 dark:text-primary-300" aria-label={t('liveRecModeScreen')} /> : <Mic className="w-4 h-4 shrink-0 text-gray-500 dark:text-gray-400" aria-label={t('liveRecModeAudio')} />}
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-gray-900 dark:text-white truncate">{rec.title}</span>
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                      {new Date(rec.createdAt).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short' })}
                      {' · '}{fmtDuration(rec.durationSec)}
                      {staff && <> · {fmtBytes(rec.sizeBytes)}{rec.group ? ` · ${rec.group.name}` : ''}</>}
                    </span>
                  </span>
                </button>
                {rec.status === 'RECORDING' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-red-50 text-red-600 dark:bg-red-900/20">
                    <Loader2 className="w-3 h-3 animate-spin" /> {t('liveRecProcessing')}
                  </span>
                )}
                {rec.status === 'FAILED' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-amber-50 text-amber-700 dark:bg-amber-900/20">
                    <AlertTriangle className="w-3 h-3" /> {t('liveRecFailed')}
                  </span>
                )}
                {staff && canEdit && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button onClick={() => rename(rec)} disabled={busy === rec.id} title={t('liveRename')} aria-label={t('liveRename')}
                      className="p-1.5 rounded-lg text-gray-500 hover:text-primary-600 dark:text-primary-300 hover:bg-primary-50 dark:hover:bg-primary-500/10">
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button onClick={() => remove(rec)} disabled={busy === rec.id} title={t('delete')} aria-label={t('delete')}
                      className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
              {open && rec.status === 'READY' && (
                <div className="px-3 pb-3">
                  <RecordingPlayer
                    recording={rec}
                    lessonId={lessonId}
                    renderExtra={(seek, ms) => (
                      <>
                        <RecordingAiPanel rec={rec} staff={staff} canEdit={canEdit} seek={seek} currentMs={ms} />
                        <RecordingQuestionsAndBookmarks rec={rec} seek={seek} currentMs={ms} />
                        {renderExtra?.(rec, seek, ms)}
                      </>
                    )}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
