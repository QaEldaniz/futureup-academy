import { Ionicons } from '@expo/vector-icons';
import { type ComponentProps, type ComponentRef, type ReactNode, type Ref } from 'react';
import {
  ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View,
  type PressableProps, type StyleProp, type TextInputProps, type TextProps, type TextStyle, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isApiError } from '@/lib/api/errors';
import { useI18n } from '@/lib/i18n';
import { font, radius, space, useTheme } from '@/lib/theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export const Icon = Ionicons;

type Variant = 'title' | 'h2' | 'h3' | 'body' | 'muted' | 'small' | 'faint' | 'label';

export function T({ v = 'body', style, color, ...rest }: TextProps & { v?: Variant; color?: string }) {
  const { c } = useTheme();
  const base: Record<Variant, TextStyle> = {
    title: { fontSize: font.xxl, fontWeight: '800', color: c.text, letterSpacing: -0.4 },
    h2: { fontSize: font.xl, fontWeight: '700', color: c.text },
    h3: { fontSize: font.md, fontWeight: '700', color: c.text },
    body: { fontSize: font.md, color: c.text, lineHeight: 22 },
    muted: { fontSize: font.sm, color: c.textMuted, lineHeight: 20 },
    small: { fontSize: font.xs, color: c.textMuted },
    faint: { fontSize: font.xs, color: c.textFaint },
    label: { fontSize: font.xs, fontWeight: '700', color: c.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 },
  };
  return <Text {...rest} style={[base[v], color ? { color } : null, style]} />;
}

export function Screen({
  children, scroll = true, refreshing, onRefresh, padded = true, style, testID, edges = 'none',
}: {
  children: ReactNode;
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  padded?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  /** 'top' for screens without a native header */
  edges?: 'none' | 'top';
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const pad: ViewStyle = {
    padding: padded ? space.lg : 0,
    paddingTop: (padded ? space.lg : 0) + (edges === 'top' ? insets.top : 0),
    paddingBottom: space.xxl + insets.bottom,
    gap: space.lg,
  };
  if (!scroll) return <View testID={testID} style={[{ flex: 1, backgroundColor: c.bg }, pad, style]}>{children}</View>;
  return (
    <ScrollView
      testID={testID}
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={[pad, style]}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={c.textMuted} /> : undefined}
    >
      {children}
    </ScrollView>
  );
}

export function Card({ children, style, onPress, testID, accessibilityLabel }: {
  children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; testID?: string; accessibilityLabel?: string;
}) {
  const { c } = useTheme();
  const s: ViewStyle = { backgroundColor: c.surface, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, padding: space.lg, gap: space.sm };
  if (!onPress) return <View testID={testID} style={[s, style]}>{children}</View>;
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress}
      style={({ pressed }) => [s, pressed && { opacity: 0.85 }, style]}>
      {children}
    </Pressable>
  );
}

type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';

export function Button({ title, onPress, kind = 'primary', icon, loading, disabled, style, testID, small, ...rest }: {
  title: string; onPress?: () => void; kind?: ButtonKind; icon?: IconName; loading?: boolean; disabled?: boolean;
  style?: StyleProp<ViewStyle>; testID?: string; small?: boolean;
} & Omit<PressableProps, 'style' | 'onPress' | 'children'>) {
  const { c } = useTheme();
  const bg: Record<ButtonKind, string> = { primary: c.primary, secondary: c.surfaceAlt, ghost: 'transparent', danger: c.dangerBg, success: c.successBg };
  const fg: Record<ButtonKind, string> = { primary: c.onPrimary, secondary: c.text, ghost: c.accent, danger: c.danger, success: c.success };
  const off = disabled || loading;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [{
        backgroundColor: bg[kind], borderRadius: radius.md, minHeight: small ? 36 : 48,
        paddingHorizontal: small ? space.md : space.lg, flexDirection: 'row', alignItems: 'center',
        justifyContent: 'center', gap: space.sm, opacity: off ? 0.55 : pressed ? 0.85 : 1,
        borderWidth: kind === 'secondary' ? StyleSheet.hairlineWidth : 0, borderColor: c.border,
      }, style]}
      {...rest}
    >
      {loading ? <ActivityIndicator color={fg[kind]} /> : icon ? <Icon name={icon} size={small ? 16 : 18} color={fg[kind]} /> : null}
      <Text style={{ color: fg[kind], fontWeight: '700', fontSize: small ? font.sm : font.md }} numberOfLines={1}>{title}</Text>
    </Pressable>
  );
}

export type TextInputRef = ComponentRef<typeof TextInput>;

export function Input({ label, error, hint, style, ref, ...rest }: TextInputProps & {
  label?: string; error?: string | null; hint?: string; ref?: Ref<TextInputRef>;
}) {
    const { c } = useTheme();
    return (
      <View style={{ gap: 6 }}>
        {label ? <T v="small" style={{ fontWeight: '600' }}>{label}</T> : null}
        <TextInput
          ref={ref}
          placeholderTextColor={c.textFaint}
          {...rest}
          style={[{
            backgroundColor: c.surfaceAlt, color: c.text, borderRadius: radius.md, paddingHorizontal: space.md,
            paddingVertical: rest.multiline ? space.md : 0, minHeight: 48, fontSize: font.md,
            borderWidth: 1, borderColor: error ? c.danger : c.border, textAlignVertical: rest.multiline ? 'top' : 'center',
          }, style]}
        />
        {error ? <T v="small" color={c.danger}>{error}</T> : hint ? <T v="faint">{hint}</T> : null}
      </View>
    );
}

