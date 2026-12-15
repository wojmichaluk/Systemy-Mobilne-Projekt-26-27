import { useEffect, useRef, useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { MinigameComplete } from '@/components/minigames/minigame-complete';
import { MinigameProps } from '@/components/minigames/registry';
import { ThemedText } from '@/components/themed-text';
import { Fonts, Spacing } from '@/constants/theme';
import { useScreenInsets } from '@/hooks/use-screen-insets';

const BALL_SIZE = 104;
const CATCHES_REQUIRED = 5;
const HOLD_MS = 4200;
const REACTIONS_REQUIRED = 3;
const CODE_LENGTH = 4;
const SEQUENCE_ROUNDS = [4, 6] as const;

const STEPS = [
  'Złap kółko pięć razy. Każde kolejne jest mniejsze i szybsze.',
  'Przytrzymaj palec kilka sekund. Puszczenie cofa pasek.',
  'Stuknij dopiero, gdy przycisk zrobi się zielony. Trzy razy z rzędu.',
  'Policz i wybierz wynik. Trzy działania, błąd zostawia to samo.',
  'Zapamiętaj kolory i powtórz je. Dwie rundy, druga jest dłuższa.',
  'Zapamiętaj kod i wpisz go, gdy zniknie.',
] as const;

const COLORS = [
  { name: 'Niebieski', color: '#3c87f7' },
  { name: 'Żółty', color: '#f5a524' },
  { name: 'Czerwony', color: '#e5484d' },
  { name: 'Zielony', color: '#22c55e' },
] as const;

type Problem = {
  prompt: string;
  answer: number;
  choices: number[];
};

export function AlarmDismissGame({ onSuccess }: MinigameProps) {
  const insets = useScreenInsets();
  const [step, setStep] = useState(0);
  const [completed, setCompleted] = useState(false);

  if (completed) {
    return (
      <MinigameComplete
        message="Udało Ci się przejść wszystkie kroki."
        onDismiss={onSuccess}
      />
    );
  }

  return (
    <View
      style={[
        styles.overlay,
        { paddingTop: insets.top + Spacing.three, paddingBottom: insets.bottom },
      ]}>
      <ThemedText type="title" style={styles.title}>
        Pora wstawać
      </ThemedText>
      <ThemedText type="small" style={styles.stepLabel}>
        Krok {step + 1} z {STEPS.length}
      </ThemedText>
      <View style={styles.dots}>
        {STEPS.map((_, index) => (
          <View key={index} style={[styles.dot, index <= step && styles.dotOn]} />
        ))}
      </View>
      <ThemedText type="small" style={styles.hint}>
        {STEPS[step]}
      </ThemedText>

      {step === 0 ? <CatchStage onDone={() => setStep(1)} /> : null}
      {step === 1 ? <HoldStage onDone={() => setStep(2)} /> : null}
      {step === 2 ? <ReactionStage onDone={() => setStep(3)} /> : null}
      {step === 3 ? <MathStage onDone={() => setStep(4)} /> : null}
      {step === 4 ? <SequenceStage onDone={() => setStep(5)} /> : null}
      {step === 5 ? <CodeStage onDone={() => setCompleted(true)} /> : null}
    </View>
  );
}

function CatchStage({ onDone }: { onDone: () => void }) {
  const [catches, setCatches] = useState(0);
  const [size, setSize] = useState(BALL_SIZE);
  const catchesRef = useRef(0);
  const sizeRef = useRef(BALL_SIZE);
  const speed = useRef(0);
  const bounds = useRef({ width: 0, height: 0 });
  const finished = useRef(false);
  const placed = useRef(false);
  const moveId = useRef(0);
  const catchableMove = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const pulse = useSharedValue(1);
  const pop = useSharedValue(1);

  const ballStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: x.value },
      { translateY: y.value },
      { scale: pulse.value * pop.value },
    ],
  }));

  function clearHopTimer() {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
  }

  function afterMove(move: number) {
    if (catchableMove.current === move) catchableMove.current = 0;
    if (finished.current) return;
    clearHopTimer();
    const rest = Math.max(280, 680 - speed.current * 80);
    timer.current = setTimeout(hop, rest);
  }

  function hop() {
    const { width, height } = bounds.current;
    if (finished.current || width === 0 || height === 0) return;
    const move = moveId.current + 1;
    moveId.current = move;
    catchableMove.current = move;
    const pace = speed.current;
    const ball = sizeRef.current;
    const nextX = Math.random() * Math.max(0, width - ball);
    const nextY = Math.random() * Math.max(0, height - ball);
    x.value = withTiming(nextX, {
      duration: Math.max(380, 980 - pace * 120),
      easing: Easing.out(Easing.cubic),
    });
    y.value = withTiming(
      nextY,
      {
        duration: Math.max(460, 1180 - pace * 140),
        easing: Easing.out(Easing.cubic),
      },
      (ended) => {
        if (ended) runOnJS(afterMove)(move);
      },
    );
  }

  function onLayout(event: LayoutChangeEvent) {
    const { width, height } = event.nativeEvent.layout;
    bounds.current = { width, height };
    if (placed.current || width === 0 || height === 0) return;
    placed.current = true;
    x.value = width / 2 - BALL_SIZE / 2;
    y.value = height / 2 - BALL_SIZE / 2;
    pulse.value = withRepeat(
      withSequence(withTiming(1.08, { duration: 500 }), withTiming(1, { duration: 500 })),
      -1,
      true,
    );
    hop();
  }

  useEffect(() => {
    return () => {
      clearHopTimer();
      cancelAnimation(x);
      cancelAnimation(y);
      cancelAnimation(pulse);
    };
  }, [pulse, x, y]);

  function onCatch() {
    if (finished.current || catchableMove.current === 0) return;
    catchableMove.current = 0;
    const next = catchesRef.current + 1;
    catchesRef.current = next;
    speed.current += 1;
    const nextSize = Math.max(58, sizeRef.current - 10);
    sizeRef.current = nextSize;
    setSize(nextSize);
    setCatches(next);
    pop.value = withSequence(withTiming(1.3, { duration: 90 }), withSpring(1));
    if (next < CATCHES_REQUIRED) return;
    finished.current = true;
    clearHopTimer();
    cancelAnimation(x);
    cancelAnimation(y);
    onDone();
  }

  return (
    <View style={styles.stage}>
      <ThemedText type="subtitle" style={styles.score}>
        {catches} / {CATCHES_REQUIRED}
      </ThemedText>
      <View style={styles.field} onLayout={onLayout}>
        <Animated.View
          style={[
            styles.ball,
            ballStyle,
            { width: size, height: size, borderRadius: size / 2 },
          ]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Złap kółko"
            onPress={onCatch}
            style={[styles.ballPress, { borderRadius: size / 2 }]}
          />
        </Animated.View>
      </View>
    </View>
  );
}

