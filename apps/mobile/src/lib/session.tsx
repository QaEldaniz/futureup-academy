/**
 * Session: tokens in SecureStore, the student's profile, restore after restart, logout with a
 * full local cleanup, temporary-password flow and the optional Face ID / fingerprint lock.
 * Only student accounts can use the app.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { api, endpoints, onPasswordChangeRequired, onSessionExpired } from './api';
import { ApiError, isApiError } from './api/errors';
import type { StudentUser } from './api/types';
import { clearUserData, getJSON, kv, setJSON } from './kv';
import { deviceRegistrar } from './push';
import { queryClient } from './queryClient';
import { clearWidget, pushWidgetSnapshot } from './widgetBridge';

export type SessionStatus = 'loading' | 'signedOut' | 'signedIn';

const USER_KEY = 'user.profile';
const BIOMETRIC_KEY = 'settings.biometric';
const LOCK_AFTER_MS = 5 * 60_000;

interface SessionCtx {
  status: SessionStatus;
  user: StudentUser | null;
  mustChangePassword: boolean;
  locked: boolean;
  biometricEnabled: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  passwordChanged: () => void;
  unlock: () => Promise<boolean>;
  setBiometricEnabled: (on: boolean) => Promise<boolean>;
  refreshUser: () => Promise<void>;
}

const Ctx = createContext<SessionCtx | null>(null);

export class NotStudentError extends Error {
  constructor() { super('NOT_STUDENT'); }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [user, setUser] = useState<StudentUser | null>(null);
  const [mustChangePassword, setMustChange] = useState(false);
  const [biometricEnabled, setBio] = useState(() => kv().get(BIOMETRIC_KEY) === '1');
  const [locked, setLocked] = useState(false);
  const backgroundAt = useRef<number | null>(null);

  const applyUser = useCallback((u: StudentUser) => {
    setUser(u);
    setMustChange(!!u.mustChangePassword);
    setJSON(USER_KEY, u);
  }, []);

  const wipeLocal = useCallback(async () => {
    await api.setTokens(null);
    queryClient.clear();
    clearUserData();
    deviceRegistrar.reset();
    // the home-screen widget must not keep showing the previous student's lesson
    pushWidgetSnapshot({ streak: 0, goalRatio: 0, goalMet: false, goalLabel: 'FutureUp Academy', nextLessonTitle: null, nextLessonUrl: null, updatedAt: new Date().toISOString() });
    clearWidget();
    setUser(null);
    setMustChange(false);
    setLocked(false);
    setStatus('signedOut');
  }, []);

  // Restore the session after a restart
  useEffect(() => {
    let alive = true;
    (async () => {
      const tokens = await api.getTokens();
      if (!tokens) { if (alive) setStatus('signedOut'); return; }
      const cached = getJSON<StudentUser | null>(USER_KEY, null);
      try {
        const me = await endpoints.me();
        if (!alive) return;
        if (me.type && me.type !== 'student') { await wipeLocal(); return; }
        applyUser(me);
      } catch (e) {
        if (!alive) return;
        if (isApiError(e) && (e.code === 'SESSION_EXPIRED' || e.status === 401)) { await wipeLocal(); return; }
        if (isApiError(e) && e.code === 'PASSWORD_CHANGE_REQUIRED' && cached) {
          applyUser({ ...cached, mustChangePassword: true });
        } else if (cached) {
          applyUser(cached); // offline / server down: keep the saved session
        } else {
          await wipeLocal();
          return;
        }
      }
      if (kv().get(BIOMETRIC_KEY) === '1') setLocked(true);
      setStatus('signedIn');
    })();
    return () => { alive = false; };
  }, [applyUser, wipeLocal]);

  // Refresh token rejected anywhere -> back to login
  useEffect(() => onSessionExpired(() => { wipeLocal(); }), [wipeLocal]);
  useEffect(() => onPasswordChangeRequired(() => setMustChange(true)), []);

  // Lock again after 5 minutes in the background
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') backgroundAt.current = Date.now();
      if (s === 'active' && backgroundAt.current && biometricEnabled && status === 'signedIn'
        && Date.now() - backgroundAt.current > LOCK_AFTER_MS) setLocked(true);
      if (s === 'active') backgroundAt.current = null;
    });
    return () => sub.remove();
  }, [biometricEnabled, status]);

  const signIn = useCallback(async (email: string, password: string) => {
    const data = await endpoints.login(email.trim(), password);
    await api.setTokens({ accessToken: data.token, refreshToken: data.refreshToken ?? null });
    if (data.type !== 'student') {
      // Parents, teachers and admins use the website
      await endpoints.logout(data.refreshToken ?? null, null).catch(() => {});
      await api.setTokens(null);
      throw new NotStudentError();
    }
    queryClient.clear();
    // v1.2: devices belong to the session, so the new session registers the device again
    // (RootNavigator syncs it as soon as the student endpoints are allowed)
    deviceRegistrar.startSession();
    applyUser({ ...data.user, mustChangePassword: !!(data.mustChangePassword ?? data.user.mustChangePassword) });
    setLocked(false);
    setStatus('signedIn');
  }, [applyUser]);

  const signOut = useCallback(async () => {
    const tokens = await api.getTokens();
    const deviceToken = kv().get('push.token');
    if (tokens) await endpoints.logout(tokens.refreshToken, deviceToken).catch(() => {});
    await wipeLocal();
  }, [wipeLocal]);

  const passwordChanged = useCallback(() => {
    setMustChange(false);
    setUser((u) => {
      if (!u) return u;
      const next = { ...u, mustChangePassword: false };
      setJSON(USER_KEY, next);
      return next;
    });
  }, []);

  const unlock = useCallback(async () => {
    const r = await LocalAuthentication.authenticateAsync({ disableDeviceFallback: false });
    if (r.success) setLocked(false);
    return r.success;
  }, []);

  const setBiometricEnabled = useCallback(async (on: boolean) => {
    if (on) {
      const ok = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
      if (!ok) return false;
      const r = await LocalAuthentication.authenticateAsync();
      if (!r.success) return false;
    }
    kv().set(BIOMETRIC_KEY, on ? '1' : '0');
    setBio(on);
    return true;
  }, []);

  const refreshUser = useCallback(async () => {
    const me = await endpoints.me();
    applyUser(me);
  }, [applyUser]);

  const value = useMemo<SessionCtx>(() => ({
    status, user, mustChangePassword, locked, biometricEnabled,
    signIn, signOut, passwordChanged, unlock, setBiometricEnabled, refreshUser,
  }), [status, user, mustChangePassword, locked, biometricEnabled, signIn, signOut, passwordChanged, unlock, setBiometricEnabled, refreshUser]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

export { ApiError };
