'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, KeyRound, Check, X, ArrowLeft } from 'lucide-react';
import { authFetch } from '@/lib/auth-fetch';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';

const RAW_API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
const API_URL = typeof window !== 'undefined' && RAW_API_URL.includes('localhost') ? '' : RAW_API_URL;

const ERROR_KEYS: Record<string, string> = {
  INVALID_CURRENT_PASSWORD: 'cpErrInvalidCurrent',
  PASSWORD_TOO_SHORT: 'cpErrWeak',
  PASSWORD_TOO_LONG: 'cpErrWeak',
  PASSWORD_NEEDS_LETTER: 'cpErrWeak',
  PASSWORD_NEEDS_DIGIT: 'cpErrWeak',
  PASSWORD_SAME_AS_CURRENT: 'cpErrSame',
  PASSWORD_REQUIRED: 'cpErrRequired',
};

function dashboardFor(type?: string, role?: string) {
  if (type === 'admin') return role === 'CEO' ? '/admin/ceo' : '/admin';
  if (type === 'teacher' || type === 'parent') return `/lms/${type}`;
  return '/lms/student';
}

function PasswordField({
  id, label, value, onChange, show, onToggle, autoComplete, showLabel, hideLabel,
}: {
  id: string; label: string; value: string; onChange: (v: string) => void;
  show: boolean; onToggle: () => void; autoComplete: string; showLabel: string; hideLabel: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">{label}</label>
      <div className="relative">
        <input
          id={id}
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          required
          className="w-full px-4 py-3 pr-12 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-500 focus:ring-2 focus:ring-primary-500 focus:border-transparent outline-none"
        />
        <button
          type="button"
          onClick={onToggle}
          aria-label={show ? hideLabel : showLabel}
          title={show ? hideLabel : showLabel}
          className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
        >
          {show ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
        </button>
      </div>
    </div>
  );
}

export default function ChangePasswordPage() {
  const router = useRouter();
  const { t } = useLmsT();
  const { user, setMustChangePassword } = useAuthStore();
  const forced = !!user?.mustChangePassword;

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeatPassword, setRepeatPassword] = useState('');
  const [show, setShow] = useState({ current: false, next: false, repeat: false });
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const rules = [
    { key: 'cpReqLength', ok: newPassword.length >= 8 },
    { key: 'cpReqLetter', ok: /\p{L}/u.test(newPassword) },
    { key: 'cpReqDigit', ok: /\d/.test(newPassword) },
    { key: 'cpReqDiffer', ok: !!newPassword && newPassword !== currentPassword },
    { key: 'cpReqMatch', ok: !!newPassword && newPassword === repeatPassword },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!currentPassword || !newPassword || !repeatPassword) return setError(t('cpErrRequired'));
    if (newPassword !== repeatPassword) return setError(t('cpErrMismatch'));
    if (!rules[0].ok || !rules[1].ok || !rules[2].ok) return setError(t('cpErrWeak'));
    if (!rules[3].ok) return setError(t('cpErrSame'));

    setSubmitting(true);
    try {
      const res = await authFetch(`${API_URL}/api/auth/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setError(t(ERROR_KEYS[data.code] || 'cpErrGeneric'));
        return;
      }
      setSuccess(true);
      setMustChangePassword(false);
      setCurrentPassword('');
      setNewPassword('');
      setRepeatPassword('');
      router.replace(data.data?.redirect || dashboardFor(user?.type, user?.role));
    } catch {
      setError(t('cpErrGeneric'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto py-6">
      {!forced && (
        <button
          onClick={() => router.push(dashboardFor(user?.type, user?.role))}
          className="inline-flex items-center gap-2 py-2.5 -my-2.5 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-600 dark:hover:text-primary-300 mb-4"
        >
          <ArrowLeft className="w-4 h-4" />
          {t('cpBackToDashboard')}
        </button>
      )}
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-6 sm:p-8">
        <div className="flex items-center gap-3 mb-2">
          <div className="p-2 rounded-xl bg-primary-500/10">
            <KeyRound className="w-6 h-6 text-primary-500 dark:text-primary-300" />
          </div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">{forced ? t('cpForcedTitle') : t('cpTitle')}</h1>
        </div>
        {forced && <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">{t('cpForcedHint')}</p>}

        <form onSubmit={handleSubmit} className={`space-y-4 ${forced ? '' : 'mt-6'}`} noValidate>
          <PasswordField
            id="currentPassword" label={t('cpCurrent')} value={currentPassword} onChange={setCurrentPassword}
            show={show.current} onToggle={() => setShow((s) => ({ ...s, current: !s.current }))}
            autoComplete="current-password" showLabel={t('cpShow')} hideLabel={t('cpHide')}
          />
          <PasswordField
            id="newPassword" label={t('cpNew')} value={newPassword} onChange={setNewPassword}
            show={show.next} onToggle={() => setShow((s) => ({ ...s, next: !s.next }))}
            autoComplete="new-password" showLabel={t('cpShow')} hideLabel={t('cpHide')}
          />
          <PasswordField
            id="repeatPassword" label={t('cpRepeat')} value={repeatPassword} onChange={setRepeatPassword}
            show={show.repeat} onToggle={() => setShow((s) => ({ ...s, repeat: !s.repeat }))}
            autoComplete="new-password" showLabel={t('cpShow')} hideLabel={t('cpHide')}
          />

          <div className="rounded-xl bg-gray-100 dark:bg-gray-800/60 p-3">
            <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-2">{t('cpRequirements')}</p>
            <ul className="space-y-1">
              {rules.map((r) => (
                <li key={r.key} className={`flex items-center gap-2 text-xs ${r.ok ? 'text-green-700 dark:text-green-400' : 'text-gray-500 dark:text-gray-400'}`}>
                  {r.ok ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                  {t(r.key)}
                </li>
              ))}
            </ul>
          </div>

          {error && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-900/40 rounded-xl px-3 py-2">{error}</p>
          )}
          {success && (
            <p role="status" className="text-sm text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-900/40 rounded-xl px-3 py-2">{t('cpSuccess')}</p>
          )}

          <button
            type="submit"
            disabled={submitting || success}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-primary-500 to-secondary-600 text-white font-semibold disabled:opacity-60"
          >
            {submitting ? t('cpSubmitting') : t('cpSubmit')}
          </button>
        </form>
      </div>
    </div>
  );
}