function HoldStage({ onDone }: { onDone: () => void }) {
  const progress = useSharedValue(0);
  const trackWidth = useSharedValue(0);
  const scale = useSharedValue(1);
  const done = useRef(false);

  const fillStyle = useAnimatedStyle(() => ({
    width: trackWidth.value * progress.value,
  }));
  const buttonStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  useEffect(() => {
    scale.value = withRepeat(
      withSequence(withTiming(1.05, { duration: 600 }), withTiming(1, { duration: 600 })),
      -1,
      true,
    );
    return () => {
      cancelAnimation(scale);
      cancelAnimation(progress);
    };
  }, [progress, scale]);

  function finish() {
    if (done.current) return;
    done.current = true;
    onDone();
  }

  function onPressIn() {
    if (done.current) return;
    progress.value = withTiming(1, { duration: HOLD_MS, easing: Easing.linear }, (finished) => {
      if (finished) runOnJS(finish)();
    });
  }

  function onPressOut() {
    if (done.current) return;
    cancelAnimation(progress);
    progress.value = withTiming(0, { duration: 180 });
  }

  return (
    <View style={styles.holdStage}>
      <View
        style={styles.track}
        onLayout={(event) => {
          trackWidth.value = event.nativeEvent.layout.width;
        }}>
        <Animated.View style={[styles.fill, fillStyle]} />
      </View>
      <Animated.View style={buttonStyle}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Przytrzymaj, żeby przejść dalej"
          onPressIn={onPressIn}
          onPressOut={onPressOut}
          style={styles.holdButton}>
          <ThemedText style={styles.holdLabel}>Trzymaj</ThemedText>
        </Pressable>
      </Animated.View>
    </View>
  );
}

