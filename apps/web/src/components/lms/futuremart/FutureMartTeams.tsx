'use client';

import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Plus, Trash2, Users } from 'lucide-react';
import { fmFetch, openStand } from '@/lib/futuremart';

interface TeamMember {
  id: string;
  name: string | null;
}
interface Team {
  id: string;
  name: string;
  release: string;
  memberIds: string[];
  members: TeamMember[];
}
interface TeamsData {
  group: { id: string; name: string };
  releases: string[];
  students: Array<{ id: string; name: string }>;
  teams: Team[];
}

const T = {
  az: {
    title: 'Komanda qum qutuları', hint: 'Komandanın ümumi qum qutusu: üzvlər tələbə blokunda «Komanda: …» seçir. Buraxılış qrupdan asılı deyil (məs., bir komanda 1.0, digəri 1.1 — reqressiya üçün).',
    name: 'Komandanın adı', release: 'Buraxılış', members: 'Üzvlər', create: 'Komanda yarat', open: 'Aç', del: 'Sil', delConfirm: '«{name}» komandası və onun qum qutusunun bütün məlumatları silinsin?',
    empty: 'Hələ komanda yoxdur', noStudents: 'Qrupda tələbə yoxdur', err: 'Xəta', save: 'Yadda saxla', edit: 'Üzvlər', cancel: 'Ləğv et',
    errors: { TEAM_EXISTS: 'Bu adda komanda artıq var', NOT_IN_GROUP: 'Üzvlər bu qrupun tələbələri olmalıdır', TOO_MANY_TEAMS: 'Komandaların limiti dolub' } as Record<string, string>,
  },
  ru: {
    title: 'Командные песочницы', hint: 'Общая песочница команды: участники выбирают в блоке студента «Команда: …». Релиз не зависит от релиза группы (например, одна команда на 1.0, другая на 1.1 — для регресса).',
    name: 'Название команды', release: 'Релиз', members: 'Участники', create: 'Создать команду', open: 'Открыть', del: 'Удалить', delConfirm: 'Удалить команду «{name}» и все данные её песочницы?',
    empty: 'Команд пока нет', noStudents: 'В группе нет студентов', err: 'Ошибка', save: 'Сохранить', edit: 'Участники', cancel: 'Отмена',
    errors: { TEAM_EXISTS: 'Команда с таким названием уже есть', NOT_IN_GROUP: 'Участники должны быть студентами этой группы', TOO_MANY_TEAMS: 'Достигнут лимит команд группы' } as Record<string, string>,
  },
  en: {
    title: 'Team sandboxes', hint: 'A shared sandbox of a team: members pick "Team: …" in the student block. The release is independent from the group (e.g. one team on 1.0, another on 1.1 for regression).',
    name: 'Team name', release: 'Release', members: 'Members', create: 'Create team', open: 'Open', del: 'Delete', delConfirm: 'Delete the team "{name}" and all data of its sandbox?',
    empty: 'No teams yet', noStudents: 'The group has no students', err: 'Error', save: 'Save', edit: 'Members', cancel: 'Cancel',
    errors: { TEAM_EXISTS: 'A team with this name already exists', NOT_IN_GROUP: 'Members must be students of this group', TOO_MANY_TEAMS: 'The group has reached its team limit' } as Record<string, string>,
  },
};

const input = 'px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white';

