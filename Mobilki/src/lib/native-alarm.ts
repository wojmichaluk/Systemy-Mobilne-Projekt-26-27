import { isRunningInExpoGo, requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type {
  AlarmAction,
  AlarmContext,
  AlarmPermissionResponse,
  AlarmScheduleInput,
  AlarmStateChange,
  ScheduledAlarm,
} from 'react-native-alarm-scheduler';

import { toIsoWeekdays, type SavedAlarm } from '@/lib/saved-alarms';

export const NATIVE_IOS_ALARM_SOUND = 'alarm_ring.caf';
export const NATIVE_ANDROID_ALARM_SOUND = 'alarm_ring';

type AlarmSchedulerApi = {
  getPermissionsAsync: () => Promise<AlarmPermissionResponse>;
  requestPermissionsAsync: () => Promise<AlarmPermissionResponse>;
  openAlarmSettingsAsync: () => Promise<boolean>;
  openFullScreenIntentSettingsAsync: () => Promise<boolean>;
  scheduleAlarmAsync: (alarm: AlarmScheduleInput) => Promise<ScheduledAlarm>;
  cancelAlarmAsync: (id: string) => Promise<boolean>;
  getCurrentAlarmContextAsync: () => Promise<AlarmContext | null>;
  getPendingAlarmActionsAsync: () => Promise<AlarmAction[]>;
  clearPendingAlarmActionsAsync: (ids?: string[]) => Promise<void>;
  getPendingNativeAlarmHandoffAsync: () => Promise<AlarmAction | null>;
  clearPendingNativeAlarmHandoffAsync: () => Promise<void>;
  completeNativeAlarmAsync: (alarmId: string) => Promise<void>;
  holdRingAsync: (
    alarmId: string,
    options?: { seconds?: number; volume?: number; vibrate?: boolean },
  ) => Promise<{ alarmId: string; held: boolean; resumesAt?: number }>;
  releaseRingHoldAsync: (alarmId: string) => Promise<void>;
  addListener: <K extends 'onAlarmTriggered' | 'onAlarmAction' | 'onAlarmStateChange'>(
    eventName: K,
    listener: K extends 'onAlarmTriggered'
      ? (alarm: ScheduledAlarm) => void
      : K extends 'onAlarmAction'
        ? (action: AlarmAction) => void
        : (event: AlarmStateChange) => void,
  ) => { remove: () => void };
};

let cachedScheduler: AlarmSchedulerApi | null | undefined;

async function getAlarmScheduler(): Promise<AlarmSchedulerApi | null> {
  if (cachedScheduler !== undefined) return cachedScheduler;
  if (Platform.OS === 'web' || isRunningInExpoGo()) {
    cachedScheduler = null;
    return null;
  }
  if (!requireOptionalNativeModule('AlarmScheduler')) {
    cachedScheduler = null;
    return null;
  }
  try {
    const mod = await import('react-native-alarm-scheduler');
    cachedScheduler = (mod.default ?? mod.AlarmScheduler) as AlarmSchedulerApi;
    return cachedScheduler;
  } catch {
    cachedScheduler = null;
    return null;
  }
}

export type NativeScheduleResult =
  | {
      scheduled: true;
      timestamp: number;
      warning: string | null;
    }
  | {
      scheduled: false;
      reason: 'expo-go' | 'unavailable' | 'denied' | 'error';
      warning: string | null;
    };

export async function scheduleNativeAlarm(alarm: SavedAlarm): Promise<NativeScheduleResult> {
  const scheduler = await getAlarmScheduler();
  if (!scheduler) {
    return {
      scheduled: false,
      reason: 'expo-go',
      warning:
        Platform.OS === 'web'
          ? null
          : 'Tryb Expo Go: do pełnego budzika przy zamkniętej aplikacji zbuduj Development Build (npx expo run:ios).',
    };
  }

  let permissions: AlarmPermissionResponse;
  try {
    permissions = await scheduler.getPermissionsAsync();
    if (permissions.status === 'notDetermined' || !permissions.canScheduleExactAlarms) {
      permissions = await scheduler.requestPermissionsAsync();
    }
  } catch {
    return {
      scheduled: false,
      reason: 'error',
      warning: null,
    };
  }

  if (permissions.status === 'unavailable') {
    return {
      scheduled: false,
      reason: 'unavailable',
      warning:
        Platform.OS === 'ios'
          ? 'AlarmKit wymaga iOS 26+ (i kompilacji w Xcode 26+). Używam 3-minutowej serii powiadomień oraz działania w tle.'
          : null,
    };
  }

  if (!permissions.canScheduleExactAlarms) {
    return {
      scheduled: false,
      reason: 'denied',
      warning:
        Platform.OS === 'ios'
          ? 'Brak zgody na AlarmKit (Budziki) w Ustawieniach iOS. Używam awaryjnych powiadomień.'
          : 'Brak zgody na dokładne alarmy w Ustawieniach Androida. Używam awaryjnych powiadomień.',
    };
  }

  try {
    const scheduled = await scheduler.scheduleAlarmAsync({
      id: alarm.id,
      hour: alarm.hour,
      minute: alarm.minute,
      title: 'Budzik',
      weekdays: toIsoWeekdays(alarm.days),
      ios: {
        alertTitle: 'Budzik — Pora wstawać!',
        alertActionMode: 'openAppOnly',
        secondaryButtonTitle: 'Rozwiąż grę',
        secondaryButtonBehavior: 'openApp',
        stopButtonTitle: 'Otwórz grę',
        stopIntentBehavior: 'rescheduleImmediate',
        soundName: NATIVE_IOS_ALARM_SOUND,
        metadata: {
          alarmId: alarm.id,
          source: 'mobilki-budzik',
        },
      },
      android: {
        alertBody: 'Rozwiąż minigrę, aby wyłączyć budzik',
        soundName: NATIVE_ANDROID_ALARM_SOUND,
        launchUri: 'mobilki://',
        fullScreen: true,
        enforceVolume: true,
        maxRingDurationSeconds: 0,
      },
    });

    const warning =
      Platform.OS === 'android' && permissions.canUseFullScreenIntent === false
        ? 'Włącz w Ustawieniach uprawnienie pełnoekranowego budzika, aby ekran alarmu otwierał się na blokadzie.'
        : null;

    return {
      scheduled: true,
      timestamp: scheduled.timestamp,
      warning,
    };
  } catch {
    return {
      scheduled: false,
      reason: 'error',
      warning: null,
    };
  }
}

export async function cancelNativeAlarm(alarmId: string) {
  const scheduler = await getAlarmScheduler();
  if (!scheduler) return;
  try {
    await scheduler.cancelAlarmAsync(alarmId);
  } catch {
    // Alarm mógł nie istnieć w natywnym magazynie.
  }
}

export type ActiveNativeAlarm = {
  alarmId: string;
  openMinigameImmediately: boolean;
};

export async function reconcileActiveNativeAlarm(
  graceMs: number,
): Promise<ActiveNativeAlarm | null> {
  const scheduler = await getAlarmScheduler();
  if (!scheduler) return null;

  try {
    const handoff = await scheduler.getPendingNativeAlarmHandoffAsync();
    if (handoff?.alarmId) {
      await scheduler.clearPendingNativeAlarmHandoffAsync();
      return {
        alarmId: handoff.alarmId,
        openMinigameImmediately: handoff.action === 'secondaryOpen',
      };
    }

    const context = await scheduler.getCurrentAlarmContextAsync();
    if (context?.id && (context.state === 'alerting' || context.state === 'held')) {
      return {
        alarmId: context.id,
        openMinigameImmediately: false,
      };
    }

    const actions = await scheduler.getPendingAlarmActionsAsync();
    const now = Date.now();
    const recent = actions.find(
      (action) =>
        (action.action === 'secondaryOpen' || action.action === 'nativeStop') &&
        now - action.timestamp <= graceMs,
    );
    if (recent?.alarmId) {
      return {
        alarmId: recent.alarmId,
        openMinigameImmediately: recent.action === 'secondaryOpen',
      };
    }
  } catch {
    // Brak dostępnego stanu natywnego.
  }
  return null;
}

export async function holdNativeAlarmRing(alarmId: string, seconds = 45) {
  const scheduler = await getAlarmScheduler();
  if (!scheduler) return false;
  try {
    const result = await scheduler.holdRingAsync(alarmId, {
      seconds,
      volume: 0,
      vibrate: false,
    });
    return result.held;
  } catch {
    return false;
  }
}

export async function releaseNativeAlarmHold(alarmId: string) {
  const scheduler = await getAlarmScheduler();
  if (!scheduler) return;
  try {
    await scheduler.releaseRingHoldAsync(alarmId);
  } catch {
    // Hold mógł już wygasnąć lub nie istnieć.
  }
}

export async function completeNativeAlarm(alarmId: string) {
  const scheduler = await getAlarmScheduler();
  if (!scheduler) return;
  try {
    await scheduler.completeNativeAlarmAsync(alarmId);
  } catch {
    // Alarm mógł nie być aktywny natywnie.
  }
  try {
    await scheduler.clearPendingNativeAlarmHandoffAsync();
    await scheduler.clearPendingAlarmActionsAsync();
  } catch {
    // Ignorujemy błędy czyszczenia kolejki zdarzeń.
  }
}

export async function subscribeNativeAlarmEvents(
  onRing: (alarm: ActiveNativeAlarm) => void,
): Promise<() => void> {
  const scheduler = await getAlarmScheduler();
  if (!scheduler) return () => undefined;

  const subs = [
    scheduler.addListener('onAlarmTriggered', (alarm) => {
      if (alarm?.id) {
        onRing({ alarmId: alarm.id, openMinigameImmediately: false });
      }
    }),
    scheduler.addListener('onAlarmAction', (action) => {
      if (
        action?.alarmId &&
        (action.action === 'secondaryOpen' || action.action === 'nativeStop')
      ) {
        onRing({
          alarmId: action.alarmId,
          openMinigameImmediately: action.action === 'secondaryOpen',
        });
      }
    }),
    scheduler.addListener('onAlarmStateChange', (event) => {
      if (event?.id && event.state === 'alerting') {
        onRing({ alarmId: event.id, openMinigameImmediately: false });
      }
    }),
  ];

  return () => {
    for (const sub of subs) {
      sub.remove();
    }
  };
}
