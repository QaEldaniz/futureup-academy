'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';
import { ArrowLeft, Save, Plus, X, Link2, Unlink } from 'lucide-react';
import { AccountCheckbox, useAdminCommonT } from '@/components/admin/AccountCheckbox';

const RELATIONS = ['PARENT', 'MOTHER', 'FATHER', 'GUARDIAN'] as const;

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export default function EditParentPage() {
  const router = useRouter();
  const params = useParams();
  const parentId = params.id as string;
  const { token, adminLocale } = useAuthStore();
  const t = getAdminT('parents', adminLocale);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [parent, setParent] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [students, setStudents] = useState<any[]>([]);
  const [linkStudentId, setLinkStudentId] = useState('');
  const [linkRelation, setLinkRelation] = useState('PARENT');
  const [form, setForm] = useState({
    nameAz: '', nameRu: '', nameEn: '',
    email: '', password: '', phone: '', isActive: true,
  });
  const [mustChangePassword, setMustChangePassword] = useState(true);
  const adminCommonT = useAdminCommonT();

  useEffect(() => {
    if (!token || !parentId) return;
    Promise.all([
      authFetch(`${API_URL}/api/admin/parents/${parentId}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()),
      authFetch(`${API_URL}/api/admin/students?limit=200`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()),
    ]).then(([pd, sd]) => {
      if (pd.success) {
        setParent(pd.data);
        setForm({
          nameAz: pd.data.nameAz || '',
          nameRu: pd.data.nameRu || '',
          nameEn: pd.data.nameEn || '',
          email: pd.data.email || '',
          password: '',
          phone: pd.data.phone || '',
          isActive: pd.data.isActive,
        });
      }
      if (sd.success) setStudents(sd.data || []);
    }).finally(() => setLoading(false));
  }, [token, parentId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const body: any = { ...form };
      if (!body.password) delete body.password;
      else body.mustChangePassword = mustChangePassword;
      const res = await authFetch(`${API_URL}/api/admin/parents/${parentId}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await res.json();
      if (!res.ok) { setError(d.message || t.errGeneric); setSaving(false); return; }
      router.push('/admin/parents');
    } catch (e) { setError(t.errNetwork); }
    setSaving(false);
  };

  const linkChild = async () => {
    if (!linkStudentId) return;
    try {
      const res = await authFetch(`${API_URL}/api/admin/parents/${parentId}/link-child`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: linkStudentId, relation: linkRelation }),
      });
      const d = await res.json();
      if (d.success) {
        setLinkStudentId('');
        // Refresh parent data
        const pd = await authFetch(`${API_URL}/api/admin/parents/${parentId}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
        if (pd.success) setParent(pd.data);
      } else {
        setError(d.message);
      }
    } catch (e) { setError(t.errNetwork); }
  };

  const unlinkChild = async (studentId: string) => {
    if (!confirm(t.unlinkConfirm)) return;
    try {
      await authFetch(`${API_URL}/api/admin/parents/${parentId}/unlink-child/${studentId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const pd = await authFetch(`${API_URL}/api/admin/parents/${parentId}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
      if (pd.success) setParent(pd.data);
    } catch (e) { console.error(e); }
  };

  if (loading) return <div className="space-y-4"><div className="h-8 bg-white dark:bg-surface-dark rounded w-1/3 animate-pulse" /><div className="h-64 bg-white dark:bg-surface-dark rounded-xl animate-pulse" /></div>;

  return (
    <div className="max-w-2xl space-y-6">
      <button onClick={() => router.push('/admin/parents')} className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 hover:text-white transition-colors">
        <ArrowLeft className="w-4 h-4" /> {t.back}
      </button>
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t.editTitle}</h1>

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="bg-white dark:bg-surface-dark rounded-xl p-6 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t.personalInfo}</h2>
          {['Az', 'Ru', 'En'].map((lang) => (
            <div key={lang}>
              <label className="block text-sm text-gray-500 dark:text-gray-400 mb-1">{t.name} ({lang})</label>
              <input
                value={(form as any)[`name${lang}`]}
                onChange={(e) => setForm({ ...form, [`name${lang}`]: e.target.value })}
                className="w-full px-4 py-2.5 rounded-lg bg-white dark:bg-bg-dark border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm outline-none focus:ring-2 focus:ring-primary-500"
              />
            </div>
          ))}
          <div>
            <label className="block text-sm text-gray-500 dark:text-gray-400 mb-1">{t.email}</label>
            <input
              type="email" value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full px-4 py-2.5 rounded-lg bg-white dark:bg-bg-dark border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <div>
            <label className="block text-sm text-gray-500 dark:text-gray-400 mb-1">{t.newPassword}</label>
            <input
              type="password" value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="w-full px-4 py-2.5 rounded-lg bg-white dark:bg-bg-dark border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm outline-none focus:ring-2 focus:ring-primary-500"
            />
            <div className="mt-3">
              <AccountCheckbox
                kind="mustChangePassword"
                checked={mustChangePassword}
                onChange={setMustChangePassword}
                disabled={!form.password}
                note={parent?.mustChangePassword ? adminCommonT.mustChangePasswordPending : undefined}
              />
            </div>
          </div>
          <div>
            <label className="block text-sm text-gray-500 dark:text-gray-400 mb-1">{t.phone}</label>
            <input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full px-4 py-2.5 rounded-lg bg-white dark:bg-bg-dark border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox" checked={form.isActive}
              onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              className="rounded border-gray-300 dark:border-gray-600"
            />
            <span className="text-sm text-gray-700 dark:text-gray-300">{t.active}</span>
          </label>
        </div>

        {error && <div className="bg-red-900/20 text-red-700 dark:text-red-400 px-4 py-3 rounded-lg text-sm">{error}</div>}

        <button type="submit" disabled={saving} className="flex items-center gap-2 px-6 py-3 rounded-lg bg-primary-500 text-white font-medium hover:bg-primary-600 disabled:opacity-50 transition-colors">
          <Save className="w-4 h-4" /> {saving ? t.saving : t.update}
        </button>
      </form>

      {/* Linked children */}
      <div className="bg-white dark:bg-surface-dark rounded-xl p-6 space-y-4">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t.linkedChildren}</h2>
        {parent?.children?.length > 0 ? (
          <div className="space-y-2">
            {parent.children.map((link: any) => (
              <div key={link.id} className="flex items-center gap-3 bg-white dark:bg-bg-dark rounded-lg p-3">
                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-primary-400 to-primary-600 flex items-center justify-center text-white text-xs font-bold">
                  {link.student?.name?.charAt(0) || 'S'}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-gray-900 dark:text-white font-medium truncate">{link.student?.name}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">{link.student?.email} &bull; {(t as Record<string, string>)[`rel${link.relation}`] || link.relation}</p>
                </div>
                <button onClick={() => unlinkChild(link.student.id)} className="p-1.5 rounded text-red-700 dark:text-red-400 hover:bg-red-900/20 transition-colors" title={t.unlink} aria-label={t.unlink}>
                  <Unlink className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-gray-500 dark:text-gray-400">{t.noChildren}</p>
        )}

        {/* Link new child */}
        <div className="flex flex-wrap sm:flex-nowrap gap-2 pt-2 border-t border-gray-300 dark:border-gray-700">
          <select
            value={linkStudentId}
            onChange={(e) => setLinkStudentId(e.target.value)}
            className="w-full sm:w-auto sm:flex-1 min-w-0 px-3 py-2 rounded-lg bg-white dark:bg-bg-dark border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm outline-none"
          >
            <option value="">{t.selectStudentToLink}</option>
            {students
              .filter((s) => !parent?.children?.some((c: any) => c.student?.id === s.id))
              .map((s) => <option key={s.id} value={s.id}>{s.name} ({s.email})</option>)}
          </select>
          <select
            value={linkRelation}
            onChange={(e) => setLinkRelation(e.target.value)}
            className="flex-1 sm:flex-none sm:w-28 min-w-0 px-2 py-2 rounded-lg bg-white dark:bg-bg-dark border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm"
          >
            {RELATIONS.map((r) => <option key={r} value={r}>{t[`rel${r}`]}</option>)}
          </select>
          <button
            type="button"
            onClick={linkChild}
            disabled={!linkStudentId}
            className="flex items-center gap-1 px-4 py-2 rounded-lg bg-green-700 text-white text-sm font-medium hover:bg-green-800 disabled:opacity-50 transition-colors"
          >
            <Link2 className="w-4 h-4" /> {t.link}
          </button>
        </div>
      </div>
    </div>
  );
}
