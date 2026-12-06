export const GOAL = 300;
const HIT_START = 0.74;
const HIT_END = 0.95;

export type Kind = 'block' | 'low' | 'high' | 'coin';
export type Pose = 'run' | 'jump' | 'slide';

export type Entity = {
  id: number;
  lane: number;
  kind: Kind;
  progress: number;
  resolved: boolean;
  collected: boolean;
};

export type RunState = {
  distance: number;
  coins: number;
  lane: number;
  pose: Pose;
  poseUntil: number;
  entities: Entity[];
  nextId: number;
  spawnIn: number;
  recoverAt: number;
  hit: boolean;
  hitKind: Kind | null;
  finished: boolean;
  lastTime: number;
};

export function createRun(): RunState {
  return {
    distance: 0,
    coins: 0,
    lane: 1,
    pose: 'run',
    poseUntil: 0,
    entities: [],
    nextId: 1,
    spawnIn: 0.85,
    recoverAt: 0,
    hit: false,
    hitKind: null,
    finished: false,
    lastTime: 0,
  };
}

export function recover(state: RunState) {
  state.distance = 0;
  state.coins = 0;
  state.entities = [];
  state.spawnIn = 0.85;
  state.pose = 'run';
  state.poseUntil = 0;
  state.hit = false;
  state.hitKind = null;
  state.recoverAt = 0;
}

export function step(state: RunState, dt: number): 'run' | 'win' {
  const speed = 0.36 + Math.min(0.38, state.distance / 1100);
  state.distance += speed * dt * 30;

  for (const entity of state.entities) {
    entity.progress += speed * dt;
  }

  let crashed = false;
  for (const entity of state.entities) {
    if (entity.resolved || entity.progress < HIT_START) continue;
    if (entity.progress > HIT_END) {
      entity.resolved = true;
      continue;
    }
    if (entity.lane !== state.lane) continue;
    if (entity.kind === 'coin') {
      entity.collected = true;
      entity.resolved = true;
      state.coins += 1;
      continue;
    }
    if (clears(entity.kind, state.pose)) {
      entity.resolved = true;
      continue;
    }
    if (entity.progress >= HIT_END - 0.03) {
      crashed = true;
      entity.resolved = true;
      state.hitKind = entity.kind;
      break;
    }
  }

  if (crashed) {
    state.hit = true;
    state.recoverAt = performance.now() + 900;
    return 'run';
  }

  state.entities = state.entities.filter((entity) => !entity.collected && entity.progress < 1.2);

  state.spawnIn -= dt;
  if (state.spawnIn <= 0) {
    const spawned = spawn(state);
    state.spawnIn = spawned ? Math.max(0.58, 1.18 - state.distance / 700) : 0.16;
  }

  if (state.distance >= GOAL) {
    state.distance = GOAL;
    state.finished = true;
    return 'win';
  }
  return 'run';
}

export function hitHint(kind: Kind | null) {
  if (kind === 'low') return 'Płotek trzeba przeskoczyć.';
  if (kind === 'high') return 'Pod belką trzeba się schylić.';
  if (kind === 'block') return 'Skrzynię wymijasz zmianą toru.';
  return 'Jeszcze raz od startu.';
}

function clears(kind: Kind, pose: Pose) {
  if (kind === 'low') return pose === 'jump';
  if (kind === 'high') return pose === 'slide';
  return false;
}

function spawn(state: RunState) {
  if (state.entities.some((entity) => entity.progress < 0.2)) return false;
  const count = state.distance > 90 && Math.random() < 0.42 ? 2 : 1;
  const lanes = shuffle([0, 1, 2]).slice(0, count);
  for (const lane of lanes) {
    state.entities.push({
      id: state.nextId,
      lane,
      kind: rollKind(),
      progress: 0,
      resolved: false,
      collected: false,
    });
    state.nextId += 1;
  }
  return true;
}

function rollKind(): Kind {
  const roll = Math.random();
  if (roll < 0.16) return 'coin';
  if (roll < 0.48) return 'low';
  if (roll < 0.74) return 'block';
  return 'high';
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
