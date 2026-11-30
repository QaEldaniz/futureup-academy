'use client';

import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, Cell,
} from 'recharts';

export interface HistoryPoint {
  id: string;
  score: number;
  date: string | null;
}

interface Props {
  points: HistoryPoint[]; // oldest → newest
  currentId: string | null;
  passMark: number | null;
  t: (key: string, params?: Record<string, string | number>) => string;
}

const PASS = '#22c55e';
const MID = '#f59e0b';
const LOW = '#ef4444';

function barColor(score: number, passMark: number | null) {
  if (score >= (passMark ?? 70)) return PASS;
  return score >= 50 ? MID : LOW;
}

/** Scores of the student's last attempts on one quiz, with the passing line. */
export default function QuizHistoryChart({ points, currentId, passMark, t }: Props) {
  const data = points.map((p, i) => ({ ...p, label: String(i + 1), n: i + 1 }));

  return (
    <div>
      {passMark != null && (
        <p className="flex items-center gap-1.5 text-[11px] text-gray-500 dark:text-gray-400 mb-1">
          <span className="inline-block w-5 border-t-2 border-dashed" style={{ borderColor: PASS }} aria-hidden="true" />
          {t('quizHistoryPassLine', { n: passMark })}
        </p>
      )}
      <div className="h-48 sm:h-56 text-gray-200 dark:text-gray-700">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 16, right: 8, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#9ca3af' }} axisLine={false} tickLine={false} />
            <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={{ fontSize: 11, fill: '#9ca3af' }} axisLine={false} tickLine={false} />
            <Tooltip
              cursor={{ fill: 'rgba(148,163,184,0.12)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const p = payload[0].payload as (typeof data)[number];
                return (
                  <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 shadow-xl text-xs">
                    <p className="text-gray-700 dark:text-gray-300 font-medium">
                      {t('quizHistoryAttempt', { n: p.n })}
                      {p.id === currentId && <span className="text-primary-500 dark:text-primary-300"> · {t('quizHistoryThis')}</span>}
                    </p>
                    <p className="text-gray-900 dark:text-white font-bold text-sm">{p.score}%</p>
                    {p.date && <p className="text-gray-500 dark:text-gray-400">{new Date(p.date).toLocaleDateString()}</p>}
                  </div>
                );
              }}
            />
            {passMark != null && (
              <ReferenceLine
                y={passMark}
                stroke={PASS}
                strokeDasharray="5 4"
              />
            )}
            <Bar dataKey="score" radius={[6, 6, 0, 0]} maxBarSize={36} isAnimationActive={false}>
              {data.map((p) => (
                <Cell
                  key={p.id}
                  fill={barColor(p.score, passMark)}
                fillOpacity={p.id === currentId ? 1 : 0.45}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
    </div>
  );
}
