'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { getLocalized } from '@/lib/admin-locale';
import { getAdminT } from '@/lib/admin-translations';
import { cn } from '@/lib/utils';
import { ArrowLeft, Plus, Edit3, Trash2, Users, Loader2, X, Search, UserMinus, UserPlus, CalendarDays, Unlock } from 'lucide-react';

interface Group {
  id: string;
  name: string;
  isDefault: boolean;
  /** «Самостоятельное обучение»: per-student lessons, AI grading, hidden from teachers */
  selfPaced?: boolean;
  startDate: string | null;
  endDate: string | null;
  studentCount: number;
  openLessons: number;
}
interface Member {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  status: string;
  /** null = not in a group of the course (sees no lessons) */
  groupId: string | null;
  groupName: string | null;
  noGroup: boolean;
  progress: { percentage: number; completed: number; open: number } | null;
}
interface Teacher { id: string; nameAz: string; nameRu: string; nameEn: string }
interface StudentLite { id: string; name: string; email: string }

const card = 'bg-white dark:bg-[#141927]/60 border border-gray-200 dark:border-gray-800/50 rounded-2xl';
const input = 'w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500/40';
const btnPrimary = 'inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-primary-500 to-secondary-600 hover:from-primary-600 hover:to-secondary-700 disabled:opacity-50';
const btnGhost = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50';

const toInputDate = (v: string | null) => (v ? v.slice(0, 10) : '');
/** Pseudo-selection: the enrolled students without a group (there is no default group). */
const NONE = 'none';