function ReactionStage({ onDone }: { onDone: () => void }) {
  const [hits, setHits] = useState(0);
  const [phase, setPhase] = useState<'wait' | 'go' | 'early'>('wait');
  const hitsRef = useRef(0);
  const phaseRef = useRef<'wait' | 'go' | 'early'>('wait');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const done = useRef(false);

  function clearTimer() {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
  }

  function arm() {
    if (done.current) return;
    phaseRef.current = 'wait';
    setPhase('wait');
    timer.current = setTimeout(() => {
      if (done.current) return;
      phaseRef.current = 'go';
      setPhase('go');
    }, 750 + Math.random() * 1900);
  }

  useEffect(() => {
    arm();
    return () => clearTimer();
  }, []);

  function onPress() {
    if (done.current) return;
    clearTimer();
    if (phaseRef.current !== 'go') {
      hitsRef.current = 0;
      setHits(0);
      phaseRef.current = 'early';
      setPhase('early');
      timer.current = setTimeout(arm, 700);
      return;
    }

    const next = hitsRef.current + 1;
    hitsRef.current = next;
    setHits(next);
    if (next >= REACTIONS_REQUIRED) {
      done.current = true;
      onDone();
      return;
    }
    arm();
  }

  const label = phase === 'go' ? 'Teraz' : phase === 'early' ? 'Za wcześnie' : 'Czekaj';
  const color = phase === 'go' ? '#22c55e' : phase === 'early' ? '#e5484d' : '#334155';

  return (
    <View style={styles.holdStage}>
      <ThemedText type="subtitle" style={styles.score}>
        {hits} / {REACTIONS_REQUIRED}
      </ThemedText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={[styles.holdButton, { backgroundColor: color }]}>
        <ThemedText style={styles.reactionLabel}>{label}</ThemedText>
      </Pressable>
    </View>
  );
}

