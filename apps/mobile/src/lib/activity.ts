/**
 * Time-in-app tracking, the same ping as the web's ActivityTracker:
 * POST /api/student/activity/ping { activeSeconds, passiveSeconds, section, courseId }.
 * Foreground time with a touch in the last 2 minutes is "active", otherwise "passive";
 * background time is not counted. Sent every 60 s, on section change and when the app goes
 * to the background. The server caps and validates everything.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { AppState } from 'react-native';
import { endpoints } from './api';

/**
 * `section` of the ping. Study sections that count towards the daily goal on the server:
 * lesson, quiz, quizzes, assignment, assignments, practice, courses, ai-tutor. dashboard / other
 * are logged as LMS time only.
 */
export type Section = 'dashboard' | 'courses' | 'lesson' | 'quizzes' | 'assignment' | 'assignments' | 'practice' | 'ai-tutor' | 'other';

const PING_MS = 60_000;
const IDLE_MS = 120_000;
const TICK_MS = 5_000;

const t = {
  active: 0,
  passive: 0,
  lastTick: Date.now(),
  lastInput: Date.now(),
  lastPing: Date.now(),
  section: 'other' as Section,
  courseId: undefined as string | undefined,
  lessonId: undefined as string | undefined,
  foreground: AppState.currentState === 'active',
  enabled: false,
};

function tick() {
  const now = Date.now();
  const dt = Math.min(now - t.lastTick, 10_000) / 1000;
  t.lastTick = now;
  if (dt <= 0 || !t.foreground) return;
  if (now - t.lastInput < IDLE_MS) t.active += dt;
  else t.passive += dt;
}

function flush() {
  if (!t.enabled) return;
  tick();
  const active = Math.round(t.active);
  const passive = Math.round(t.passive);
  if (active + passive < 1) return;
  t.active = Math.max(0, t.active - active);
  t.passive = Math.max(0, t.passive - passive);
  t.lastPing = Date.now();
  endpoints.activityPing({ activeSeconds: active, passiveSeconds: passive, section: t.section, courseId: t.courseId, lessonId: t.lessonId })
    .catch(() => {});
}

let timer: ReturnType<typeof setInterval> | null = null;
let appStateSub: { remove: () => void } | null = null;

/** Starts tracking for a signed-in student; returns a stop function (sends what is left). */
export function startActivityTracking() {
  t.enabled = true;
  t.lastTick = Date.now();
  t.lastInput = Date.now();
  t.lastPing = Date.now();
  timer = setInterval(() => {
    tick();
    if (Date.now() - t.lastPing >= PING_MS) flush();
  }, TICK_MS);
  appStateSub = AppState.addEventListener('change', (s) => {
    if (s === 'active') {
      t.foreground = true;
      t.lastTick = Date.now();
      t.lastInput = Date.now();
    } else {
      tick();
      t.foreground = false;
      flush();
    }
  });
  return () => {
    flush();
    t.enabled = false;
    if (timer) clearInterval(timer);
    appStateSub?.remove();
    timer = null;
    appStateSub = null;
  };
}

/** Call from the root view's onTouchStart. */
export function noteUserInput() {
  t.lastInput = Date.now();
}

function setSection(section: Section, courseId?: string, lessonId?: string) {
  if (section === t.section && courseId === t.courseId && lessonId === t.lessonId) return;
  tick();
  if (t.active + t.passive >= 5) flush();
  t.section = section;
  t.courseId = courseId;
  t.lessonId = lessonId;
}

/** Attributes time to the focused screen's section. */
export function useActivitySection(section: Section, courseId?: string, lessonId?: string) {
  useFocusEffect(useCallback(() => {
    setSection(section, courseId, lessonId);
  }, [section, courseId, lessonId]));
}
