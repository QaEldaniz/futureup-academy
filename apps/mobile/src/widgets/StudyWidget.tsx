/**
 * iOS home-screen widget (M4-04): streak, daily goal ring and "Next lesson" that opens the lesson via
 * the futureup:// deep link. Rendered by WidgetKit through expo-widgets; the app pushes the props
 * with updateSnapshot() (lib/widgetBridge.ts) whenever the dashboard loads fresh data.
 *
 * The function body is compiled into the widget extension ('widget' directive): it may only use
 * @expo/ui/swift-ui components/modifiers and must not reference anything outside itself.
 */
import { Gauge, HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { containerBackground, font, foregroundStyle, gaugeStyle, lineLimit, padding, tint, widgetURL } from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

export interface StudyWidgetProps {
  streak: number;
  goalRatio: number;
  goalLabel: string;
  nextTitle: string;
  nextLabel: string;
  url: string;
}

const StudyWidget = (props: StudyWidgetProps, env: WidgetEnvironment) => {
  'widget';
  const small = env.widgetFamily === 'systemSmall';
  return (
    <VStack
      alignment="leading"
      modifiers={[
        containerBackground('#0B1224', 'widget'),
        widgetURL(props.url || 'futureup://'),
        padding({ all: 2 }),
      ]}
    >
      <HStack>
        <Image systemName="flame.fill" modifiers={[foregroundStyle('#F97316')]} />
        <Text modifiers={[font({ size: 22, weight: 'bold', design: 'rounded' }), foregroundStyle('#FFFFFF')]}>{String(props.streak)}</Text>
        <Spacer />
        <Gauge value={Math.max(0, Math.min(1, props.goalRatio))} modifiers={[gaugeStyle('circularCapacity'), tint(props.goalRatio >= 1 ? '#34D399' : '#CC2030')]}>
          <Text>{''}</Text>
        </Gauge>
      </HStack>
      <Text modifiers={[font({ size: 12 }), foregroundStyle('#A9B6D3'), lineLimit(1)]}>{props.goalLabel}</Text>
      <Spacer />
      <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle('#8FA4D6')]}>{props.nextLabel}</Text>
      <Text modifiers={[font({ size: small ? 13 : 15, weight: 'semibold' }), foregroundStyle('#FFFFFF'), lineLimit(2)]}>{props.nextTitle}</Text>
    </VStack>
  );
};

export default createWidget<StudyWidgetProps>('StudyWidget', StudyWidget, {
  streak: 0,
  goalRatio: 0,
  goalLabel: 'FutureUp Academy',
  nextTitle: '—',
  nextLabel: 'Next lesson',
  url: 'futureup://',
});
