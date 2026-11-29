import { getEmbedUrl, getGoogleCard, googleKindLabel } from '@shared/types/lms/google-links';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { ActivityIndicator, useWindowDimensions, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { Material } from '@/lib/api/types';
import { useI18n } from '@/lib/i18n';
import { radius, space, useTheme } from '@/lib/theme';
import { Button, Card, Icon, Row, T } from './ui';

/** Google files open in the Google app when installed (universal link), otherwise in the browser. */
export function openExternal(url: string) {
  if (/^https:\/\/(docs|drive)\.google\.com\//.test(url)) {
    Linking.openURL(url).catch(() => WebBrowser.openBrowserAsync(url));
  } else {
    WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url));
  }
}

/**
 * One lesson material: Google Slides / YouTube / Drive preview in a WebView (Slides via /embed,
 * swipe through slides), Docs / Sheets / Forms as an "Open / Make a copy" card, anything else
 * as an "Open" button. Every embed has an "Open in browser" fallback.
 */
export function MaterialViewer({ material }: { material: Material }) {
  const { t } = useI18n();
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const embed = getEmbedUrl(material.url);
  const card = embed ? null : getGoogleCard(material.url);

  if (embed && !failed) {
    const isSlides = embed.includes('/presentation/');
    const h = Math.round((width - 2 * space.lg) * (isSlides ? 0.6 : 0.5625)) + (isSlides ? 36 : 0);
    return (
      <View style={{ gap: space.sm }}>
        <View testID="material-embed" style={{ height: h, borderRadius: radius.md, overflow: 'hidden', backgroundColor: '#000' }}>
          <WebView
            source={{ uri: embed }}
            style={{ flex: 1, backgroundColor: '#000' }}
            allowsFullscreenVideo
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction
            setSupportMultipleWindows={false}
            onLoadEnd={() => setLoading(false)}
            onError={() => setFailed(true)}
            onHttpError={(e) => { if (e.nativeEvent.statusCode >= 400) setFailed(true); }}
            onShouldStartLoadWithRequest={(req) => {
              // keep navigation inside Google / YouTube embeds; other links go to the browser
              // (sub-frames such as Google's own iframes always load)
              if (req.isTopFrame === false || req.url === embed || /^(https:\/\/([a-z0-9-]+\.)*(google|gstatic|googleusercontent|youtube|youtube-nocookie|ytimg)\.com|about:blank|data:|blob:)/.test(req.url)) return true;
              openExternal(req.url);
              return false;
            }}
          />
          {loading ? <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color="#fff" /></View> : null}
        </View>
        <Button title={t('mOpenInBrowser')} icon="open-outline" kind="ghost" small onPress={() => openExternal(material.url)} />
      </View>
    );
  }

  if (card) {
    return (
      <Card testID="material-card" style={{ alignItems: 'center' }}>
        <Icon name="document-text-outline" size={36} color={c.accent} />
        <T v="label">{t(googleKindLabel[card.kind])}</T>
        <T v="h3" style={{ textAlign: 'center' }}>{material.title}</T>
        <T v="muted" style={{ textAlign: 'center' }}>{t(card.copyUrl ? 'materialExternalHint' : 'materialExternalHintNoCopy')}</T>
        <Row gap={space.md} style={{ marginTop: space.sm }}>
          <Button title={t('materialOpen')} icon="open-outline" onPress={() => openExternal(card.openUrl)} />
          {card.copyUrl ? <Button title={t('materialMakeCopy')} icon="copy-outline" kind="secondary" onPress={() => openExternal(card.copyUrl!)} /> : null}
        </Row>
      </Card>
    );
  }

  return (
    <Card style={{ alignItems: 'center' }}>
      <Icon name="link-outline" size={32} color={c.accent} />
      <T v="h3" style={{ textAlign: 'center' }}>{material.title}</T>
      <Button title={t('openMaterial')} icon="open-outline" onPress={() => openExternal(material.url)} />
    </Card>
  );
}
