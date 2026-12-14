import { useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Modal, Platform, Pressable, ScrollView, StyleSheet, Vibration, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { getRandomMinigame, MINIGAMES, MinigameComponent } from '@/components/minigames/registry';
import { Fonts, Spacing } from '@/constants/theme';
import { useScreenInsets } from '@/hooks/use-screen-insets';
import { useTheme } from '@/hooks/use-theme';
import { createSavedAlarm, loadSavedAlarms, persistSavedAlarms, type SavedAlarm } from '@/lib/saved-alarms';

const ALARM_CHANNEL = 'alarm-v2';
const ALARM_SOUND = 'alarm.wav';
const EXACT_ALARM_WARNING = 'Brak zgody na dokładny alarm. Godzina może się przesunąć.';

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function nextAlarmDate(hour: number, minute: number, from = new Date()) {
  const target = new Date(from);
  target.setHours(hour, minute, 0, 0);
  if (target.getTime() <= from.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  return target;
}

function formatClock(date: Date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatRemaining(target: Date, now: Date) {
  const minutes = Math.max(0, Math.round((target.getTime() - now.getTime()) / 60000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours > 0 && rest > 0) return `za ${hours} godz. ${rest} min`;
  if (hours > 0) return `za ${hours} godz.`;
  if (minutes <= 1) return 'za chwilę';
  return `za ${minutes} min`;
}

function defaultAlarm() {
  const next = new Date(Date.now() + 60_000);
  return { hour: next.getHours(), minute: next.getMinutes() };
}

type Subscription = { remove: () => void };

function isAlarmNotification(notification: { request: { content: { data?: unknown } } }) {
  const data = notification.request.content.data;
  if (!data || typeof data !== 'object') return false;
  const alarm = (data as { alarm?: unknown }).alarm;
  return alarm === true || alarm === 'true';
}

let exactAlarmAsked = false;

async function prepareNotifications() {
  const Notifications = await import('expo-notifications');
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
  if (Platform.OS === 'android') {
    try {
      await Notifications.deleteNotificationChannelAsync('alarm');
    } catch {
      // Stary kanał mógł już nie istnieć. Jego dźwięku Android i tak nie pozwala zmienić.
    }
    await Notifications.setNotificationChannelAsync(ALARM_CHANNEL, {
      name: 'Budzik',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 500, 200, 500],
      sound: ALARM_SOUND,
      audioAttributes: {
        usage: Notifications.AndroidAudioUsage.ALARM,
        contentType: Notifications.AndroidAudioContentType.SONIFICATION,
      },
    });
  }
  return Notifications;
}

async function exactAlarmWarning(
  Notifications: Awaited<ReturnType<typeof prepareNotifications>>,
) {
  if (Platform.OS !== 'android') return null;
  try {
    let permission = await Notifications.getExactAlarmPermissionsAsync();
    if (!permission.granted && permission.canAskAgain && !exactAlarmAsked) {
      exactAlarmAsked = true;
      permission = await Notifications.requestExactAlarmPermissionsAsync();
    }
    return permission.granted ? null : EXACT_ALARM_WARNING;
  } catch {
    return EXACT_ALARM_WARNING;
  }
}

async function scheduleAlarmNotification(hour: number, minute: number) {
  const Notifications = await prepareNotifications();
  if (!Notifications) {
    return { id: null, warning: 'W przeglądarce budzik działa tylko przy otwartej karcie.' };
  }

  const current = await Notifications.getPermissionsAsync();
  let status = current.status;
  if (status !== 'granted') {
    status = (await Notifications.requestPermissionsAsync()).status;
  }
  if (status !== 'granted') {
    return {
      id: null,
      warning: 'Brak zgody na powiadomienia. Budzik zadzwoni tylko przy otwartej aplikacji.',
    };
  }

  const exactWarning = await exactAlarmWarning(Notifications);

  try {
    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Budzik',
        body: 'Pora wstawać',
        sound: ALARM_SOUND,
        priority: Notifications.AndroidNotificationPriority.MAX,
        vibrate: [0, 500, 200, 500],
        autoDismiss: false,
        data: { alarm: true },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour,
        minute,
        channelId: ALARM_CHANNEL,
        ...(Platform.OS === 'android' ? { delivery: 'alarmClock' as const } : {}),
      },
    });
    return { id, warning: exactWarning };
  } catch (error) {
    if (Platform.OS !== 'web') throw error;
    return {
      id: null,
      warning: 'W przeglądarce budzik działa tylko przy otwartej karcie.',
    };
  }
}

