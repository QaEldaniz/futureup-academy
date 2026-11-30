'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import { ArrowLeft, Award, TrendingUp } from 'lucide-react';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

const TYPE_COLORS: Record<string, string> = {
  ASSIGNMENT: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',
  QUIZ: 'bg-secondary-100 text-secondary-700 dark:bg-secondary-900/30 dark:text-secondary-400',
  EXAM: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
  PROJECT: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
  PARTICIPATION: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400',
};

export default function ParentChildGradesPage() {
  const router = useRouter();
  const params = useParams();
  const studentId = params.studentId as string;
  const { token } = useAuthStore();
  const { t, tField } = useLmsT();
  const [data, setData] = useState<any[]>([]);
  const [average, setAverage] = useState(0);
  const [childName, setChildName] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token || !studentId) return;
    Promise.all([
      authFetch(`${API_URL}/api/parent/children/${studentId}/grades`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()),
      authFetch(`${API_URL}/api/parent/children`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()),
    ]).then(([gradesData, childrenData]) => {
      if (gradesData.success) {
        setData(gradesData.data || []);
        setAverage(gradesData.average || 0);
      }
      if (childrenData.success) {
        const child = childrenData.data?.find((c: any) => c.studentId === studentId);
        if (child) setChildName(child.name);
      }
    }).finally(() => setLoading(false));
  }, [token, studentId]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-8 bg-gray-200 dark:bg-gray-800 rounded w-1/3 animate-pulse" />
        <div className="h-64 bg-gray-200 dark:bg-gray-800 rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <button onClick={() => router.push(`/lms/parent/children/${studentId}`)} className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300">
        <ArrowLeft className="w-4 h-4" /> {t('back')} {childName || t('child')}
      </button>

      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{childName || t('child')}{t('childGrades')}</h1>

      {/* Summary */}
      <div className="grid grid-cols-2 gap-4">
        <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-5">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-primary-50 dark:bg-primary-900/20">
              <TrendingUp className="w-6 h-6 text-primary-500" />
            </div>
            <div>
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('averageScore')}</p>
              <p className={`text-3xl font-bold ${average >= 80 ? 'text-green-700 dark:text-green-500' : average >= 60 ? 'text-yellow-700 dark:text-yellow-500' : average > 0 ? 'text-red-600 dark:text-red-500' : 'text-gray-500 dark:text-gray-400'}`}>
                {average > 0 ? `${average}%` : '—'}
              </p>
            </div>
          </div>
        </div>
        <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-5">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-900/20">
              <Award className="w-6 h-6 text-blue-600 dark:text-blue-500" />
            </div>
            <div>
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('totalGrades')}</p>
              <p className="text-3xl font-bold text-gray-900 dark:text-white">{data.length}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Grades list */}
      {data.length === 0 ? (
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-12 text-center">
          <Award className="w-12 h-12 text-gray-500 dark:text-gray-400 mx-auto mb-3" />
          <p className="text-gray-500 dark:text-gray-400">{t('noGradesYet')}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {data.map((g: any) => {
            const pct = Math.round((g.value / g.maxValue) * 100);
            return (
              <div key={g.id} className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4">
                <div className="flex items-center gap-4">
                  <div className={`text-xl font-bold min-w-[60px] text-center ${
                    pct >= 80 ? 'text-green-700 dark:text-green-500' : pct >= 60 ? 'text-yellow-700 dark:text-yellow-500' : 'text-red-600 dark:text-red-500'
                  }`}>
                    {g.value}/{g.maxValue}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <p className="text-sm font-medium text-gray-900 dark:text-white">{tField(g.course, 'title')}</p>
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${TYPE_COLORS[g.type] || ''}`}>
                        {t(`gradeType_${g.type}`)}
                      </span>
                    </div>
                    {g.title && (
                      <p className="text-sm text-gray-700 dark:text-gray-300 mb-1">
                        {g.title}
                        {g.source === 'QUIZ' && <span className="text-xs text-gray-500 dark:text-gray-400"> · {t('gradeAutoQuiz')}</span>}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-500 dark:text-gray-400">
                      {g.lesson && <span>{tField(g.lesson, 'title')}</span>}
                      {g.teacher && <span>{t('by')} {tField(g.teacher, 'name')}</span>}
                      <span>{new Date(g.createdAt).toLocaleDateString()}</span>
                    </div>
                    {g.comment && <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">{g.comment}</p>}
                  </div>
                  <div className="w-16 hidden sm:block">
                    <div className="h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${pct >= 80 ? 'bg-green-500' : pct >= 60 ? 'bg-yellow-500' : 'bg-red-500'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <p className="text-xs text-center mt-0.5 text-gray-500 dark:text-gray-400">{pct}%</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
