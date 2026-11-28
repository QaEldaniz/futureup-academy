'use client';

import { useEffect, useState } from 'react';
import { authFetch } from '@/lib/auth-fetch';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export interface AiCapabilities {
  /** Analytics / topics analysis / quiz generation are run by the management outside the site (prod). */
  offloadHeavy: boolean;
  /** The API runs on the owner's Claude subscription (claude-cli) — local testing only. */
  localCliProvider: boolean;
  /** Models selectable for local comparison (empty unless localCliProvider). */
  testModels: string[];
  analyticsUpdatedAt?: string | null;
  topicsUpdatedAt?: string | null;
}

const EMPTY: AiCapabilities = { offloadHeavy: false, localCliProvider: false, testModels: [] };
const MODEL_KEY = 'futureup-ai-test-model';

/** GET /api/ai-tutor/capabilities (optionally with last update times of a course). */
export function useAiCapabilities(courseId?: string, reloadKey: unknown = 0) {
  const [caps, setCaps] = useState<AiCapabilities>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    authFetch(`${API_URL}/api/ai-tutor/capabilities${courseId ? `?courseId=${encodeURIComponent(courseId)}` : ''}`)
      .then((r) => r.json())
      .then((j) => { if (alive && j?.success) setCaps({ ...EMPTY, ...j.data }); })
      .catch(() => {})
      .finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [courseId, reloadKey]);
  return { caps, loaded };
}

/** Selected local test model (remembered per browser); '' = default. Only meaningful with localCliProvider. */
export function useTestModel(caps: AiCapabilities) {
  const [model, setModelState] = useState('');
  useEffect(() => {
    try { setModelState(localStorage.getItem(MODEL_KEY) || ''); } catch {}
  }, []);
  const setModel = (m: string) => {
    setModelState(m);
    try { localStorage.setItem(MODEL_KEY, m); } catch {}
  };
  const active = caps.localCliProvider && caps.testModels.includes(model) ? model : '';
  return { testModel: active, model, setModel };
}
