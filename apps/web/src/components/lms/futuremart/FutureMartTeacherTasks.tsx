'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Bug, CheckCircle2, ChevronDown, ExternalLink, FileCode2, RotateCcw, Send, Store } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { fmFetch, LEVEL_EMOJI, LEVEL_ORDER, openStand } from '@/lib/futuremart';
import FutureMartTeams from './FutureMartTeams';

interface Template {
  id: string;
  level: string;
  title: string;
  description: string;
  estimatedMinutes: number | null;
  check: string | null;
  issued: { id: string; title: string; at: string } | null;
}
interface TasksData {
  code: string | null;
  enabled: boolean;
  configured: boolean;
  links: { stageUrl: string; prodUrl: string; docsUrl: string };
  releases: string[];
  groups: Array<{ id: string; name: string; release: string }>;
  templates: Template[];
}

const T = {
  az: {
    title: 'FutureMart tapşırıqları', issue: 'Qrupa ver', issued: 'artıq verilib', open: 'Stendi aç (müəllim)', openProd: 'Prod versiyası', reports: 'Bag-reportlar',
    release: 'Qrupun buraxılışı', min: 'dəq', check: { auto: 'avto', teacher: 'müəllim' } as Record<string, string>,
    level: { green: 'Dərsdə', blue: 'Ev tapşırığı', purple: 'Əlavə', yellow: 'Möhkəmləndirmə' } as Record<string, string>,
    hint: '«Qrupa ver» dərsə bağlı tapşırıq yaradır — dərs açıq olan qruplar onu görür.', err: 'Xəta',
    resetGroup: 'Qrupun məlumatlarını sıfırla', resetGroupConfirm: '«{group}» qrupunun BÜTÜN qum qutuları (tələbələr, müəllim, komandalar) sıfırlanacaq: sifarişlər, səbətlər və alıcılar silinəcək, mağaza yenidən yaradılacaq. Davam edilsin?',
    resetGroupDone: 'Sıfırlandı: {n} qum qutusu', notConfigured: 'Stend LMS-ə qoşulmayıb (FUTUREMART_API_URL / LAB_LMS_SHARED_SECRET)',
  },
  ru: {
    title: 'Задания FutureMart', issue: 'Выдать группе', issued: 'уже выдано', open: 'Открыть стенд (учитель)', openProd: 'Prod-версия', reports: 'Баг-репорты',
    release: 'Релиз группы', min: 'мин', check: { auto: 'авто', teacher: 'учитель' } as Record<string, string>,
    level: { green: 'На уроке', blue: 'ДЗ', purple: 'Доп', yellow: 'Закрепление' } as Record<string, string>,
    hint: '«Выдать группе» создаёт задание, привязанное к уроку: его видят группы, у которых урок открыт.', err: 'Ошибка',
    resetGroup: 'Сбросить данные группы', resetGroupConfirm: 'Будут сброшены ВСЕ песочницы группы «{group}» (студенты, учитель, команды): заказы, корзины и покупатели удалятся, магазин пересоздастся. Продолжить?',
    resetGroupDone: 'Сброшено песочниц: {n}', notConfigured: 'Стенд не подключён к LMS (FUTUREMART_API_URL / LAB_LMS_SHARED_SECRET)',
  },
  en: {
    title: 'FutureMart tasks', issue: 'Assign to group', issued: 'already assigned', open: 'Open the stand (teacher)', openProd: 'Prod version', reports: 'Bug reports',
    release: 'Group release', min: 'min', check: { auto: 'auto', teacher: 'teacher' } as Record<string, string>,
    level: { green: 'In class', blue: 'Homework', purple: 'Extra', yellow: 'Reinforcement' } as Record<string, string>,
    hint: '«Assign to group» creates an assignment linked to the lesson: groups with the lesson open see it.', err: 'Error',
    resetGroup: 'Reset group data', resetGroupConfirm: 'ALL sandboxes of the group "{group}" (students, teacher, teams) will be reset: orders, carts and buyers deleted, the shop re-created. Continue?',
    resetGroupDone: 'Sandboxes reset: {n}', notConfigured: 'The stand is not connected to the LMS (FUTUREMART_API_URL / LAB_LMS_SHARED_SECRET)',
  },
};