export default function CourseGroupsPage() {
  const params = useParams();
  const courseId = params.id as string;
  const { token, adminLocale, user } = useAuthStore();
  const t = getAdminT('groups', adminLocale);
  const tCommon = getAdminT('common', adminLocale);
  const tLessons = getAdminT('lessons', adminLocale);
  const canWrite = user?.type === 'admin' && (user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN');
  const opts = { token: token || undefined };

  const [course, setCourse] = useState<{ titleAz: string; titleRu: string; titleEn: string } | null>(null);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [ungrouped, setUngrouped] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [modal, setModal] = useState<{ open: boolean; group: Group | null }>({ open: false, group: null });
  const [form, setForm] = useState({ name: '', startDate: '', endDate: '', selfPaced: false });

  const [selected, setSelected] = useState<string>('');
  const [enrolled, setEnrolled] = useState<Member[]>([]);
  const [memberSearch, setMemberSearch] = useState('');
  const [addSearch, setAddSearch] = useState('');
  const [toAdd, setToAdd] = useState<Set<string>>(new Set());
  const [enrollSearch, setEnrollSearch] = useState('');
  const [enrollResults, setEnrollResults] = useState<StudentLite[]>([]);

  const groupLabel = (g: { name: string }) => g.name;
  const noGroupBadge = (
    <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">{t.noGroup}</span>
  );
  const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString(adminLocale === 'en' ? 'en-US' : adminLocale === 'ru' ? 'ru-RU' : 'az-AZ') : '—');

  const loadGroups = useCallback(async () => {
    try {
      const res = await api.get<any>(`/admin/groups/courses/${courseId}`, opts);
      if (res.success) {
        setCourse(res.data.course);
        setTeachers(res.data.teachers);
        const list: Group[] = (res.data.groups || []).filter((g: Group) => !g.isDefault);
        setGroups(list);
        setUngrouped(res.data.ungrouped?.studentCount ?? 0);
        setSelected((s) => (s && (s === NONE || list.some((g) => g.id === s)) ? s : list[0]?.id || NONE));
      }
    } catch (e) {
      setError((e as Error).message || t.error);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId, token]);

  const loadEnrolled = useCallback(async () => {
    try {
      const res = await api.get<any>(`/admin/groups/courses/${courseId}/enrollments`, opts);
      if (res.success) setEnrolled(res.data);
    } catch (e) {
      setError((e as Error).message || t.error);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId, token]);

  useEffect(() => { loadGroups(); loadEnrolled(); }, [loadGroups, loadEnrolled]);

  const refresh = async () => { await Promise.all([loadGroups(), loadEnrolled()]); };

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError((e as Error).message || t.error);
    } finally {
      setBusy(false);
    }
  };

  const openModal = (group: Group | null) => {
    setForm(group
      ? { name: group.name, startDate: toInputDate(group.startDate), endDate: toInputDate(group.endDate), selfPaced: !!group.selfPaced }
      : { name: '', startDate: '', endDate: '', selfPaced: false });
    setModal({ open: true, group });
  };

  const saveGroup = () => run(async () => {
    const body = { name: form.name, startDate: form.startDate || null, endDate: form.endDate || null, selfPaced: form.selfPaced };
    if (modal.group) await api.put(`/admin/groups/${modal.group.id}`, body, opts);
    else {
      const res = await api.post<any>(`/admin/groups/courses/${courseId}`, body, opts);
      if (res?.data?.id) setSelected(res.data.id);
    }
    setModal({ open: false, group: null });
  });

  const deleteGroup = (g: Group) => {
    if (!confirm(`${g.name}\n\n${t.confirmDelete}`)) return;
    run(async () => {
      await api.delete(`/admin/groups/${g.id}`, opts);
      if (selected === g.id) setSelected(groups.find((x) => x.id !== g.id)?.id || NONE);
    });
  };

  const sel = groups.find((g) => g.id === selected) || null;
  const noneSelected = selected === NONE;
  const q = (s: string) => s.trim().toLowerCase();
  const match = (m: Member, s: string) => !s || [m.name, m.email, m.phone || ''].some((v) => v.toLowerCase().includes(s));
  const members = useMemo(() => enrolled.filter((m) => (m.groupId ?? NONE) === selected && match(m, q(memberSearch))), [enrolled, selected, memberSearch]);
  const candidates = useMemo(() => enrolled.filter((m) => (m.groupId ?? NONE) !== selected && match(m, q(addSearch))), [enrolled, selected, addSearch]);
  const groupName = (id: string | null) => { const g = id ? groups.find((x) => x.id === id) : null; return g ? groupLabel(g) : noGroupBadge; };

  const addSelected = () => run(async () => {
    await api.post(`/admin/groups/${selected}/students`, { studentIds: [...toAdd] }, opts);
    setToAdd(new Set());
  });
  const removeMember = (m: Member) => run(() => api.delete(`/admin/groups/${selected}/students/${m.id}`, opts));
  const moveMember = (m: Member, toGroupId: string) => run(() => api.post(`/admin/groups/courses/${courseId}/move`, { studentIds: [m.id], toGroupId }, opts));

  // Search all students (to enroll someone who is not in the course yet)
  useEffect(() => {
    const s = enrollSearch.trim();
    if (s.length < 2) { setEnrollResults([]); return; }
    const h = setTimeout(async () => {
      try {
        const res = await api.get<any>(`/admin/students?search=${encodeURIComponent(s)}&limit=10`, opts);
        if (res.success) setEnrollResults(res.data.map((x: StudentLite) => ({ id: x.id, name: x.name, email: x.email })));
      } catch { /* ignore */ }
    }, 300);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enrollSearch, token]);
  const enrolledIds = useMemo(() => new Set(enrolled.map((m) => m.id)), [enrolled]);
  const enrollAndAdd = (s: StudentLite) => run(async () => {
    await api.post(`/admin/groups/courses/${courseId}/enroll`, { studentIds: [s.id], groupId: selected }, opts);
    setEnrollSearch('');
  });

  if (loading) {
    return <div className="flex justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-primary-500" /></div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <Link href="/admin/courses" className="inline-flex items-center gap-1.5 py-2.5 -my-2.5 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-600 dark:hover:text-primary-300 transition-colors mb-2">
            <ArrowLeft className="w-4 h-4" /> {tLessons.backToCourses}
          </Link>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            {course ? getLocalized(course, 'title', adminLocale) : '...'} — {t.title}
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1 max-w-3xl">{t.hint}</p>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
            {t.teachers}: {teachers.length ? teachers.map((x) => getLocalized(x, 'name', adminLocale)).join(', ') : t.noTeachers}
            {' · '}
            <Link href={`/admin/courses/${courseId}/lessons`} className="text-primary-500 hover:underline">{tLessons.title}</Link>
          </p>
        </div>
        {canWrite ? (
          <button onClick={() => openModal(null)} className={btnPrimary} disabled={busy}>
            <Plus className="w-4 h-4" /> {t.create}
          </button>
        ) : (
          <span className="text-xs text-gray-500 dark:text-gray-400">{t.readOnly}</span>
        )}
      </div>

      {error && <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-sm text-red-700 dark:text-red-400">{error}</div>}

      {groups.length === 0 && <div className={cn(card, 'p-4 text-sm text-amber-600')}>{t.noGroups}</div>}

      {/* Groups */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {groups.map((g) => (
          <div
            key={g.id}
            onClick={() => setSelected(g.id)}
            className={cn(card, 'p-4 cursor-pointer transition-all', selected === g.id ? 'ring-2 ring-primary-500/60' : 'hover:border-primary-500/30')}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-semibold text-gray-900 dark:text-white truncate">{groupLabel(g)}</h3>
                {g.selfPaced && (
                  <span title={t.selfPacedHint} className="inline-block mt-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                    {t.selfPacedBadge}
                  </span>
                )}
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 inline-flex items-center gap-1">
                  <CalendarDays className="w-3 h-3" /> {fmt(g.startDate)} — {fmt(g.endDate)}
                </p>
              </div>
              {canWrite && (
                <div className="flex gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                  <button title={t.editGroup} onClick={() => openModal(g)} className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-primary-600 dark:hover:text-primary-300 hover:bg-primary-500/10">
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button title={tCommon.delete} onClick={() => deleteGroup(g)} className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-500/10">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2 mt-3 text-xs">
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-primary-500/10 text-primary-500"><Users className="w-3 h-3" /> {g.studentCount} {t.students}</span>
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-500"><Unlock className="w-3 h-3" /> {g.openLessons} {t.openLessons}</span>
            </div>
          </div>
        ))}
        {/* Students without a group: not a group, they see no lessons until assigned */}
        {(ungrouped > 0 || groups.length === 0) && (
          <div
            onClick={() => setSelected(NONE)}
            data-testid="no-group-card"
            className={cn(card, 'p-4 cursor-pointer transition-all border-dashed', noneSelected ? 'ring-2 ring-amber-500/60' : 'hover:border-amber-500/40')}
          >
            <h3 className="font-semibold text-gray-900 dark:text-white truncate flex items-center gap-2">{t.noGroupTitle} {noGroupBadge}</h3>
            <p className="text-xs text-amber-600 mt-0.5">{t.noGroupHint}</p>
            <div className="flex flex-wrap gap-2 mt-3 text-xs">
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/10 text-amber-600"><Users className="w-3 h-3" /> {ungrouped} {t.students}</span>
            </div>
          </div>
        )}
      </div>

      {/* Students without a group: assign each one to a group */}
      {noneSelected && (
        <div className={cn(card, 'p-5 space-y-3')}>
          <h2 className="font-bold text-gray-900 dark:text-white">{t.noGroupTitle} <span className="text-gray-500 dark:text-gray-400 font-normal">({ungrouped})</span></h2>
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400" />
            <input className={cn(input, 'pl-9')} placeholder={t.searchMembers} value={memberSearch} onChange={(e) => setMemberSearch(e.target.value)} />
          </div>
          {members.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400 py-4 text-center">{t.noMembers}</p>
          ) : (
            <div className="divide-y divide-gray-100 dark:divide-gray-800 max-h-[480px] overflow-y-auto">
              {members.map((m) => (
                <div key={m.id} className="flex items-center gap-3 py-2.5">
                  <div className="flex-1 min-w-0">
                    <Link href={`/admin/students/${m.id}/edit`} className="text-sm font-medium text-gray-900 dark:text-white hover:text-primary-500 truncate block">{m.name}</Link>
                    <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{m.email}{m.status !== 'ACTIVE' && <> · {m.status}</>}</p>
                  </div>
                  {noGroupBadge}
                  {canWrite && groups.length > 0 && (
                    <select
                      className="text-xs px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 max-w-[170px]"
                      value=""
                      disabled={busy}
                      onChange={(e) => e.target.value && moveMember(m, e.target.value)}
                    >
                      <option value="">{t.assignTo}</option>
                      {groups.map((g) => <option key={g.id} value={g.id}>{groupLabel(g)}</option>)}
                    </select>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Members of the selected group */}
      {sel && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className={cn(card, 'p-5 space-y-3')}>
            <h2 className="font-bold text-gray-900 dark:text-white">{t.membersOf}: {groupLabel(sel)} <span className="text-gray-500 dark:text-gray-400 font-normal">({sel.studentCount})</span></h2>
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400" />
              <input className={cn(input, 'pl-9')} placeholder={t.searchMembers} value={memberSearch} onChange={(e) => setMemberSearch(e.target.value)} />
            </div>
            {members.length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-gray-400 py-4 text-center">{t.noMembers}</p>
            ) : (
              <div className="divide-y divide-gray-100 dark:divide-gray-800 max-h-[480px] overflow-y-auto">
                {members.map((m) => (
                  <div key={m.id} className="flex items-center gap-3 py-2.5">
                    <div className="flex-1 min-w-0">
                      <Link href={`/admin/students/${m.id}/edit`} className="text-sm font-medium text-gray-900 dark:text-white hover:text-primary-500 truncate block">{m.name}</Link>
                      <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                        {m.email}
                        {m.status !== 'ACTIVE' && <> · {m.status}</>}
                        {m.progress && <> · {t.progress}: {m.progress.percentage}% ({m.progress.completed}/{m.progress.open})</>}
                      </p>
                    </div>
                    {canWrite && (
                      <>
                        <select
                          className="text-xs px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 max-w-[150px]"
                          value=""
                          disabled={busy}
                          onChange={(e) => e.target.value && moveMember(m, e.target.value)}
                        >
                          <option value="">{t.moveTo}</option>
                          {groups.filter((g) => g.id !== selected).map((g) => <option key={g.id} value={g.id}>{groupLabel(g)}</option>)}
                        </select>
                        <button title={t.remove} disabled={busy} onClick={() => removeMember(m)} className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-500/10">
                          <UserMinus className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {canWrite && (
            <div className={cn(card, 'p-5 space-y-3')}>
              <h2 className="font-bold text-gray-900 dark:text-white">{t.addFromCourse}</h2>
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400" />
                <input className={cn(input, 'pl-9')} placeholder={t.searchMembers} value={addSearch} onChange={(e) => setAddSearch(e.target.value)} />
              </div>
              {candidates.length === 0 ? (
                <p className="text-sm text-gray-500 dark:text-gray-400 py-2 text-center">{t.nobodyToAdd}</p>
              ) : (
                <div className="divide-y divide-gray-100 dark:divide-gray-800 max-h-[300px] overflow-y-auto">
                  {candidates.map((m) => (
                    <label key={m.id} className="flex items-center gap-3 py-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={toAdd.has(m.id)}
                        onChange={(e) => setToAdd((prev) => { const n = new Set(prev); e.target.checked ? n.add(m.id) : n.delete(m.id); return n; })}
                      />
                      <span className="flex-1 min-w-0">
                        <span className="text-sm text-gray-900 dark:text-white block truncate">{m.name}</span>
                        <span className="text-xs text-gray-500 dark:text-gray-400 block truncate">{m.email} · {t.currentGroup}: {groupName(m.groupId)}</span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
              <button className={btnPrimary} disabled={busy || toAdd.size === 0} onClick={addSelected}>
                <UserPlus className="w-4 h-4" /> {t.addSelected} {toAdd.size > 0 && `(${toAdd.size})`}
              </button>

              <div className="pt-4 mt-2 border-t border-gray-100 dark:border-gray-800 space-y-2">
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t.enrollTitle}</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400">{t.enrollHint}</p>
                <input className={input} placeholder={t.searchMembers} value={enrollSearch} onChange={(e) => setEnrollSearch(e.target.value)} />
                {enrollResults.map((s) => (
                  <div key={s.id} className="flex items-center gap-3 py-1.5">
                    <span className="flex-1 min-w-0">
                      <span className="text-sm text-gray-900 dark:text-white block truncate">{s.name}</span>
                      <span className="text-xs text-gray-500 dark:text-gray-400 block truncate">{s.email}</span>
                    </span>
                    {enrolledIds.has(s.id) ? (
                      <span className="text-xs text-gray-500 dark:text-gray-400">{t.alreadyEnrolled}</span>
                    ) : (
                      <button className={btnGhost} disabled={busy} onClick={() => enrollAndAdd(s)}>
                        <UserPlus className="w-3.5 h-3.5" /> {t.enrollAndAdd}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create / edit modal */}
      {modal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={() => setModal({ open: false, group: null })}>
          <div className={cn(card, 'w-full max-w-md p-6 space-y-4 bg-white dark:bg-[#141927]')} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white">{modal.group ? t.editGroup : t.create}</h2>
              <button onClick={() => setModal({ open: false, group: null })} className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300"><X className="w-5 h-5" /></button>
            </div>
            <label className="block">
              <span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t.name}</span>
              <input className={input} maxLength={120} placeholder={t.namePlaceholder} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t.startDate}</span>
                <input type="date" className={input} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t.endDate}</span>
                <input type="date" className={input} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
              </label>
            </div>
            <label className="flex items-start gap-2 cursor-pointer">
              <input type="checkbox" className="mt-1" checked={form.selfPaced} onChange={(e) => setForm({ ...form, selfPaced: e.target.checked })} />
              <span>
                <span className="block text-sm font-medium text-gray-900 dark:text-white">{t.selfPaced}</span>
                <span className="block text-xs text-gray-500 dark:text-gray-400">{t.selfPacedHint}</span>
              </span>
            </label>
            {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}
            <div className="flex justify-end gap-2">
              <button className={btnGhost} onClick={() => setModal({ open: false, group: null })}>{tCommon.cancel}</button>
              <button className={btnPrimary} disabled={busy || !form.name.trim()} onClick={saveGroup}>
                {busy && <Loader2 className="w-4 h-4 animate-spin" />} {tCommon.save}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