async function cancelAlarmNotification(id: string | null) {
  const Notifications = await import('expo-notifications');
  if (id) {
    await Notifications.cancelScheduledNotificationAsync(id);
  }
}

function byTime(a: SavedAlarm, b: SavedAlarm) {
  return a.hour * 60 + a.minute - (b.hour * 60 + b.minute);
}

async function scheduleSaved(alarm: SavedAlarm) {
  await cancelAlarmNotification(alarm.notificationId);
  if (!alarm.enabled) {
    return { alarm: { ...alarm, notificationId: null, nextFire: null }, warning: null as string | null };
  }

  const next = nextAlarmDate(alarm.hour, alarm.minute);
  const result = await scheduleAlarmNotification(alarm.hour, alarm.minute);
  return {
    alarm: { ...alarm, notificationId: result.id, nextFire: next.getTime() },
    warning: result.warning,
  };
}

const RING_GRACE_MS = 30 * 60 * 1000;

function shouldRing(alarm: SavedAlarm, at: number) {
  return (
    alarm.enabled &&
    alarm.nextFire != null &&
    alarm.nextFire <= at &&
    at - alarm.nextFire <= RING_GRACE_MS
  );
}

function isStale(alarm: SavedAlarm, at: number) {
  return alarm.enabled && alarm.nextFire != null && alarm.nextFire <= at && !shouldRing(alarm, at);
}