function MathStage({ onDone }: { onDone: () => void }) {
  const [problems] = useState(makeProblems);
  const [index, setIndex] = useState(0);
  const shake = useSharedValue(0);
  const problem = problems[index];
  const rowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shake.value }],
  }));

  function choose(value: number) {
    if (value !== problem.answer) {
      shake.value = withSequence(
        withTiming(-14, { duration: 45 }),
        withTiming(14, { duration: 45 }),
        withTiming(-8, { duration: 45 }),
        withTiming(0, { duration: 45 }),
      );
      return;
    }
    if (index + 1 >= problems.length) {
      onDone();
      return;
    }
    setIndex(index + 1);
  }

  return (
    <View style={styles.mathStage}>
      <ThemedText type="subtitle" style={styles.score}>
        {index + 1} / {problems.length}
      </ThemedText>
      <Animated.View style={rowStyle}>
        <ThemedText style={styles.prompt}>{problem.prompt}</ThemedText>
      </Animated.View>
      <View style={styles.stack}>
        {[0, 1].map((row) => (
          <View key={row} style={styles.row}>
            {problem.choices.slice(row * 2, row * 2 + 2).map((choice) => (
              <Pressable
                key={`${problem.prompt}-${choice}`}
                accessibilityRole="button"
                accessibilityLabel={String(choice)}
                onPress={() => choose(choice)}
                style={styles.choice}>
                <ThemedText style={styles.choiceText}>{choice}</ThemedText>
              </Pressable>
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

function SequenceStage({ onDone }: { onDone: () => void }) {
  const [round, setRound] = useState(0);
  const [sequence, setSequence] = useState(() => randomSequence(SEQUENCE_ROUNDS[0]));
  const [phase, setPhase] = useState<'watch' | 'repeat'>('watch');
  const [cursor, setCursor] = useState(0);
  const playToken = useRef(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const locked = useRef(false);
  const shake = useSharedValue(0);
  const glow0 = useSharedValue(1);
  const glow1 = useSharedValue(1);
  const glow2 = useSharedValue(1);
  const glow3 = useSharedValue(1);
  const glows = [glow0, glow1, glow2, glow3];

  const rowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shake.value }],
  }));

  function clearTimers() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }

  function play(order: number[]) {
    clearTimers();
    const token = ++playToken.current;
    locked.current = true;
    setPhase('watch');
    setCursor(0);
    order.forEach((colorIndex, position) => {
      const id = setTimeout(() => {
        if (playToken.current !== token) return;
        glows[colorIndex].value = withSequence(
          withTiming(1.22, { duration: 160 }),
          withTiming(1, { duration: 380 }),
        );
      }, 450 + position * 700);
      timers.current.push(id);
    });
    const ready = setTimeout(() => {
      if (playToken.current !== token) return;
      locked.current = false;
      setPhase('repeat');
    }, 450 + order.length * 700);
    timers.current.push(ready);
  }

  useEffect(() => {
    play(sequence);
    return () => {
      playToken.current += 1;
      clearTimers();
    };
  }, [round]);

  function onTap(index: number) {
    if (phase !== 'repeat' || locked.current) return;
    if (index !== sequence[cursor]) {
      locked.current = true;
      shake.value = withSequence(
        withTiming(-14, { duration: 45 }),
        withTiming(14, { duration: 45 }),
        withTiming(-8, { duration: 45 }),
        withTiming(0, { duration: 45 }),
      );
      const id = setTimeout(() => play(sequence), 420);
      timers.current.push(id);
      return;
    }

    const next = cursor + 1;
    setCursor(next);
    glows[index].value = withSequence(withTiming(1.12, { duration: 80 }), withSpring(1));
    if (next < sequence.length) return;
    locked.current = true;
    if (round + 1 < SEQUENCE_ROUNDS.length) {
      const nextRound = round + 1;
      setSequence(randomSequence(SEQUENCE_ROUNDS[nextRound]));
      setRound(nextRound);
      return;
    }
    onDone();
  }

  const status = phase === 'watch' ? 'Patrz' : `${cursor} / ${sequence.length}`;

  return (
    <View style={styles.sequenceStage}>
      <ThemedText type="small" style={styles.score}>
        Runda {round + 1} / {SEQUENCE_ROUNDS.length} · {status}
      </ThemedText>
      <Animated.View style={[styles.stack, rowStyle]}>
        {[0, 1].map((row) => (
          <View key={row} style={styles.row}>
            {COLORS.slice(row * 2, row * 2 + 2).map((item, offset) => {
              const index = row * 2 + offset;
              return (
                <ColorButton
                  key={item.name}
                  color={item.color}
                  disabled={phase !== 'repeat'}
                  label={item.name}
                  onPress={() => onTap(index)}
                  scale={glows[index]}
                />
              );
            })}
          </View>
        ))}
      </Animated.View>
    </View>
  );
}

function CodeStage({ onDone }: { onDone: () => void }) {
  const [code] = useState(makeCode);
  const [phase, setPhase] = useState<'show' | 'enter'>('show');
  const [entry, setEntry] = useState('');
  const [wrong, setWrong] = useState(false);
  const shake = useSharedValue(0);
  const codeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shake.value }],
  }));

  useEffect(() => {
    if (phase !== 'show') return;
    const id = setTimeout(() => {
      setEntry('');
      setWrong(false);
      setPhase('enter');
    }, 2600);
    return () => clearTimeout(id);
  }, [phase]);

  function fail() {
    setWrong(true);
    shake.value = withSequence(
      withTiming(-14, { duration: 45 }),
      withTiming(14, { duration: 45 }),
      withTiming(-8, { duration: 45 }),
      withTiming(0, { duration: 45 }),
    );
    setPhase('show');
  }

  function push(digit: number) {
    if (phase !== 'enter') return;
    const next = entry + String(digit);
    setEntry(next);
    if (next.length < CODE_LENGTH) return;
    if (next === code) {
      onDone();
      return;
    }
    fail();
  }

  function backspace() {
    if (phase !== 'enter') return;
    setEntry((value) => value.slice(0, -1));
    setWrong(false);
  }

  const shown = phase === 'show' ? code : entry.padEnd(CODE_LENGTH, '·');
  const caption =
    phase === 'show' ? (wrong ? 'Źle, spójrz jeszcze raz' : 'Zapamiętaj') : 'Wpisz kod';

  return (
    <View style={styles.mathStage}>
      <ThemedText type="small" style={styles.score}>
        {caption}
      </ThemedText>
      <Animated.View style={codeStyle}>
        <ThemedText style={styles.code}>{shown}</ThemedText>
      </Animated.View>
      <View style={styles.stack}>
        {[
          [1, 2, 3],
          [4, 5, 6],
          [7, 8, 9],
        ].map((row) => (
          <View key={row[0]} style={styles.row}>
            {row.map((digit) => (
              <Pressable
                key={digit}
                accessibilityRole="button"
                accessibilityLabel={String(digit)}
                disabled={phase !== 'enter'}
                onPress={() => push(digit)}
                style={[styles.key, phase !== 'enter' && styles.keyDisabled]}>
                <ThemedText style={styles.keyText}>{digit}</ThemedText>
              </Pressable>
            ))}
          </View>
        ))}
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Usuń"
            disabled={phase !== 'enter'}
            onPress={backspace}
            style={[styles.key, phase !== 'enter' && styles.keyDisabled]}>
            <ThemedText style={styles.keyText}>⌫</ThemedText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="0"
            disabled={phase !== 'enter'}
            onPress={() => push(0)}
            style={[styles.key, phase !== 'enter' && styles.keyDisabled]}>
            <ThemedText style={styles.keyText}>0</ThemedText>
          </Pressable>
          <View style={styles.keySpacer} />
        </View>
      </View>
    </View>
  );
}

