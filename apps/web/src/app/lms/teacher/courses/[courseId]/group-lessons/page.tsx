'use client';

import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import { GroupLessonsManager } from '@/components/lms/GroupLessonsManager';

export default function GroupLessonsPage() {
  const router = useRouter();
  const params = useParams();
  const courseId = params.courseId as string;
  const { user } = useAuthStore();
  const { t } = useLmsT();
  // EDITOR admins see the page read-only (the API refuses their changes too)
  const isEditor = user?.type === 'admin' && (user?.role === 'EDITOR' || user?.role === 'CEO');

  return (
    <div className="space-y-6">
      <button onClick={() => router.push(`/lms/teacher/courses/${courseId}`)} className="flex items-center gap-2 py-2.5 -my-2.5 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-600 transition-colors">
        <ArrowLeft className="w-4 h-4" /> {t('backToCourse')}
      </button>
      <GroupLessonsManager courseId={courseId} readOnly={isEditor} canViewAs={!isEditor} />
    </div>
  );
}
