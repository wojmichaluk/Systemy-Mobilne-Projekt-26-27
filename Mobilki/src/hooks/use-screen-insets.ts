import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';

export function useScreenInsets() {
  const insets = useSafeAreaInsets();
  const fallback = initialWindowMetrics?.insets;

  return {
    top: Math.max(insets.top, fallback?.top ?? 0),
    bottom: Math.max(insets.bottom, fallback?.bottom ?? 0),
    left: Math.max(insets.left, fallback?.left ?? 0),
    right: Math.max(insets.right, fallback?.right ?? 0),
  };
}
