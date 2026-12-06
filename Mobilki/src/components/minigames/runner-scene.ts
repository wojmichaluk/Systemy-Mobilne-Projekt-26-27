import type { ExpoWebGLRenderingContext } from 'expo-gl';
import * as THREE from 'three';

import type { Kind, RunState } from '@/components/minigames/runner-logic';

const LANE_X = [-1.7, 0, 1.7];
const POOL = 12;

type Slot = {
  group: THREE.Group;
  block: THREE.Object3D;
  low: THREE.Object3D;
  high: THREE.Object3D;
  coin: THREE.Object3D;
};

type Building = {
  mesh: THREE.Object3D;
  seed: number;
};

export function mountRunnerScene(
  gl: ExpoWebGLRenderingContext,
  getState: () => RunState,
  isAlive: () => boolean,
): () => void {
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  if (width === 0 || height === 0) return () => {};

  const host = globalThis as { WebGLRenderingContext?: unknown };
  const previousContext = host.WebGLRenderingContext;
  host.WebGLRenderingContext = undefined;

  const canvas = {
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    style: {},
    addEventListener: () => {},
    removeEventListener: () => {},
    getContextAttributes: () => gl.getContextAttributes?.() ?? { alpha: false, antialias: true },
  };

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: canvas as unknown as HTMLCanvasElement,
      context: gl as unknown as WebGL2RenderingContext,
      antialias: true,
      alpha: false,
    });
  } finally {
    host.WebGLRenderingContext = previousContext;
  }

  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.setClearColor(0x243044, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();

  const camera = new THREE.PerspectiveCamera(62, width / Math.max(1, height), 0.1, 90);
  camera.position.set(0, 2.85, 6.35);
  camera.lookAt(0, 0.95, -8);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const track = (geometry: THREE.BufferGeometry) => {
    geometries.push(geometry);
    return geometry;
  };
  const shade = <T extends THREE.Material>(material: T) => {
    materials.push(material);
    return material;
  };

  const uTime = { value: 0 };
  const uScroll = { value: 0 };
  const uCamera = { value: new THREE.Vector3() };

  scene.add(makeSky(track, shade, uTime));
  scene.add(makeGround(track, shade, uScroll));
  scene.add(makeRail(track, shade, uCamera, -2.75));
  scene.add(makeRail(track, shade, uCamera, 2.75));
  scene.add(makePortal(track, shade, uCamera));

  const buildings = makeBuildings(scene, track, shade);
  const slots = makeSlots(scene, track, shade, uCamera);
  const runner = makeRunner(track, shade, uCamera);
  scene.add(runner.root);

  let frame = 0;
  let laneVisual = 0;
  let laneFrom = 0;
  let laneTo = 0;
  let laneT = 1;
  let lastLane = 1;
  let squashVisual = 1;
  let runPhase = 0;
  let camX = 0;
  let lastTick = performance.now();
  const started = lastTick;
  const slotById = new Map<number, number>();

  const tick = () => {
    if (!isAlive()) return;
    frame = requestAnimationFrame(tick);
    const state = getState();
    const now = performance.now();
    const dt = Math.min(0.034, (now - lastTick) / 1000);
    lastTick = now;
    const seconds = (now - started) / 1000;
    uTime.value = seconds;
    uScroll.value = state.distance * 0.045;

    let targetHeight = 0;
    let targetSquash = 1;
    if (state.pose === 'jump') {
      const t = 1 - (state.poseUntil - now) / 560;
      const clamped = Math.min(1, Math.max(0, t));
      targetHeight = Math.sin(clamped * Math.PI) * 1.35;
    } else if (state.pose === 'slide') {
      targetSquash = 0.46;
    }

    if (state.lane !== lastLane) {
      laneFrom = laneVisual;
      laneTo = LANE_X[state.lane] ?? laneVisual;
      laneT = 0;
      lastLane = state.lane;
    }
    laneT = Math.min(1, laneT + dt / 0.16);
    const slide = laneT * laneT * (3 - 2 * laneT);
    laneVisual = laneFrom + (laneTo - laneFrom) * slide;
    squashVisual += (targetSquash - squashVisual) * (1 - Math.exp(-16 * dt));
    const bob = state.pose === 'run' ? Math.abs(Math.sin(runPhase)) * 0.03 : 0;
    runner.root.position.x = laneVisual;
    runner.rig.position.y = targetHeight + bob;
    runner.rig.scale.y = squashVisual;
    runner.shadow.position.x = 0;
    runner.shadow.scale.setScalar(Math.max(0.5, 1 - targetHeight * 0.32));

    if (state.pose === 'run') runPhase += dt * 11;
    const swing = state.pose === 'run' ? Math.sin(runPhase) * 0.55 : state.pose === 'jump' ? 0.35 : 0.2;
    runner.leftLeg.rotation.x = swing;
    runner.rightLeg.rotation.x = -swing;
    runner.leftArm.rotation.x = -swing * 0.65;
    runner.rightArm.rotation.x = swing * 0.65;

    camX += (laneVisual * 0.72 - camX) * (1 - Math.exp(-7 * dt));
    camera.position.x = camX;
    camera.lookAt(camX * 0.35, 0.9, -9);
    uCamera.value.copy(camera.position);

    buildings.forEach((building) => {
      const span = 56;
      const z = ((building.seed + state.distance * 0.1) % span) - 46;
      building.mesh.position.z = z;
    });

    slots.forEach((slot) => {
      slot.group.visible = false;
    });
    const aliveIds = new Set<number>();
    state.entities.forEach((entity) => {
      if (entity.collected || entity.progress < -0.02 || entity.progress > 1.18) return;
      aliveIds.add(entity.id);
      if (!slotById.has(entity.id)) {
        const used = new Set(slotById.values());
        const free = slots.findIndex((_, index) => !used.has(index));
        if (free >= 0) slotById.set(entity.id, free);
      }
      const slotIndex = slotById.get(entity.id);
      const slot = slotIndex == null ? undefined : slots[slotIndex];
      if (!slot) return;
      slot.group.visible = true;
      slot.block.visible = entity.kind === 'block';
      slot.low.visible = entity.kind === 'low';
      slot.high.visible = entity.kind === 'high';
      slot.coin.visible = entity.kind === 'coin';
      slot.group.position.set(LANE_X[entity.lane] ?? 0, heightFor(entity.kind), 1.25 - (1 - entity.progress) * 27);
      if (entity.kind === 'coin') slot.coin.rotation.y = seconds * 1.4;
    });
    for (const id of slotById.keys()) {
      if (!aliveIds.has(id)) slotById.delete(id);
    }

    renderer.render(scene, camera);
    gl.endFrameEXP();
  };

  tick();

  return () => {
    cancelAnimationFrame(frame);
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
    renderer.dispose();
  };
}

