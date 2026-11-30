'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, LabApiError, type User } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { ErrorNote } from '@/components/ErrorNote';

export default function RegisterPage() {
  const { t, locale, login } = useLab();
  const router = useRouter();
  const [form, setForm] = useState({ name: '', email: '', phone: '+994 ', password: '', birthDate: '', acceptTerms: false });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const field = error instanceof LabApiError ? error.field : undefined;
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const cls = (k: string) => `input ${field === k ? 'border-red-400 ring-2 ring-red-100' : ''}`;

  return (
    <div className="mx-auto max-w-md" data-testid="register-page">
      <form
        className="card space-y-4 p-6"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const r = await api<{ token: string; user: User }>('/auth/register', { method: 'POST', body: form });
            login(r.token, r.user);
            router.push(`/${locale}/catalog`);
          } catch (err) {
            setError(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h1 className="text-xl font-bold">{t('auth.register')}</h1>
        <div>
          <label className="label" htmlFor="name">
            {t('auth.name')}
          </label>
          <input id="name" className={cls('name')} value={form.name} onChange={set('name')} data-testid="register-name" />
        </div>
        <div>
          <label className="label" htmlFor="email">
            {t('auth.email')}
          </label>
          <input id="email" type="email" className={cls('email')} value={form.email} onChange={set('email')} data-testid="register-email" />
        </div>
        <div>
          <label className="label" htmlFor="phone">
            {t('auth.phone')}
          </label>
          <input id="phone" type="tel" className={cls('phone')} value={form.phone} onChange={set('phone')} data-testid="register-phone" placeholder="+994 50 123 45 67" />
        </div>
        <div>
          <label className="label" htmlFor="password">
            {t('auth.password')}
          </label>
          <input id="password" type="password" autoComplete="new-password" className={cls('password')} value={form.password} onChange={set('password')} data-testid="register-password" />
          <p className="mt-1 text-xs text-gray-500">{t('auth.passwordHint')}</p>
        </div>
        <div>
          <label className="label" htmlFor="birth">
            {t('auth.birthDate')}
          </label>
          <input id="birth" type="date" className={cls('birthDate')} value={form.birthDate} onChange={set('birthDate')} data-testid="register-birth-date" />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.acceptTerms} onChange={set('acceptTerms')} className="h-4 w-4 accent-brand-500" data-testid="register-terms" />
          {t('auth.terms')}
        </label>
        <button type="submit" className="btn-primary w-full" disabled={busy} data-testid="register-submit">
          {t('auth.register')}
        </button>
        <ErrorNote error={error} testId="register-error" />
        <p className="text-sm">
          {t('auth.haveAccount')}{' '}
          <Link className="font-semibold text-brand-600 hover:underline" href={`/${locale}/login`} data-testid="register-to-login">
            {t('nav.login')}
          </Link>
        </p>
      </form>
    </div>
  );
}
