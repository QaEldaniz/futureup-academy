/**
 * Visual parts of the quiz results screen: animated score ring, stat tiles, per-question strip
 * and the attempt-history chart. Built on react-native-svg + the Animated API (no native deps).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Easing, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Line, Rect, Text as SvgText } from 'react-native-svg';
import { useI18n } from '@/lib/i18n';
import { useReduceMotion } from '@/lib/motion';
import type { HistoryPoint } from '@/lib/quizVisual';
import { font, radius, space, useTheme } from '@/lib/theme';
import { Icon, T, type IconName } from './ui';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** Ring that fills up to the score while the number counts up (jumps straight there with reduced motion). */
export function ScoreRing({ score, color, children }: { score: number; color: string; children?: ReactNode }) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const size = width < 360 ? 136 : 160;
  const stroke = width < 360 ? 12 : 14;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const target = Math.max(0, Math.min(100, score));
  const [progress] = useState(() => new Animated.Value(0));
  const [shown, setShown] = useState(0);

  useEffect(() => {
    const id = progress.addListener(({ value }) => setShown(Math.round(value)));
    if (reduceMotion) {
      progress.setValue(target);
    } else {
      progress.setValue(0);
      Animated.timing(progress, { toValue: target, duration: 1100, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
    }
    return () => progress.removeListener(id);
  }, [target, reduceMotion, progress]);

  const offset = progress.interpolate({ inputRange: [0, 100], outputRange: [circ, 0] });
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
      accessible accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(target) }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={c.surfaceAlt} strokeWidth={stroke} fill="none" />
        <AnimatedCircle
          cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none"
          strokeDasharray={`${circ} ${circ}`} strokeDashoffset={offset} strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <T testID="results-score" style={{ fontSize: size < 150 ? 34 : 40, lineHeight: size < 150 ? 40 : 48, fontWeight: '800', color, fontVariant: ['tabular-nums'] }}>
        {shown}%
      </T>
      {children}
    </View>
  );
}

/** Small tile: icon, big value, label. Two per row on phones, four on wide screens. */
export function StatTile({ icon, value, label, color, testID }: { icon: IconName; value: string; label: string; color: string; testID?: string }) {
  const { c } = useTheme();
  return (
    <View testID={testID} accessible accessibilityLabel={`${label}: ${value}`}
      style={{ flexGrow: 1, flexBasis: '45%', minWidth: 130, backgroundColor: c.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, padding: space.md, gap: 4 }}>
      <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: c.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={17} color={color} />
      </View>
      <T style={{ fontSize: font.xl, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] }} numberOfLines={1} adjustsFontSizeToFit>{value}</T>
      <T v="small" numberOfLines={1}>{label}</T>
    </View>
  );
}

/** One square per question: green correct, red wrong, grey waiting for the teacher. */
export function AnswerStrip({ items }: { items: { isCorrect: boolean | null }[] }) {
  const { c } = useTheme();
  const { t } = useI18n();
  return (
    <View testID="results-strip" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {items.map((a, i) => {
        const tone = a.isCorrect === true ? { bg: c.successBg, fg: c.success, icon: 'checkmark' as const, state: t('mQzCorrect') }
          : a.isCorrect === false ? { bg: c.dangerBg, fg: c.danger, icon: 'close' as const, state: t('mQzWrong') }
            : { bg: c.surfaceAlt, fg: c.textMuted, icon: 'time-outline' as const, state: t('pendingGrading') };
        return (
          <View key={i} accessible accessibilityLabel={t('mQzStripItem', { n: i + 1, state: tone.state })}
            style={{ width: 36, height: 40, borderRadius: radius.sm, backgroundColor: tone.bg, borderWidth: 1, borderColor: tone.fg, alignItems: 'center', justifyContent: 'center' }}>
            <T style={{ fontSize: 11, fontWeight: '700', color: tone.fg, lineHeight: 13 }}>{i + 1}</T>
            <Icon name={tone.icon} size={14} color={tone.fg} />
          </View>
        );
      })}
    </View>
  );
}

/** Bars of the last attempts (oldest → newest) with a dashed pass line; the current attempt is outlined. */
export function AttemptHistoryChart({ points, passing }: { points: HistoryPoint[]; passing: number | null }) {
  const { c } = useTheme();
  const { t } = useI18n();
  const [w, setW] = useState(0);
  const h = 140;
  const top = 14;
  const bottom = 18;
  const plotH = h - top - bottom;
  const n = points.length;
  const slot = n ? w / n : 0;
  const barW = Math.max(8, Math.min(32, slot * 0.6));
  const y = (s: number) => top + plotH * (1 - s / 100);
  const pass = passing != null && passing > 0 ? Math.min(100, passing) : null;

  return (
    <View testID="results-history" onLayout={(e) => setW(e.nativeEvent.layout.width)}
      accessible accessibilityLabel={t('mQzHistoryA11y', { n, list: points.map((p) => `${p.score}%`).join(', ') })}>
      {w > 0 ? (
        <Svg width={w} height={h}>
          <Line x1={0} x2={w} y1={y(0)} y2={y(0)} stroke={c.border} strokeWidth={1} />
          {points.map((p, i) => {
            const x = slot * i + (slot - barW) / 2;
            const ok = pass == null ? p.score >= 50 : p.score >= pass;
            const fill = ok ? c.success : c.danger;
            const bh = Math.max(3, y(0) - y(p.score));
            return (
              <Rect key={p.id} x={x} y={y(0) - bh} width={barW} height={bh} rx={4}
                fill={fill} fillOpacity={p.current ? 1 : 0.45} stroke={p.current ? c.text : 'none'} strokeWidth={p.current ? 1.5 : 0} />
            );
          })}
          {points.map((p, i) => (
            <SvgText key={`l${p.id}`} x={slot * i + slot / 2} y={h - 4} fontSize={10} fill={p.current ? c.text : c.textFaint}
              fontWeight={p.current ? '700' : '400'} textAnchor="middle">{`${p.score}`}</SvgText>
          ))}
          {pass != null ? (
            <>
              <Line x1={0} x2={w} y1={y(pass)} y2={y(pass)} stroke={c.warning} strokeWidth={1.5} strokeDasharray="5 4" />
              <SvgText x={w - 2} y={y(pass) - 4} fontSize={10} fill={c.warning} textAnchor="end">{t('mQzHistoryPass', { n: pass })}</SvgText>
            </>
          ) : null}
        </Svg>
      ) : <View style={{ height: h }} />}
    </View>
  );
}
