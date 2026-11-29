'use client';

import { authFetch, CHANGE_PASSWORD_PATH } from '@/lib/auth-fetch';
import { useEffect, useState, useRef, useCallback } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useAuthStore, UserType } from '@/stores/auth';
import {
  LayoutDashboard, BookOpen, Award, Bell, User, LogOut, Menu, X,
  Users, MessageSquare, Calendar, ChevronRight, GraduationCap, Baby,
  ClipboardCheck, Star, CalendarDays, FileText, FileQuestion, Trophy, Bot, Dumbbell, KeyRound, Scale,
} from 'lucide-react';
import NotificationBell from '@/components/lms/NotificationBell';
import { LmsLanguageSwitcher } from '@/components/lms/LmsLanguageSwitcher';
import { useLmsT } from '@/hooks/useLmsT';
import { ActivityTracker } from '@/components/lms/ActivityTracker';
import { ViewAsBanner, VIEW_AS_BANNER_H } from '@/components/lms/ViewAsBanner';
import { isViewAsTab } from '@/lib/view-as';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

interface NavItem {
  labelKey: string;
  href: string;
  icon: React.ElementType;
}

const navByRole: Record<UserType, NavItem[]> = {
  student: [
    { labelKey: 'navDashboard', href: '/lms/student', icon: LayoutDashboard },
    { labelKey: 'navMyCourses', href: '/lms/student/courses', icon: BookOpen },
    { labelKey: 'navAssignments', href: '/lms/student/assignments', icon: FileText },
    { labelKey: 'navQuizzes', href: '/lms/student/quizzes', icon: FileQuestion },
    { labelKey: 'navPractice', href: '/lms/student/practice', icon: Dumbbell },
    { labelKey: 'navMessages', href: '/lms/student/messages', icon: MessageSquare },
    { labelKey: 'navCalendar', href: '/lms/student/calendar', icon: Calendar },
    { labelKey: 'navAchievements', href: '/lms/student/achievements', icon: Trophy },
    { labelKey: 'navSchedule', href: '/lms/student/schedule', icon: CalendarDays },
    { labelKey: 'navAttendance', href: '/lms/student/attendance', icon: ClipboardCheck },
    { labelKey: 'navGrades', href: '/lms/student/grades', icon: Star },
    { labelKey: 'navCertificates', href: '/lms/student/certificates', icon: Award },
    { labelKey: 'navProfile', href: '/lms/student/profile', icon: User },
  ],
  teacher: [
    { labelKey: 'navDashboard', href: '/lms/teacher', icon: LayoutDashboard },
    { labelKey: 'navMyCourses', href: '/lms/teacher/courses', icon: BookOpen },
    { labelKey: 'navMessages', href: '/lms/teacher/messages', icon: MessageSquare },
    { labelKey: 'navCalendar', href: '/lms/teacher/calendar', icon: Calendar },
    { labelKey: 'navSchedule', href: '/lms/teacher/schedule', icon: CalendarDays },
    { labelKey: 'navStudents', href: '/lms/teacher/students', icon: Users },
    { labelKey: 'navAttendance', href: '/lms/teacher/attendance', icon: ClipboardCheck },
    { labelKey: 'navGrades', href: '/lms/teacher/grades', icon: Star },
    { labelKey: 'navAiCompare', href: '/lms/teacher/ai-compare', icon: Scale },
    { labelKey: 'navChangePassword', href: CHANGE_PASSWORD_PATH, icon: KeyRound },
  ],
  parent: [
    { labelKey: 'navDashboard', href: '/lms/parent', icon: LayoutDashboard },
    { labelKey: 'navChildren', href: '/lms/parent/children', icon: Baby },
    { labelKey: 'navProfile', href: '/lms/parent/profile', icon: User },
    { labelKey: 'navChangePassword', href: CHANGE_PASSWORD_PATH, icon: KeyRound },
  ],
  admin: [
    { labelKey: 'navDashboard', href: '/lms/teacher', icon: LayoutDashboard },
    { labelKey: 'navAllCourses', href: '/lms/teacher/courses', icon: BookOpen },
    { labelKey: 'navMessages', href: '/lms/teacher/messages', icon: MessageSquare },
    { labelKey: 'navCalendar', href: '/lms/teacher/calendar', icon: Calendar },
    { labelKey: 'navSchedule', href: '/lms/teacher/schedule', icon: CalendarDays },
    { labelKey: 'navAllStudents', href: '/lms/teacher/students', icon: Users },
    { labelKey: 'navAttendance', href: '/lms/teacher/attendance', icon: ClipboardCheck },
    { labelKey: 'navGrades', href: '/lms/teacher/grades', icon: Star },
    { labelKey: 'navAdminPanel', href: '/admin', icon: LayoutDashboard },
  ],
};