function heightFor(kind: Kind) {
  if (kind === 'low') return 0.16;
  if (kind === 'block') return 0.46;
  if (kind === 'coin') return 0.95;
  return 0;
}

function makeSky(
  track: (geometry: THREE.BufferGeometry) => THREE.BufferGeometry,
  shade: <T extends THREE.Material>(material: T) => T,
  uTime: { value: number },
) {
  const mesh = new THREE.Mesh(
    track(new THREE.SphereGeometry(42, 24, 16)),
    shade(
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: { uTime },
        vertexShader: `
          uniform mat4 projectionMatrix;
          uniform mat4 modelViewMatrix;
          uniform mat4 modelMatrix;
          in vec3 position;
          out vec3 vWorld;
          void main() {
            vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          precision highp float;
          uniform float uTime;
          in vec3 vWorld;
          out vec4 fragColor;

          float hash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
          }

          void main() {
            vec3 dir = normalize(vWorld);
            float h = clamp(dir.y * 0.5 + 0.55, 0.0, 1.0);
            vec3 ground = vec3(0.86, 0.58, 0.4);
            vec3 mid = vec3(0.45, 0.58, 0.72);
            vec3 top = vec3(0.16, 0.22, 0.34);
            vec3 color = mix(ground, mid, smoothstep(0.0, 0.38, h));
            color = mix(color, top, smoothstep(0.28, 0.92, h));

            float sun = smoothstep(0.16, 0.0, length(dir.xy - vec2(0.42, 0.02)));
            color += vec3(1.0, 0.78, 0.48) * sun * 0.55;
            color += vec3(1.0, 0.9, 0.7) * smoothstep(0.045, 0.0, length(dir.xy - vec2(0.42, 0.02)));

            vec2 cell = floor(dir.xy * 70.0);
            float star = step(0.994, hash(cell));
            float twinkle = 0.8 + 0.2 * sin(uTime * 0.7 + hash(cell + 3.0) * 20.0);
            color += star * twinkle * smoothstep(0.42, 0.7, h);
            fragColor = vec4(color, 1.0);
          }
        `,
      }),
    ),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

