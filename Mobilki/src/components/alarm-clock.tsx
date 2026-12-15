import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Modal, Platform, Pressable, ScrollView, StyleSheet, Vibration, View } from 'react-native';
import { isRunningInExpoGo } from 'expo';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { getRandomMinigame, MINIGAMES, MinigameComponent } from '@/components/minigames/registry';
import { Fonts, Spacing } from '@/constants/theme';
import { useScreenInsets } from '@/hooks/use-screen-insets';
import { useTheme } from '@/hooks/use-theme';
import {
  cancelNativeAlarm,
  completeNativeAlarm,
  holdNativeAlarmRing,
  reconcileActiveNativeAlarm,
  releaseNativeAlarmHold,
  scheduleNativeAlarm,
  subscribeNativeAlarmEvents,
} from '@/lib/native-alarm';
import {
  ALL_DAYS,
  DAY_ORDER,
  createSavedAlarm,
  dayLabel,
  describeDays,
  loadSavedAlarms,
  persistSavedAlarms,
  type SavedAlarm,
} from '@/lib/saved-alarms';

const ALARM_CHANNEL = 'alarm-v4';
const ALARM_CATEGORY = 'alarm-ring';
const ALARM_NOTIFICATION_SOUND = 'alarm_ring.wav';
const EXACT_ALARM_WARNING = 'Brak zgody na dokładny alarm. Godzina może się przesunąć.';
const ALARM_HORIZON = 4;
const ALARM_BURST_SECONDS = [0, 30, 60, 90, 120, 150];

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function nextAlarmDate(hour: number, minute: number, days: number[], from = new Date()) {
  const allowed = new Set(days);
  for (let offset = 0; offset < 8; offset += 1) {
    const target = new Date(from);
    target.setDate(from.getDate() + offset);
    target.setHours(hour, minute, 0, 0);
    if (!allowed.has(target.getDay()) || target.getTime() <= from.getTime()) continue;
    return target;
  }

  const fallback = new Date(from);
  fallback.setDate(from.getDate() + 1);
  fallback.setHours(hour, minute, 0, 0);
  return fallback;
}

