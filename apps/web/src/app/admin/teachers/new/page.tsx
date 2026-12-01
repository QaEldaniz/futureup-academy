'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { cn } from '@/lib/utils';
import { getAdminT } from '@/lib/admin-translations';
import {
  Users,
  ArrowLeft,
  Save,
  Globe,
  User,
  Mail,
  Lock,
  Linkedin,
  Github,
  Image,
  Briefcase,
  FileText,
  ToggleLeft,
  ToggleRight,
  Loader2,
} from 'lucide-react';
import { AccountCheckbox } from '@/components/admin/AccountCheckbox';

type LangTab = 'az' | 'ru' | 'en';

const langTabs: { key: LangTab; label: string; flag: string }[] = [
  { key: 'az', label: 'Azerbaijani', flag: 'AZ' },
  { key: 'ru', label: 'Russian', flag: 'RU' },
  { key: 'en', label: 'English', flag: 'EN' },
];

interface FormData {
  nameAz: string;
  nameRu: string;
  nameEn: string;
  bioAz: string;
  bioRu: string;
  bioEn: string;
  photo: string;
  specialization: string;
  email: string;
  password: string;
  linkedin: string;
  github: string;
  isActive: boolean;
  isPublic: boolean;
  mustChangePassword: boolean;
}

const initialFormData: FormData = {
  nameAz: '',
  nameRu: '',
  nameEn: '',
  bioAz: '',
  bioRu: '',
  bioEn: '',
  photo: '',
  specialization: '',
  email: '',
  password: '',
  linkedin: '',
  github: '',
  isActive: true,
  isPublic: true,
  mustChangePassword: true,
};

