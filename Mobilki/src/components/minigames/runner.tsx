import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
import { Gesture, GestureDetector, type GestureType } from 'react-native-gesture-handler';

import { MinigameComplete } from '@/components/minigames/minigame-complete';
import { MinigameProps } from '@/components/minigames/registry';
import {
  createRun,
  GOAL,
  hitHint,
  recover,
  step,
  type Kind,
  type RunState,
} from '@/components/minigames/runner-logic';
import { mountRunnerScene } from '@/components/minigames/runner-scene';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useScreenInsets } from '@/hooks/use-screen-insets';

type Hud = {
  distance: number;
  coins: number;
  hit: boolean;
  hitKind: Kind | null;
  finished: boolean;
};

export function RunnerGame({ onSuccess }: MinigameProps) {
  const insets = useScreenInsets();
  const run = useRef<RunState>(createRun());
  const alive = useRef(true);
  const stopScene = useRef<(() => void) | null>(null);
  const winTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [done, setDone] = useState(false);
  const [glError, setGlError] = useState(false);
  const [hud, setHud] = useState<Hud>({
    distance: 0,
    coins: 0,
    hit: false,
    hitKind: null,
    finished: false,
  });

  function moveLane(direction: number) {
    const state = run.current;
    if (state.hit || state.finished) return;
    state.lane = Math.max(0, Math.min(2, state.lane + direction));
  }

  function jump() {
    const state = run.current;
    if (state.hit || state.finished) return;
    state.pose = 'jump';
    state.poseUntil = performance.now() + 560;
  }

  function slide() {
    const state = run.current;
    if (state.hit || state.finished) return;
    state.pose = 'slide';
    state.poseUntil = performance.now() + 520;
  }

  const swipeHandler = useRef<(dx: number, dy: number) => void>(() => {});
  swipeHandler.current = (dx, dy) => {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 28) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      moveLane(dx > 0 ? 1 : -1);
      return;
    }
    if (dy < 0) jump();
    else slide();
  };

  const swipe = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(18)
        .onEnd((event) => {
          swipeHandler.current(event.translationX, event.translationY);
        }),
    [],
  );

  useEffect(() => {
    let frame = 0;
    const seen = { distance: -1, coins: -1, hit: false, hitKind: null as Kind | null, finished: false };

    let accumulator = 0;

    const loop = (time: number) => {
      if (!alive.current) return;
      const state = run.current;
      if (!state.lastTime) {
        state.lastTime = time;
        frame = requestAnimationFrame(loop);
        return;
      }

      if (state.pose !== 'run' && performance.now() >= state.poseUntil) {
        state.pose = 'run';
      }

      if (state.hit) {
        accumulator = 0;
        if (performance.now() >= state.recoverAt) recover(state);
      } else if (!state.finished) {
        accumulator += Math.min(0.05, (time - state.lastTime) / 1000);
        let steps = 0;
        while (accumulator >= 1 / 60 && steps < 4) {
          const outcome = step(state, 1 / 60);
          if (outcome === 'win' && !winTimer.current) {
            winTimer.current = setTimeout(() => {
              if (alive.current) setDone(true);
            }, 550);
          }
          accumulator -= 1 / 60;
          steps += 1;
          if (state.hit || state.finished) {
            accumulator = 0;
            break;
          }
        }
      }

      state.lastTime = time;
      const distance = Math.floor(state.distance);
      if (
        distance !== seen.distance ||
        state.coins !== seen.coins ||
        state.hit !== seen.hit ||
        state.hitKind !== seen.hitKind ||
        state.finished !== seen.finished
      ) {
        seen.distance = distance;
        seen.coins = state.coins;
        seen.hit = state.hit;
        seen.hitKind = state.hitKind;
        seen.finished = state.finished;
        setHud({
          distance: state.distance,
          coins: state.coins,
          hit: state.hit,
          hitKind: state.hitKind,
          finished: state.finished,
        });
      }
      if (!state.finished) frame = requestAnimationFrame(loop);
    };

    frame = requestAnimationFrame(loop);
    return () => {
      alive.current = false;
      cancelAnimationFrame(frame);
      if (winTimer.current) clearTimeout(winTimer.current);
      stopScene.current?.();
      stopScene.current = null;
    };
  }, []);

  useEffect(() => {
    if (!done) return;
    alive.current = false;
    stopScene.current?.();
    stopScene.current = null;
  }, [done]);

  const onContextCreate = useCallback((gl: ExpoWebGLRenderingContext) => {
    try {
      stopScene.current?.();
      stopScene.current = mountRunnerScene(gl, () => run.current, () => alive.current);
    } catch {
      setGlError(true);
    }
  }, []);

  if (done) {
    return <MinigameComplete message="Dobiegłeś do mety." onDismiss={onSuccess} />;
  }

  const progress = Math.min(1, hud.distance / GOAL);

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <RunnerStage onContextCreate={onContextCreate} swipe={swipe} />
          <View pointerEvents="none" style={styles.hud}>
            <ThemedText type="title" style={styles.title}>
              Bieg
            </ThemedText>
            <ThemedText type="small" style={styles.hint}>
              Przesuń palcem: boki zmieniają tor, góra to skok, dół to ślizg.
            </ThemedText>
            <View style={styles.meterRow}>
              <ThemedText type="small" style={styles.meterLabel}>
                {Math.floor(hud.distance)} / {GOAL} m
              </ThemedText>
              <ThemedText type="small" style={styles.meterLabel}>
                Monety {hud.coins}
              </ThemedText>
            </View>
            <View style={styles.meterTrack}>
              <View style={[styles.meterFill, { width: `${progress * 100}%` }]} />
            </View>
          </View>
          {glError ? (
            <View pointerEvents="none" style={styles.flash}>
              <ThemedText type="small" style={styles.flashBody}>
                Nie udało się uruchomić grafiki 3D.
              </ThemedText>
            </View>
          ) : null}
          {hud.hit ? (
            <View pointerEvents="none" style={styles.flash}>
              <ThemedText type="subtitle" style={styles.flashTitle}>
                Zderzenie
              </ThemedText>
              <ThemedText type="small" style={styles.flashBody}>
                {hitHint(hud.hitKind)}
              </ThemedText>
            </View>
          ) : null}
          {hud.finished ? (
            <View pointerEvents="none" style={styles.flash}>
              <ThemedText type="subtitle" style={styles.flashTitle}>
                Meta!
              </ThemedText>
            </View>
          ) : null}
    </View>
  );
}

