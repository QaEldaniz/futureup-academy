'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, type User } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { ErrorNote } from '@/components/ErrorNote';

export default function LoginPage() {
  const { t, locale, login } = useLab();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  return (
    <div className="mx-auto max-w-sm" data-testid="login-page">
      <form
        className="card space-y-4 p-6"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const r = await api<{ token: string; user: User }>('/auth/login', { method: 'POST', body: { login: email, password } });
            login(r.token, r.user);
            router.push(`/${locale}/catalog`);
          } catch (err) {
            setError(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h1 className="text-xl font-bold">{t('auth.login')}</h1>
        <div>
          <label className="label" htmlFor="email">
            {t('auth.loginField')}
          </label>
          <input id="email" type="text" autoComplete="username" className="input" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="login-email" />
        </div>
        <div>
          <label className="label" htmlFor="password">
            {t('auth.password')}
          </label>
          <input id="password" type="password" autoComplete="current-password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="login-password" />
        </div>
        <button type="submit" className="btn-primary w-full" disabled={busy} data-testid="login-submit">
          {t('auth.login')}
        </button>
        <ErrorNote error={error} testId="login-error" />
        <p className="text-xs text-gray-500" data-testid="login-demo-hint">
          {t('auth.demo')}
        </p>
        <p className="text-sm">
          {t('auth.noAccount')}{' '}
          <Link className="font-semibold text-brand-600 hover:underline" href={`/${locale}/register`} data-testid="login-to-register">
            {t('nav.register')}
          </Link>
        </p>
      </form>
    </div>
  );
}
