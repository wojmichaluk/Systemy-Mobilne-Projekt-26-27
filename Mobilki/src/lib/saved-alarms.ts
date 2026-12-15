import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'mobilki.saved-alarms';

export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

const DAY_LABEL: Record<number, string> = {
  1: 'Pn',
  2: 'Wt',
  3: 'Śr',
  4: 'Cz',
  5: 'Pt',
  6: 'So',
  0: 'Nd',
};

export type AlarmScheduleMode = 'native' | 'notification';

export type SavedAlarm = {
  id: string;
  hour: number;
  minute: number;
  days: number[];
  enabled: boolean;
  notificationIds: string[];
  nextFire: number | null;
  scheduleMode?: AlarmScheduleMode;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string) {
  return UUID_PATTERN.test(value);
}

export function generateAlarmUuid() {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid && isValidUuid(randomUuid)) {
    return randomUuid;
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    const nibble = char === 'x' ? random : (random & 0x3) | 0x8;
    return nibble.toString(16);
  });
}

export function toIsoWeekdays(days: number[]): (1 | 2 | 3 | 4 | 5 | 6 | 7)[] {
  return [...new Set(days.map((day) => (day === 0 ? 7 : day)))]
    .filter((day): day is 1 | 2 | 3 | 4 | 5 | 6 | 7 => day >= 1 && day <= 7)
    .sort((a, b) => a - b);
}

export function dayLabel(day: number) {
  return DAY_LABEL[day] ?? '';
}

export function describeDays(days: number[]) {
  const selected = new Set(days);
  const weekdays = [1, 2, 3, 4, 5];
  const weekend = [6, 0];
  if (ALL_DAYS.every((day) => selected.has(day))) return 'codziennie';
  if (weekdays.every((day) => selected.has(day)) && weekend.every((day) => !selected.has(day))) {
    return 'w dni robocze';
  }
  if (weekend.every((day) => selected.has(day)) && weekdays.every((day) => !selected.has(day))) {
    return 'w weekend';
  }
  const labels = DAY_ORDER.filter((day) => selected.has(day)).map((day) => DAY_LABEL[day]);
  return `w ${labels.join(', ')}`;
}

export async function loadSavedAlarms(): Promise<SavedAlarm[]> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((value) => {
    const alarm = normalizeAlarm(value);
    return alarm ? [alarm] : [];
  });
}

export async function persistSavedAlarms(alarms: SavedAlarm[]) {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(alarms));
}

export function createSavedAlarm(hour: number, minute: number, days: number[]): SavedAlarm {
  return {
    id: generateAlarmUuid(),
    hour,
    minute,
    days: normalizeDays(days),
    enabled: true,
    notificationIds: [],
    nextFire: null,
  };
}

function normalizeAlarm(value: unknown): SavedAlarm | null {
  if (!value || typeof value !== 'object') return null;
  const alarm = value as Partial<SavedAlarm> & { notificationId?: unknown };
  if (
    typeof alarm.id !== 'string' ||
    typeof alarm.hour !== 'number' ||
    typeof alarm.minute !== 'number' ||
    typeof alarm.enabled !== 'boolean'
  ) {
    return null;
  }

  const legacyId = typeof alarm.notificationId === 'string' ? [alarm.notificationId] : [];
  const notificationIds = Array.isArray(alarm.notificationIds)
    ? alarm.notificationIds.filter((id) => typeof id === 'string')
    : legacyId;
  const scheduleMode =
    alarm.scheduleMode === 'native' || alarm.scheduleMode === 'notification'
      ? alarm.scheduleMode
      : undefined;

  return {
    id: isValidUuid(alarm.id) ? alarm.id : generateAlarmUuid(),
    hour: alarm.hour,
    minute: alarm.minute,
    days: normalizeDays(alarm.days),
    enabled: alarm.enabled,
    notificationIds,
    nextFire: typeof alarm.nextFire === 'number' ? alarm.nextFire : null,
    scheduleMode,
  };
}

function normalizeDays(value: unknown) {
  if (!Array.isArray(value)) return [...ALL_DAYS];
  const days = [...new Set(value.filter((day) => typeof day === 'number' && day >= 0 && day <= 6))];
  return days.length > 0 ? days : [...ALL_DAYS];
}