function makeGround(
  track: (geometry: THREE.BufferGeometry) => THREE.BufferGeometry,
  shade: <T extends THREE.Material>(material: T) => T,
  uScroll: { value: number },
) {
  const mesh = new THREE.Mesh(
    track(new THREE.PlaneGeometry(32, 60)),
    shade(
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        uniforms: { uScroll },
        vertexShader: `
          uniform mat4 projectionMatrix;
          uniform mat4 modelViewMatrix;
          uniform mat4 modelMatrix;
          in vec3 position;
          out vec3 vWorld;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vWorld = world.xyz;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          precision highp float;
          uniform float uScroll;
          in vec3 vWorld;
          out vec4 fragColor;

          float hash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
          }

          void main() {
            float ax = abs(vWorld.x);
            float road = 1.0 - smoothstep(2.28, 2.5, ax);
            float sidewalk = 1.0 - smoothstep(5.15, 5.55, ax);
            vec3 color = vec3(0.23, 0.22, 0.2);
            color = mix(color, vec3(0.55, 0.52, 0.47), sidewalk);
            color = mix(color, vec3(0.34, 0.33, 0.31), road);

            float dash = step(0.55, fract(-vWorld.z * 0.11 + uScroll));
            float paint = (1.0 - smoothstep(0.035, 0.055, abs(ax - 0.85))) * dash * road;
            float curb = 1.0 - smoothstep(0.02, 0.05, abs(ax - 2.42));
            color = mix(color, vec3(0.9, 0.88, 0.8), paint);
            color = mix(color, vec3(0.72, 0.69, 0.62), curb);

            float grain = hash(floor(vWorld.xz * 2.5));
            color *= 0.95 + grain * 0.05;
            color = mix(color, vec3(0.72, 0.5, 0.38), smoothstep(-10.0, -34.0, vWorld.z));
            fragColor = vec4(color, 1.0);
          }
        `,
      }),
    ),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, 0, -14);
  return mesh;
}

function makeRail(
  track: (geometry: THREE.BufferGeometry) => THREE.BufferGeometry,
  shade: <T extends THREE.Material>(material: T) => T,
  uCamera: { value: THREE.Vector3 },
  x: number,
) {
  const mesh = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.1, 0.14, 56)),
    shade(paintMaterial(uCamera, new THREE.Color(0x8d8880), new THREE.Color(0x5c5954))),
  );
  mesh.position.set(x, 0.07, -14);
  return mesh;
}

function makePortal(
  track: (geometry: THREE.BufferGeometry) => THREE.BufferGeometry,
  shade: <T extends THREE.Material>(material: T) => T,
  uCamera: { value: THREE.Vector3 },
) {
  const mesh = new THREE.Mesh(
    track(new THREE.TorusGeometry(1.8, 0.08, 12, 32)),
    shade(paintMaterial(uCamera, new THREE.Color(0xc46b4a), new THREE.Color(0x8d4a32))),
  );
  mesh.position.set(0, 1.6, -22);
  return mesh;
}