export default function AdminNewTeacherPage() {
  const router = useRouter();
  const { token, adminLocale } = useAuthStore();
  const t = getAdminT('teacherForm', adminLocale);
  const langName = (k: LangTab) => t[k === 'az' ? 'langAz' : k === 'ru' ? 'langRu' : 'langEn'];
  const [form, setForm] = useState<FormData>(initialFormData);
  const [activeLang, setActiveLang] = useState<LangTab>('az');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateField = (field: keyof FormData, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (error) setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!form.nameAz.trim()) {
      setError(t.errNameRequired);
      setActiveLang('az');
      return;
    }

    if (!form.email.trim()) {
      setError(t.errEmailRequired);
      return;
    }

    if (!form.password.trim()) {
      setError(t.errPasswordRequired);
      return;
    }

    try {
      setSaving(true);
      await api.post('/admin/teachers', form, {
        token: token || undefined,
      });
      router.push('/admin/teachers');
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errCreate);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link
          href="/admin/teachers"
          className="p-2 rounded-xl bg-white dark:bg-[#141927]/60 border border-gray-200 dark:border-gray-800/50 text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-200 dark:border-gray-700/50 transition-all"
        >
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-3">
            <div className="p-2 rounded-xl bg-secondary-500/10">
              <Users className="w-5 h-5 text-secondary-600 dark:text-secondary-400" />
            </div>
            {t.createTitle}
          </h1>
          <p className="text-gray-500 dark:text-gray-400 mt-0.5 text-sm">
            {t.createSubtitle}
          </p>
        </div>
      </div>

      {/* Error Alert */}
      {error && (
        <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 text-sm text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Language Tabs + Localized Fields */}
        <div className="bg-white dark:bg-[#141927]/60 backdrop-blur-sm border border-gray-200 dark:border-gray-800/50 rounded-2xl overflow-hidden">
          <div className="px-6 pt-5 pb-0">
            <h2 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2 mb-4">
              <Globe className="w-4 h-4 text-gray-500 dark:text-gray-400" />
              {t.localizedInfo}
            </h2>

            {/* Tabs */}
            <div className="flex gap-1 bg-gray-50/60 dark:bg-[#0b0f1a]/60 p-1 rounded-xl w-fit">
              {langTabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveLang(tab.key)}
                  className={cn(
                    'px-4 py-2 rounded-lg text-xs font-medium transition-all duration-200',
                    activeLang === tab.key
                      ? 'bg-gradient-to-r from-primary-500/20 to-secondary-600/20 text-gray-900 dark:text-white shadow-sm border border-gray-200 dark:border-gray-700/30'
                      : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
                  )}
                >
                  <span className="mr-1.5 text-[10px] font-bold opacity-60">
                    {tab.flag}
                  </span>
                  {langName(tab.key)}
                </button>
              ))}
            </div>
          </div>

          <div className="p-6 space-y-4">
            {/* Name field for active language */}
            <div>
              <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                {t.fullName} ({activeLang.toUpperCase()}) {activeLang === 'az' && <span className="text-red-700 dark:text-red-400">*</span>}
              </label>
              <div className="relative">
                <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 dark:text-gray-400" />
                <input
                  type="text"
                  value={form[`name${activeLang.charAt(0).toUpperCase() + activeLang.slice(1)}` as keyof FormData] as string}
                  onChange={(e) =>
                    updateField(
                      `name${activeLang.charAt(0).toUpperCase() + activeLang.slice(1)}` as keyof FormData,
                      e.target.value
                    )
                  }
                  placeholder={t.fullNamePh.replace('{lang}', langName(activeLang))}
                  className="w-full pl-11 pr-4 py-2.5 bg-gray-50/60 dark:bg-[#0b0f1a]/60 border border-gray-200 dark:border-gray-800/50 rounded-xl text-sm text-gray-900 dark:text-white placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500/50 transition-all"
                />
              </div>
            </div>

            {/* Bio field for active language */}
            <div>
              <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                {t.bio} ({activeLang.toUpperCase()})
              </label>
              <div className="relative">
                <FileText className="absolute left-3.5 top-3 w-4 h-4 text-gray-500 dark:text-gray-400" />
                <textarea
                  value={form[`bio${activeLang.charAt(0).toUpperCase() + activeLang.slice(1)}` as keyof FormData] as string}
                  onChange={(e) =>
                    updateField(
                      `bio${activeLang.charAt(0).toUpperCase() + activeLang.slice(1)}` as keyof FormData,
                      e.target.value
                    )
                  }
                  placeholder={t.bioPh.replace('{lang}', langName(activeLang))}
                  rows={4}
                  className="w-full pl-11 pr-4 py-2.5 bg-gray-50/60 dark:bg-[#0b0f1a]/60 border border-gray-200 dark:border-gray-800/50 rounded-xl text-sm text-gray-900 dark:text-white placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500/50 transition-all resize-none"
                />
              </div>
            </div>

            {/* Language fill indicators */}
            <div className="flex items-center gap-4 pt-1">
              {langTabs.map((tab) => {
                const nameKey = `name${tab.key.charAt(0).toUpperCase() + tab.key.slice(1)}` as keyof FormData;
                const filled = !!(form[nameKey] as string).trim();
                return (
                  <div key={tab.key} className="flex items-center gap-1.5 text-xs">
                    <span
                      className={cn(
                        'w-1.5 h-1.5 rounded-full',
                        filled ? 'bg-emerald-400' : 'bg-gray-600'
                      )}
                    />
                    <span className={filled ? 'text-gray-700 dark:text-gray-300' : 'text-gray-600 dark:text-gray-400'}>
                      {tab.flag}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* General Information */}
        <div className="bg-white dark:bg-[#141927]/60 backdrop-blur-sm border border-gray-200 dark:border-gray-800/50 rounded-2xl p-6 space-y-4">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2 mb-2">
            <Briefcase className="w-4 h-4 text-gray-500 dark:text-gray-400" />
            {t.generalInfo}
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Specialization */}
            <div>
              <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                {t.specialization}
              </label>
              <input
                type="text"
                value={form.specialization}
                onChange={(e) => updateField('specialization', e.target.value)}
                placeholder={t.specializationPh}
                className="w-full px-4 py-2.5 bg-gray-50/60 dark:bg-[#0b0f1a]/60 border border-gray-200 dark:border-gray-800/50 rounded-xl text-sm text-gray-900 dark:text-white placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500/50 transition-all"
              />
            </div>

            {/* Photo URL */}
            <div>
              <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                {t.photoUrl}
              </label>
              <div className="relative">
                <Image className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 dark:text-gray-400" />
                <input
                  type="url"
                  value={form.photo}
                  onChange={(e) => updateField('photo', e.target.value)}
                  placeholder="https://example.com/photo.jpg"
                  className="w-full pl-11 pr-4 py-2.5 bg-gray-50/60 dark:bg-[#0b0f1a]/60 border border-gray-200 dark:border-gray-800/50 rounded-xl text-sm text-gray-900 dark:text-white placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500/50 transition-all"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* LinkedIn */}
            <div>
              <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                LinkedIn URL
              </label>
              <div className="relative">
                <Linkedin className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 dark:text-gray-400" />
                <input
                  type="url"
                  value={form.linkedin}
                  onChange={(e) => updateField('linkedin', e.target.value)}
                  placeholder="https://linkedin.com/in/username"
                  className="w-full pl-11 pr-4 py-2.5 bg-gray-50/60 dark:bg-[#0b0f1a]/60 border border-gray-200 dark:border-gray-800/50 rounded-xl text-sm text-gray-900 dark:text-white placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500/50 transition-all"
                />
              </div>
            </div>

            {/* GitHub */}
            <div>
              <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                GitHub URL
              </label>
              <div className="relative">
                <Github className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 dark:text-gray-400" />
                <input
                  type="url"
                  value={form.github}
                  onChange={(e) => updateField('github', e.target.value)}
                  placeholder="https://github.com/username"
                  className="w-full pl-11 pr-4 py-2.5 bg-gray-50/60 dark:bg-[#0b0f1a]/60 border border-gray-200 dark:border-gray-800/50 rounded-xl text-sm text-gray-900 dark:text-white placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500/50 transition-all"
                />
              </div>
            </div>
          </div>

          {/* Active Toggle */}
          <div className="flex items-center justify-between pt-2">
            <div>
              <p className="text-sm font-medium text-gray-900 dark:text-white">{t.activeStatus}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                {t.activeHint}
              </p>
            </div>
            <button
              type="button"
              onClick={() => updateField('isActive', !form.isActive)}
              className="relative"
            >
              {form.isActive ? (
                <ToggleRight className="w-10 h-10 text-emerald-700 dark:text-emerald-400" />
              ) : (
                <ToggleLeft className="w-10 h-10 text-gray-600 dark:text-gray-400" />
              )}
            </button>
          </div>
          <div className="pt-2">
            <AccountCheckbox
              kind="showOnSite"
              checked={form.isPublic}
              onChange={(v) => updateField('isPublic', v)}
            />
          </div>
        </div>

        {/* Portal Credentials */}
        <div className="bg-white dark:bg-[#141927]/60 backdrop-blur-sm border border-gray-200 dark:border-gray-800/50 rounded-2xl p-6 space-y-4">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-2 mb-2">
            <Lock className="w-4 h-4 text-gray-500 dark:text-gray-400" />
            {t.portalCreds}
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400 -mt-2">
            {t.portalCredsHintNew}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Email */}
            <div>
              <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                {t.email} <span className="text-red-700 dark:text-red-400">*</span>
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 dark:text-gray-400" />
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => updateField('email', e.target.value)}
                  placeholder="teacher@futureup.az"
                  className="w-full pl-11 pr-4 py-2.5 bg-gray-50/60 dark:bg-[#0b0f1a]/60 border border-gray-200 dark:border-gray-800/50 rounded-xl text-sm text-gray-900 dark:text-white placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500/50 transition-all"
                />
              </div>
            </div>

            {/* Password */}
            <div>
              <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                {t.password} <span className="text-red-700 dark:text-red-400">*</span>
              </label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 dark:text-gray-400" />
                <input
                  type="password"
                  value={form.password}
                  onChange={(e) => updateField('password', e.target.value)}
                  placeholder={t.passwordPh}
                  className="w-full pl-11 pr-4 py-2.5 bg-gray-50/60 dark:bg-[#0b0f1a]/60 border border-gray-200 dark:border-gray-800/50 rounded-xl text-sm text-gray-900 dark:text-white placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500/50 transition-all"
                />
              </div>
            </div>
          </div>
          <AccountCheckbox
            kind="mustChangePassword"
            checked={form.mustChangePassword}
            onChange={(v) => updateField('mustChangePassword', v)}
            disabled={false}
            />
        </div>

        {/* Form Actions */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <Link
            href="/admin/teachers"
            className="px-5 py-2.5 rounded-xl bg-gray-100 dark:bg-gray-800/50 text-gray-700 dark:text-gray-300 text-sm font-medium hover:bg-gray-200 dark:hover:bg-gray-700/50 hover:text-gray-900 dark:hover:text-white transition-all"
          >
            {t.cancel}
          </Link>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-primary-500 to-secondary-600 text-white text-sm font-semibold hover:from-primary-400 hover:to-secondary-500 transition-all duration-200 shadow-lg shadow-primary-500/20 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {t.creating}
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                {t.createTeacher}
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
