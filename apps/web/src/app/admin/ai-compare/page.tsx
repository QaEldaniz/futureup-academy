'use client';

import { useAuthStore } from '@/stores/auth';
import { AiCompare } from '@/components/shared/AiCompare';

/** «Сравнение ИИ» in the admin panel: SUPER_ADMIN, ADMIN, CEO (the API refuses EDITOR). */
export default function AdminAiComparePage() {
  const { adminLocale } = useAuthStore();
  return <AiCompare locale={adminLocale} />;
}