function makeBuildings(
  scene: THREE.Scene,
  track: (geometry: THREE.BufferGeometry) => THREE.BufferGeometry,
  shade: <T extends THREE.Material>(material: T) => T,
) {
  const material = shade(
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {},
      vertexShader: `
        uniform mat4 projectionMatrix;
        uniform mat4 modelViewMatrix;
        uniform mat4 modelMatrix;
        in vec3 position;
        in vec3 normal;
        in vec2 uv;
        out vec2 vUv;
        out vec3 vWorld;
        out vec3 vObjNormal;
        void main() {
          vUv = uv;
          vObjNormal = normal;
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
        fragmentShader: `
        precision highp float;
        in vec2 vUv;
        in vec3 vWorld;
        in vec3 vObjNormal;
        out vec4 fragColor;

        float hash(float n) {
          return fract(sin(n * 91.345) * 43758.5);
        }

        void main() {
          vec3 plaster = mix(vec3(0.62, 0.58, 0.52), vec3(0.5, 0.53, 0.56), step(0.0, vWorld.x));
          float course = smoothstep(0.04, 0.0, abs(fract(vUv.y * 16.0) - 0.06));
          plaster *= 0.9 + 0.1 * (1.0 - course);

          float roof = step(0.5, vObjNormal.y);
          plaster = mix(plaster, plaster * 0.82, roof);
          vec2 cell = fract(vUv * vec2(3.0, 7.0));
          vec2 id = floor(vUv * vec2(3.0, 7.0));
          float window = step(0.22, cell.x) * step(cell.x, 0.78) * step(0.28, cell.y) * step(cell.y, 0.8);
          window *= 1.0 - roof;
          float lit = step(0.62, hash(id.x * 7.0 + id.y * 13.0 + floor(vWorld.x) + floor(vWorld.z)));
          vec3 glass = vec3(0.22, 0.26, 0.3);
          vec3 lamp = vec3(0.95, 0.78, 0.46);
          vec3 color = mix(plaster, mix(glass, lamp, lit), window);
          color = mix(color, vec3(0.72, 0.5, 0.38), smoothstep(-12.0, -36.0, vWorld.z));
          fragColor = vec4(color, 1.0);
        }
      `,
    }),
  );
  const geometry = track(new THREE.BoxGeometry(1.5, 1, 1.5));
  const buildings: Building[] = [];
  const heights = [3.2, 5.4, 2.6, 6.2, 4.1, 7.1, 3.6, 5.8];
  heights.forEach((height, index) => {
    ([-1, 1] as const).forEach((side) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.scale.set(0.85 + (index % 3) * 0.12, height, 0.75 + (index % 2) * 0.28);
      mesh.position.set(side * (6.1 + (index % 3) * 0.22), height / 2, 0);
      scene.add(mesh);
      buildings.push({ mesh, seed: index * 5.1 + (side > 0 ? 2.2 : 0) });
    });
  });
  return buildings;
}

function makeSlots(
  scene: THREE.Scene,
  track: (geometry: THREE.BufferGeometry) => THREE.BufferGeometry,
  shade: <T extends THREE.Material>(material: T) => T,
  uCamera: { value: THREE.Vector3 },
) {
  const crateMaterial = shade(
    paintMaterial(uCamera, new THREE.Color(0xc4844a), new THREE.Color(0x8a5a30)),
  );
  const lowMaterial = shade(
    paintMaterial(uCamera, new THREE.Color(0xd7a441), new THREE.Color(0x8c6a28)),
  );
  const highMaterial = shade(
    paintMaterial(uCamera, new THREE.Color(0xd5d1c8), new THREE.Color(0x8e8a82)),
  );
  const coinMaterial = shade(
    paintMaterial(uCamera, new THREE.Color(0xe0b03a), new THREE.Color(0xfff1c2), 1),
  );
  const crateGeo = track(new THREE.BoxGeometry(0.92, 0.92, 0.92));
  const lowGeo = track(new THREE.BoxGeometry(1.15, 0.28, 0.38));
  const postGeo = track(new THREE.BoxGeometry(0.1, 1.55, 0.1));
  const barGeo = track(new THREE.BoxGeometry(1.15, 0.14, 0.16));
  const coinGeo = track(new THREE.CylinderGeometry(0.28, 0.28, 0.08, 20));

  return Array.from({ length: POOL }, () => {
    const group = new THREE.Group();
    const block = new THREE.Mesh(crateGeo, crateMaterial);
    const low = new THREE.Mesh(lowGeo, lowMaterial);
    const high = new THREE.Group();
    const left = new THREE.Mesh(postGeo, highMaterial);
    const right = new THREE.Mesh(postGeo, highMaterial);
    const bar = new THREE.Mesh(barGeo, highMaterial);
    left.position.set(-0.46, 0.78, 0);
    right.position.set(0.46, 0.78, 0);
    bar.position.y = 1.5;
    high.add(left, right, bar);
    const coin = new THREE.Mesh(coinGeo, coinMaterial);
    coin.rotation.x = Math.PI / 2;
    group.add(block, low, high, coin);
    group.visible = false;
    scene.add(group);
    return { group, block, low, high, coin };
  });
}

function makeRunner(
  track: (geometry: THREE.BufferGeometry) => THREE.BufferGeometry,
  shade: <T extends THREE.Material>(material: T) => T,
  uCamera: { value: THREE.Vector3 },
) {
  const root = new THREE.Group();
  const rig = new THREE.Group();
  const bodyMaterial = shade(
    paintMaterial(uCamera, new THREE.Color(0x3d6eae), new THREE.Color(0x1e3a5f)),
  );
  const helmetMaterial = shade(
    paintMaterial(uCamera, new THREE.Color(0xf3efe6), new THREE.Color(0xd8d2c6), 1),
  );
  const legMaterial = shade(
    paintMaterial(uCamera, new THREE.Color(0x2c3136), new THREE.Color(0x1a1d21)),
  );

  const body = new THREE.Mesh(track(new THREE.CapsuleGeometry(0.22, 0.28, 4, 8)), bodyMaterial);
  body.position.y = 0.72;
  const head = new THREE.Mesh(track(new THREE.SphereGeometry(0.2, 18, 14)), helmetMaterial);
  head.position.y = 1.18;
  const visor = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.24, 0.07, 0.08)),
    shade(new THREE.MeshBasicMaterial({ color: 0x101018 })),
  );
  visor.position.set(0, 1.16, 0.16);

  const limb = track(new THREE.CapsuleGeometry(0.07, 0.22, 3, 6));
  const leftLeg = limbPivot(-0.1, 0.48, limb, legMaterial);
  const rightLeg = limbPivot(0.1, 0.48, limb, legMaterial);
  const leftArm = limbPivot(-0.32, 0.86, limb, bodyMaterial);
  const rightArm = limbPivot(0.32, 0.86, limb, bodyMaterial);
  rig.add(body, head, visor, leftLeg, rightLeg, leftArm, rightArm);

  const shadow = new THREE.Mesh(
    track(new THREE.CircleGeometry(0.38, 18)),
    shade(new THREE.MeshBasicMaterial({ color: 0x05030a, transparent: true, opacity: 0.45 })),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;
  root.add(shadow, rig);
  root.position.set(0, 0, 1.25);

  return { root, rig, shadow, leftLeg, rightLeg, leftArm, rightArm };
}

function limbPivot(x: number, y: number, geometry: THREE.BufferGeometry, material: THREE.Material) {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, 0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = -0.2;
  pivot.add(mesh);
  return pivot;
}

function paintMaterial(
  uCamera: { value: THREE.Vector3 },
  color: THREE.Color,
  shadeColor: THREE.Color,
  mode = 0,
) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uCamera,
      uColor: { value: color },
      uShade: { value: shadeColor },
      uMode: { value: mode },
    },
    vertexShader: `
      uniform mat4 projectionMatrix;
      uniform mat4 modelViewMatrix;
      uniform mat4 modelMatrix;
      uniform mat3 normalMatrix;
      in vec3 position;
      in vec3 normal;
      out vec3 vNormal;
      out vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      precision highp float;
      uniform vec3 uColor;
      uniform vec3 uShade;
      uniform vec3 uCamera;
      uniform float uMode;
      in vec3 vNormal;
      in vec3 vWorld;
      out vec4 fragColor;
      void main() {
        vec3 normal = normalize(vNormal);
        vec3 viewDir = normalize(uCamera - vWorld);
        vec3 lightDir = normalize(vec3(0.35, 0.85, 0.25));
        float lambert = clamp(dot(normal, lightDir) * 0.5 + 0.5, 0.0, 1.0);
        float rim = pow(1.0 - max(dot(normal, viewDir), 0.0), 2.2);
        vec3 color = mix(uShade, uColor, lambert);
        color *= 0.86 + 0.14 * smoothstep(0.0, 0.7, vWorld.y);

        if (uMode > 0.5) {
          vec3 halfDir = normalize(lightDir + viewDir);
          float spec = pow(max(dot(normal, halfDir), 0.0), 48.0);
          color += vec3(1.0, 0.96, 0.86) * spec * 0.7;
          color += uColor * rim * 0.15;
        }

        fragColor = vec4(color, 1.0);
      }
    `,
  });
}
