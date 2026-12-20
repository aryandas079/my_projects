import * as THREE from 'three';
import { createFireTexturePack } from './fireTextures';

// Reusable scratch vectors (zero GC in render loop)
const _jetWorld = new THREE.Vector3();
const _origin = new THREE.Vector3();

// Strict 3-color palette matching CSS tokens exactly
const _snowCol = new THREE.Color('#f5f3f0');
const _inkCol = new THREE.Color('#262529');
const _redCol = new THREE.Color('#c8433b');

/**
 * Silky-smooth 3-color tonal ramp blending ONLY:
 * Snow (#f5f3f0), Subtle Light Black (#262529), and Subtle Red (#c8433b).
 * Zero halftone dots, zero comic ink outlines, zero blotchy step cutoffs.
 */
const SMOOTH_TRI_GLSL = /* glsl */ `
const vec3 C_SNOW = vec3(0.961, 0.953, 0.941); // #f5f3f0
const vec3 C_INK  = vec3(0.149, 0.145, 0.161); // #262529
const vec3 C_RED  = vec3(0.784, 0.263, 0.231); // #c8433b

vec3 smoothFireRamp(float t) {
  float x = clamp(t, 0.0, 1.0);
  vec3 c = mix(C_INK, C_RED, smoothstep(0.08, 0.52, x));
  c = mix(c, C_SNOW, smoothstep(0.56, 0.96, x));
  return c;
}
`;

interface BillowCardConfig {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  tier: 'innerFire' | 'sideFire' | 'backSteam';
  delay: number;
  seed: number;
  outDir: number;
}

const CARD_CONFIGS: BillowCardConfig[] = [
  { x: -0.92, y: 0.78, z: -0.34, rx: 1.24, ry: 1.28, tier: 'innerFire', delay: 0.0, seed: 1.2, outDir: -1 },
  { x: 0.92, y: 0.78, z: -0.36, rx: 1.24, ry: 1.28, tier: 'innerFire', delay: 0.0, seed: 2.7, outDir: 1 },
  { x: 0.0, y: 0.62, z: -0.28, rx: 1.02, ry: 0.98, tier: 'innerFire', delay: 0.0, seed: 4.1, outDir: 0 },

  { x: -1.96, y: 0.74, z: -0.46, rx: 1.32, ry: 1.20, tier: 'sideFire', delay: 0.08, seed: 6.4, outDir: -1 },
  { x: 1.96, y: 0.74, z: -0.48, rx: 1.32, ry: 1.20, tier: 'sideFire', delay: 0.08, seed: 8.1, outDir: 1 },

  { x: -1.42, y: 0.34, z: -0.24, rx: 0.82, ry: 0.64, tier: 'sideFire', delay: 0.14, seed: 9.5, outDir: -1 },
  { x: 1.42, y: 0.34, z: -0.26, rx: 0.82, ry: 0.64, tier: 'sideFire', delay: 0.14, seed: 11.2, outDir: 1 },

  { x: -3.28, y: 0.84, z: -0.54, rx: 1.40, ry: 1.36, tier: 'sideFire', delay: 0.18, seed: 13.7, outDir: -1 },
  { x: 3.28, y: 0.84, z: -0.56, rx: 1.40, ry: 1.36, tier: 'sideFire', delay: 0.18, seed: 15.3, outDir: 1 },

  { x: -4.28, y: 0.42, z: -0.52, rx: 0.94, ry: 0.70, tier: 'sideFire', delay: 0.26, seed: 17.8, outDir: -1 },
  { x: 4.28, y: 0.42, z: -0.54, rx: 0.94, ry: 0.70, tier: 'sideFire', delay: 0.26, seed: 19.4, outDir: 1 },

  { x: -2.62, y: 0.46, z: -0.42, rx: 0.90, ry: 0.78, tier: 'sideFire', delay: 0.15, seed: 21.1, outDir: -1 },
  { x: 2.62, y: 0.46, z: -0.44, rx: 0.90, ry: 0.78, tier: 'sideFire', delay: 0.15, seed: 23.6, outDir: 1 },

  { x: 0.0, y: 1.92, z: -0.95, rx: 2.15, ry: 1.92, tier: 'backSteam', delay: 0.12, seed: 27.3, outDir: 0 },
  { x: -1.85, y: 1.54, z: -0.88, rx: 1.68, ry: 1.56, tier: 'backSteam', delay: 0.18, seed: 30.8, outDir: -1 },
  { x: 1.85, y: 1.54, z: -0.88, rx: 1.68, ry: 1.56, tier: 'backSteam', delay: 0.18, seed: 33.4, outDir: 1 },
  { x: -3.55, y: 1.28, z: -0.84, rx: 1.56, ry: 1.32, tier: 'backSteam', delay: 0.24, seed: 36.1, outDir: -1 },
  { x: 3.55, y: 1.28, z: -0.84, rx: 1.56, ry: 1.32, tier: 'backSteam', delay: 0.24, seed: 39.2, outDir: 1 },
];

