import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MinigameProps } from '@/components/minigames/registry';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

const QUESTIONS = [
  {
    question: 'Która technologia służy do tworzenia aplikacji mobilnych Expo?',
    answers: ['React Native', 'Flutter', 'Unity'],
    correct: 0,
  },
  {
    question: 'Który język jest najczęściej używany do pisania komponentów React Native?',
    answers: ['Java', 'TypeScript', 'Python'],
    correct: 1,
  },
  {
    question: 'Do czego służy Expo Router?',
    answers: ['Do nawigacji między ekranami', 'Do testowania baterii', 'Do kompresji zdjęć'],
    correct: 0,
  },
  {
    question: 'Która platforma mobilna należy do Google?',
    answers: ['iOS', 'Android', 'HarmonyOS'],
    correct: 1,
  },
  {
    question: 'Co zwykle jest odpowiedzialne za wygląd i układ ekranu w aplikacji?',
    answers: ['Komponenty interfejsu', 'Działanie magnetometru', 'System plików'],
    correct: 0,
  },
  {
    question: 'Który zapis tworzy ekran w aplikacji Expo Router?',
    answers: ['src/app/index.tsx', 'package.json', 'appstore.json'],
    correct: 0,
  },
] as const;

function shuffleAnswers(answers: readonly string[], correct: number) {
  const entries = answers.map((text, index) => ({ text, isCorrect: index === correct }));

  for (let i = entries.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [entries[i], entries[j]] = [entries[j], entries[i]];
  }

  return entries;
}

export function Quiz({ onSuccess }: MinigameProps) {
  const theme = useTheme();
  const [question] = useState(() => {
    const source = QUESTIONS[Math.floor(Math.random() * QUESTIONS.length)];
    return {
      text: source.question,
      answers: shuffleAnswers(source.answers, source.correct),
    };
  });
  const [selectedAnswer, setSelectedAnswer] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (secondsLeft <= 0) return;

    const timer = setTimeout(() => {
      setSecondsLeft((value) => value - 1);
    }, 1000);

    return () => clearTimeout(timer);
  }, [secondsLeft]);

  function selectAnswer(index: number) {
    if (secondsLeft > 0) return;

    setSelectedAnswer(index);
    if (question.answers[index].isCorrect) {
      onSuccess();
      return;
    }

    setSecondsLeft(30);
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <ThemedText type="title">Quiz</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Wybierz jedną odpowiedź, aby wyłączyć budzik.
          </ThemedText>
        </View>

        <View style={[styles.questionCard, { backgroundColor: theme.backgroundElement }]}>
          <ThemedText type="subtitle" style={styles.question}>
            {question.text}
          </ThemedText>
        </View>

        {secondsLeft > 0 ? (
          <View style={styles.timeout}>
            <ThemedText type="subtitle" style={styles.timeoutText}>
              Zła odpowiedź
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Możesz spróbować ponownie za {secondsLeft} s
            </ThemedText>
          </View>
        ) : null}

        <View style={styles.answers}>
          {question.answers.map((answer, index) => {
            const selected = selectedAnswer === index;
            const disabled = secondsLeft > 0;

            return (
              <Pressable
                key={answer.text}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected, disabled }}
                disabled={disabled}
                onPress={() => selectAnswer(index)}
                style={({ pressed }) => [
                  styles.answer,
                  { backgroundColor: theme.backgroundElement, opacity: disabled ? 0.55 : pressed ? 0.75 : 1 },
                  selected && !disabled && styles.selectedAnswer,
                ]}>
                <View style={[styles.radio, selected && styles.radioSelected]}>
                  {selected ? <View style={styles.radioDot} /> : null}
                </View>
                <ThemedText style={styles.answerText}>{answer.text}</ThemedText>
              </Pressable>
            );
          })}
        </View>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    padding: Spacing.four,
  },
  header: {
    gap: Spacing.one,
  },
  questionCard: {
    marginTop: Spacing.five,
    borderRadius: 8,
    padding: Spacing.four,
  },
  question: {
    textAlign: 'center',
  },
  timeout: {
    alignItems: 'center',
    marginTop: Spacing.four,
  },
  timeoutText: {
    color: '#e5484d',
  },
  answers: {
    gap: Spacing.two,
    marginTop: Spacing.four,
  },
  answer: {
    minHeight: 58,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.three,
  },
  selectedAnswer: {
    borderWidth: 2,
    borderColor: '#3c87f7',
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#7c818a',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: Spacing.two,
  },
  radioSelected: {
    borderColor: '#3c87f7',
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#3c87f7',
  },
  answerText: {
    flex: 1,
  },
});
