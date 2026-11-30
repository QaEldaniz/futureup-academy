import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/lib/i18n';
import { kv } from '@/lib/kv';
import { ThemeProvider } from '@/lib/theme';
import { AnswerStrip, ScoreRing, StatTile } from './QuizResultVisuals';

function wrap(node: ReactNode) {
  kv().set('settings.locale', 'en');
  return render(<ThemeProvider><I18nProvider>{node}</I18nProvider></ThemeProvider>);
}

describe('quiz result visuals', () => {
  it('labels every question of the strip for screen readers', async () => {
    await wrap(<AnswerStrip items={[{ isCorrect: true }, { isCorrect: false }, { isCorrect: null }]} />);
    expect(await screen.findByLabelText('Question 1: Correct')).toBeTruthy();
    expect(screen.getByLabelText('Question 2: Wrong')).toBeTruthy();
    expect(screen.getByLabelText(/^Question 3: /)).toBeTruthy();
  });

  it('renders the score ring and a stat tile', async () => {
    await wrap(<><ScoreRing score={85} color="#0f0" /><StatTile icon="time-outline" color="#00f" value="4m 05s" label="Time" /></>);
    expect(await screen.findByTestId('results-score')).toBeTruthy();
    expect(screen.getByLabelText('Time: 4m 05s')).toBeTruthy();
  });
});