function ColorButton({
  color,
  label,
  scale,
  disabled,
  onPress,
}: {
  color: string;
  label: string;
  scale: SharedValue<number>;
  disabled: boolean;
  onPress: () => void;
}) {
  const style = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <View style={styles.colorItem}>
      <Animated.View style={style}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled }}
          onPress={onPress}
          style={[styles.colorButton, { backgroundColor: color, opacity: disabled ? 0.55 : 1 }]}
        />
      </Animated.View>
      <ThemedText type="small" style={styles.colorLabel}>
        {label}
      </ThemedText>
    </View>
  );
}

function randomSequence(length: number) {
  return Array.from({ length }, () => Math.floor(Math.random() * COLORS.length));
}

function makeCode() {
  return Array.from({ length: CODE_LENGTH }, () => Math.floor(Math.random() * 10)).join('');
}

function makeProblems(): Problem[] {
  const left = 6 + Math.floor(Math.random() * 8);
  const right = 5 + Math.floor(Math.random() * 8);
  const minuend = 14 + Math.floor(Math.random() * 10);
  const subtrahend = 4 + Math.floor(Math.random() * 7);
  const factorA = 3 + Math.floor(Math.random() * 5);
  const factorB = 3 + Math.floor(Math.random() * 5);
  const specs = [
    { prompt: `${left} + ${right}`, answer: left + right },
    { prompt: `${minuend} − ${subtrahend}`, answer: minuend - subtrahend },
    { prompt: `${factorA} × ${factorB}`, answer: factorA * factorB },
  ];
  return specs.map((item) => ({ ...item, choices: distractors(item.answer) }));
}

