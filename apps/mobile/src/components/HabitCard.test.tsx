import { render, screen } from '@testing-library/react-native';
import type { Habit } from '@/lib/api/types';
import { I18nProvider } from '@/lib/i18n';
import { kv } from '@/lib/kv';
import { ThemeProvider } from '@/lib/theme';
import { HabitCard } from './HabitCard';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const habit: Habit = {
  dailyGoal: { type: 'minutes', value: 10 },
  timezone: 'Asia/Baku',
  streak: 12,
  bestStreak: 20,
  freezes: 1,
  vacationUntil: null,
  remindersEnabled: true,
  preferredHour: 19,
  today: { date: '2026-11-30', minutes: 6, lessonsCompleted: 0, goalMet: false },
  last7: [],
};

function renderCard(h: Habit, locale: 'ru' | 'en' = 'ru') {
  kv().set('settings.locale', locale);
  return render(
    <ThemeProvider>
      <I18nProvider>
        <HabitCard habit={h} />
      </I18nProvider>
    </ThemeProvider>,
  );
}

describe('<HabitCard />', () => {
  it('shows the streak with a correct Russian plural and the goal progress', async () => {
    await renderCard(habit);
    expect(await screen.findByTestId('streak-count')).toHaveTextContent('12');
    expect(screen.getByText('дней')).toBeTruthy();
    expect(screen.getByText('60%')).toBeTruthy();
    expect(screen.getByText(/6 из 10 мин/)).toBeTruthy();
    expect(screen.getByText('Выполните цель сегодня, чтобы сохранить серию')).toBeTruthy();
  });

  it('renders a frozen day with a snowflake instead of as missed', async () => {
    await renderCard({ ...habit, last7: [{ date: '2026-11-28', goalMet: false, frozen: true }, { date: '2026-11-29', goalMet: false }] });
    expect(await screen.findByTestId('day-frozen-2026-11-28')).toBeTruthy();
    expect(screen.queryByTestId('day-frozen-2026-11-29')).toBeNull();
    expect(screen.getByLabelText('Спасён заморозкой')).toBeTruthy();
  });

  it('shows the done state in English', async () => {
    await renderCard({ ...habit, streak: 1, today: { ...habit.today, minutes: 12, goalMet: true } }, 'en');
    expect(await screen.findByText('day')).toBeTruthy();
    expect(screen.getByText('Today counts — well done!')).toBeTruthy();
  });
});
