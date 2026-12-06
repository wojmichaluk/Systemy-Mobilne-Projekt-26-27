import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'mobilki.saved-alarms';

export type SavedAlarm = {
  id: string;
  hour: number;
  minute: number;
  enabled: boolean;
  notificationId: string | null;
  nextFire: number | null;
};

export async function loadSavedAlarms(): Promise<SavedAlarm[]> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(isSavedAlarm);
}

export async function persistSavedAlarms(alarms: SavedAlarm[]) {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(alarms));
}

export function createSavedAlarm(hour: number, minute: number): SavedAlarm {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    hour,
    minute,
    enabled: true,
    notificationId: null,
    nextFire: null,
  };
}

function isSavedAlarm(value: unknown): value is SavedAlarm {
  if (!value || typeof value !== 'object') return false;
  const alarm = value as Partial<SavedAlarm>;
  return (
    typeof alarm.id === 'string' &&
    typeof alarm.hour === 'number' &&
    typeof alarm.minute === 'number' &&
    typeof alarm.enabled === 'boolean'
  );
}