/** Teacher lesson page: the lesson's FutureMart task bank by level, «Выдать группе», group release, stand links. */
export default function FutureMartTeacherTasks({ courseId, lessonId, groupId, readOnly }: { courseId: string; lessonId: string; groupId?: string; readOnly?: boolean }) {
  const { locale } = useLmsT();
  const tx = T[locale as keyof typeof T] || T.ru;
  const [data, setData] = useState<TasksData | null>(null);
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const load = useCallback(async () => {
    const r = await fmFetch<TasksData>(`/lessons/${lessonId}/tasks`);
    if (r.ok && r.data) setData(r.data);
  }, [lessonId]);
  useEffect(() => { load(); }, [load]);

  if (!data || !data.enabled || data.templates.length === 0) return null;

  const issue = async (tpl: Template) => {
    setBusy(tpl.id);
    setMsg(null);
    const r = await fmFetch(`/lessons/${lessonId}/tasks/${tpl.id}/issue`, { method: 'POST', body: '{}' });
    setBusy(null);
    if (!r.ok && r.status !== 409) setMsg(r.body?.message || tx.err);
    load();
  };

  const group = data.groups.find((g) => g.id === groupId) || data.groups[0];
  const setRelease = async (release: string) => {
    if (!group) return;
    setMsg(null);
    const r = await fmFetch(`/groups/${group.id}/release`, { method: 'POST', body: JSON.stringify({ release }) });
    if (!r.ok) setMsg(r.body?.message || tx.err);
    load();
  };

  // «Сбросить данные группы»: every sandbox of the group on the stand (rate-limited on the server)
  const onResetGroup = async () => {
    if (!group || !window.confirm(tx.resetGroupConfirm.replace('{group}', group.name))) return;
    setResetting(true);
    setMsg(null);
    setOkMsg(null);
    const r = await fmFetch<{ tenantsReset: number }>(`/groups/${group.id}/reset`, { method: 'POST', body: '{}' });
    setResetting(false);
    if (r.ok && r.data) setOkMsg(tx.resetGroupDone.replace('{n}', String(r.data.tenantsReset)));
    else setMsg(r.status === 429 ? (r.body?.message || tx.err) : (r.body?.code === 'FUTUREMART_DISABLED' ? tx.notConfigured : r.body?.message || tx.err));
  };

  const onOpen = async (prod = false) => {
    setMsg(null);
    const err = await openStand(courseId, locale, { groupId: group?.id, prod });
    if (err) setMsg(err === 'FUTUREMART_DISABLED' ? tx.notConfigured : tx.err);
  };

  return (
    <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800" data-testid="futuremart-teacher-tasks">
      <button onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-2 px-5 py-3 text-sm font-semibold text-gray-800 dark:text-gray-100">
        <Store className="w-4 h-4 text-orange-700 dark:text-orange-500" /> {tx.title}{data.code ? ` · ${data.code}` : ''}
        <ChevronDown className={`w-4 h-4 ml-auto transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="px-5 pb-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => onOpen(false)} disabled={!data.configured} data-testid="futuremart-teacher-open" className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold disabled:opacity-50">
              <ExternalLink className="w-4 h-4" /> {tx.open}
            </button>
            <button onClick={() => onOpen(true)} disabled={!data.configured} className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm text-gray-700 dark:text-gray-200 hover:border-orange-300 disabled:opacity-50">
              {tx.openProd}
            </button>
            <a href={data.links.docsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm text-gray-700 dark:text-gray-200 hover:border-orange-300">
              <FileCode2 className="w-4 h-4" /> Swagger API
            </a>
            {group && !readOnly && (
              <button onClick={onResetGroup} disabled={!data.configured || resetting} data-testid="futuremart-reset-group"
                className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm text-gray-700 dark:text-gray-200 hover:border-red-300 disabled:opacity-50">
                <RotateCcw className="w-4 h-4" /> {tx.resetGroup}
              </button>
            )}
            <Link href={`/lms/teacher/courses/${courseId}/bug-reports`} className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm text-gray-700 dark:text-gray-200 hover:border-orange-300">
              <Bug className="w-4 h-4" /> {tx.reports}
            </Link>
            {group && (
              <label className="inline-flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400 ml-auto">
                {tx.release} «{group.name}»
                <select value={group.release} disabled={readOnly || !data.configured} onChange={(e) => setRelease(e.target.value)} data-testid="futuremart-release"
                  className="px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white">
                  {data.releases.map((r) => <option key={r} value={r}>v{r}</option>)}
                </select>
              </label>
            )}
          </div>
          {!data.configured && <p className="text-xs text-amber-600">{tx.notConfigured}</p>}
          <p className="text-xs text-gray-500 dark:text-gray-400">{tx.hint}</p>
          {msg && <p className="text-sm text-red-600">{msg}</p>}
          {okMsg && <p className="text-sm text-green-600" role="status">{okMsg}</p>}
          {group && data.configured && <FutureMartTeams key={group.id} courseId={courseId} groupId={group.id} locale={locale} readOnly={readOnly} />}

          {LEVEL_ORDER.map((level) => {
            const items = data.templates.filter((t) => t.level === level);
            if (!items.length) return null;
            return (
              <div key={level} className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{LEVEL_EMOJI[level]} {tx.level[level]}</h3>
                {items.map((t) => (
                  <div key={t.id} className="rounded-xl border border-gray-200 dark:border-gray-800 p-3" data-testid="futuremart-template">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <button onClick={() => setExpanded(expanded === t.id ? null : t.id)} className="text-left min-w-0 flex-1">
                        <p className="text-sm font-medium text-gray-900 dark:text-white [overflow-wrap:anywhere]">{t.title}</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          {t.estimatedMinutes ? `${t.estimatedMinutes} ${tx.min}` : ''}{t.check ? ` · ${tx.check[t.check] || t.check}` : ''}
                        </p>
                      </button>
                      {t.issued ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-green-600" data-testid="futuremart-issued">
                          <CheckCircle2 className="w-4 h-4" /> {tx.issued}
                        </span>
                      ) : !readOnly && (
                        <button onClick={() => issue(t)} disabled={busy === t.id} data-testid="futuremart-issue"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary-500 hover:bg-primary-600 text-white text-xs font-semibold disabled:opacity-50">
                          <Send className="w-3.5 h-3.5" /> {tx.issue}
                        </button>
                      )}
                    </div>
                    {expanded === t.id && <p className="mt-2 text-sm text-gray-600 dark:text-gray-300 whitespace-pre-line">{t.description}</p>}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