function createSmoothBillowMaterial(
  noiseMap: THREE.DataTexture,
  tier: BillowCardConfig['tier'],
  seed: number,
  outDir: number,
): THREE.ShaderMaterial {
  const heatBias = tier === 'innerFire' ? 0.64 : tier === 'sideFire' ? 0.36 : 0.08;
  const isSteam = tier === 'backSteam' ? 1.0 : 0.0;

  return new THREE.ShaderMaterial({
    uniforms: {
      uNoiseMap: { value: noiseMap },
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uSeed: { value: seed },
      uHeatBias: { value: heatBias },
      uIsSteam: { value: isSteam },
      uOutDir: { value: outDir },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoiseMap;
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSeed;
      uniform float uHeatBias;
      uniform float uIsSteam;
      uniform float uOutDir;

      varying vec2 vUv;

      ${SMOOTH_TRI_GLSL}

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        if (p.y < -0.52) {
          p.y = mix(p.y, -0.52, 0.72);
        }
        float r = length(p);

        vec2 uv1 = vUv * 0.95 + vec2(-uOutDir * uTime * 0.16 + uSeed, -uTime * 0.22);
        vec2 uv2 = vUv * 1.85 + vec2(uTime * 0.10 - uSeed * 0.4, -uTime * 0.32);
        float n1 = texture2D(uNoiseMap, uv1).r;
        float n2 = texture2D(uNoiseMap, uv2).a;
        float turb = n1 * 0.62 + n2 * 0.38;

        // Velvety soft feathered silhouette (zero harsh comic cutouts!)
        float edgeDist = r - (turb - 0.46) * 0.34;
        float shapeMask = 1.0 - smoothstep(0.32, 0.94, edgeDist);
        float floorClip = smoothstep(-0.92, -0.58, p.y);
        if (shapeMask * floorClip < 0.008) discard;

        // Smooth directional top-left shading pretending sculptural 3D volume
        vec2 fakeN = normalize(vec2(p.x, p.y + 0.16));
        float lit = clamp(dot(fakeN, normalize(vec2(-0.48, 0.78))) * 0.45 + 0.55, 0.0, 1.0);
        float core = clamp(1.0 - edgeDist * 0.96, 0.0, 1.0);

        vec3 col;
        float alpha;

        if (uIsSteam > 0.5) {
          float bounce = pow(smoothstep(0.15, -0.82, p.y), 1.4);
          vec3 cloud = mix(C_INK, C_SNOW, clamp(lit * 0.64 + turb * 0.28, 0.18, 0.88));
          col = mix(cloud, C_RED, bounce * (0.28 + turb * 0.26) * uIntensity);
          alpha = shapeMask * floorClip * uIntensity * 0.62;
        } else {
          float baseHeat = clamp(1.0 - (p.y * 0.5 + 0.46), 0.0, 1.0);
          float temp = uHeatBias * 0.64 + core * 0.38 + baseHeat * 0.22 + (lit - 0.5) * 0.22 + (turb - 0.46) * 0.28;
          col = smoothFireRamp(temp);
          alpha = shapeMask * floorClip * uIntensity * mix(0.72, 0.88, clamp(uHeatBias, 0.0, 1.0));
        }

        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}

/**
 * Sleek, feathered 2D exhaust plume tapering gracefully behind the 3D cursor.
 * Zero stiff black outline, zero comic noodle look!
 */
function createSmoothJetMaterial(
  noiseMap: THREE.DataTexture,
  widthBias: number,
  seedOffset: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uNoiseMap: { value: noiseMap },
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uWidthBias: { value: widthBias },
      uSeedOffset: { value: seedOffset },
      uFloorY: { value: -20 },
      uSpaceMix: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vWorldY;
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSeedOffset;

      void main() {
        vUv = uv;
        vec3 pos = position;
        float down = 1.0 - uv.y;
        float sway = sin(uTime * 18.0 + down * 6.0 + uSeedOffset) * 0.045 * down;
        pos.x += sway * uIntensity;
        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vWorldY = worldPos.y;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoiseMap;
      uniform float uTime;
      uniform float uIntensity;
      uniform float uWidthBias;
      uniform float uSeedOffset;
      uniform float uFloorY;
      uniform float uSpaceMix;

      varying vec2 vUv;
      varying float vWorldY;

      ${SMOOTH_TRI_GLSL}

      void main() {
        float deckClip = smoothstep(uFloorY + 0.02, uFloorY + 0.34, vWorldY);
        if (deckClip < 0.01) discard;

        float down = 1.0 - vUv.y;
        float cx = (vUv.x - 0.5) * 2.0;

        vec2 uv1 = vec2(vUv.x * 1.4 + uSeedOffset, vUv.y * 1.2 + uTime * 2.5);
        vec2 uv2 = vec2(vUv.x * 2.2 - uSeedOffset * 0.5, vUv.y * 2.0 + uTime * 3.8);
        float flameNoise = texture2D(uNoiseMap, uv1).r * 0.62 + texture2D(uNoiseMap, uv2).a * 0.38;

        // Graceful soft taper (wide under cursor notch, dissolving cleanly into a whisper)
        float halfWidth = mix(0.46, 0.22 * (1.0 - uSpaceMix * 0.22), pow(down, 0.8)) * uWidthBias;
        float wobble = (flameNoise - 0.5) * 0.18 * down;
        float edgeDist = abs(cx + wobble) / max(0.06, halfWidth);

        float radialFade = 1.0 - smoothstep(0.18, 1.0, edgeDist);
        float topMask = smoothstep(0.0, 0.12, down);
        float botMask = smoothstep(0.0, 0.42, vUv.y);
        float mask = radialFade * topMask * botMask * deckClip;
        if (mask < 0.008) discard;

        float shock = 0.5 + 0.5 * sin(vUv.y * 18.0 + uTime * 18.0);
        float diamond = pow(shock, 3.0) * (1.0 - down * 0.82);

        float heat = (1.0 - edgeDist * 0.86) * 0.78 + (1.0 - down) * 0.26 + diamond * 0.22;
        vec3 col = mix(C_RED, C_SNOW, smoothstep(0.32, 0.86, heat));

        gl_FragColor = vec4(col, mask * uIntensity * 0.82);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}

interface TexturedPuff {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  vel: THREE.Vector3;
  age: number;
  life: number;
  baseScale: number;
  growScale: number;
  spin: number;
  rot: number;
  mode: 'fire' | 'smoke' | 'spark';
  maxOpacity: number;
  floorY: number;
}

interface SmoothFireQuad {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  vel: THREE.Vector3;
  age: number;
  life: number;
  baseScale: number;
  growScale: number;
  rot: number;
  spin: number;
  floorY: number;
  maxOpacity: number;
}

function createSmoothFireQuadMaterial(fireballMap: THREE.CanvasTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: fireballMap },
      uAge: { value: 0 },
      uOpacity: { value: 0 },
      uRot: { value: 0 },
      uScale: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uRot;
      uniform float uScale;

      void main() {
        vUv = uv;
        float c = cos(uRot);
        float s = sin(uRot);
        vec2 p = position.xy * uScale;
        vec2 r = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
        vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mvCenter.xy += r;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uAge;
      uniform float uOpacity;
      varying vec2 vUv;

      ${SMOOTH_TRI_GLSL}

      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float alpha = smoothstep(0.08, 0.85, tex.a);
        if (alpha < 0.01) discard;

        float heatTex = tex.r;
        float topShade = tex.g;
        float cooling = clamp(1.0 - uAge * 1.15, 0.0, 1.0);
        float temp = heatTex * 0.72 * (0.36 + cooling * 0.82) + (1.0 - uAge) * 0.24 - (1.0 - topShade) * 0.12;

        vec3 fireCol = smoothFireRamp(temp);
        vec3 vaporCol = mix(C_INK, C_SNOW, clamp(topShade * 0.72 + 0.12, 0.16, 0.88));
        float vaporMix = smoothstep(0.32, 0.90, uAge + (1.0 - heatTex) * 0.22);
        vec3 col = mix(fireCol, vaporCol, vaporMix * 0.84);

        gl_FragColor = vec4(col, alpha * uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}

export interface RealisticFireRig {
  update: (
    dt: number,
    elapsed: number,
    thrustPower: number,
    ignition: number,
    liftoff: number,
    toPad: number,
    cursorGroup: THREE.Group,
    padX: number,
    padFloorY: number,
    padScale: number,
    spaceMix?: number,
  ) => void;
  dispose: () => void;
}

export function createRealisticFireRig(scene: THREE.Scene, isSoftwareGl: boolean): RealisticFireRig {
  const tex = createFireTexturePack();
  const disposables: Array<{ dispose: () => void }> = [];

  const padPlumeGroup = new THREE.Group();
  padPlumeGroup.visible = false;
  scene.add(padPlumeGroup);

  const cardGeo = new THREE.PlaneGeometry(2.0, 2.0);
  disposables.push(cardGeo);

  const cards: Array<{ mesh: THREE.Mesh; mat: THREE.ShaderMaterial; cfg: BillowCardConfig }> = [];
  for (const cfg of CARD_CONFIGS) {
    const mat = createSmoothBillowMaterial(tex.noiseMap, cfg.tier, cfg.seed, cfg.outDir);
    const mesh = new THREE.Mesh(cardGeo, mat);
    mesh.position.set(cfg.x, cfg.y, cfg.z);
    mesh.scale.set(cfg.rx, cfg.ry, 1);
    mesh.renderOrder = cfg.tier === 'backSteam' ? 1 : cfg.tier === 'sideFire' ? 2 : 3;
    padPlumeGroup.add(mesh);
    cards.push({ mesh, mat, cfg });
    disposables.push(mat);
  }

  // Smooth feathered exhaust plume behind cursor (fades gracefully before entering black hole)
  const jetGroup = new THREE.Group();
  jetGroup.visible = false;
  scene.add(jetGroup);

  const jetPlaneGeo = new THREE.PlaneGeometry(1.48, 3.1, 8, 16);
  jetPlaneGeo.translate(0, -1.55, 0);
  disposables.push(jetPlaneGeo);

  const jetSheets: Array<{ mesh: THREE.Mesh; mat: THREE.ShaderMaterial }> = [];
  const mainMat = createSmoothJetMaterial(tex.noiseMap, 1.0, 1.73);
  const mainMesh = new THREE.Mesh(jetPlaneGeo, mainMat);
  mainMesh.renderOrder = 4;
  jetGroup.add(mainMesh);
  jetSheets.push({ mesh: mainMesh, mat: mainMat });
  disposables.push(mainMat);

  const flankPlaneGeo = new THREE.PlaneGeometry(0.62, 2.15, 4, 12);
  flankPlaneGeo.translate(0, -1.075, 0);
  disposables.push(flankPlaneGeo);

  const flankOffsets = [-0.48, 0.48];
  for (let i = 0; i < flankOffsets.length; i++) {
    const mat = createSmoothJetMaterial(tex.noiseMap, 0.85, 5.4 + i * 2.3);
    const mesh = new THREE.Mesh(flankPlaneGeo, mat);
    mesh.position.set(flankOffsets[i], -0.18, -0.05);
    mesh.rotation.z = flankOffsets[i] * 0.08;
    mesh.renderOrder = 3;
    jetGroup.add(mesh);
    jetSheets.push({ mesh, mat });
    disposables.push(mat);
  }

  // Smooth soft-shaded puff quads
  const quadGeo = new THREE.PlaneGeometry(1, 1);
  disposables.push(quadGeo);
  const fireQuadCount = isSoftwareGl ? 52 : 84;
  const fireQuads: SmoothFireQuad[] = [];
  const dynamicGroup = new THREE.Group();
  scene.add(dynamicGroup);

  for (let i = 0; i < fireQuadCount; i++) {
    const mat = createSmoothFireQuadMaterial(tex.fireballMap);
    const mesh = new THREE.Mesh(quadGeo, mat);
    mesh.visible = false;
    mesh.renderOrder = 5;
    dynamicGroup.add(mesh);
    disposables.push(mat);
    fireQuads.push({
      mesh,
      mat,
      vel: new THREE.Vector3(),
      age: 10,
      life: 1,
      baseScale: 1,
      growScale: 2,
      rot: Math.random() * Math.PI * 2,
      spin: 0,
      floorY: -10,
      maxOpacity: 0.62,
    });
  }

  const smokeCount = isSoftwareGl ? 52 : 88;
  const sparkCount = isSoftwareGl ? 32 : 52;
  const puffs: TexturedPuff[] = [];

  for (let i = 0; i < smokeCount; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex.smokeMap,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      color: new THREE.Color('#f5f3f0'),
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    sprite.renderOrder = 2;
    dynamicGroup.add(sprite);
    disposables.push(mat);
    puffs.push({
      sprite,
      mat,
      vel: new THREE.Vector3(),
      age: 10,
      life: 1,
      baseScale: 0.8,
      growScale: 3.0,
      spin: 0,
      rot: Math.random() * Math.PI * 2,
      mode: 'smoke',
      maxOpacity: 0.48,
      floorY: -10,
    });
  }

  const sparks: TexturedPuff[] = [];
  for (let i = 0; i < sparkCount; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex.sparkMap,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: new THREE.Color('#f5f3f0'),
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    sprite.renderOrder = 6;
    dynamicGroup.add(sprite);
    disposables.push(mat);
    sparks.push({
      sprite,
      mat,
      vel: new THREE.Vector3(),
      age: 10,
      life: 1,
      baseScale: 0.06,
      growScale: 0.02,
      spin: 0,
      rot: 0,
      mode: 'spark',
      maxOpacity: 0.72,
      floorY: -10,
    });
  }

  let fireQuadIdx = 0;
  let smokeIdx = 0;
  let sparkIdx = 0;
  let fireAcc = 0;
  let smokeAcc = 0;
  let cryAcc = 0;
  let sparkAcc = 0;

  const spawnFireQuad = (
    origin: THREE.Vector3,
    vx: number,
    vy: number,
    life: number,
    baseScale: number,
    growScale: number,
    maxOpacity: number,
    floorY: number,
  ) => {
    const q = fireQuads[fireQuadIdx];
    fireQuadIdx = (fireQuadIdx + 1) % fireQuadCount;
    q.mesh.position.copy(origin);
    q.vel.set(vx, vy, 0);
    q.age = 0;
    q.life = life;
    q.baseScale = baseScale;
    q.growScale = growScale;
    q.rot = Math.random() * Math.PI * 2;
    q.spin = (Math.random() - 0.5) * 1.1;
    q.maxOpacity = maxOpacity;
    q.floorY = floorY;
    q.mat.uniforms.uScale.value = baseScale;
    q.mesh.visible = true;
  };

  const spawnSmoke = (
    origin: THREE.Vector3,
    vx: number,
    vy: number,
    life: number,
    baseScale: number,
    growScale: number,
    maxOpacity: number,
    floorY: number,
    mode: 'fire' | 'smoke',
  ) => {
    const p = puffs[smokeIdx];
    smokeIdx = (smokeIdx + 1) % smokeCount;
    p.sprite.position.copy(origin);
    p.vel.set(vx, vy, 0);
    p.age = 0;
    p.life = life;
    p.baseScale = baseScale;
    p.growScale = growScale;
    p.spin = (Math.random() - 0.5) * 0.72;
    p.rot = Math.random() * Math.PI * 2;
    p.mode = mode;
    p.maxOpacity = maxOpacity;
    p.floorY = floorY;
    p.sprite.visible = true;
  };

  const spawnSpark = (origin: THREE.Vector3, vx: number, vy: number, life: number) => {
    const p = sparks[sparkIdx];
    sparkIdx = (sparkIdx + 1) % sparkCount;
    p.sprite.position.copy(origin);
    p.vel.set(vx, vy, 0);
    p.age = 0;
    p.life = life;
    p.baseScale = 0.045 + Math.random() * 0.065;
    p.sprite.visible = true;
  };

  const update = (
    dt: number,
    elapsed: number,
    thrustPower: number,
    _ignition: number,
    liftoff: number,
    toPad: number,
    cursorGroup: THREE.Group,
    padX: number,
    padFloorY: number,
    padScale: number,
    spaceMix = 0,
  ) => {
    const padFadeOut = 1.0 - THREE.MathUtils.smoothstep(liftoff, 0.48, 0.98);
    const padIntensity = thrustPower * padFadeOut;
    padPlumeGroup.visible = padIntensity > 0.008;

    const padWorldDrop = Math.pow(liftoff, 1.48) * 4.7;
    const activeDeckY = padFloorY - padWorldDrop;

    if (padPlumeGroup.visible) {
      padPlumeGroup.position.set(padX, activeDeckY, -0.72);
      const scaleSpread = THREE.MathUtils.clamp(padScale * 1.16, 0.72, 1.24);
      padPlumeGroup.scale.set(
        scaleSpread * (0.72 + padIntensity * 0.40 + liftoff * 0.22),
        scaleSpread * (0.54 + padIntensity * 0.58 + liftoff * 0.14),
        1,
      );

      for (let i = 0; i < cards.length; i++) {
        const d = cards[i];
        const tierStart =
          d.cfg.tier === 'innerFire' ? 0.02 + d.cfg.delay * 0.4 : d.cfg.tier === 'backSteam' ? 0.12 + d.cfg.delay * 0.5 : 0.18 + d.cfg.delay * 0.55;
        const tierEnd = Math.min(1.0, tierStart + 0.56);
        const localPop = THREE.MathUtils.smoothstep(padIntensity, tierStart, tierEnd);
        const easedPop = localPop * localPop * (3.0 - 2.0 * localPop);
        const swell = 0.34 + easedPop * 0.78 + Math.sin(elapsed * 3.4 + d.cfg.seed) * 0.025;
        d.mesh.scale.set(d.cfg.rx * swell, d.cfg.ry * swell, 1);
        d.mesh.position.x = d.cfg.x * (0.64 + easedPop * 0.40);
        d.mesh.position.y = d.cfg.tier === 'backSteam' ? d.cfg.y * (0.62 + easedPop * 0.42) : 0.48 * d.cfg.ry * swell;
        d.mat.uniforms.uTime.value = elapsed;
        d.mat.uniforms.uIntensity.value = easedPop * padFadeOut;
      }
    }

    jetGroup.visible = thrustPower > 0.015;
    if (jetGroup.visible) {
      _jetWorld.set(0, -0.44, -0.02);
      cursorGroup.localToWorld(_jetWorld);
      jetGroup.position.set(_jetWorld.x, _jetWorld.y, 0.18);
      jetGroup.rotation.set(cursorGroup.rotation.x * 0.25, 0, cursorGroup.rotation.z);
      const jetScale = cursorGroup.scale.x * (0.58 + thrustPower * 0.42) * (1 - spaceMix * 0.34);
      const stretchY = cursorGroup.scale.x * (0.34 + thrustPower * 0.68 + liftoff * 0.32) * (1 - spaceMix * 0.28);
      jetGroup.scale.set(jetScale, stretchY, 1);

      for (let i = 0; i < jetSheets.length; i++) {
        const s = jetSheets[i];
        s.mat.uniforms.uTime.value = elapsed;
        s.mat.uniforms.uSpaceMix.value = spaceMix;
        s.mat.uniforms.uFloorY.value = activeDeckY - 0.06;
        const flankFade = i >= 1 ? (1.0 - THREE.MathUtils.smoothstep(liftoff, 0.24, 0.58)) * 0.8 : 1.0;
        const spaceJetGain = 1.0 - spaceMix * 0.38;
        s.mat.uniforms.uIntensity.value = thrustPower * flankFade * spaceJetGain;
      }
    }

    if (toPad > 0.65 && thrustPower < 0.22 && liftoff < 0.05) {
      cryAcc += dt * 12;
      while (cryAcc >= 1) {
        cryAcc -= 1;
        _origin.set(padX + (Math.random() - 0.5) * 0.8, padFloorY + 0.88, 0.14);
        spawnSmoke(
          _origin,
          (Math.random() - 0.5) * 1.0,
          -0.14 + Math.random() * 0.28,
          1.7 + Math.random() * 0.9,
          0.36,
          1.8,
          0.26,
          padFloorY,
          'smoke',
        );
      }
    }

    const atmDensity = 1.0 - THREE.MathUtils.smoothstep(spaceMix, 0.05, 0.72);
    if (thrustPower > 0.04 && atmDensity > 0.01) {
      const fireRate = (liftoff < 0.3 ? 44 * thrustPower : 36 * thrustPower) * atmDensity;
      fireAcc += dt * fireRate;
      while (fireAcc >= 1) {
        fireAcc -= 1;
        _jetWorld.set((Math.random() - 0.5) * 0.34, -0.58, 0.12);
        cursorGroup.localToWorld(_jetWorld);

        if (liftoff < 0.32) {
          const side = Math.random() > 0.5 ? 1 : -1;
          const deckOrigin = _origin.set(
            padX + (Math.random() - 0.5) * 0.72,
            activeDeckY + 0.18 + Math.random() * 0.28,
            -0.35,
          );
          spawnFireQuad(
            deckOrigin,
            side * (1.7 + Math.random() * 3.8),
            0.42 + Math.random() * 1.65,
            0.8 + Math.random() * 0.65,
            0.88 + Math.random() * 0.45,
            2.0 + Math.random() * 1.0,
            0.62,
            activeDeckY + 0.16,
          );
        } else {
          _jetWorld.z = Math.min(_jetWorld.z, 0.18);
          spawnFireQuad(
            _jetWorld,
            (Math.random() - 0.5) * 1.55,
            -2.2 - Math.random() * 2.9,
            0.68 + Math.random() * 0.52,
            0.64 + Math.random() * 0.36,
            1.8 + Math.random() * 0.95,
            0.58,
            activeDeckY + 0.16,
          );
        }
      }

      smokeAcc += dt * 32 * thrustPower * atmDensity;
      while (smokeAcc >= 1) {
        smokeAcc -= 1;
        const side = Math.random() > 0.5 ? 1 : -1;
        if (liftoff < 0.34) {
          _origin.set(padX + side * (0.9 + Math.random() * 2.0), activeDeckY + 0.3 + Math.random() * 0.65, -0.58);
          spawnSmoke(
            _origin,
            side * (1.3 + Math.random() * 2.8),
            0.75 + Math.random() * 1.65,
            1.45 + Math.random() * 1.0,
            1.0 + Math.random() * 0.42,
            3.1 + Math.random() * 1.3,
            0.46,
            activeDeckY + 0.1,
            'fire',
          );
        } else {
          _jetWorld.set((Math.random() - 0.5) * 0.42, -1.0, -0.15);
          cursorGroup.localToWorld(_jetWorld);
          _jetWorld.z = Math.min(_jetWorld.z, -0.12);
          spawnSmoke(
            _jetWorld,
            (Math.random() - 0.5) * 1.8,
            -1.9 - Math.random() * 2.8,
            1.25 + Math.random() * 0.95,
            0.78 + Math.random() * 0.36,
            2.8 + Math.random() * 1.3,
            0.48,
            activeDeckY + 0.1,
            'fire',
          );
        }
      }

      sparkAcc += dt * 28 * thrustPower * atmDensity;
      while (sparkAcc >= 1) {
        sparkAcc -= 1;
        _jetWorld.set((Math.random() - 0.5) * 0.42, -0.55, 0.15);
        cursorGroup.localToWorld(_jetWorld);
        _jetWorld.z = Math.min(_jetWorld.z, 0.22);
        spawnSpark(
          _jetWorld,
          (Math.random() - 0.5) * 5.2,
          -1.2 - Math.random() * 3.6 + (liftoff < 0.28 ? 2.6 : 0),
          0.32 + Math.random() * 0.42,
        );
      }
    }

    const spaceClear = 1.0 - THREE.MathUtils.smoothstep(spaceMix, 0.52, 0.92);
    dynamicGroup.visible = spaceClear > 0.01;
    if (!dynamicGroup.visible) {
      for (let i = 0; i < fireQuadCount; i++) {
        fireQuads[i].age = fireQuads[i].life;
        fireQuads[i].mesh.visible = false;
      }
      for (let i = 0; i < smokeCount; i++) {
        puffs[i].age = puffs[i].life;
        puffs[i].sprite.visible = false;
      }
      for (let i = 0; i < sparkCount; i++) {
        sparks[i].age = sparks[i].life;
        sparks[i].sprite.visible = false;
      }
      return;
    }

    for (let i = 0; i < fireQuadCount; i++) {
      const q = fireQuads[i];
      if (q.age >= q.life) continue;
      q.age += dt;
      const t = q.age / q.life;
      if (t >= 1) {
        q.mesh.visible = false;
        continue;
      }

      q.mesh.position.addScaledVector(q.vel, dt);
      q.vel.x *= 1 - dt * 1.18;
      q.vel.y *= 1 - dt * 1.3;
      q.vel.y += dt * 0.85;
      if (q.mesh.position.y < q.floorY) {
        q.mesh.position.y = q.floorY;
        q.vel.y = Math.abs(q.vel.y) * 0.35 + 0.15;
        q.vel.x *= 1.04;
      }

      const s = q.baseScale + Math.pow(t, 0.68) * q.growScale;
      q.rot += q.spin * dt;
      q.mat.uniforms.uScale.value = s;
      q.mat.uniforms.uAge.value = t;
      q.mat.uniforms.uRot.value = q.rot;
      const fadeIn = Math.min(1, t / 0.14);
      const fadeOut = 1 - Math.pow(t, 1.45);
      q.mat.uniforms.uOpacity.value = q.maxOpacity * fadeIn * fadeOut * spaceClear;
    }

    for (let i = 0; i < smokeCount; i++) {
      const p = puffs[i];
      if (p.age >= p.life) continue;
      p.age += dt;
      const t = p.age / p.life;
      if (t >= 1) {
        p.sprite.visible = false;
        continue;
      }

      p.sprite.position.addScaledVector(p.vel, dt);
      p.vel.x *= 1 - dt * 1.05;
      p.vel.y *= 1 - dt * 1.2;
      p.vel.y += dt * 0.5;
      if (p.sprite.position.y < p.floorY) {
        p.sprite.position.y = p.floorY;
        p.vel.y = Math.abs(p.vel.y) * 0.25 + 0.12;
      }

      const s = p.baseScale + Math.pow(t, 0.72) * p.growScale;
      p.rot += p.spin * dt;
      p.mat.rotation = p.rot;
      p.sprite.scale.set(s, s, 1);

      if (p.mode === 'fire') {
        if (t < 0.28) {
          p.mat.color.copy(_redCol).lerp(_snowCol, t / 0.28);
        } else {
          p.mat.color.copy(_snowCol).lerp(_inkCol, (t - 0.28) / 0.72);
        }
      } else {
        p.mat.color.copy(_snowCol).lerp(_inkCol, t * 0.32);
      }

      const fadeIn = Math.min(1, t / 0.16);
      const fadeOut = 1 - Math.pow(t, 1.55);
      p.mat.opacity = p.maxOpacity * fadeIn * fadeOut * spaceClear;
    }

    for (let i = 0; i < sparkCount; i++) {
      const p = sparks[i];
      if (p.age >= p.life) continue;
      p.age += dt;
      const t = p.age / p.life;
      if (t >= 1) {
        p.sprite.visible = false;
        continue;
      }
      p.sprite.position.addScaledVector(p.vel, dt);
      p.vel.y -= dt * 4.2;
      p.mat.color.copy(_snowCol).lerp(_redCol, t);
      const s = p.baseScale * (1 - t * 0.58);
      p.sprite.scale.set(s, s * 2.2, 1);
      p.mat.opacity = (1 - t * t) * 0.72 * spaceClear;
    }
  };

  return {
    update,
    dispose: () => {
      scene.remove(padPlumeGroup);
      scene.remove(jetGroup);
      scene.remove(dynamicGroup);
      tex.dispose();
      disposables.forEach((d) => d.dispose());
    },
  };
}
