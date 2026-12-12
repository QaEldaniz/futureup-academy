'use client';

import { useEffect, useState } from 'react';
import { authFetch } from '@/lib/auth-fetch';
import { useAuthStore } from '@/stores/auth';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export interface SelfPacedInfo {
  /** every active course of the student is in a self-paced group (no teacher, no live lessons) */
  selfPacedOnly: boolean;
  /** courses the student takes in a self-paced group */
  selfPacedCourseIds: string[];
  loaded: boolean;
}

let cache: { userId: string; value: SelfPacedInfo } | null = null;
let inflight: Promise<SelfPacedInfo> | null = null;

/**
 * Self-paced study (Group.selfPaced, GET /api/student/me): the student menu hides «Расписание» and
 * «Посещаемость» when every active course is self-paced; those pages show an explanation instead.
 * Students only; cached per user for the session.
 */
export function useSelfPaced(): SelfPacedInfo {
  const { user } = useAuthStore();
  const userId = user?.type === 'student' ? String(user.id) : null;
  const [info, setInfo] = useState<SelfPacedInfo>(() =>
    cache && cache.userId === userId ? cache.value : { selfPacedOnly: false, selfPacedCourseIds: [], loaded: false });

  useEffect(() => {
    if (!userId) return;
    if (cache && cache.userId === userId) { setInfo(cache.value); return; }
    let alive = true;
    inflight = inflight || authFetch(`${API_URL}/api/student/me`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const value: SelfPacedInfo = {
          selfPacedOnly: !!d?.data?.selfPacedOnly,
          selfPacedCourseIds: Array.isArray(d?.data?.selfPacedCourseIds) ? d.data.selfPacedCourseIds : [],
          loaded: true,
        };
        cache = { userId, value };
        return value;
      })
      .catch(() => ({ selfPacedOnly: false, selfPacedCourseIds: [], loaded: true }))
      .finally(() => { inflight = null; });
    inflight.then((v) => { if (alive) setInfo(v); });
    return () => { alive = false; };
  }, [userId]);

  return info;
}
