'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { useAuthStore } from '@/stores/auth';
import {
  GOAL_CHOICES, MAX_VACATION_DAYS, addDays, browserTimeZone, markTimezoneChosen, onVacation,
  type HabitPatch, type useHabit,
} from './useHabit';
import { hourLabel } from './format';

type HabitState = ReturnType<typeof useHabit>;

function timeZones(extra: (string | null)[]): string[] {
  let list: string[] = [];
  try {
    list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') || [];
  } catch { /* old browser */ }
  const all = new Set(list);
  for (const z of extra) if (z) all.add(z);
  return [...all].sort();
}

function Switch({ checked, onChange, disabled, label, id }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string; id: string }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 disabled:opacity-50 disabled:cursor-not-allowed ${checked ? 'bg-green-500' : 'bg-gray-300 dark:bg-gray-700'}`}
    >
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : 'translate-x-0.5'}`} />
    </button>
  );
}

/**
 * Daily goal / reminders / timezone / vacation settings. Every control saves at once
 * (PUT /api/student/habit, optimistic with rollback — see useHabit).
 */
export function HabitSettings({ state, readOnly = false }: { state: HabitState; readOnly?: boolean }) {
  const { t, locale } = useLmsT();
  const studentId = useAuthStore((s) => s.user?.id);
  const { habit, update, saving, error } = state;
  const [saved, setSaved] = useState(false);
  const [vacDate, setVacDate] = useState('');
  const deviceTz = useMemo(() => browserTimeZone(), []);
  const zones = useMemo(() => timeZones([habit?.timezone ?? null, deviceTz]), [habit?.timezone, deviceTz]);

  useEffect(() => {
    if (habit) setVacDate(habit.vacationUntil || '');
  }, [habit?.vacationUntil]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 2000);
    return () => clearTimeout(timer);
  }, [saved]);

  if (!habit) return null;
  const disabled = readOnly;
  const today = habit.today.date;
  const maxVacation = addDays(today, MAX_VACATION_DAYS);
  const vacation = onVacation(habit);

  const save = async (patch: HabitPatch) => {
    if (disabled) return;
    setSaved(false);
    if (await update(patch)) setSaved(true);
  };

  const setTimezone = (tz: string) => {
    markTimezoneChosen(studentId); // a chosen timezone is never auto-replaced
    save({ timezone: tz });
  };

  const setVacation = (on: boolean) => {
    if (on) {
      const until = vacDate && vacDate >= today && vacDate <= maxVacation ? vacDate : addDays(today, 7);
      setVacDate(until);
      save({ vacationUntil: until });
    } else {
      save({ vacationUntil: null });
    }
  };

  const label = 'block text-sm font-semibold text-gray-900 dark:text-white';
  const hint = 'mt-1 text-xs text-gray-500 dark:text-gray-400';
  const field = 'mt-2 w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-3 py-2.5 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-400 disabled:opacity-50';

  return (
    <div className="space-y-6" data-testid="habit-settings">
      {/* Daily goal */}
      <fieldset disabled={disabled}>
        <legend className={label}>{t('habTitle')}</legend>
        <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2" role="radiogroup" aria-label={t('habTitle')}>
          {GOAL_CHOICES.map((g) => {
            const active = habit.dailyGoal.type === g.type && habit.dailyGoal.value === g.value;
            return (
              <button
                key={`${g.type}-${g.value}`}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => !active && save({ dailyGoal: g })}
                className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                  active
                    ? 'border-accent-500 bg-accent-500/10 text-accent-600 dark:text-accent-400'
                    : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600'
                }`}
              >
                {g.type === 'lessons' ? t('habGoalLesson') : t('habGoalMinutes', { n: g.value })}
              </button>
            );
          })}
        </div>
        <p className={hint}>{t('habGoalHint')}</p>
      </fieldset>

      {/* Reminders */}
      <div>
        <div className="flex items-start justify-between gap-4">
          <div>
            <label htmlFor="hab-reminders" className={label}>{t('habReminders')}</label>
            <p className={hint}>{t('habRemindersHint')}</p>
          </div>
          <Switch id="hab-reminders" label={t('habReminders')} checked={habit.remindersEnabled} disabled={disabled} onChange={(v) => save({ remindersEnabled: v })} />
        </div>
        <label htmlFor="hab-hour" className="mt-3 block text-xs font-medium text-gray-600 dark:text-gray-400">{t('habReminderHour')}</label>
        <select
          id="hab-hour"
          className={field}
          disabled={disabled || !habit.remindersEnabled}
          value={habit.preferredHour === null ? '' : String(habit.preferredHour)}
          onChange={(e) => save({ preferredHour: e.target.value === '' ? null : Number(e.target.value) })}
        >
          <option value="">{t('habReminderAuto')}{habit.preferredHour === null ? ` (~${hourLabel(habit.reminderHour)})` : ''}</option>
          {Array.from({ length: 24 }, (_, h) => (
            <option key={h} value={h}>{hourLabel(h)}</option>
          ))}
        </select>
      </div>

      {/* Timezone */}
      <div>
        <label htmlFor="hab-tz" className={label}>{t('habTimezone')}</label>
        <select id="hab-tz" className={field} disabled={disabled} value={habit.timezone} onChange={(e) => setTimezone(e.target.value)}>
          {zones.map((z) => (
            <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>
          ))}
        </select>
        <p className={hint}>{t('habTimezoneHint')}</p>
        {deviceTz && deviceTz !== habit.timezone && (
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-gray-500 dark:text-gray-400">
            {t('habTimezoneDevice', { tz: deviceTz.replace(/_/g, ' ') })}
            <button type="button" disabled={disabled} onClick={() => setTimezone(deviceTz)} className="font-semibold text-primary-600 dark:text-primary-300 hover:underline disabled:opacity-50">
              {t('habTimezoneUse')}
            </button>
          </p>
        )}
      </div>

      {/* Vacation */}
      <div>
        <div className="flex items-start justify-between gap-4">
          <div>
            <label htmlFor="hab-vacation" className={label}>{t('habVacation')}</label>
            <p className={hint}>{t('habVacationHint')}</p>
          </div>
          <Switch id="hab-vacation" label={t('habVacation')} checked={vacation} disabled={disabled} onChange={setVacation} />
        </div>
        {vacation && (
          <>
            <label htmlFor="hab-vacation-until" className="mt-3 block text-xs font-medium text-gray-600 dark:text-gray-400">{t('habVacationUntilLabel')}</label>
            <input
              id="hab-vacation-until"
              type="date"
              className={field}
              disabled={disabled}
              min={today}
              max={maxVacation}
              value={vacDate}
              onChange={(e) => {
                const v = e.target.value;
                setVacDate(v);
                if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v >= today && v <= maxVacation && v !== habit.vacationUntil) save({ vacationUntil: v });
              }}
            />
          </>
        )}
      </div>

      <div className="min-h-5 text-xs" aria-live="polite">
        {saving ? (
          <span className="inline-flex items-center gap-1 text-gray-500 dark:text-gray-400"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {t('saving')}</span>
        ) : error ? (
          <span className="text-red-600 dark:text-red-400" role="alert">{t('habSaveError')}</span>
        ) : saved ? (
          <span className="inline-flex items-center gap-1 text-green-600 dark:text-green-400"><Check className="w-3.5 h-3.5" /> {t('habSaved')}</span>
        ) : null}
      </div>
      {readOnly && <p className="text-xs text-gray-500 dark:text-gray-400">{t('vaDisabledHint')}</p>}
    </div>
  );
}
