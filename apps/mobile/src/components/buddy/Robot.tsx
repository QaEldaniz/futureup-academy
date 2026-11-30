/**
 * The buddy robot, drawn with plain Views (no images, no native deps) and animated with the
 * built-in Animated API on the native driver: an idle bob and a blink; while it speaks the mouth
 * "talks" and the antenna light pulses. With reduce motion on it stands still.
 */
import { useEffect, useState } from 'react';
import { Animated, Easing, View } from 'react-native';
import { useReduceMotion } from '@/lib/motion';
import { brand, useTheme } from '@/lib/theme';

export function Robot({ size = 56, speaking = false, bodyColor }: { size?: number; speaking?: boolean; bodyColor?: string }) {
  const { c } = useTheme();
  const reduce = useReduceMotion();
  const [bob] = useState(() => new Animated.Value(0));
  const [blink] = useState(() => new Animated.Value(1));
  const [talk] = useState(() => new Animated.Value(0));

  // idle bob + blink
  useEffect(() => {
    if (reduce) { bob.setValue(0); blink.setValue(1); return; }
    const bobLoop = Animated.loop(Animated.sequence([
      Animated.timing(bob, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(bob, { toValue: 0, duration: 1400, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    const blinkLoop = Animated.loop(Animated.sequence([
      Animated.delay(3200),
      Animated.timing(blink, { toValue: 0.1, duration: 90, useNativeDriver: true }),
      Animated.timing(blink, { toValue: 1, duration: 120, useNativeDriver: true }),
    ]));
    bobLoop.start();
    blinkLoop.start();
    return () => { bobLoop.stop(); blinkLoop.stop(); };
  }, [reduce, bob, blink]);

  // speaking
  useEffect(() => {
    if (!speaking || reduce) { talk.setValue(0); return; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(talk, { toValue: 1, duration: 160, useNativeDriver: true }),
      Animated.timing(talk, { toValue: 0.2, duration: 140, useNativeDriver: true }),
      Animated.timing(talk, { toValue: 0.8, duration: 170, useNativeDriver: true }),
      Animated.timing(talk, { toValue: 0, duration: 200, useNativeDriver: true }),
    ]), { iterations: 4 });
    loop.start();
    return () => loop.stop();
  }, [speaking, reduce, talk]);

  const u = size / 56; // unit scale
  const head = { w: 44 * u, h: 34 * u };
  const body = bodyColor ?? (c.scheme === 'dark' ? brand.navy400 : brand.navy500);
  const face = c.scheme === 'dark' ? brand.navy900 : brand.navy700;
  const eye = '#7FE3FF';
  const translateY = bob.interpolate({ inputRange: [0, 1], outputRange: [0, -4 * u] });
  const mouthScale = talk.interpolate({ inputRange: [0, 1], outputRange: [1, 2.6] });
  const lightScale = talk.interpolate({ inputRange: [0, 1], outputRange: [1, 1.45] });

  return (
    <Animated.View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'flex-end', transform: [{ translateY }] }}
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {/* antenna */}
      <Animated.View style={{
        width: 9 * u, height: 9 * u, borderRadius: 5 * u, backgroundColor: speaking ? brand.red400 : brand.red500,
        transform: [{ scale: lightScale }],
      }} />
      <View style={{ width: 2 * u, height: 6 * u, backgroundColor: body }} />
      {/* head */}
      <View style={{
        width: head.w, height: head.h, borderRadius: 12 * u, backgroundColor: body, alignItems: 'center', justifyContent: 'center',
        shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 6,
      }}>
        {/* ears */}
        <View style={{ position: 'absolute', left: -4 * u, top: 11 * u, width: 5 * u, height: 12 * u, borderRadius: 3 * u, backgroundColor: brand.red500 }} />
        <View style={{ position: 'absolute', right: -4 * u, top: 11 * u, width: 5 * u, height: 12 * u, borderRadius: 3 * u, backgroundColor: brand.red500 }} />
        {/* face screen */}
        <View style={{ width: 34 * u, height: 24 * u, borderRadius: 8 * u, backgroundColor: face, alignItems: 'center', justifyContent: 'center', gap: 3 * u }}>
          <View style={{ flexDirection: 'row', gap: 9 * u }}>
            <Animated.View style={{ width: 6 * u, height: 7 * u, borderRadius: 3 * u, backgroundColor: eye, transform: [{ scaleY: blink }] }} />
            <Animated.View style={{ width: 6 * u, height: 7 * u, borderRadius: 3 * u, backgroundColor: eye, transform: [{ scaleY: blink }] }} />
          </View>
          <Animated.View style={{ width: 10 * u, height: 2.5 * u, borderRadius: 2 * u, backgroundColor: eye, transform: [{ scaleY: mouthScale }] }} />
        </View>
      </View>
    </Animated.View>
  );
}