function getUserDisplayName(user: any): string {
  return user?.name || user?.nameEn || user?.nameAz || user?.nameRu || 'User';
}

export default function LMSLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, isAuthenticated, token, logout, isLoading, setMustChangePassword } = useAuthStore();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const { t } = useLmsT();

  // Read-only "view as student" tab (see lib/view-as.ts)
  const [viewAs, setViewAs] = useState(false);

  useEffect(() => {
    setViewAs(isViewAsTab());
    setMounted(true);
  }, []);

  useEffect(() => {
    if (mounted && !isLoading && !isAuthenticated) {
      router.push('/login');
    }
  }, [mounted, isLoading, isAuthenticated, router]);

  // Verify token is still valid on mount
  useEffect(() => {
    if (!mounted || !token) return;
    authFetch(`${API_URL}/api/health`, { headers: { Authorization: `Bearer ${token}` }, credentials: 'include' })
      .then((r) => {
        if (r.status === 401) {
          logout();
          router.push('/login');
        }
      })
      .catch(() => {});
  }, [mounted, token, logout, router]);

  // Sync the forced-password-change flag with the server ("who am I"); the API is the source of truth
  useEffect(() => {
    if (!mounted || !isAuthenticated) return;
    authFetch(`${API_URL}/api/auth/me`, { credentials: 'include' })
      .then((r) => {
        // authFetch already tried /api/auth/refresh: a 401 here means the session is really over
        if (r.status === 401 && !isViewAsTab()) {
          logout();
          router.push('/login');
          return null;
        }
        return r.ok ? r.json() : null;
      })
      .then((d) => {
        // In view mode the student's temporary password never blocks the viewer
        if (d?.success && d.data) setMustChangePassword(!isViewAsTab() && !!d.data.mustChangePassword);
      })
      .catch(() => {});
  }, [mounted, isAuthenticated, setMustChangePassword, logout, router]);

  // Temporary password: nothing else in the LMS is reachable until it is changed
  const mustChangePassword = !!user?.mustChangePassword && !viewAs;
  const onChangePasswordPage = pathname === CHANGE_PASSWORD_PATH;
  useEffect(() => {
    if (mounted && mustChangePassword && !onChangePasswordPage) {
      router.replace(CHANGE_PASSWORD_PATH);
    }
  }, [mounted, mustChangePassword, onChangePasswordPage, router]);

  // Role guard: redirect if user tries to access wrong role's pages
  useEffect(() => {
    if (!mounted || !user) return;
    const isTeacherPath = pathname.startsWith('/lms/teacher');
    const isStudentPath = pathname.startsWith('/lms/student');
    const isParentPath = pathname.startsWith('/lms/parent');
    // Teachers and admins can access teacher pages
    if (isTeacherPath && user.type !== 'teacher' && user.type !== 'admin') {
      router.push(`/lms/${user.type}`);
    }
    // Only students can access student pages
    if (isStudentPath && user.type !== 'student') {
      router.push(`/lms/${user.type === 'admin' ? 'teacher' : user.type}`);
    }
    // Only parents can access parent pages
    if (isParentPath && user.type !== 'parent') {
      router.push(`/lms/${user.type === 'admin' ? 'teacher' : user.type}`);
    }
  }, [mounted, user, pathname, router]);

  if (!mounted || isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 border-4 border-primary-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-gray-500 dark:text-gray-400">{t('loading')}</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !user) return null;

  // Forced change of a temporary password: minimal shell, no navigation / widgets that call the API
  if (mustChangePassword) {
    if (!onChangePasswordPage) return null;
    return (
      <div className="dark">
        <div className="min-h-screen bg-gray-950">
          <header className="h-16 flex items-center justify-between px-4 lg:px-8 border-b border-gray-800">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary-500 to-secondary-600 flex items-center justify-center">
                <GraduationCap className="w-5 h-5 text-white" />
              </div>
              <span className="font-bold text-white">FutureUp LMS</span>
            </div>
            <div className="flex items-center gap-2">
              <LmsLanguageSwitcher />
              <button
                onClick={() => { logout(); router.push('/login'); }}
                className="flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium text-red-400 hover:bg-red-900/10 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                {t('signOut')}
              </button>
            </div>
          </header>
          <main className="p-4 lg:p-8">{children}</main>
        </div>
      </div>
    );
  }

  const navItems = navByRole[user.type] || [];
  const displayName = getUserDisplayName(user);

  const handleLogout = () => {
    if (viewAs) {
      // A view-as tab only ends the view; the banner's exit returns to where the viewer came from
      document.querySelector<HTMLButtonElement>('[data-viewas-exit]')?.click();
      return;
    }
    logout();
    router.push('/login');
  };

  return (
    <div className="dark">
    {viewAs ? <ViewAsBanner /> : <ActivityTracker />}
    <div className="min-h-screen bg-gray-950" style={viewAs ? { paddingTop: VIEW_AS_BANNER_H } : undefined}>
      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 bg-black/50 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Sidebar */}
      <aside
        style={viewAs ? { top: VIEW_AS_BANNER_H, height: `calc(100% - ${VIEW_AS_BANNER_H}px)` } : undefined}
        className={`fixed top-0 left-0 z-50 h-full w-64 bg-white dark:bg-gray-900 border-r border-gray-200 dark:border-gray-800 transform transition-transform duration-300 lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Logo */}
        <div className="flex items-center justify-between h-16 px-4 border-b border-gray-200 dark:border-gray-800">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary-500 to-secondary-600 flex items-center justify-center">
              <GraduationCap className="w-5 h-5 text-white" />
            </div>
            <span className="font-bold text-gray-900 dark:text-white">FutureUp LMS</span>
          </div>
          <button onClick={() => setSidebarOpen(false)} className="lg:hidden text-gray-500 hover:text-gray-700 dark:hover:text-gray-300">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Role badge */}
        <div className="px-4 py-3">
          <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${
            user.type === 'student'
              ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
              : user.type === 'teacher'
              ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
              : user.type === 'admin'
              ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
              : 'bg-primary-100 text-primary-700 dark:bg-primary-900/30 dark:text-primary-400'
          }`}>
            {user.type === 'student' ? <BookOpen className="w-3 h-3" /> :
             user.type === 'teacher' ? <Users className="w-3 h-3" /> :
             user.type === 'admin' ? <GraduationCap className="w-3 h-3" /> :
             <Baby className="w-3 h-3" />}
            {t(`role${user.type.charAt(0).toUpperCase() + user.type.slice(1)}`)}
          </span>
        </div>

        {/* Navigation */}
        <nav className="px-3 py-2 space-y-1">
          {navItems.map((item) => {
            const basePath = user.type === 'admin' ? '/lms/teacher' : `/lms/${user.type}`;
            const isActive = pathname === item.href || (item.href !== basePath && item.href !== '/admin' && pathname.startsWith(item.href));
            const Icon = item.icon;
            return (
              <a
                key={item.href}
                href={item.href}
                onClick={(e) => { e.preventDefault(); router.push(item.href); setSidebarOpen(false); }}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                  isActive
                    ? 'bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-400'
                    : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-5 h-5" />
                {t(item.labelKey)}
                {isActive && <ChevronRight className="w-4 h-4 ml-auto" />}
              </a>
            );
          })}
        </nav>

        {/* Bottom user section */}
        <div className="absolute bottom-0 left-0 right-0 border-t border-gray-200 dark:border-gray-800 p-4">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-primary-400 to-secondary-500 flex items-center justify-center text-white font-bold text-sm">
              {displayName.charAt(0).toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-gray-900 dark:text-white truncate">{displayName}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{user.email}</p>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/10 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            {viewAs ? t('vaExit') : t('signOut')}
          </button>
        </div>
      </aside>

      {/* Main content */}
      <div className="lg:ml-64">
        {/* Header */}
        <header style={viewAs ? { top: VIEW_AS_BANNER_H } : undefined} className="sticky top-0 z-30 bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border-b border-gray-200 dark:border-gray-800 h-16 flex items-center px-4 lg:px-8">
          <button
            onClick={() => setSidebarOpen(true)}
            className="lg:hidden mr-4 text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
          >
            <Menu className="w-6 h-6" />
          </button>
          <div className="flex-1" />
          <div className="flex items-center gap-2 sm:gap-3">
            <LmsLanguageSwitcher />
            <NotificationBell />
            <div className="hidden sm:flex items-center gap-2 text-sm">
              <span className="text-gray-500 dark:text-gray-400">{t('hello')}</span>
              <span className="font-semibold text-gray-900 dark:text-white">{displayName}</span>
            </div>
          </div>
        </header>

        {/* Page content */}
        <main className="p-4 lg:p-8">
          {children}
        </main>
      </div>

      {/* Global Ask AI button for students */}
      {user?.type === 'student' && <GlobalAskAIButton pathname={pathname} token={token} />}
    </div>
    </div>
  );
}

