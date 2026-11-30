'use client';

import { usePathname } from 'next/navigation';

export default function AdminRootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isLoginPage = pathname === '/admin/login';

  // Login page gets its own full-screen layout (no sidebar)
  if (isLoginPage) {
    return <>{children}</>;
  }

  // All other admin pages use the panel layout with sidebar
  return <AdminPanelLayout>{children}</AdminPanelLayout>;
}

// Lazy import to avoid loading sidebar on login page
import { AdminSidebar } from '@/components/admin/AdminSidebar';
import { AdminHeader } from '@/components/admin/AdminHeader';
import { AdminAuthGuard } from '@/components/admin/AdminAuthGuard';
import { useAppTheme } from '@/components/shared/AppThemeSwitcher';
import { ActivityTracker } from '@/components/lms/ActivityTracker';
import { useState } from 'react';

function AdminPanelLayout({ children }: { children: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Applies the user's Light / Dark / System choice to <html> (see lib/app-theme)
  useAppTheme();

  return (
    <div>
    <AdminAuthGuard>
      <ActivityTracker />
      <div className="min-h-screen bg-gray-50 text-gray-900 dark:bg-[#0b0f1a] dark:text-gray-100">
        {/* Mobile sidebar overlay */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        {/* Sidebar */}
        <AdminSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

        {/* Main content */}
        <div className="lg:pl-72">
          <AdminHeader onMenuClick={() => setSidebarOpen(true)} />
          <main className="p-4 sm:p-6 lg:p-8">
            {children}
          </main>
        </div>
      </div>
    </AdminAuthGuard>
    </div>
  );
}
