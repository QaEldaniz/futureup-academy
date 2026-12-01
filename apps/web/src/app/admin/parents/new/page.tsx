'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';
import { ArrowLeft, Save, Plus, X } from 'lucide-react';
import { AccountCheckbox } from '@/components/admin/AccountCheckbox';

const RELATIONS = ['PARENT', 'MOTHER', 'FATHER', 'GUARDIAN'] as const;

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export default function NewParentPage() {
  const router = useRouter();
  const { token, adminLocale } = useAuthStore();
  const t = getAdminT('parents', adminLocale);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [students, setStudents] = useState<any[]>([]);
  const [form, setForm] = useState({
    nameAz: '', nameRu: '', nameEn: '',
    email: '', password: '', phone: '',
    childrenIds: [] as { studentId: string; relation: string }[],
    mustChangePassword: true,
  });

  useEffect(() => {
    if (!token) return;
    authFetch(`${API_URL}/api/admin/students?limit=200`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => { if (d.success) setStudents(d.data || []); });
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const res = await authFetch(`${API_URL}/api/admin/parents`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const d = await res.json();
      if (!res.ok) { setError(d.message || t.errGeneric); setSaving(false); return; }
      router.push('/admin/parents');
    } catch (e) { setError(t.errNetwork); }
    setSaving(false);
  };

  const addChild = () => {
    setForm({ ...form, childrenIds: [...form.childrenIds, { studentId: '', relation: 'PARENT' }] });
  };

  const removeChild = (index: number) => {
    setForm({ ...form, childrenIds: form.childrenIds.filter((_, i) => i !== index) });
  };

  return (
    <div className="max-w-2xl space-y-6">
      <button onClick={() => router.push('/admin/parents')} className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 hover:text-white transition-colors">
        <ArrowLeft className="w-4 h-4" /> {t.back}
      </button>
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t.newTitle}</h1>

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="bg-white dark:bg-surface-dark rounded-xl p-6 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t.personalInfo}</h2>
          {['Az', 'Ru', 'En'].map((lang) => (
            <div key={lang}>
              <label className="block text-sm text-gray-500 dark:text-gray-400 mb-1">{t.name} ({lang}){lang === 'Az' ? ' *' : ''}</label>
              <input
                value={(form as any)[`name${lang}`]}
                onChange={(e) => setForm({ ...form, [`name${lang}`]: e.target.value })}
                required={lang === 'Az'}
                className="w-full px-4 py-2.5 rounded-lg bg-white dark:bg-bg-dark border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm outline-none focus:ring-2 focus:ring-primary-500"
              />
            </div>
          ))}
          <div>
            <label className="block text-sm text-gray-500 dark:text-gray-400 mb-1">{t.email} *</label>
            <input
              type="email" required value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full px-4 py-2.5 rounded-lg bg-white dark:bg-bg-dark border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <div>
            <label className="block text-sm text-gray-500 dark:text-gray-400 mb-1">{t.password} *</label>
            <input
              type="password" required value={form.password} minLength={6}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="w-full px-4 py-2.5 rounded-lg bg-white dark:bg-bg-dark border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm outline-none focus:ring-2 focus:ring-primary-500"
            />
            <div className="mt-3">
              <AccountCheckbox
                kind="mustChangePassword"
                checked={form.mustChangePassword}
                onChange={(v) => setForm({ ...form, mustChangePassword: v })}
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
        </div>

        {/* Children linking */}
        <div className="bg-white dark:bg-surface-dark rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t.linkChildren}</h2>
            <button type="button" onClick={addChild} className="flex items-center gap-1 text-sm text-primary-600 dark:text-primary-300 hover:text-primary-600 dark:hover:text-primary-300">
              <Plus className="w-4 h-4" /> {t.addChild}
            </button>
          </div>
          {form.childrenIds.map((child, i) => (
            <div key={i} className="flex gap-2">
              <select
                value={child.studentId}
                onChange={(e) => {
                  const updated = [...form.childrenIds];
                  updated[i] = { ...updated[i], studentId: e.target.value };
                  setForm({ ...form, childrenIds: updated });
                }}
                className="flex-1 px-4 py-2.5 rounded-lg bg-white dark:bg-bg-dark border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm outline-none focus:ring-2 focus:ring-primary-500"
              >
                <option value="">{t.selectStudent}</option>
                {students.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.email})</option>)}
              </select>
              <select
                value={child.relation}
                onChange={(e) => {
                  const updated = [...form.childrenIds];
                  updated[i] = { ...updated[i], relation: e.target.value };
                  setForm({ ...form, childrenIds: updated });
                }}
                className="w-32 px-3 py-2.5 rounded-lg bg-white dark:bg-bg-dark border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white text-sm outline-none"
              >
                {RELATIONS.map((r) => <option key={r} value={r}>{t[`rel${r}`]}</option>)}
              </select>
              <button type="button" onClick={() => removeChild(i)} className="p-2 text-red-700 dark:text-red-400 hover:text-red-800 dark:hover:text-red-300" title={t.removeChild} aria-label={t.removeChild}>
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>

        {error && <div className="bg-red-900/20 text-red-700 dark:text-red-400 px-4 py-3 rounded-lg text-sm">{error}</div>}

        <button type="submit" disabled={saving} className="flex items-center gap-2 px-6 py-3 rounded-lg bg-primary-500 text-white font-medium hover:bg-primary-600 disabled:opacity-50 transition-colors">
          <Save className="w-4 h-4" /> {saving ? t.saving : t.create}
        </button>
      </form>
    </div>
  );
}