export function AlarmClock() {
  const theme = useTheme();
  const insets = useScreenInsets();
  const [now, setNow] = useState<Date | null>(null);
  const [hour, setHour] = useState(7);
  const [minute, setMinute] = useState(0);
  const [alarms, setAlarms] = useState<SavedAlarm[]>([]);
  const [ready, setReady] = useState(false);
  const [ringing, setRinging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [ActiveMinigame, setActiveMinigame] = useState<MinigameComponent | null>(null);
  const alarmsRef = useRef<SavedAlarm[]>([]);
  const chain = useRef(Promise.resolve());
  const runLocked = useRef(<T,>(task: () => Promise<T>) => {
    const result = chain.current.then(task, task);
    chain.current = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }).current;

  useEffect(() => {
    const start = new Date();
    const next = defaultAlarm();
    setNow(start);
    setHour(next.hour);
    setMinute(next.minute);
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let active = true;
    void runLocked(async () => {
      const loaded = await loadSavedAlarms();
      const at = Date.now();
      const next: SavedAlarm[] = [];
      let warning: string | null = null;
      let due = false;

      for (const alarm of loaded) {
        const ringingNow = shouldRing(alarm, at);
        const scheduled = await scheduleSaved(alarm);
        warning = scheduled.warning ?? warning;
        next.push(
          ringingNow ? { ...scheduled.alarm, nextFire: alarm.nextFire } : scheduled.alarm,
        );
        if (ringingNow) due = true;
      }

      next.sort(byTime);
      await persistSavedAlarms(next);
      if (!active) return;
      alarmsRef.current = next;
      setAlarms(next);
      setNotice(warning);
      setReady(true);
      if (due) setRinging(true);
    });
    return () => {
      active = false;
    };
  }, [runLocked]);

  useEffect(() => {
    let received: Subscription | undefined;
    let response: Subscription | undefined;
    let active = true;

    prepareNotifications().then((Notifications) => {
      if (!Notifications || !active) return;

      const openGame = (notification: { request: { content: { data?: unknown } } }) => {
        if (isAlarmNotification(notification)) setRinging(true);
      };

      received = Notifications.addNotificationReceivedListener(openGame);
      response = Notifications.addNotificationResponseReceivedListener((event) => {
        openGame(event.notification);
      });

      if (Platform.OS !== 'web') {
        const last = Notifications.getLastNotificationResponse();
        if (last && isAlarmNotification(last.notification)) {
          const stamp = last.notification.date;
          const firedAt = stamp > 10_000_000_000 ? stamp : stamp * 1000;
          if (Date.now() - firedAt < 2 * 60 * 1000) setRinging(true);
          Notifications.clearLastNotificationResponse();
        }
      }
    });

    const appState = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      const at = Date.now();
      if (alarmsRef.current.some((alarm) => shouldRing(alarm, at))) {
        setRinging(true);
        return;
      }
      if (alarmsRef.current.some((alarm) => isStale(alarm, at))) {
        void runLocked(() => refreshStale(at));
      }
    });

    return () => {
      active = false;
      received?.remove();
      response?.remove();
      appState.remove();
    };
  }, []);

  useEffect(() => {
    if (ringing || now == null) return;
    if (alarms.some((alarm) => shouldRing(alarm, now.getTime()))) {
      setRinging(true);
    }
  }, [alarms, now, ringing]);

  useEffect(() => {
    if (!ringing) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [ringing]);

  useEffect(() => {
    if (!ringing || Platform.OS === 'web') return;
    const pulse = () => {
      Vibration.vibrate(Platform.OS === 'android' ? [0, 700, 400, 700] : 700);
    };
    pulse();
    const id = setInterval(pulse, 1600);
    return () => {
      clearInterval(id);
      Vibration.cancel();
    };
  }, [ringing]);

  useEffect(() => {
    if (!ringing || Platform.OS === 'web') return;
    let removed = false;
    let level = 0;
    let player:
      | {
          loop: boolean;
          play: () => void;
          remove: () => void;
          volume: number;
          shouldCorrectPitch: boolean;
          setPlaybackRate: (rate: number) => void;
        }
      | undefined;

    const applyIntensity = () => {
      if (!player) return;
      const step = Math.min(level, 8);
      const rate = Math.min(2, 1 + step * 0.14);
      player.shouldCorrectPitch = false;
      player.volume = 1;
      player.setPlaybackRate(rate);
    };

    const intensityTimer = setInterval(() => {
      level += 1;
      applyIntensity();
    }, 20_000);

    void (async () => {
      try {
        const { createAudioPlayer, setAudioModeAsync } = await import('expo-audio');
        await setAudioModeAsync({
          playsInSilentMode: true,
          interruptionMode: 'doNotMix',
          shouldPlayInBackground: true,
        });
        if (removed) return;
        const nextPlayer = createAudioPlayer(require('@/assets/sounds/alarm.wav'));
        nextPlayer.loop = true;
        nextPlayer.volume = 1;
        player = nextPlayer;
        if (removed) {
          nextPlayer.remove();
          return;
        }
        nextPlayer.play();
        applyIntensity();
      } catch {
        // Wibracja zostaje, nawet gdy odtworzenie dźwięku się nie uda.
      }
    })();

    return () => {
      removed = true;
      clearInterval(intensityTimer);
      player?.remove();
    };
  }, [ringing]);

  async function refreshStale(at: number) {
    const next: SavedAlarm[] = [];
    for (const alarm of alarmsRef.current) {
      if (isStale(alarm, at)) {
        next.push((await scheduleSaved(alarm)).alarm);
      } else {
        next.push(alarm);
      }
    }
    next.sort(byTime);
    alarmsRef.current = next;
    setAlarms(next);
    await persistSavedAlarms(next);
  }

  function commit(next: SavedAlarm[]) {
    const sorted = [...next].sort(byTime);
    alarmsRef.current = sorted;
    setAlarms(sorted);
    return persistSavedAlarms(sorted);
  }

  function openRandomMinigame() {
    setActiveMinigame(() => getRandomMinigame());
  }

  function openGame(component: MinigameComponent) {
    setActiveMinigame(() => component);
  }

  function closeTry() {
    setActiveMinigame(null);
    setPickerOpen(false);
  }

  function handleMinigameSuccess() {
    setActiveMinigame(null);
    setPickerOpen(false);
    if (!ringing) return;
    setRinging(false);
    void runLocked(async () => {
      const at = Date.now();
      const next: SavedAlarm[] = [];
      for (const alarm of alarmsRef.current) {
        if (alarm.enabled && alarm.nextFire != null && alarm.nextFire <= at + 5000) {
          next.push((await scheduleSaved(alarm)).alarm);
        } else {
          next.push(alarm);
        }
      }
      await commit(next);
      try {
        const Notifications = await import('expo-notifications');
        Notifications.clearLastNotificationResponse();
        await Notifications.dismissAllNotificationsAsync();
      } catch {
        // Na webie systemowe powiadomienia nie zawsze dają się zamknąć.
      }
    });
  }

  function changeHour(delta: number) {
    setHour((value) => (value + delta + 24) % 24);
  }

  function changeMinute(delta: number) {
    setMinute((value) => (value + delta + 60) % 60);
  }

  function saveAlarm() {
    void runLocked(async () => {
      if (alarmsRef.current.some((alarm) => alarm.hour === hour && alarm.minute === minute)) {
        setNotice('Taki budzik jest już zapisany.');
        return;
      }
      setSaving(true);
      try {
        const scheduled = await scheduleSaved(createSavedAlarm(hour, minute));
        await commit([...alarmsRef.current, scheduled.alarm]);
        setNotice(scheduled.warning ?? 'Budzik zapisany. Zadzwoni codziennie.');
      } catch {
        setNotice('Nie udało się zapisać budzika.');
      } finally {
        setSaving(false);
      }
    });
  }

  function toggleAlarm(id: string) {
    void runLocked(async () => {
      setSaving(true);
      try {
        const next: SavedAlarm[] = [];
        let warning: string | null = null;
        for (const alarm of alarmsRef.current) {
          if (alarm.id !== id) {
            next.push(alarm);
            continue;
          }
          const scheduled = await scheduleSaved({ ...alarm, enabled: !alarm.enabled });
          warning = scheduled.warning;
          next.push(scheduled.alarm);
        }
        await commit(next);
        if (warning) setNotice(warning);
      } catch {
        setNotice('Nie udało się zmienić budzika.');
      } finally {
        setSaving(false);
      }
    });
  }

  function deleteAlarm(id: string) {
    void runLocked(async () => {
      const current = alarmsRef.current.find((alarm) => alarm.id === id);
      await cancelAlarmNotification(current?.notificationId ?? null);
      await commit(alarmsRef.current.filter((alarm) => alarm.id !== id));
      setNotice(null);
    });
  }

  const soonest = alarms
    .filter((alarm) => alarm.enabled && alarm.nextFire != null)
    .sort((a, b) => (a.nextFire ?? 0) - (b.nextFire ?? 0))[0];
  const soonestDate = soonest?.nextFire != null ? new Date(soonest.nextFire) : null;
  const tomorrow = soonestDate != null && now != null && soonestDate.getDate() !== now.getDate();

  return (
    <ThemedView style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.safeArea}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          style={styles.scrollView}>
        <ThemedText type="subtitle">Budzik</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Teraz {now ? formatClock(now) : '--:--:--'}
        </ThemedText>

        <ThemedText style={styles.alarmTime}>
          {pad(hour)}:{pad(minute)}
        </ThemedText>

        <ThemedView type="backgroundElement" style={styles.pickers}>
          <Stepper
            label="Godzina"
            value={hour}
            onDecrement={() => changeHour(-1)}
            onIncrement={() => changeHour(1)}
          />
          <Stepper
            label="Minuta"
            value={minute}
            onDecrement={() => changeMinute(-1)}
            onIncrement={() => changeMinute(1)}
          />
        </ThemedView>

        <ThemedText type="small" themeColor="textSecondary" style={styles.status}>
          {soonestDate
            ? `Następny zadzwoni ${tomorrow ? 'jutro ' : ''}o ${pad(soonestDate.getHours())}:${pad(soonestDate.getMinutes())}${now ? `, ${formatRemaining(soonestDate, now)}` : ''}`
            : ready
              ? 'Wybierz godzinę i zapisz budzik.'
              : 'Wczytuję zapisane budziki…'}
        </ThemedText>
        {notice ? (
          <ThemedText type="small" themeColor="textSecondary" style={styles.status}>
            {notice}
          </ThemedText>
        ) : null}

        <Pressable
          accessibilityRole="button"
          disabled={saving || !ready}
          onPress={saveAlarm}
          style={({ pressed }) => [
            styles.mainButton,
            { backgroundColor: '#3c87f7', opacity: pressed || saving || !ready ? 0.7 : 1 },
          ]}>
          <ThemedText style={styles.mainLabel}>{saving ? 'Zapisuję…' : 'Zapisz budzik'}</ThemedText>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => setPickerOpen(true)}
          style={({ pressed }) => [
            styles.testButton,
            { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.7 : 1 },
          ]}>
          <ThemedText>Wypróbuj grę</ThemedText>
        </Pressable>

        <View style={styles.saved}>
          <ThemedText type="subtitle">Zapisane</ThemedText>
          {alarms.length === 0 ? (
            <ThemedText type="small" themeColor="textSecondary">
              Brak zapisanych budzików.
            </ThemedText>
          ) : (
            alarms.map((alarm) => (
              <View key={alarm.id} style={[styles.savedRow, { backgroundColor: theme.backgroundElement }]}>
                <View style={styles.savedTime}>
                  <ThemedText style={styles.savedClock}>
                    {pad(alarm.hour)}:{pad(alarm.minute)}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {alarm.enabled ? 'Włączony, codziennie' : 'Wyłączony'}
                  </ThemedText>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={alarm.enabled ? 'Wyłącz budzik' : 'Włącz budzik'}
                  disabled={saving}
                  onPress={() => toggleAlarm(alarm.id)}
                  style={({ pressed }) => [styles.savedAction, { opacity: pressed || saving ? 0.7 : 1 }]}>
                  <ThemedText type="small">{alarm.enabled ? 'Wyłącz' : 'Włącz'}</ThemedText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Usuń budzik"
                  onPress={() => deleteAlarm(alarm.id)}
                  style={({ pressed }) => [styles.savedAction, { opacity: pressed ? 0.7 : 1 }]}>
                  <ThemedText type="small">Usuń</ThemedText>
                </Pressable>
              </View>
            ))
          )}
        </View>
        </ScrollView>
      </View>

      <Modal
        visible={ringing && !pickerOpen && ActiveMinigame === null}
        animationType="none"
        presentationStyle="fullScreen"
        onRequestClose={() => {}}>
        <View style={[styles.ringing, { paddingTop: insets.top + Spacing.four, paddingBottom: insets.bottom + Spacing.four }]}>
          <ThemedText type="title" style={styles.ringingTitle}>
            Budzik
          </ThemedText>
          <ThemedText type="subtitle" style={styles.ringingBody}>
            Pora wstawać
          </ThemedText>
          <Pressable
            accessibilityRole="button"
            onPress={openRandomMinigame}
            style={styles.stopButton}>
            <ThemedText style={styles.stopLabel}>Wyłącz</ThemedText>
          </Pressable>
        </View>
      </Modal>

      <Modal
        visible={pickerOpen || ActiveMinigame !== null}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => {
          if (!ringing) closeTry();
        }}>
        <GestureHandlerRootView style={styles.minigame}>
        {ActiveMinigame ? (
          <View style={styles.minigame}>
            <ActiveMinigame onSuccess={handleMinigameSuccess} />
            {!ringing ? (
              <View pointerEvents="box-none" style={[styles.closeTestWrap, { top: insets.top }]}>
                <Pressable
                  accessibilityRole="button"
                  onPress={closeTry}
                  style={[styles.closeTest, { backgroundColor: theme.backgroundElement }]}>
                  <ThemedText type="small">Zamknij test</ThemedText>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : (
          <ThemedView style={styles.picker}>
            <View style={[styles.pickerBody, { paddingTop: insets.top + Spacing.three, paddingBottom: insets.bottom }]}>
              <ThemedText type="subtitle">Wybierz grę</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Sprawdź jedną z gier, zanim ustawisz budzik.
              </ThemedText>
              {MINIGAMES.map((game) => (
                <Pressable
                  key={game.id}
                  accessibilityRole="button"
                  onPress={() => openGame(game.Component)}
                  style={({ pressed }) => [
                    styles.gameCard,
                    { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.7 : 1 },
                  ]}>
                  <ThemedText>{game.title}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {game.description}
                  </ThemedText>
                </Pressable>
              ))}
              <Pressable
                accessibilityRole="button"
                onPress={() => setPickerOpen(false)}
                style={({ pressed }) => [
                  styles.testButton,
                  { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.7 : 1 },
                ]}>
                <ThemedText>Wróć</ThemedText>
              </Pressable>
            </View>
          </ThemedView>
        )}
        </GestureHandlerRootView>
      </Modal>
    </ThemedView>
  );
}

function Stepper({
  label,
  value,
  onDecrement,
  onIncrement,
}: {
  label: string;
  value: number;
  onDecrement: () => void;
  onIncrement: () => void;
}) {
  const theme = useTheme();

  return (
    <View style={styles.stepper}>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
      <View style={styles.stepperRow}>
        <Pressable
          accessibilityLabel={`Zmniejsz ${label.toLowerCase()}`}
          onPress={onDecrement}
          style={[styles.stepButton, { backgroundColor: theme.backgroundSelected }]}>
          <ThemedText type="subtitle">−</ThemedText>
        </Pressable>
        <ThemedText type="subtitle" style={styles.stepValue}>
          {pad(value)}
        </ThemedText>
        <Pressable
          accessibilityLabel={`Zwiększ ${label.toLowerCase()}`}
          onPress={onIncrement}
          style={[styles.stepButton, { backgroundColor: theme.backgroundSelected }]}>
          <ThemedText type="subtitle">+</ThemedText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scroll: {
    flexGrow: 1,
    alignItems: 'center',
    gap: Spacing.three,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.four,
    paddingBottom: Spacing.four,
  },
  alarmTime: {
    fontFamily: Fonts.mono,
    fontSize: 72,
    lineHeight: 84,
    fontWeight: '600',
  },
  pickers: {
    alignSelf: 'stretch',
    gap: Spacing.four,
    borderRadius: Spacing.four,
    padding: Spacing.four,
  },
  stepper: {
    gap: Spacing.two,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stepButton: {
    minWidth: 56,
    minHeight: 56,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepValue: {
    fontFamily: Fonts.mono,
    minWidth: 72,
    textAlign: 'center',
  },
  status: {
    textAlign: 'center',
  },
  mainButton: {
    alignSelf: 'stretch',
    alignItems: 'center',
    borderRadius: 16,
    paddingVertical: Spacing.three,
  },
  mainLabel: {
    color: '#ffffff',
  },
  testButton: {
    alignSelf: 'stretch',
    alignItems: 'center',
    borderRadius: 16,
    paddingVertical: Spacing.three,
  },
  ringing: {
    flex: 1,
    backgroundColor: '#111827',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.four,
    padding: Spacing.four,
  },
  ringingTitle: {
    color: '#ffffff',
  },
  ringingBody: {
    color: '#ffffff',
  },
  stopButton: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    paddingHorizontal: Spacing.five,
    paddingVertical: Spacing.three,
  },
  stopLabel: {
    color: '#111827',
  },
  minigame: {
    flex: 1,
  },
  closeTestWrap: {
    position: 'absolute',
    top: 0,
    right: 0,
    left: 0,
    alignItems: 'flex-end',
    paddingHorizontal: Spacing.four,
  },
  closeTest: {
    marginTop: Spacing.two,
    borderRadius: 12,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  picker: {
    flex: 1,
  },
  pickerBody: {
    flex: 1,
    gap: Spacing.three,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.three,
  },
  gameCard: {
    alignSelf: 'stretch',
    gap: Spacing.one,
    borderRadius: 16,
    padding: Spacing.four,
  },
  saved: {
    alignSelf: 'stretch',
    gap: Spacing.two,
  },
  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: 16,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.three,
  },
  savedTime: {
    flex: 1,
    gap: Spacing.one,
  },
  savedClock: {
    fontFamily: Fonts.mono,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '600',
  },
  savedAction: {
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.two,
  },
});