export function ProgressBar({ value, height = 8, color }: { value: number; height?: number; color?: string }) {
  const { c } = useTheme();
  const pct = Math.max(0, Math.min(100, value));
  return (
    <View style={{ height, borderRadius: height, backgroundColor: c.surfaceAlt, overflow: 'hidden' }}
      accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}>
      <View style={{ width: `${pct}%`, height, borderRadius: height, backgroundColor: color ?? c.primary }} />
    </View>
  );
}

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export function Pill({ label, tone = 'neutral', icon, testID }: { label: string; tone?: Tone; icon?: IconName; testID?: string }) {
  const { c } = useTheme();
  const map: Record<Tone, [string, string]> = {
    neutral: [c.surfaceAlt, c.textMuted],
    success: [c.successBg, c.success],
    warning: [c.warningBg, c.warning],
    danger: [c.dangerBg, c.danger],
    info: [c.infoBg, c.info],
  };
  const [bg, fg] = map[tone];
  return (
    <View testID={testID} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', backgroundColor: bg, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
      {icon ? <Icon name={icon} size={12} color={fg} /> : null}
      <Text style={{ color: fg, fontSize: font.xs, fontWeight: '700' }} numberOfLines={1}>{label}</Text>
    </View>
  );
}

export function Row({ children, style, gap = space.sm }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}

export function SectionTitle({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  const { c } = useTheme();
  return (
    <Row style={{ justifyContent: 'space-between', marginTop: space.sm }}>
      <T v="h3">{title}</T>
      {action ? <Pressable onPress={onAction} hitSlop={10}><T v="small" color={c.accent} style={{ fontWeight: '700' }}>{action}</T></Pressable> : null}
    </Row>
  );
}

export function Segmented<K extends string>({ value, options, onChange, testID }: {
  value: K; options: { key: K; label: string }[]; onChange: (k: K) => void; testID?: string;
}) {
  const { c } = useTheme();
  return (
    <View testID={testID} style={{ flexDirection: 'row', backgroundColor: c.surfaceAlt, borderRadius: radius.md, padding: 3 }}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable key={o.key} testID={testID ? `${testID}-${o.key}` : undefined} onPress={() => onChange(o.key)} accessibilityRole="tab" accessibilityState={{ selected: on }}
            style={{ flex: 1, paddingVertical: 8, borderRadius: radius.sm, backgroundColor: on ? c.surface : 'transparent', alignItems: 'center' }}>
            <Text style={{ color: on ? c.text : c.textMuted, fontWeight: on ? '700' : '500', fontSize: font.sm }} numberOfLines={1}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function LoadingView() {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg, padding: space.xl }}>
      <ActivityIndicator color={c.textMuted} size="large" />
    </View>
  );
}

export function EmptyView({ icon = 'albums-outline', title, text, children }: { icon?: IconName; title: string; text?: string; children?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: space.xxl, gap: space.sm }}>
      <Icon name={icon} size={44} color={c.textFaint} />
      <T v="h3" style={{ textAlign: 'center' }}>{title}</T>
      {text ? <T v="muted" style={{ textAlign: 'center', maxWidth: 320 }}>{text}</T> : null}
      {children}
    </View>
  );
}

/** Error state; a network error shows the "no internet" variant. */
export function ErrorView({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  const { c } = useTheme();
  const offline = isApiError(error) && error.isNetwork;
  const locked = isApiError(error) && error.code === 'LOCKED_CONTENT';
  const notFound = isApiError(error) && (error.status === 404 || (error.status === 403 && !locked));
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.md, backgroundColor: c.bg }}>
      <Icon name={offline ? 'cloud-offline-outline' : locked ? 'lock-closed-outline' : 'alert-circle-outline'} size={48} color={c.textFaint} />
      <T v="h3" style={{ textAlign: 'center' }}>
        {offline ? t('mOfflineTitle') : locked ? t('lessonLockedTitle') : notFound ? t('mNotFound') : t('somethingWentWrong')}
      </T>
      <T v="muted" style={{ textAlign: 'center' }}>
        {offline ? t('mOfflineText') : locked ? t('lessonLockedText') : t('mTryAgainLater')}
      </T>
      {onRetry && !locked ? <Button title={t('mRetry')} icon="refresh" kind="secondary" onPress={onRetry} /> : null}
    </View>
  );
}

export function Divider() {
  const { c } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border }} />;
}

export function ListRow({ icon, title, subtitle, right, onPress, testID, danger }: {
  icon?: IconName; title: string; subtitle?: string; right?: ReactNode; onPress?: () => void; testID?: string; danger?: boolean;
}) {
  const { c } = useTheme();
  return (
    <Pressable testID={testID} onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, opacity: pressed ? 0.7 : 1 }]}>
      {icon ? <Icon name={icon} size={20} color={danger ? c.danger : c.textMuted} /> : null}
      <View style={{ flex: 1 }}>
        <T style={danger ? { color: c.danger } : undefined}>{title}</T>
        {subtitle ? <T v="small">{subtitle}</T> : null}
      </View>
      {right ?? (onPress ? <Icon name="chevron-forward" size={18} color={c.textFaint} /> : null)}
    </Pressable>
  );
}
