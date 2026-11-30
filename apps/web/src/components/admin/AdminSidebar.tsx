'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';
import {
  LayoutDashboard,
  BookOpen,
  Users,
  GraduationCap,
  Newspaper,
  MessageSquare,
  Award,
  FileText,
  Settings,
  Handshake,
  Star,
  X,
  Sparkles,
  UserCog,
  Wallet,
  Brain,
  CalendarDays,
  ClipboardList,
  Banknote,
  KeyRound,
  Scale,
  Smartphone,
  Activity,
} from 'lucide-react';

interface AdminSidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

type SidebarKey = 'dashboard' | 'courses' | 'teachers' | 'students' | 'applications' | 'certificates' | 'news' | 'testimonials' | 'reviews' | 'scholarships' | 'partners' | 'lms' | 'aiAnalytics' | 'aiCompare' | 'payments' | 'mobile' | 'settings';

const menuItems: { key: SidebarKey; href: string; icon: typeof LayoutDashboard }[] = [
  { key: 'dashboard', href: '/admin', icon: LayoutDashboard },
  { key: 'courses', href: '/admin/courses', icon: BookOpen },
  { key: 'teachers', href: '/admin/teachers', icon: Users },
  { key: 'students', href: '/admin/students', icon: GraduationCap },
  { key: 'lms', href: '/lms/teacher', icon: GraduationCap },
  { key: 'aiAnalytics', href: '/admin/ai-analytics', icon: Brain },
  { key: 'aiCompare', href: '/admin/ai-compare', icon: Scale },
  { key: 'payments', href: '/admin/ceo', icon: Banknote },
  { key: 'applications', href: '/admin/applications', icon: FileText },
  { key: 'certificates', href: '/admin/certificates', icon: Award },
  { key: 'news', href: '/admin/news', icon: Newspaper },
  { key: 'testimonials', href: '/admin/testimonials', icon: MessageSquare },
  { key: 'reviews', href: '/admin/reviews', icon: Star },
  { key: 'scholarships', href: '/admin/scholarships', icon: Wallet },
  { key: 'partners', href: '/admin/partners', icon: Handshake },
  { key: 'mobile', href: '/admin/mobile', icon: Smartphone },
  { key: 'settings', href: '/admin/settings', icon: Settings },
];

/** CEO (read-only): only the simplified sections. */
const ceoMenu: { key: 'navOverview' | 'navStudents' | 'navActivity' | 'navGrades' | 'navSchedule' | 'navAiCompare'; href: string; icon: typeof LayoutDashboard }[] = [
  { key: 'navOverview', href: '/admin/ceo', icon: LayoutDashboard },
  { key: 'navStudents', href: '/admin/ceo/students', icon: Banknote },
  { key: 'navActivity', href: '/admin/ceo/activity', icon: Activity },
  { key: 'navGrades', href: '/admin/ceo/grades', icon: ClipboardList },
  { key: 'navSchedule', href: '/admin/ceo/schedule', icon: CalendarDays },
  { key: 'navAiCompare', href: '/admin/ai-compare', icon: Scale },
];

export function AdminSidebar({ isOpen, onClose }: AdminSidebarProps) {
  const pathname = usePathname();
  const { adminLocale, user } = useAuthStore();
  const t = getAdminT('sidebar', adminLocale);
  const tc = getAdminT('ceo', adminLocale);
  const tm = getAdminT('mobile', adminLocale);
  const isCeo = user?.type === 'admin' && user?.role === 'CEO';
  // The CEO view with payment editing is for ADMIN / SUPER_ADMIN; EDITOR has no access to finances
  const canSeePayments = user?.type === 'admin' && (user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN');

  const items = isCeo
    ? ceoMenu.map((i) => ({ key: i.key, href: i.href, icon: i.icon, label: tc[i.key] }))
    : menuItems
      // «Сравнение ИИ» is for SUPER_ADMIN / ADMIN (and the CEO, above); the API refuses EDITOR
      // «Мобильное приложение» is for SUPER_ADMIN / ADMIN only
      .filter((i) => (i.key !== 'payments' && i.key !== 'aiCompare' && i.key !== 'mobile') || canSeePayments)
      .map((i) => ({
        key: i.key, href: i.href, icon: i.icon,
        label: i.key === 'payments' ? tc.navAdminEntry : i.key === 'mobile' ? tm.navTitle : t[i.key],
      }));

  const isActive = (href: string) => {
    if (href === '/admin') return pathname === '/admin';
    // CEO overview: exact match (its sub-sections have their own items)
    if (isCeo && href === '/admin/ceo') return pathname === '/admin/ceo';
    return pathname.startsWith(href);
  };

  return (
    <aside
      className={cn(
        'fixed top-0 left-0 z-50 h-full w-72 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-xl border-r border-gray-200 dark:border-gray-800/50 transition-transform duration-300 ease-in-out',
        'lg:translate-x-0',
        isOpen ? 'translate-x-0' : '-translate-x-full'
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between h-16 px-6 border-b border-gray-200 dark:border-gray-800/50">
        <Link href={isCeo ? '/admin/ceo' : '/admin'} className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary-500 to-secondary-600 flex items-center justify-center">
            <Sparkles className="w-4 h-4 text-white" />
          </div>
          <div>
            <span className="text-base font-bold text-gray-900 dark:text-white">FutureUp</span>
            <span className="text-[10px] ml-1 px-1.5 py-0.5 bg-primary-500/20 text-primary-600 dark:text-primary-300 rounded font-medium">{isCeo ? 'CEO' : 'ADMIN'}</span>
          </div>
        </Link>
        <button
          onClick={onClose}
          className="lg:hidden p-2.5 -mr-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800/50 text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="p-4 space-y-1 overflow-y-auto h-[calc(100%-4rem-4rem)]">
        {items.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onClose}
              className={cn(
                'flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-medium transition-all duration-200',
                active
                  ? 'bg-primary-500/15 text-primary-600 dark:text-primary-300 shadow-sm'
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800/50'
              )}
            >
              <Icon className={cn('w-[18px] h-[18px]', active && 'text-primary-600 dark:text-primary-300')} />
              {item.label}
              {active && (
                <div className="ml-auto w-1.5 h-1.5 rounded-full bg-primary-500 dark:bg-primary-400" />
              )}
            </Link>
          );
        })}
      </nav>

      {/* User section */}
      <div className="absolute bottom-0 left-0 right-0 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-gray-200 dark:border-gray-800/50">
        <Link
          href={isCeo ? '/lms/change-password' : '/admin/settings'}
          className="flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800/50 transition-all"
        >
          {isCeo ? <KeyRound className="w-[18px] h-[18px]" /> : <UserCog className="w-[18px] h-[18px]" />}
          {isCeo ? tc.changePassword : t.adminSettings}
        </Link>
      </div>
    </aside>
  );
}