function whenLabel(target: Date, now: Date) {
  const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((dayStart(target) - dayStart(now)) / 86_400_000);
  if (diffDays <= 0) return '';
  if (diffDays === 1) return 'jutro ';
  return `${dayLabel(target.getDay())} `;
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

function upcomingAlarmDates(hour: number, minute: number, days: number[], count: number, from = new Date()) {
  const dates: Date[] = [];
  let cursor = from;
  for (let index = 0; index < count; index += 1) {
    const next = nextAlarmDate(hour, minute, days, cursor);
    dates.push(next);
    cursor = new Date(next.getTime() + 1000);
  }
  return dates;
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

function getAlarmIdFromNotification(notification: { request: { content: { data?: unknown } } }) {
  const data = notification.request.content.data;
  if (!data || typeof data !== 'object') return null;
  const alarmId = (data as { alarmId?: unknown }).alarmId;
  return typeof alarmId === 'string' ? alarmId : null;
}

let exactAlarmAsked = false;

async function prepareNotifications() {
  const Notifications = await import('expo-notifications');
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: AppState.currentState !== 'active',
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
  if (Platform.OS !== 'web') {
    try {
      await Notifications.setNotificationCategoryAsync(ALARM_CATEGORY, [
        {
          identifier: 'open-game',
          buttonTitle: 'Rozwiąż grę',
          options: { opensAppToForeground: true },
        },
      ]);
    } catch {
      // Kategoria powiadomień jest opcjonalna.
    }
  }
  if (Platform.OS === 'android') {
    for (const staleChannel of ['alarm', 'alarm-v2', 'alarm-v3']) {
      try {
        await Notifications.deleteNotificationChannelAsync(staleChannel);
      } catch {
        // Stary kanał mógł już nie istnieć. Jego ustawień Android i tak nie pozwala zmienić.
      }
    }
    await Notifications.setNotificationChannelAsync(ALARM_CHANNEL, {
      name: 'Budzik',
      importance: Notifications.AndroidImportance.MAX,
      bypassDnd: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      enableVibrate: true,
      vibrationPattern: [0, 500, 200, 500],
      ...(isRunningInExpoGo() ? {} : { sound: ALARM_NOTIFICATION_SOUND }),
      audioAttributes: {
        usage: Notifications.AndroidAudioUsage.ALARM,
        contentType: Notifications.AndroidAudioContentType.SONIFICATION,
        flags: {
          enforceAudibility: true,
          requestHardwareAudioVideoSynchronization: false,
        },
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

async function scheduleAlarmNotification(
  alarmId: string,
  hour: number,
  minute: number,
  days: number[],
) {
  const Notifications = await prepareNotifications();
  if (!Notifications) {
    return { ids: [] as string[], warning: 'W przeglądarce budzik działa tylko przy otwartej karcie.' };
  }

  const current = await Notifications.getPermissionsAsync();
  let status = current.status;
  if (status !== 'granted') {
    status = (
      await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: false, allowSound: true },
      })
    ).status;
  }
  if (status !== 'granted') {
    return {
      ids: [] as string[],
      warning: 'Brak zgody na powiadomienia. Budzik zadzwoni tylko przy otwartej aplikacji.',
    };
  }

  const exactWarning = await exactAlarmWarning(Notifications);
  const sound = isRunningInExpoGo() ? true : ALARM_NOTIFICATION_SOUND;
  const dates = upcomingAlarmDates(hour, minute, days, ALARM_HORIZON);
  const ids: string[] = [];
  try {
    for (let index = 0; index < dates.length; index += 1) {
      const offsets = index === 0 ? ALARM_BURST_SECONDS : [0];
      for (const offset of offsets) {
        const id = await Notifications.scheduleNotificationAsync({
          content: {
            title: 'Budzik',
            body: 'Pora wstawać — otwórz, aby rozwiązać grę',
            sound,
            categoryIdentifier: ALARM_CATEGORY,
            interruptionLevel: 'timeSensitive',
            priority: Notifications.AndroidNotificationPriority.MAX,
            vibrate: [0, 500, 200, 500],
            autoDismiss: false,
            sticky: true,
            data: { alarm: true, alarmId },
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: new Date(dates[index].getTime() + offset * 1000),
            channelId: ALARM_CHANNEL,
            ...(Platform.OS === 'android' ? { delivery: 'alarmClock' as const } : {}),
          },
        });
        ids.push(id);
      }
    }
    return { ids, warning: exactWarning };
  } catch (error) {
    await cancelAlarmNotification(ids);
    if (Platform.OS !== 'web') throw error;
    return {
      ids: [] as string[],
      warning: 'W przeglądarce budzik działa tylko przy otwartej karcie.',
    };
  }
}

async function cancelAlarmNotification(ids: string[]) {
  if (ids.length === 0) return;
  const Notifications = await import('expo-notifications');
  for (const id of ids) {
    try {
      await Notifications.cancelScheduledNotificationAsync(id);
    } catch {
      // Powiadomienie mogło już wygasnąć lub zostać usunięte.
    }
  }
}

function byTime(a: SavedAlarm, b: SavedAlarm) {
  return a.hour * 60 + a.minute - (b.hour * 60 + b.minute);
}

async function scheduleSaved(alarm: SavedAlarm) {
  await Promise.all([
    cancelAlarmNotification(alarm.notificationIds),
    cancelNativeAlarm(alarm.id),
  ]);
  if (!alarm.enabled) {
    return {
      alarm: { ...alarm, notificationIds: [], nextFire: null, scheduleMode: undefined },
      warning: null as string | null,
    };
  }

  const next = nextAlarmDate(alarm.hour, alarm.minute, alarm.days);
  const nativeResult = await scheduleNativeAlarm(alarm);
  if (nativeResult.scheduled) {
    return {
      alarm: {
        ...alarm,
        notificationIds: [],
        nextFire: next.getTime(),
        scheduleMode: 'native' as const,
      },
      warning: nativeResult.warning,
    };
  }

  const result = await scheduleAlarmNotification(alarm.id, alarm.hour, alarm.minute, alarm.days);
  return {
    alarm: {
      ...alarm,
      notificationIds: result.ids,
      nextFire: next.getTime(),
      scheduleMode: 'notification' as const,
    },
    warning: result.warning ?? nativeResult.warning,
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

type AlarmPlayer = {
  loop: boolean;
  play: () => void;
  pause: () => void;
  remove: () => void;
  volume: number;
  replace: (source: number) => void;
  shouldCorrectPitch: boolean;
  setPlaybackRate: (rate: number) => void;
  setActiveForLockScreen: (
    active: boolean,
    metadata?: { title?: string; artist?: string },
    options?: {
      showSeekForward?: boolean;
      showSeekBackward?: boolean;
      showNextTrack?: boolean;
      showPreviousTrack?: boolean;
    },
  ) => void;
};

const ALARM_ASSET = require('@/assets/sounds/alarm.wav') as number;
const KEEPALIVE_ASSET = require('@/assets/sounds/keepalive.wav') as number;
const LOCK_SCREEN_META = { title: 'Budzik', artist: 'Pora wstawać' };
const LOCK_SCREEN_OPTIONS = {
  showSeekForward: false,
  showSeekBackward: false,
  showNextTrack: false,
  showPreviousTrack: false,
};

let activeAlarmPlayer: AlarmPlayer | null = null;
let audioGeneration = 0;
let playbackKind: 'idle' | 'armed' | 'ringing' = 'idle';
let wantRinging = false;
let ensurePlayerTask: Promise<AlarmPlayer | null> | null = null;
let audioModeChain: Promise<void> = Promise.resolve();

function enqueueAudioMode(ringingNow: boolean, background: boolean) {
  audioModeChain = audioModeChain
    .then(async () => {
      const { setAudioModeAsync } = await import('expo-audio');
      await setAudioModeAsync({
        playsInSilentMode: true,
        interruptionMode: ringingNow ? 'doNotMix' : 'mixWithOthers',
        shouldPlayInBackground: background,
      });
    })
    .catch(() => undefined);
  return audioModeChain;
}

function stopAlarmSound() {
  audioGeneration += 1;
  playbackKind = 'idle';
  const player = activeAlarmPlayer;
  activeAlarmPlayer = null;
  if (!player) return;
  try {
    player.setActiveForLockScreen(false);
  } catch {
    // Ekran blokady mógł nie być podpięty.
  }
  try {
    player.loop = false;
    player.volume = 0;
    player.pause();
    player.remove();
  } catch {
    // Odtwarzacz mógł już zostać zwolniony.
  }
  void enqueueAudioMode(false, false);
}

async function ensureAlarmPlayer() {
  if (activeAlarmPlayer) return activeAlarmPlayer;
  if (ensurePlayerTask) return ensurePlayerTask;

  const generation = audioGeneration;
  ensurePlayerTask = (async () => {
    const { createAudioPlayer } = await import('expo-audio');
    await enqueueAudioMode(wantRinging, true);
    if (generation !== audioGeneration || activeAlarmPlayer) return activeAlarmPlayer;
    const nextPlayer = createAudioPlayer(KEEPALIVE_ASSET, { keepAudioSessionActive: true });
    nextPlayer.loop = true;
    nextPlayer.volume = 1;
    if (generation !== audioGeneration) {
      nextPlayer.pause();
      nextPlayer.remove();
      return null;
    }
    activeAlarmPlayer = nextPlayer;
    playbackKind = 'armed';
    nextPlayer.play();
    return nextPlayer;
  })();

  try {
    return await ensurePlayerTask;
  } finally {
    ensurePlayerTask = null;
  }
}

async function applyAlarmPlayback() {
  const player = await ensureAlarmPlayer();
  if (!player || player !== activeAlarmPlayer) return;
  await enqueueAudioMode(wantRinging, true);
  if (player !== activeAlarmPlayer) return;
  player.loop = true;
  if (wantRinging) {
    if (playbackKind !== 'ringing') {
      player.replace(ALARM_ASSET);
      player.shouldCorrectPitch = true;
      player.setPlaybackRate(1);
    }
    player.volume = 1;
    try {
      player.setActiveForLockScreen(true, LOCK_SCREEN_META, LOCK_SCREEN_OPTIONS);
    } catch {
      // Sterowanie z ekranu blokady jest dodatkowe wobec samego dźwięku.
    }
    player.play();
    playbackKind = 'ringing';
    return;
  }
  if (playbackKind !== 'armed') {
    player.replace(KEEPALIVE_ASSET);
    player.setPlaybackRate(1);
  }
  try {
    player.setActiveForLockScreen(false);
  } catch {
    // Ekran blokady mógł nie być podpięty.
  }
  player.volume = 1;
  player.play();
  playbackKind = 'armed';
}

export function AlarmClock() {
  const theme = useTheme();
  const insets = useScreenInsets();
  const [now, setNow] = useState<Date | null>(null);
  const [hour, setHour] = useState(7);
  const [minute, setMinute] = useState(0);
  const [days, setDays] = useState<number[]>(ALL_DAYS);
  const [alarms, setAlarms] = useState<SavedAlarm[]>([]);
  const [ready, setReady] = useState(false);
  const [ringing, setRinging] = useState(false);
  const [activeNativeAlarmId, setActiveNativeAlarmId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [ActiveMinigame, setActiveMinigame] = useState<MinigameComponent | null>(null);
  const alarmsRef = useRef<SavedAlarm[]>([]);
  const activeNativeAlarmIdRef = useRef<string | null>(null);
  const ringingRef = useRef(false);
  const suppressRingRef = useRef(false);
  const chain = useRef(Promise.resolve());
  const runLocked = useRef(<T,>(task: () => Promise<T>) => {
    const result = chain.current.then(task, task);
    chain.current = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }).current;

  ringingRef.current = ringing;

  const triggerRinging = useCallback(
    (options?: { alarmId?: string | null; openMinigame?: boolean }) => {
      if (suppressRingRef.current) return;
      const candidateId =
        options?.alarmId ??
        activeNativeAlarmIdRef.current ??
        alarmsRef.current.find((alarm) => shouldRing(alarm, Date.now()))?.id ??
        null;
      if (candidateId) {
        activeNativeAlarmIdRef.current = candidateId;
        setActiveNativeAlarmId(candidateId);
      }
      setRinging(true);
      if (options?.openMinigame) {
        setPickerOpen(false);
        setActiveMinigame((current: MinigameComponent | null) => current ?? getRandomMinigame());
      }
    },
    [],
  );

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
      const [loaded, activeNative] = await Promise.all([
        loadSavedAlarms(),
        reconcileActiveNativeAlarm(RING_GRACE_MS),
      ]);
      const at = Date.now();
      const next: SavedAlarm[] = [];
      let warning: string | null = null;
      let dueAlarmId: string | null = activeNative?.alarmId ?? null;

      for (const alarm of loaded) {
        const ringingNow = shouldRing(alarm, at) || activeNative?.alarmId === alarm.id;
        if (ringingNow && alarm.scheduleMode === 'native') {
          next.push(alarm);
          dueAlarmId = dueAlarmId ?? alarm.id;
          continue;
        }
        const scheduled = await scheduleSaved(alarm);
        warning = scheduled.warning ?? warning;
        next.push(
          ringingNow ? { ...scheduled.alarm, nextFire: alarm.nextFire } : scheduled.alarm,
        );
        if (ringingNow) dueAlarmId = dueAlarmId ?? alarm.id;
      }

      next.sort(byTime);
      await persistSavedAlarms(next);
      if (!active) return;
      alarmsRef.current = next;
      setAlarms(next);
      setNotice(warning);
      setReady(true);
      if (activeNative) {
        triggerRinging({
          alarmId: activeNative.alarmId,
          openMinigame: activeNative.openMinigameImmediately,
        });
      } else if (dueAlarmId) {
        triggerRinging({ alarmId: dueAlarmId });
      }
    });
    return () => {
      active = false;
    };
  }, [runLocked, triggerRinging]);

  useEffect(() => {
    let received: Subscription | undefined;
    let response: Subscription | undefined;
    let unsubscribeNative: (() => void) | undefined;
    let active = true;

    prepareNotifications().then((Notifications) => {
      if (!Notifications || !active) return;

      const openGame = (
        notification: { request: { content: { data?: unknown } } },
        openMinigame = false,
      ) => {
        if (suppressRingRef.current) return;
        if (isAlarmNotification(notification)) {
          triggerRinging({
            alarmId: getAlarmIdFromNotification(notification),
            openMinigame,
          });
        }
      };

      received = Notifications.addNotificationReceivedListener((notification) => {
        openGame(notification, false);
      });
      response = Notifications.addNotificationResponseReceivedListener((event) => {
        openGame(event.notification, true);
      });

      if (Platform.OS !== 'web') {
        const last = Notifications.getLastNotificationResponse();
        if (last && isAlarmNotification(last.notification)) {
          const stamp = last.notification.date;
          const firedAt = stamp > 10_000_000_000 ? stamp : stamp * 1000;
          if (!suppressRingRef.current && Date.now() - firedAt < RING_GRACE_MS) {
            triggerRinging({
              alarmId: getAlarmIdFromNotification(last.notification),
              openMinigame: true,
            });
          }
          Notifications.clearLastNotificationResponse();
        }
      }
    });

    void subscribeNativeAlarmEvents((nativeAlarm) => {
      if (!active) return;
      triggerRinging({
        alarmId: nativeAlarm.alarmId,
        openMinigame: nativeAlarm.openMinigameImmediately,
      });
    }).then((cleanup) => {
      if (!active) {
        cleanup();
      } else {
        unsubscribeNative = cleanup;
      }
    });

    const appState = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        if (ringingRef.current && activeNativeAlarmIdRef.current) {
          void releaseNativeAlarmHold(activeNativeAlarmIdRef.current);
        }
        return;
      }

      void reconcileActiveNativeAlarm(RING_GRACE_MS).then((activeNative) => {
        if (!active) return;
        if (activeNative) {
          triggerRinging({
            alarmId: activeNative.alarmId,
            openMinigame: activeNative.openMinigameImmediately,
          });
          return;
        }
        const at = Date.now();
        const due = alarmsRef.current.find((alarm) => shouldRing(alarm, at));
        if (!suppressRingRef.current && due) {
          triggerRinging({ alarmId: due.id });
          return;
        }
        if (alarmsRef.current.some((alarm) => isStale(alarm, at))) {
          void runLocked(() => refreshStale(at));
        }
      });
    });

    return () => {
      active = false;
      received?.remove();
      response?.remove();
      unsubscribeNative?.();
      appState.remove();
    };
  }, [runLocked, triggerRinging]);

  useEffect(() => {
    if (ringing || now == null || suppressRingRef.current) return;
    const due = alarms.find((alarm) => shouldRing(alarm, now.getTime()));
    if (due) {
      triggerRinging({ alarmId: due.id });
    }
  }, [alarms, now, ringing, triggerRinging]);

  useEffect(() => {
    if (!ringing || !activeNativeAlarmId || Platform.OS === 'web') return;
    const renewHold = () => {
      if (AppState.currentState !== 'active') return;
      void holdNativeAlarmRing(activeNativeAlarmId, 45);
    };
    renewHold();
    const id = setInterval(renewHold, 25_000);
    return () => clearInterval(id);
  }, [activeNativeAlarmId, ringing]);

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

  const needsKeepalive =
    ready && alarms.some((alarm) => alarm.enabled && alarm.scheduleMode !== 'native');

  useEffect(() => {
    if (Platform.OS === 'web') return;
    wantRinging = ringing;
    if (!needsKeepalive && !ringing) {
      stopAlarmSound();
      return;
    }
    let cancelled = false;
    let level = 0;

    const applyIntensity = () => {
      const player = activeAlarmPlayer;
      if (!wantRinging || !player || playbackKind !== 'ringing') return;
      const step = Math.min(level, 4);
      player.shouldCorrectPitch = true;
      player.volume = 1;
      player.setPlaybackRate(1 + step * 0.03);
    };

    const intensityTimer = ringing
      ? setInterval(() => {
          level += 1;
          applyIntensity();
        }, 45_000)
      : undefined;

    void applyAlarmPlayback()
      .then(() => {
        if (!cancelled) applyIntensity();
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      if (intensityTimer) clearInterval(intensityTimer);
    };
  }, [needsKeepalive, ringing]);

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
    stopAlarmSound();
    Vibration.cancel();
    suppressRingRef.current = true;
    const at = Date.now();
    const dueIds = new Set(
      alarmsRef.current.filter((alarm) => shouldRing(alarm, at)).map((alarm) => alarm.id),
    );
    const activeNativeId = activeNativeAlarmIdRef.current;
    if (activeNativeId) {
      dueIds.add(activeNativeId);
    }
    activeNativeAlarmIdRef.current = null;
    setActiveNativeAlarmId(null);

    const postponed = alarmsRef.current.map((alarm) => {
      if (!dueIds.has(alarm.id)) return alarm;
      return {
        ...alarm,
        nextFire: nextAlarmDate(alarm.hour, alarm.minute, alarm.days, new Date(at)).getTime(),
      };
    });
    alarmsRef.current = postponed;
    setAlarms(postponed);
    setRinging(false);
    void runLocked(async () => {
      for (const id of dueIds) {
        await completeNativeAlarm(id);
      }
      const next: SavedAlarm[] = [];
      for (const alarm of postponed) {
        next.push(dueIds.has(alarm.id) ? (await scheduleSaved(alarm)).alarm : alarm);
      }
      await commit(next);
      try {
        const Notifications = await import('expo-notifications');
        Notifications.clearLastNotificationResponse();
        await Notifications.dismissAllNotificationsAsync();
      } catch {
        // Na webie systemowe powiadomienia nie zawsze dają się zamknąć.
      } finally {
        setTimeout(() => {
          suppressRingRef.current = false;
        }, 3000);
      }
    });
  }

  function changeHour(delta: number) {
    setHour((value) => (value + delta + 24) % 24);
  }

  function changeMinute(delta: number) {
    setMinute((value) => (value + delta + 60) % 60);
  }

  function toggleDay(day: number) {
    setDays((current) => {
      if (current.includes(day)) {
        return current.length === 1 ? current : current.filter((value) => value !== day);
      }
      return [...current, day];
    });
  }

  function saveAlarm() {
    void runLocked(async () => {
      if (alarmsRef.current.some((alarm) => alarm.hour === hour && alarm.minute === minute)) {
        setNotice('Taki budzik jest już zapisany.');
        return;
      }
      setSaving(true);
      try {
        const scheduled = await scheduleSaved(createSavedAlarm(hour, minute, days));
        await commit([...alarmsRef.current, scheduled.alarm]);
        setNotice(scheduled.warning ?? `Budzik zapisany. Zadzwoni ${describeDays(days)}.`);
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
      await Promise.all([
        cancelAlarmNotification(current?.notificationIds ?? []),
        cancelNativeAlarm(id),
      ]);
      await commit(alarmsRef.current.filter((alarm) => alarm.id !== id));
      setNotice(null);
    });
  }

  const soonest = alarms
    .filter((alarm) => alarm.enabled && alarm.nextFire != null)
    .sort((a, b) => (a.nextFire ?? 0) - (b.nextFire ?? 0))[0];
  const soonestDate = soonest?.nextFire != null ? new Date(soonest.nextFire) : null;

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

        <View style={styles.days}>
          {DAY_ORDER.map((day) => {
            const selected = days.includes(day);
            return (
              <Pressable
                key={day}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={dayLabel(day)}
                onPress={() => toggleDay(day)}
                style={[
                  styles.day,
                  { backgroundColor: selected ? '#3c87f7' : theme.backgroundSelected },
                ]}>
                <ThemedText type="small" style={selected ? styles.daySelected : undefined}>
                  {dayLabel(day)}
                </ThemedText>
              </Pressable>
            );
          })}
        </View>

        <ThemedText type="small" themeColor="textSecondary" style={styles.status}>
          {soonestDate
            ? `Następny zadzwoni ${now ? whenLabel(soonestDate, now) : ''}o ${pad(soonestDate.getHours())}:${pad(soonestDate.getMinutes())}${now ? `, ${formatRemaining(soonestDate, now)}` : ''}`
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
                    {alarm.enabled ? `Włączony, ${describeDays(alarm.days)}` : 'Wyłączony'}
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
  days: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    gap: Spacing.one,
  },
  day: {
    flex: 1,
    minHeight: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  daySelected: {
    color: '#ffffff',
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