const RunnerStage = memo(function RunnerStage({
  onContextCreate,
  swipe,
}: {
  onContextCreate: (gl: ExpoWebGLRenderingContext) => void;
  swipe: GestureType;
}) {
  return (
    <View collapsable={false} style={styles.stage}>
      <GLView pointerEvents="none" style={styles.gl} onContextCreate={onContextCreate} />
      <GestureDetector gesture={swipe}>
        <View collapsable={false} style={styles.gestureLayer} />
      </GestureDetector>
    </View>
  );
});

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#243044',
  },
  stage: {
    flex: 1,
    backgroundColor: '#243044',
  },
  gestureLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  hud: {
    position: 'absolute',
    top: 0,
    right: 0,
    left: 0,
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.two,
    backgroundColor: 'rgba(28, 34, 44, 0.42)',
  },
  title: {
    color: '#ffffff',
    textAlign: 'center',
    fontSize: 34,
    lineHeight: 40,
  },
  hint: {
    color: '#d6d3e8',
    textAlign: 'center',
    minHeight: 40,
  },
  meterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  meterLabel: {
    color: '#ffffff',
  },
  meterTrack: {
    height: 10,
    borderRadius: 5,
    backgroundColor: '#2a2344',
    overflow: 'hidden',
  },
  meterFill: {
    height: '100%',
    backgroundColor: '#f5c542',
  },
  gl: {
    flex: 1,
  },
  flash: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(18, 10, 32, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
  },
  flashTitle: {
    color: '#ffffff',
    textAlign: 'center',
  },
  flashBody: {
    color: '#f8f5ff',
    textAlign: 'center',
    paddingHorizontal: Spacing.four,
  },
});
