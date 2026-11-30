/**
 * Lesson cards open a quiz / assignment in a new tab (?from=lesson&lesson=<id>), so the lesson stays
 * open in the original tab. "Return to the lesson": close this tab when it has a live opener,
 * otherwise (a noopener tab has none) navigate to the lesson.
 */
export function lessonReturnId(): string | null {
  if (typeof window === 'undefined') return null;
  const p = new URLSearchParams(window.location.search);
  return p.get('from') === 'lesson' ? p.get('lesson') : null;
}

export function returnToLesson(courseId: string, lessonId: string, navigate: (url: string) => void) {
  if (window.opener && !window.opener.closed) {
    window.close();
    return;
  }
  navigate(`/lms/student/courses/${courseId}/lessons/${lessonId}`);
}
