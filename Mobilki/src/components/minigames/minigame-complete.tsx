import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useScreenInsets } from '@/hooks/use-screen-insets';

export function MinigameComplete({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) {
  const insets = useScreenInsets();

  return (
    <ThemedView style={styles.container}>
      <View
        style={[
          styles.safeArea,
          { paddingTop: insets.top + Spacing.four, paddingBottom: insets.bottom + Spacing.four },
        ]}>
        <View style={styles.header}>
          <ThemedText type="title">Gratulacje!</ThemedText>
          <ThemedText type="small" themeColor="textSecondary" style={styles.subtitle}>
            {message}
          </ThemedText>
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={onDismiss}
          style={({ pressed }) => [styles.button, { opacity: pressed ? 0.7 : 1 }]}>
          <ThemedText style={styles.buttonText}>Wyłącz budzik</ThemedText>
        </Pressable>
      </View>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: Spacing.five,
    paddingHorizontal: Spacing.four,
  },
  header: {
    alignItems: 'center',
    gap: Spacing.one,
  },
  subtitle: {
    textAlign: 'center',
  },
  button: {
    alignSelf: 'stretch',
    alignItems: 'center',
    backgroundColor: '#3c87f7',
    borderRadius: 16,
    paddingVertical: Spacing.three,
  },
  buttonText: {
    color: '#ffffff',
    fontWeight: '600',
  },
});
