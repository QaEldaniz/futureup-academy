'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, LabApiError, type User } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { DICTS, type DictKey } from '@/i18n/dict';
import { registerSubmitLabel } from '@/lib/ui-features';
import { ErrorNote } from '@/components/ErrorNote';

type Field = 'firstName' | 'lastName' | 'email' | 'phone' | 'password' | 'passwordConfirm' | 'birthDate';
const FIELDS: Array<{ k: Field; label: DictKey; type?: string; auto?: string; hint?: DictKey; placeholder?: string }> = [
  { k: 'firstName', label: 'auth.firstName', auto: 'given-name' },
  { k: 'lastName', label: 'auth.lastName', auto: 'family-name' },
  { k: 'email', label: 'auth.email', type: 'email', auto: 'email' },
  { k: 'phone', label: 'auth.phone', type: 'tel', auto: 'tel', hint: 'auth.phoneHint', placeholder: '+994 50 123 45 67' },
  { k: 'password', label: 'auth.password', type: 'password', auto: 'new-password', hint: 'auth.passwordHint' },
  { k: 'passwordConfirm', label: 'auth.passwordConfirm', type: 'password', auto: 'new-password' },
  { k: 'birthDate', label: 'auth.birthDate', type: 'date', auto: 'bday' },
];

/** ACC-1: all fields are required (GEN-7 asterisk); errors come from the server under each field (GEN-6). */
export default function RegisterPage() {
  const { t, locale, login, features } = useLab();
  const router = useRouter();
  const [form, setForm] = useState<Record<Field, string>>({ firstName: '', lastName: '', email: '', phone: '', password: '', passwordConfirm: '', birthDate: '' });
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const apiErr = error instanceof LabApiError ? error : null;
  const fieldErrors: Record<string, string> = apiErr?.fields ?? (apiErr?.field ? { [apiErr.field]: apiErr.message } : {});
  const cls = (k: string) => `input ${fieldErrors[k] ? 'border-red-400 ring-2 ring-red-100' : ''}`;
  const submitLabel = registerSubmitLabel(locale, features, { az: DICTS.az['auth.submit'], ru: DICTS.ru['auth.submit'], en: DICTS.en['auth.submit'] });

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
            const r = await api<{ token: string; user: User }>('/auth/register', { method: 'POST', body: { ...form, acceptTerms }, lang: locale });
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
        {FIELDS.map((f) => (
          <div key={f.k}>
            <label className="label" htmlFor={f.k}>
              {t(f.label)} <span className="text-red-500">*</span>
            </label>
            <input
              id={f.k}
              type={f.type ?? 'text'}
              autoComplete={f.auto}
              placeholder={f.placeholder}
              className={cls(f.k)}
              value={form[f.k]}
              onChange={(e) => setForm({ ...form, [f.k]: e.target.value })}
              aria-invalid={!!fieldErrors[f.k]}
              data-testid={`register-${f.k}`}
            />
            {fieldErrors[f.k] ? (
              <p className="mt-1 text-xs text-red-600" data-testid={`register-${f.k}-error`}>
                {fieldErrors[f.k]}
              </p>
            ) : f.hint ? (
              <p className="mt-1 text-xs text-gray-500">{t(f.hint)}</p>
            ) : null}
          </div>
        ))}
        <div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} className="h-4 w-4 accent-brand-500" data-testid="register-terms" />
            {t('auth.terms')} <span className="text-red-500">*</span>
          </label>
          {fieldErrors.acceptTerms ? (
            <p className="mt-1 text-xs text-red-600" data-testid="register-acceptTerms-error">
              {fieldErrors.acceptTerms}
            </p>
          ) : null}
        </div>
        <button type="submit" className="btn-primary w-full" disabled={busy} data-testid="register-submit">
          {submitLabel}
        </button>
        {apiErr && !apiErr.fields && !apiErr.field ? <ErrorNote error={error} testId="register-error" /> : null}
        {!apiErr && error ? <ErrorNote error={error} testId="register-error" /> : null}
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
