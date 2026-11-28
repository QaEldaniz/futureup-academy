/**
 * "View as student" (read-only) — browser side.
 *
 * The API keeps the viewed student's short-lived token in the httpOnly cookie `futureup_viewas`
 * (the viewer's own session cookie is untouched). Only the browser TAB opened in view mode sends
 * `X-View-As: <studentId>` with its API calls, so the viewer's other tabs (admin panel, teacher
 * LMS) keep working as themselves. The tab marks itself in sessionStorage (per tab) and keeps its
 * auth-store copy there as well (see stores/auth.ts), never touching the viewer's localStorage.
 */

export const VIEW_AS_KEY = 'futureup_viewas_student';
export const VIEW_AS_RETURN_KEY = 'futureup_viewas_return';
export const VIEW_AS_HEADER = 'X-View-As';
export const READ_ONLY_VIEW = 'READ_ONLY_VIEW';
/** Window events: a write was refused / the view-as session ended (expired, replaced). */
export const VIEW_AS_READONLY_EVENT = 'futureup-viewas-readonly';
export const VIEW_AS_ENDED_EVENT = 'futureup-viewas-ended';

function ss(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/** Student id viewed in THIS tab, or null when the tab is a normal session. */
export function viewAsStudentId(): string | null {
  try {
    return ss()?.getItem(VIEW_AS_KEY) || null;
  } catch {
    return null;
  }
}

export const isViewAsTab = () => !!viewAsStudentId();

export function markViewAsTab(studentId: string, returnTo: string | null) {
  try {
    ss()?.setItem(VIEW_AS_KEY, studentId);
    if (returnTo) ss()?.setItem(VIEW_AS_RETURN_KEY, returnTo);
  } catch { /* storage blocked — the tab then behaves as a normal session */ }
}

export function viewAsReturnPath(): string | null {
  try {
    return safeReturnPath(ss()?.getItem(VIEW_AS_RETURN_KEY) || null);
  } catch {
    return null;
  }
}

let endedInThisPage = false;
/** True after the view mode was left in this page load (the tab is about to navigate away). */
export const viewAsEndedInThisPage = () => endedInThisPage;

/** Leaves view mode in this tab. `ending: false` = reset before starting a new view (store stays writable). */
export function clearViewAsTab(opts: { ending?: boolean } = {}) {
  if (opts.ending !== false) endedInThisPage = true;
  try {
    const s = ss();
    if (!s) return;
    s.removeItem(VIEW_AS_KEY);
    s.removeItem(VIEW_AS_RETURN_KEY);
    s.removeItem('futureup-auth'); // the tab's own copy of the auth store (student profile)
  } catch { /* ignore */ }
}

/** Only same-site staff pages are valid return targets. */
export function safeReturnPath(p: string | null | undefined): string | null {
  if (!p || typeof p !== 'string') return null;
  if (!p.startsWith('/') || p.startsWith('//') || p.includes('\\')) return null;
  return p.startsWith('/admin') || p.startsWith('/lms/teacher') ? p : null;
}

/** Headers to add to an API request from this tab (none outside view mode / for /api/view-as/*). */
export function viewAsHeaderFor(url: string): string | null {
  if (url.includes('/api/view-as/')) return null;
  return viewAsStudentId();
}

/** Inspect an API response in view mode: broadcasts read-only refusals and ended sessions. */
export async function noteViewAsResponse(res: Response) {
  if (!isViewAsTab() || typeof window === 'undefined') return;
  if (res.status !== 401 && res.status !== 403 && res.status !== 409) return;
  try {
    const body = await res.clone().json();
    if (body?.code === READ_ONLY_VIEW) window.dispatchEvent(new CustomEvent(VIEW_AS_READONLY_EVENT));
    else if (body?.code === 'VIEW_AS_EXPIRED' || body?.code === 'VIEW_AS_MISMATCH') {
      window.dispatchEvent(new CustomEvent(VIEW_AS_ENDED_EVENT, { detail: body.code }));
    }
  } catch { /* not JSON */ }
}

/**
 * Open the view-as start page in a new tab (synchronously, inside the click handler, so the popup
 * is not blocked). The new tab starts the session with the viewer's cookie and then shows the LMS.
 */
export function openViewAs(params: { studentId?: string; courseId?: string; groupId?: string }) {
  if (typeof window === 'undefined') return;
  const qs = new URLSearchParams();
  if (params.studentId) qs.set('studentId', params.studentId);
  if (params.courseId) qs.set('courseId', params.courseId);
  if (params.groupId) qs.set('groupId', params.groupId);
  qs.set('return', window.location.pathname + window.location.search);
  window.open(`/view-as?${qs.toString()}`, '_blank', 'noopener');
}