/** Teacher: team sandboxes of a group (name, own release, members = students of the group). */
export default function FutureMartTeams({ courseId, groupId, locale, readOnly }: { courseId: string; groupId: string; locale: string; readOnly?: boolean }) {
  const tx = T[locale as keyof typeof T] || T.ru;
  const [data, setData] = useState<TeamsData | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<{ name: string; release: string; memberIds: string[] }>({ name: '', release: '1.1', memberIds: [] });
  const [editing, setEditing] = useState<{ id: string; memberIds: string[] } | null>(null);

  const load = useCallback(async () => {
    const r = await fmFetch<TeamsData>(`/groups/${groupId}/teams`);
    if (r.ok && r.data) setData(r.data);
    else setMsg(r.body?.message || tx.err);
  }, [groupId, tx.err]);
  useEffect(() => { load(); }, [load]);

  const fail = (body: any) => setMsg(tx.errors[body?.code] || body?.message || tx.err);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setBusy(true);
    setMsg(null);
    const r = await fmFetch(`/groups/${groupId}/teams`, { method: 'POST', body: JSON.stringify({ ...form, name: form.name.trim() }) });
    setBusy(false);
    if (!r.ok) return fail(r.body);
    setForm({ name: '', release: form.release, memberIds: [] });
    load();
  };

  const patch = async (teamId: string, body: Record<string, unknown>) => {
    setMsg(null);
    const r = await fmFetch(`/groups/${groupId}/teams/${teamId}`, { method: 'PATCH', body: JSON.stringify(body) });
    if (!r.ok) fail(r.body);
    load();
    return r.ok;
  };

  const remove = async (t: Team) => {
    if (!window.confirm(tx.delConfirm.replace('{name}', t.name))) return;
    setMsg(null);
    const r = await fmFetch(`/groups/${groupId}/teams/${t.id}`, { method: 'DELETE' });
    if (!r.ok) fail(r.body);
    load();
  };

  const open = async (t: Team) => {
    setMsg(null);
    const err = await openStand(courseId, locale, { groupId, teamId: t.id });
    if (err) setMsg(tx.err);
  };

  const toggle = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

  if (!data) return msg ? <p className="text-xs text-red-600">{msg}</p> : null;

  return (
    <div className="rounded-xl border border-gray-200 dark:border-gray-800 p-3 space-y-3" data-testid="futuremart-teams">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-800 dark:text-gray-100">
        <Users className="w-4 h-4 text-orange-700 dark:text-orange-500" /> {tx.title} «{data.group.name}»
      </h3>
      <p className="text-xs text-gray-500 dark:text-gray-400">{tx.hint}</p>
      {msg && <p className="text-sm text-red-600" role="status">{msg}</p>}

      {data.teams.length === 0 && <p className="text-xs text-gray-500 dark:text-gray-400">{tx.empty}</p>}
      {data.teams.map((t) => (
        <div key={t.id} className="rounded-lg border border-gray-100 dark:border-gray-800 p-2.5 space-y-2" data-testid="futuremart-team">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-gray-900 dark:text-white [overflow-wrap:anywhere]">{t.name}</span>
            <select value={t.release} disabled={readOnly} onChange={(e) => patch(t.id, { release: e.target.value })} aria-label={tx.release} className={input}>
              {data.releases.map((r) => <option key={r} value={r}>v{r}</option>)}
            </select>
            <span className="ml-auto flex gap-1.5">
              <button type="button" onClick={() => open(t)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs text-gray-700 dark:text-gray-200 hover:border-orange-300">
                <ExternalLink className="w-3.5 h-3.5" /> {tx.open}
              </button>
              {!readOnly && (
                <>
                  <button type="button" onClick={() => setEditing(editing?.id === t.id ? null : { id: t.id, memberIds: t.memberIds })}
                    className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs text-gray-700 dark:text-gray-200 hover:border-orange-300">
                    {tx.edit}
                  </button>
                  <button type="button" onClick={() => remove(t)} aria-label={tx.del}
                    className="inline-flex items-center px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs text-red-600 hover:border-red-300">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </span>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {tx.members}: {t.members.length ? t.members.map((m) => m.name || m.id).join(', ') : '—'}
          </p>
          {editing?.id === t.id && (
            <div className="space-y-2">
              <MemberPicker students={data.students} value={editing.memberIds} onToggle={(id) => setEditing({ id: t.id, memberIds: toggle(editing.memberIds, id) })} empty={tx.noStudents} />
              <div className="flex gap-2">
                <button type="button" onClick={async () => { if (await patch(t.id, { memberIds: editing.memberIds })) setEditing(null); }}
                  className="px-3 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold">{tx.save}</button>
                <button type="button" onClick={() => setEditing(null)} className="px-3 py-1.5 rounded-lg text-xs text-gray-500 dark:text-gray-400">{tx.cancel}</button>
              </div>
            </div>
          )}
        </div>
      ))}

      {!readOnly && (
        <form onSubmit={create} className="space-y-2 border-t border-gray-100 dark:border-gray-800 pt-3" data-testid="futuremart-team-form">
          <div className="flex flex-wrap gap-2">
            <input className={`${input} flex-1 min-w-[10rem]`} maxLength={60} placeholder={tx.name} aria-label={tx.name} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <select className={input} value={form.release} aria-label={tx.release} onChange={(e) => setForm({ ...form, release: e.target.value })}>
              {data.releases.map((r) => <option key={r} value={r}>v{r}</option>)}
            </select>
          </div>
          <MemberPicker students={data.students} value={form.memberIds} onToggle={(id) => setForm({ ...form, memberIds: toggle(form.memberIds, id) })} empty={tx.noStudents} />
          <button type="submit" disabled={busy || !form.name.trim()} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary-500 hover:bg-primary-600 text-white text-xs font-semibold disabled:opacity-50">
            <Plus className="w-3.5 h-3.5" /> {tx.create}
          </button>
        </form>
      )}
    </div>
  );
}

function MemberPicker({ students, value, onToggle, empty }: { students: Array<{ id: string; name: string }>; value: string[]; onToggle: (id: string) => void; empty: string }) {
  if (!students.length) return <p className="text-xs text-gray-500 dark:text-gray-400">{empty}</p>;
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
      {students.map((s) => (
        <label key={s.id} className="inline-flex items-center gap-1.5 text-xs text-gray-700 dark:text-gray-200">
          <input type="checkbox" checked={value.includes(s.id)} onChange={() => onToggle(s.id)} className="rounded border-gray-300" />
          {s.name}
        </label>
      ))}
    </div>
  );
}
