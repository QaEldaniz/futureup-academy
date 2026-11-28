import { create } from 'zustand';
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware';
import { isViewAsTab, clearViewAsTab, viewAsEndedInThisPage } from '@/lib/view-as';

/**
 * Where this tab keeps the auth store: localStorage normally; sessionStorage (this tab only) in a
 * "view as student" tab, so the viewed student's profile never replaces the viewer's own.
 */
const noopStorage: StateStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const tabStorage: StateStorage = {
  getItem: (n) => pickStorage().getItem(n),
  setItem: (n, v) => pickStorage().setItem(n, v),
  removeItem: (n) => pickStorage().removeItem(n),
};
function pickStorage(): StateStorage {
  try {
    if (typeof window === 'undefined') return noopStorage;
    // Leaving the view mode: never let the student's store state reach the viewer's localStorage
    if (viewAsEndedInThisPage()) return noopStorage;
    return isViewAsTab() ? window.sessionStorage : window.localStorage;
  } catch {
    return noopStorage;
  }
}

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
        if (isViewAsTab()) {
          // A view-as tab never logs the viewer out: it only ends the read-only view
          const csrf = typeof document !== 'undefined' ? document.cookie.match(/(?:^|;\s*)futureup_csrf=([^;]+)/)?.[1] : undefined;
          fetch(`${API_URL}/api/view-as/stop`, {
            method: 'POST',
            credentials: 'include',
            headers: csrf ? { 'X-CSRF-Token': csrf } : undefined,
          }).catch(() => {});
          set({ token: null, user: null, isAuthenticated: false, isLoading: false });
          clearViewAsTab();
          return;
        }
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
      storage: createJSONStorage(() => tabStorage),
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
