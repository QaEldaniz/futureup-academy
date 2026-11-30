import { Image } from 'expo-image';
import { useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StatusBar, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '@/lib/i18n';
import { radius, space, useTheme } from '@/lib/theme';
import { Icon, T } from './ui';

/**
 * Markdown image: full width of its column, height from the real aspect ratio (known after load),
 * rounded. Tap opens it full screen; on iOS it can be pinch-zoomed (ScrollView zoom), on Android
 * it is shown fitted to the screen (pinch-zoom there would need a gesture library).
 */
export function MdImage({ uri, alt }: { uri: string; alt?: string }) {
  const { c } = useTheme();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [ratio, setRatio] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  if (failed) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: c.surfaceAlt }}>
        <Icon name="image-outline" size={18} color={c.textFaint} />
        <T v="small" style={{ flex: 1 }}>{alt || t('mQzImageFailed')}</T>
      </View>
    );
  }

  return (
    <>
      <Pressable testID="md-image" onPress={() => setOpen(true)} accessibilityRole="imagebutton"
        accessibilityLabel={alt || t('mQzImage')} accessibilityHint={t('mQzImageOpenHint')}
        style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
        <Image
          source={{ uri }}
          onLoad={(e) => { const { width: w, height: h } = e.source; if (w > 0 && h > 0) setRatio(w / h); }}
          onError={() => setFailed(true)}
          contentFit="contain"
          transition={150}
          style={{ width: '100%', aspectRatio: ratio ?? 16 / 9, maxHeight: 420, borderRadius: radius.md, backgroundColor: c.surfaceAlt }}
        />
      </Pressable>
      <Modal visible={open} animationType="fade" transparent={false} onRequestClose={() => setOpen(false)} supportedOrientations={['portrait', 'landscape']}>
        <StatusBar barStyle="light-content" />
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ width, height, alignItems: 'center', justifyContent: 'center' }}
            maximumZoomScale={Platform.OS === 'ios' ? 4 : 1}
            minimumZoomScale={1}
            centerContent
            bouncesZoom
            showsHorizontalScrollIndicator={false}
            showsVerticalScrollIndicator={false}>
            <Image source={{ uri }} contentFit="contain" style={{ width, height }} accessibilityLabel={alt || t('mQzImage')} />
          </ScrollView>
          <Pressable testID="md-image-close" onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel={t('close')} hitSlop={12}
            style={{ position: 'absolute', top: insets.top + space.sm, right: space.lg, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="close" size={24} color="#fff" />
          </Pressable>
          {alt ? (
            <View style={{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + space.lg, paddingHorizontal: space.xl }}>
              <T style={{ color: '#fff', textAlign: 'center' }}>{alt}</T>
            </View>
          ) : null}
        </View>
      </Modal>
    </>
  );
}
