'use client';

import { useLmsT } from '@/hooks/useLmsT';
import { AiCompare } from '@/components/shared/AiCompare';

/** «Сравнение ИИ» in the teacher LMS (teachers: only the courses they teach). */
export default function TeacherAiComparePage() {
  const { locale } = useLmsT();
  return <AiCompare locale={locale} />;
}