// ================================================================
// Global Draggable Ask AI Button (visible on all student pages)
// ================================================================
function GlobalAskAIButton({ pathname, token }: { pathname: string; token: string | null }) {
  const router = useRouter();
  const { t, tField } = useLmsT();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: -999, y: -999 });
  const [initialized, setInitialized] = useState(false);
  const [showCourseMenu, setShowCourseMenu] = useState(false);
  const [courses, setCourses] = useState<{ id: string; titleEn: string }[]>([]);
  const [loadingCourses, setLoadingCourses] = useState(false);
  const dragState = useRef({ active: false, startX: 0, startY: 0, moved: false });
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  const isHidden = pathname.includes('/ai-tutor');

  // Init position
  useEffect(() => {
    setPos({ x: window.innerWidth - 160, y: window.innerHeight - 80 });
    setInitialized(true);
  }, []);

  // Close course menu on outside click
  useEffect(() => {
    if (!showCourseMenu) return;
    const handler = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setShowCourseMenu(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showCourseMenu]);

  // Drag via document-level mousemove/mouseup
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!dragState.current.active) return;
      dragState.current.moved = true;
      const newX = Math.max(0, Math.min(window.innerWidth - 150, e.clientX - dragState.current.startX));
      const newY = Math.max(0, Math.min(window.innerHeight - 60, e.clientY - dragState.current.startY));
      setPos({ x: newX, y: newY });
    };
    const onMouseUp = () => {
      if (!dragState.current.active) return;
      dragState.current.active = false;
      if (!dragState.current.moved) {
        handleButtonClick();
      }
    };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
    return () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };
  }, []);

  const fetchCourses = useCallback(async () => {
    if (!token) return [];
    setLoadingCourses(true);
    try {
      const res = await authFetch(`${API_URL}/api/student/courses`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.success && data.data) {
        const list = data.data.map((c: any) => ({ id: c.course?.id || c.id, titleEn: c.course?.titleEn || c.titleEn || 'Course' }));
        setCourses(list);
        return list;
      }
    } catch (err) {
      console.error('Failed to fetch courses:', err);
    } finally {
      setLoadingCourses(false);
    }
    return [];
  }, [token]);

  const handleButtonClick = useCallback(async () => {
    const p = pathnameRef.current;
    const courseMatch = p.match(/\/lms\/student\/courses\/([^/]+)/);
    const courseId = courseMatch?.[1];

    if (courseId) {
      const lessonMatch = p.match(/\/lessons\/([^/]+)/);
      const lessonId = lessonMatch?.[1];
      router.push(lessonId
        ? `/lms/student/courses/${courseId}/ai-tutor?lessonId=${lessonId}`
        : `/lms/student/courses/${courseId}/ai-tutor`);
    } else {
      const list = courses.length > 0 ? courses : await fetchCourses();
      if (list.length === 1) {
        router.push(`/lms/student/courses/${list[0].id}/ai-tutor`);
      } else if (list.length > 1) {
        setShowCourseMenu(true);
      } else {
        router.push('/lms/student/courses');
      }
    }
  }, [router, courses, fetchCourses]);

  const onMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    dragState.current = { active: true, startX: e.clientX - pos.x, startY: e.clientY - pos.y, moved: false };
  };

  if (!initialized || isHidden) return null;

  return (
    <div ref={wrapperRef}>
      {/* Course selection popup */}
      {showCourseMenu && (
        <div
          style={{ left: Math.min(pos.x, window.innerWidth - 280), top: pos.y - 10 }}
          className="fixed z-[60] transform -translate-y-full bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl shadow-2xl p-2 min-w-[240px]"
        >
          <p className="text-xs font-medium text-gray-500 dark:text-gray-400 px-3 py-2">{t('selectACourse')}</p>
          {courses.map(c => (
            <button
              key={c.id}
              onClick={() => { setShowCourseMenu(false); router.push(`/lms/student/courses/${c.id}/ai-tutor`); }}
              className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-medium text-gray-900 dark:text-white hover:bg-violet-50 dark:hover:bg-violet-500/10 hover:text-violet-600 dark:hover:text-violet-400 transition-all flex items-center gap-2"
            >
              <BookOpen className="w-4 h-4 text-violet-500" />
              {tField(c, 'title') !== '—' ? tField(c, 'title') : c.titleEn}
            </button>
          ))}
        </div>
      )}

      {/* Draggable button */}
      <div
        onMouseDown={onMouseDown}
        style={{ left: pos.x, top: pos.y }}
        className="fixed z-50 flex items-center gap-2 px-5 py-3 rounded-2xl bg-gradient-to-r from-violet-600 to-purple-600 text-white font-semibold shadow-lg shadow-violet-500/25 hover:shadow-xl hover:shadow-violet-500/30 cursor-grab active:cursor-grabbing select-none"
      >
        <Bot className="w-5 h-5" />
        {loadingCourses ? t('loading') : t('askAI')}
      </div>
    </div>
  );
}
