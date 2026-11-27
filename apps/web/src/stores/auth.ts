import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type UserType = 'admin' | 'teacher' | 'student' | 'parent';

interface User {
  id: string;
  email: string;
  name?: string;
  nameAz?: string;
  nameRu?: string;
  nameEn?: string;
  role: string;
  avatar?: string | null;
  photo?: string | null;
  type: UserType;
  /** Temporary (admin-issued) password: the user must set a new one before using the LMS. */
  mustChangePassword?: boolean;
}

/**
 * The real JWT lives in the httpOnly `futureup_token` cookie and is never readable here.
 * `token` is only a non-secret "logged in" marker: many pages still guard with
 * `if (!token) return;`, which silently blocked every LMS/admin data load while it was
 * always null. Any `Authorization: Bearer <marker>` header built from it is dropped by
 * lib/auth-fetch.ts, lib/api.ts and the API, so the cookie is what authenticates.
 */
export const SESSION_MARKER = 'cookie-session';

interface AuthState {
  token: string | null; // SESSION_MARKER when logged in, otherwise null. Not a JWT.
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  adminLocale: string;
  login: (userOrToken: User | string, user?: User) => void;
  logout: () => void;
  setLoading: (loading: boolean) => void;
  setMustChangePassword: (value: boolean) => void;
  setAdminLocale: (locale: string) => void;
}

const API_URL = (() => {
  const raw = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
  if (typeof window !== 'undefined' && raw.includes('localhost')) return '';
  return raw;
})();

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      token: null,
      user: null,
      isAuthenticated: false,
      isLoading: true,
      adminLocale: 'az',
      // Accepts both login(user) and legacy login(token, user)
      login: (userOrToken: User | string, user?: User) => {
        const actualUser = typeof userOrToken === 'string' ? user! : userOrToken;
        set({
          token: SESSION_MARKER,
          user: actualUser,
          isAuthenticated: true,
          isLoading: false,
        });
      },
      logout: () => {
        fetch(`${API_URL}/api/auth/logout`, {
          method: 'POST',
          credentials: 'include',
        }).catch(() => {});
        set({
          token: null,
          user: null,
          isAuthenticated: false,
          isLoading: false,
        });
      },
      setLoading: (loading) => set({ isLoading: loading }),
      setMustChangePassword: (value) =>
        set((state) => (state.user ? { user: { ...state.user, mustChangePassword: value } } : {})),
      setAdminLocale: (locale) => set({ adminLocale: locale }),
    }),
    {
      name: 'futureup-auth',
      partialize: (state) => ({
        user: state.user,
        isAuthenticated: state.isAuthenticated,
        adminLocale: state.adminLocale,
      }),
      // `token` isn't persisted; restore the marker from the persisted login state.
      merge: (persisted, current) => {
        const p = (persisted || {}) as Partial<AuthState>;
        return { ...current, ...p, token: p.isAuthenticated ? SESSION_MARKER : null };
      },
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.isLoading = false;
        }
      },
    }
  )
);