function distractors(answer: number) {
  const values = new Set<number>([answer]);
  const offsets = shuffle([-5, -4, -3, -2, -1, 1, 2, 3, 4, 5]);
  for (const offset of offsets) {
    if (values.size === 4) break;
    const next = answer + offset;
    if (next > 0) values.add(next);
  }
  return shuffle([...values]);
}

function shuffle<T>(items: T[]) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    const current = copy[index];
    copy[index] = copy[swap];
    copy[swap] = current;
  }
  return copy;
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: '#111827',
    paddingHorizontal: Spacing.four,
  },
  title: {
    color: '#ffffff',
    textAlign: 'center',
    fontSize: 36,
    lineHeight: 42,
  },
  stepLabel: {
    color: '#94a3b8',
    textAlign: 'center',
    marginTop: Spacing.two,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: Spacing.two,
    marginTop: Spacing.three,
  },
  dot: {
    width: 18,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#334155',
  },
  dotOn: {
    backgroundColor: '#3c87f7',
  },
  hint: {
    color: '#e2e8f0',
    textAlign: 'center',
    marginTop: Spacing.three,
    minHeight: 60,
  },
  stage: {
    flex: 1,
  },
  score: {
    color: '#ffffff',
    textAlign: 'center',
    marginTop: Spacing.two,
  },
  field: {
    flex: 1,
    marginTop: Spacing.three,
  },
  ball: {
    position: 'absolute',
    backgroundColor: '#3c87f7',
  },
  ballPress: {
    flex: 1,
  },
  holdStage: {
    flex: 1,
    justifyContent: 'center',
    gap: Spacing.five,
  },
  track: {
    height: 16,
    borderRadius: 8,
    backgroundColor: '#1f2937',
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    backgroundColor: '#3c87f7',
  },
  holdButton: {
    alignSelf: 'center',
    width: 168,
    height: 168,
    borderRadius: 84,
    backgroundColor: '#3c87f7',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
  },
  holdLabel: {
    color: '#ffffff',
    fontSize: 22,
  },
  reactionLabel: {
    color: '#ffffff',
    fontSize: 20,
    textAlign: 'center',
  },
  mathStage: {
    flex: 1,
    justifyContent: 'center',
    gap: Spacing.four,
  },
  prompt: {
    color: '#ffffff',
    textAlign: 'center',
    fontSize: 40,
    lineHeight: 48,
    fontWeight: '600',
  },
  stack: {
    alignSelf: 'stretch',
    gap: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: Spacing.three,
  },
  choice: {
    flex: 1,
    backgroundColor: '#1f2937',
    borderRadius: 16,
    paddingVertical: Spacing.three,
    alignItems: 'center',
  },
  choiceText: {
    color: '#ffffff',
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '600',
  },
  sequenceStage: {
    flex: 1,
    justifyContent: 'center',
    gap: Spacing.four,
  },
  colorItem: {
    flex: 1,
    alignItems: 'center',
    gap: Spacing.two,
  },
  colorButton: {
    width: 76,
    height: 76,
    borderRadius: 38,
  },
  colorLabel: {
    color: '#e2e8f0',
    textAlign: 'center',
  },
  code: {
    color: '#ffffff',
    textAlign: 'center',
    fontFamily: Fonts.mono,
    fontSize: 40,
    lineHeight: 48,
    letterSpacing: 8,
    fontWeight: '600',
  },
  key: {
    width: 72,
    height: 56,
    borderRadius: 16,
    backgroundColor: '#1f2937',
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyDisabled: {
    opacity: 0.45,
  },
  keySpacer: {
    width: 72,
    height: 56,
  },
  keyText: {
    color: '#ffffff',
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '600',
  },
});
