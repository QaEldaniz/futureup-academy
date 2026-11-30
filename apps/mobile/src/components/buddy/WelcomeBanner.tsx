/**
 * "For FutureUp Academy students — welcome, <first name>!" on the dashboard, until the student
 * closes it (remembered per student on this phone).
 */
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Button, Icon, T } from '@/components/ui';
import { useBuddy } from '@/lib/buddy/BuddyProvider';
import { firstNameOf } from '@/lib/buddy/rules';
import { firstRun } from '@/lib/buddy/store';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { brand, radius, space, useTheme } from '@/lib/theme';
import { Robot } from './Robot';

export function WelcomeBanner() {
  const { user } = useSession();
  const id = user?.id ?? '';
  const [hidden, setHidden] = useState(() => !id || firstRun.welcomeDismissed(id));
  const [shownFor, setShownFor] = useState(id);
  // another student signed in on this phone: re-read their own flag
  if (shownFor !== id) {
    setShownFor(id);
    setHidden(!id || firstRun.welcomeDismissed(id));
  }
  if (hidden || !id) return null;
  return <Banner name={firstNameOf(user?.name)} onClose={() => { firstRun.dismissWelcome(id); setHidden(true); }} />;
}

function Banner({ name, onClose }: { name: string; onClose: () => void }) {
  const { c } = useTheme();
  const { t } = useI18n();
  const { openOnboarding } = useBuddy();
  const fg = '#FFFFFF';
  return (
    <View testID="welcome-banner" accessibilityRole="summary" style={{
      borderRadius: radius.lg, padding: space.lg, paddingRight: space.xl + space.md, gap: space.sm, overflow: 'hidden',
      backgroundColor: brand.navy500, borderWidth: 1, borderColor: c.scheme === 'dark' ? c.border : brand.navy400,
    }}>
      {/* decorative red stripe */}
      <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 5, backgroundColor: brand.red500 }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Robot size={44} bodyColor={brand.navy300} />
        <View style={{ flex: 1, gap: 2 }}>
          <T v="label" color={brand.navy100}>{t('mWelcomeFor')}</T>
          <T v="h3" color={fg} testID="welcome-title">{name ? t('mWelcomeTitle', { name }) : t('mWelcomeTitleNoName')}</T>
        </View>
      </View>
      <T v="muted" color={brand.navy50}>{t('mWelcomeText')}</T>
      <Button small kind="secondary" icon="information-circle-outline" title={t('mWelcomeHowItWorks')} onPress={openOnboarding}
        style={{ alignSelf: 'flex-start' }} testID="welcome-how" />
      <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t('mWelcomeDismiss')} hitSlop={10} testID="welcome-close"
        style={{ position: 'absolute', top: space.sm, right: space.sm, width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="close" size={20} color={brand.navy100} />
      </Pressable>
    </View>
  );
}
