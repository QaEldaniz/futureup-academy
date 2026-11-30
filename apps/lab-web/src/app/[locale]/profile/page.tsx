'use client';

import { useEffect, useState } from 'react';
import { api, type User } from '@/lib/api';
import { useLab } from '@/lib/lab-context';
import { ErrorNote } from '@/components/ErrorNote';
import { RequireBuyer } from '@/components/RequireBuyer';

/** ACC-15: profile (GET /me). Email is read-only. */
function ProfileInner() {
  const { t } = useLab();
  const [me, setMe] = useState<User | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    api<User>('/me').then(setMe).catch(setError);
  }, []);
  if (!me) return error ? <ErrorNote error={error} /> : <p className="py-16 text-center text-gray-500">{t('common.loading')}</p>;
  const rows: Array<[string, string]> = [
    [t('auth.firstName'), me.firstName ?? ''],
    [t('auth.lastName'), me.lastName ?? ''],
    [t('auth.email'), me.email],
    [t('auth.phone'), me.phone ?? ''],
    [t('auth.birthDate'), me.birthDate ? me.birthDate.split('-').reverse().join('.') : ''],
  ];
  return (
    <div className="card mx-auto max-w-md space-y-3 p-6" data-testid="profile-page">
      <h1 className="text-xl font-bold">{t('profile.title')}</h1>
      <dl className="grid grid-cols-[140px_1fr] gap-2 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-gray-500">{k}</dt>
            <dd data-testid="profile-value">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default function ProfilePage() {
  return (
    <RequireBuyer>
      <ProfileInner />
    </RequireBuyer>
  );
}
