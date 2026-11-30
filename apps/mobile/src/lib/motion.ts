import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** true when the user asked the OS to reduce motion: animations then jump to their end state. */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (alive) setReduce(v); }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => { alive = false; sub?.remove(); };
  }, []);
  return reduce;
}
