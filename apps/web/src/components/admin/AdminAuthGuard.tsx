'use client';

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import { Sparkles } from 'lucide-react';
import { authFetch } from '@/lib/auth-fetch';
import { getAdminT } from '@/lib/admin-translations';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

/** Admin-panel pages the read-only CEO may open. */
const ceoAllowed = (p: string) => p.startsWith('/admin/ceo') || p.startsWith('/admin/ai-compare');

export function AdminAuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { isAuthenticated, token, setLoading, user, logout, adminLocale } = useAuthStore();
  const tMisc = getAdminT('misc', adminLocale);
  // CEO (read-only role): only the simplified dashboard /admin/ceo/* (the API refuses every change anyway)
  // and «Сравнение ИИ» /admin/ai-compare (rating is explicitly allowed for the CEO).
  const ceoOutsideDashboard = user?.type === 'admin' && user?.role === 'CEO' && !ceoAllowed(pathname);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    // Wait for zustand persist rehydration
    const timer = setTimeout(() => {
      const state = useAuthStore.getState();
      if (!state.isAuthenticated || !state.token) {
        router.replace('/admin/login');
      } else if (state.user?.type === 'admin' && state.user?.role === 'CEO' && !ceoAllowed(window.location.pathname)) {
        router.replace('/admin/ceo');
      } else {
        setLoading(false);
        setChecking(false);
      }
    }, 100);

    return () => clearTimeout(timer);
  }, [isAuthenticated, token, router, setLoading, pathname]);

  // The access cookie outlives its 15-min JWT (see middleware.ts): a 401 from /api/auth/me after
  // authFetch's refresh attempt means the session is really over — send the admin to the login page.
  useEffect(() => {
    if (!isAuthenticated) return;
    authFetch(`${API_URL}/api/auth/me`, { credentials: 'include' })
      .then((r) => { if (r.status === 401) { logout(); router.replace('/admin/login'); } })
      .catch(() => {});
  }, [isAuthenticated, logout, router]);

  if (checking || ceoOutsideDashboard) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-[#0b0f1a]">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-primary-500 to-secondary-600 flex items-center justify-center animate-pulse">
            <Sparkles className="w-6 h-6 text-white" />
          </div>
          <div className="flex items-center gap-2">
            <div className="w-1.5 h-1.5 rounded-full bg-primary-400 animate-bounce [animation-delay:0ms]" />
            <div className="w-1.5 h-1.5 rounded-full bg-primary-400 animate-bounce [animation-delay:150ms]" />
            <div className="w-1.5 h-1.5 rounded-full bg-primary-400 animate-bounce [animation-delay:300ms]" />
          </div>
          <p className="text-sm text-gray-500 dark:text-gray-400">{tMisc.loading}</p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
