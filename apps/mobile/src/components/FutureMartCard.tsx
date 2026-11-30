import { useQuery } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { Button, Card, T } from '@/components/ui';
import { endpoints } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { space } from '@/lib/theme';

const TX = {
  az: { title: 'FutureMart stendi', hint: 'Təlim marketpleysi — sizin şəxsi nüsxəniz. Bag-reportu saytda göndərin.', open: 'Stendi aç', reset: 'Məlumatlarımı sıfırla', resetQ: 'Stenddəki sifarişləriniz və səbətləriniz silinəcək. Davam edilsin?', done: 'Məlumatlar sıfırlandı', err: 'Stend əlçatan deyil, sonra cəhd edin', yes: 'Bəli', no: 'Xeyr' },
  ru: { title: 'Стенд FutureMart', hint: 'Учебный маркетплейс — ваша личная копия. Баг-репорты сдаются на сайте.', open: 'Открыть стенд', reset: 'Сбросить мои данные', resetQ: 'Ваши заказы и корзины на стенде будут удалены. Продолжить?', done: 'Данные сброшены', err: 'Стенд недоступен, попробуйте позже', yes: 'Да', no: 'Нет' },
  en: { title: 'FutureMart stand', hint: 'Training marketplace — your private copy. Submit bug reports on the website.', open: 'Open the stand', reset: 'Reset my data', resetQ: 'Your orders and carts on the stand will be deleted. Continue?', done: 'Data reset', err: 'The stand is unavailable, try later', yes: 'Yes', no: 'No' },
};

/** «Стенд FutureMart» on the lesson screen (lessons with stand tasks only). Opens the stand in the in-app browser. */
export function FutureMartCard({ courseId, lessonId }: { courseId: string; lessonId: string }) {
  const { locale } = useI18n();
  const tx = TX[locale as keyof typeof TX] || TX.az;
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['futuremart', lessonId, locale], queryFn: () => endpoints.futuremartLesson(lessonId, locale), retry: false });
  if (!q.data?.enabled || !q.data.configured) return null;

  const open = async () => {
    setBusy(true);
    try {
      const s = await endpoints.futuremartSession(courseId, locale);
      await WebBrowser.openBrowserAsync(s.url);
    } catch {
      Alert.alert(tx.err);
    } finally {
      setBusy(false);
    }
  };
  const reset = () =>
    Alert.alert(tx.reset, tx.resetQ, [
      { text: tx.no, style: 'cancel' },
      {
        text: tx.yes,
        style: 'destructive',
        onPress: () => {
          endpoints.futuremartReset(courseId).then(() => Alert.alert(tx.done)).catch(() => Alert.alert(tx.err));
        },
      },
    ]);

  return (
    <Card testID="futuremart-card">
      <View style={{ gap: space.sm }}>
        <T v="h3">{tx.title}</T>
        <T v="faint">{tx.hint}</T>
        <Button testID="futuremart-open" title={tx.open} icon="open-outline" loading={busy} onPress={open} />
        {q.data.docsUrl ? <Button small kind="secondary" title="Swagger API" icon="code-slash-outline" onPress={() => WebBrowser.openBrowserAsync(q.data!.docsUrl!)} /> : null}
        <Button small kind="secondary" title={tx.reset} icon="refresh-outline" onPress={reset} />
      </View>
    </Card>
  );
}
