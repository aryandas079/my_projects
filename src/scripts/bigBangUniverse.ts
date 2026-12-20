import * as THREE from 'three';

export interface GalaxyAnchor {
  id: number;
  name: string;
  x: number;
  y: number;
  radius: number;
  tilt: number;
  squash: number;
  spin: number;
}

export interface VisibleStarAnchor {
  screenX: number;
  screenY: number;
  radius: number;
  alpha: number;
  seed: number;
  variant: number;
  spin: number;
  tilt: number;
}

export interface BigBangUniverseRig {
  update: (
    elapsed: number,
    singularity: number,
    primordialDot: number,
    bigBang: number,
    universe: number,
    panX: number,
    panY: number,
    zoom: number,
    aspect: number,
    warp?: number,
    travelDirX?: number,
    travelDirY?: number,
    transit?: number,
    focusStarX?: number,
    focusStarY?: number,
    focusStarGlow?: number,
  ) => void;
  setGalaxies: (galaxies: GalaxyAnchor[]) => void;
  setStars: (stars: VisibleStarAnchor[]) => void;
  setVisibleForCompile: (visible: boolean) => void;
  dispose: () => void;
}

const MAX_SHADER_GALAXIES = 10;
const MAX_SHADER_STARS = 4;

/**
 * Silky-smooth 2D Primordial Dot -> Big Bang Shockwave -> Multi-Galaxy Gas-Star Universe.
 * STRICTLY 3 colors only:
 * - Snow (#f5f3f0)
 * - Subtle Light Black (#262529)
 * - Subtle Red (#c8433b)
 *
 * Uses pixel-exact clip-space NDC coordinates (`vNdc`) so swirling spiral
 * galaxies, inter-star galactic corridors, 4-plane parallax starfields, and
 * 3D-shaded spherical boiling gas-giant stars align to the exact sub-pixel.
 */
export function createBigBangUniverseRig(scene: THREE.Scene): BigBangUniverseRig {
  const disposables: Array<{ dispose: () => void }> = [];

  const galaxyCenters = Array.from({ length: MAX_SHADER_GALAXIES }, () => new THREE.Vector2(999, 999));
  const galaxyParams = Array.from({ length: MAX_SHADER_GALAXIES }, () => new THREE.Vector4(1, 0, 0.5, 0));

  const starPos = Array.from({ length: MAX_SHADER_STARS }, () => new THREE.Vector4(0, 0, 0, 0));
  const starMeta = Array.from({ length: MAX_SHADER_STARS }, () => new THREE.Vector4(0, 0, 0.1, 0));

  const geo = new THREE.PlaneGeometry(40, 24);
  disposables.push(geo);

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uActive: { value: 0 },
      uDot: { value: 0 },
      uBang: { value: 0 },
      uUniverse: { value: 0 },
      uPan: { value: new THREE.Vector2(0, 0) },
      uZoom: { value: 1 },
      uAspect: { value: 1.77 },
      uWarp: { value: 0 },
      uTransit: { value: 0 },
      uTravelDir: { value: new THREE.Vector2(1, 0) },
      uFocusStar: { value: new THREE.Vector3(0, 0, 0) },
      uGalaxyCount: { value: 0 },
      uGalaxies: { value: galaxyCenters },
      uGalaxyParams: { value: galaxyParams },
      uStarCount: { value: 0 },
      uStarPos: { value: starPos },
      uStarMeta: { value: starMeta },
    },
    vertexShader: /* glsl */ `
      varying vec2 vNdc;
      void main() {
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        vNdc = clip.xy / clip.w;
        gl_Position = clip;
      }
    `,
    fragmentShader: /* glsl */ `
      const vec3 C_SNOW = vec3(0.961, 0.953, 0.941); // #f5f3f0
      const vec3 C_INK  = vec3(0.149, 0.145, 0.161); // #262529
      const vec3 C_RED  = vec3(0.784, 0.263, 0.231); // #c8433b

      uniform float uTime;
      uniform float uActive;
      uniform float uDot;
      uniform float uBang;
      uniform float uUniverse;
      uniform vec2 uPan;
      uniform float uZoom;
      uniform float uAspect;
      uniform float uWarp;
      uniform float uTransit;
      uniform vec2 uTravelDir;
      uniform vec3 uFocusStar; // xy = normalized screenP, z = corona boost
      uniform int uGalaxyCount;
      uniform vec2 uGalaxies[${MAX_SHADER_GALAXIES}];
      uniform vec4 uGalaxyParams[${MAX_SHADER_GALAXIES}]; // x=radius, y=tilt, z=squash, w=spinDir
      uniform int uStarCount;
      uniform vec4 uStarPos[${MAX_SHADER_STARS}];  // xy = screenP, z = world sphere radius, w = alpha
      uniform vec4 uStarMeta[${MAX_SHADER_STARS}]; // x = seed, y = variant (0..3), z = spin, w = axialTilt

      varying vec2 vNdc;

      float hash21(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm3(vec2 p) {
        float v = 0.0;
        float amp = 0.52;
        for (int i = 0; i < 3; i++) {
          v += amp * noise(p);
          p *= 2.05;
          amp *= 0.48;
        }
        return v;
      }

      // Smooth ambient pinpoint star layer (continuous capsule streak along warpVec during galactic travel)
      float starLayer(vec2 p, float scale, float density, float seed, vec2 warpVec) {
        vec2 scaledP = p * scale;
        vec2 gv = fract(scaledP) - 0.5;
        vec2 id = floor(scaledP);
        float n = hash21(id + seed);
        if (n < density) return 0.0;
        vec2 offset = (vec2(hash21(id + 13.7 + seed), hash21(id + 71.3 + seed)) - 0.5) * 0.64;
        vec2 rel = gv - offset;

        float wLen = length(warpVec) * scale;
        float size = mix(0.022, 0.062, fract(n * 37.1));
        float twinkle = 0.72 + 0.28 * sin(uTime * (0.85 + fract(n * 19.3) * 1.45) + n * 42.0);

        if (wLen < 0.012) {
          return smoothstep(size, 0.0, length(rel)) * twinkle;
        }
        // Continuous capsule segment clamped comfortably inside cell bounds (zero dotted beads!)
        float segLen = min(0.32, wLen);
        vec2 dir = warpVec / max(length(warpVec), 0.0001);
        float proj = clamp(dot(rel, dir), -segLen, 0.0);
        float d = length(rel - dir * proj);
        float tailFade = mix(1.0, 0.28, (-proj) / max(segLen, 0.001));
        return smoothstep(size, 0.0, d) * tailFade * twinkle;
      }

      // Shades a single spherical self-luminous gas-giant star (0=Snow Supergiant, 1=Crimson Red Supergiant, 2=Banded Fusion Gas Star)
      void shadeSingleGasSphere(
        vec2 ds,
        float radius,
        float seed,
        int mode,
        float spin,
        float tilt,
        float alpha,
        inout vec3 col
      ) {
        float maxRange = radius * 4.4 + 0.12;
        if (dot(ds, ds) > maxRange * maxRange) return;

        float d = length(ds);
        float r = d / max(radius, 0.0025);

        // Smooth vanishing envelope prevents any hard circular clipping ring around the aura
        float envelope = smoothstep(4.2, 1.35, r);

        // Organic billowing radial solar corona & wispy magnetic prominences (zero geometric/diamond rays)
        vec2 radDir = d > 0.0001 ? ds / d : vec2(1.0, 0.0);
        float plumeA = fbm3(radDir * 2.6 + vec2(seed * 1.9 - uTime * 0.11, uTime * 0.09) + log(max(r, 0.45)) * 0.35);
        float plumeB = fbm3(radDir * 5.2 - vec2(uTime * 0.08, seed * 3.1 + uTime * 0.07) + r * 0.25);
        float coronaWave = 0.72 + plumeA * 0.58 + plumeB * 0.28;

        // Multi-scale stellar atmosphere falloff: soft chromosphere + billowing corona + deep scatter
        float wideAura   = exp(-pow(r / 1.95, 2.0)) * envelope;
        float outerGlow  = exp(-pow(max(0.0, r - 0.86) / (0.68 * coronaWave), 2.0)) * envelope;
        float innerHalo  = exp(-pow(max(0.0, r - 0.92) / (0.28 * (0.86 + plumeB * 0.28)), 2.0)) * envelope;
        float flareRim   = exp(-pow((r - 0.98) / 0.09, 2.0)) * (0.55 + plumeB * 0.45) * envelope;

        // Soft pinpoint stellar core bloom when far away
        float smallFade = clamp(smoothstep(0.006, 0.040, radius), 0.0, 1.0);

        if (mode == 1) {
          // Red Supergiant crimson-dominated stellar corona
          col = mix(col, C_RED, clamp((wideAura * 0.38 + outerGlow * 0.64 + flareRim * 0.58) * alpha, 0.0, 0.92));
          col = mix(col, C_SNOW, clamp((innerHalo * 0.34 + flareRim * 0.18) * alpha, 0.0, 0.68));
        } else if (mode == 2) {
          // Banded luminous gas star warm crimson + soft snow corona
          col = mix(col, C_RED, clamp((wideAura * 0.32 + outerGlow * 0.54 + flareRim * 0.50) * alpha, 0.0, 0.88));
          col = mix(col, C_SNOW, clamp((innerHalo * 0.44 + flareRim * 0.22) * alpha, 0.0, 0.76));
        } else {
          // Blazing Snow Supergiant luminous corona
          col = mix(col, C_RED, clamp((wideAura * 0.26 + outerGlow * 0.44 + flareRim * 0.40) * alpha, 0.0, 0.84));
          col = mix(col, C_SNOW, clamp((wideAura * 0.24 + innerHalo * 0.74 + flareRim * 0.36) * alpha, 0.0, 0.94));
        }

        // Crisp 3D self-luminous spherical photosphere inside r <= 1.02
        if (r < 1.025) {
          float sphereEdge = 1.0 - smoothstep(0.972, 1.014, r);
          vec2 uvDisk = ds / max(radius, 0.0025);
          float r2 = min(1.0, dot(uvDisk, uvDisk));
          float nz = sqrt(max(0.0, 1.0 - r2));

          // Axial tilt & continuous 3D sphere rotation
          float ct = cos(tilt);
          float st = sin(tilt);
          vec3 n = vec3(uvDisk.x * ct - uvDisk.y * st, uvDisk.x * st + uvDisk.y * ct, nz);
          float lon = atan(n.x, n.z) + uTime * spin * 0.20 + seed * 3.1;
          float lat = asin(clamp(n.y, -0.999, 0.999));

          // Continuous spherical domain-warped convection field (zero pole pinching/UV seams)
          vec2 sp = vec2(cos(lon), sin(lon)) * (1.45 + cos(lat) * 1.45) + vec2(lat * 2.3, seed * 4.7);
          float warp1 = fbm3(sp * 0.9 + vec2(uTime * 0.03, -uTime * 0.025));
          float g1 = fbm3(sp * 1.35 + warp1 * 0.95 + vec2(uTime * 0.045, -uTime * 0.03));
          float g2 = fbm3(sp * 3.10 - warp1 * 0.70 - vec2(uTime * 0.075, uTime * 0.055));
          float turb = g1 * 0.62 + g2 * 0.38;

          // True self-luminous stellar limb darkening (bright radiant core fading gently into crimson chromosphere limb)
          float limb = pow(max(0.0, nz), 0.38);
          float limbCore = pow(max(0.0, nz), 0.92);
          float rimChromosphere = smoothstep(0.46, 0.03, nz);

          vec3 surf;
          if (mode == 0) {
            // Blazing Incandescent Snow Supergiant: radiant snow core + fine boiling crimson convection lanes
            float darkLanes = smoothstep(0.40, 0.22, turb);
            float hotCells = smoothstep(0.42, 0.76, g2);
            vec3 plasma = mix(C_RED, C_SNOW, clamp(0.68 + limb * 0.30 + hotCells * 0.28 - darkLanes * 0.42, 0.0, 1.0));
            plasma = mix(plasma, C_INK, darkLanes * 0.14 * (1.0 - limbCore * 0.75));
            plasma = mix(plasma, C_RED, rimChromosphere * 0.72);
            plasma = mix(plasma, C_SNOW, limbCore * 0.46);
            surf = plasma;
          } else if (mode == 1) {
            // Fiery Crimson Red Supergiant Gas Star (Betelgeuse style): giant convective gas cells, crimson storms & glowing snow core plumes
            float stormWave = fbm3(vec2(cos(lon + g1 * 1.9), sin(lon + g1 * 1.9)) * 2.4 + vec2(lat * 3.6, uTime * 0.055));
            float upwelling = smoothstep(0.42, 0.75, g1 * 0.55 + stormWave * 0.45);
            float sunspotLanes = smoothstep(0.35, 0.18, turb) * (1.0 - limbCore * 0.42);
            vec3 baseGas = mix(C_RED, C_INK, clamp(sunspotLanes * 0.56, 0.0, 0.48));
            baseGas = mix(baseGas, C_SNOW, clamp(upwelling * (0.46 + limb * 0.48) + limbCore * 0.38, 0.0, 0.94));
            baseGas = mix(baseGas, C_RED, rimChromosphere * 0.74);
            surf = baseGas;
          } else {
            // Banded Luminous Gas-Giant Star: multi-belt turbulent zonal jets + glowing core eddies + fiery chromosphere
            float jetShear = (g1 - 0.5) * 3.0 + (g2 - 0.5) * 1.1;
            float bands = 0.5 + 0.5 * sin(lat * 8.6 + jetShear);
            float fineBelts = 0.5 + 0.5 * cos(lat * 16.5 - g2 * 2.4);
            float eddies = smoothstep(0.52, 0.84, g2);
            vec3 beltCol = mix(C_INK, C_RED, smoothstep(0.14, 0.62, bands * 0.75 + fineBelts * 0.25));
            beltCol = mix(beltCol, C_SNOW, clamp(smoothstep(0.54, 0.92, bands) * (0.55 + limb * 0.45) + eddies * 0.42, 0.0, 0.96));
            beltCol = mix(beltCol, C_SNOW, limbCore * 0.32);
            surf = mix(beltCol, C_RED, rimChromosphere * 0.70);
          }

          // Smooth transition from resolved 3D blazing sphere into distant radiant star pinpoint
          vec3 resolved = mix(C_SNOW, surf, smallFade);
          col = mix(col, resolved, sphereEdge * alpha);
        }
      }

      void main() {
        if (uActive < 0.004) discard;

        // Pixel-exact normalized screen space: Y in [-1, 1], X in [-uAspect, uAspect]
        vec2 screenP = vNdc * vec2(uAspect, 1.0);
        float screenR = length(screenP);

        // Distant galaxies drift with deep cosmic parallax as we soar light-years between stars
        vec2 worldP = (screenP * 200.0) / max(uZoom, 0.25) - uPan * 0.34;

        // Base canvas: deep serene #262529 cosmic void
        vec3 col = C_INK;

        // =====================================================================
        // 1. MULTI-GALAXY NEBULA, INTER-STAR GALACTIC CORRIDOR & 4-PLANE WARP
        // =====================================================================
        if (uUniverse > 0.004) {
          float uniMask = smoothstep(0.0, 0.75, uUniverse);
          float transit = clamp(uTransit, 0.0, 1.0) * uniMask;
          float warpSoft = clamp(max(uWarp, transit * 0.58), 0.0, 1.0) * uniMask;

          // Subtle cosmic dust lane gliding across deep space
          float bgDrift = fbm3(worldP * 0.0014 + vec2(uTime * 0.008, -uTime * 0.005));
          float bgDust = smoothstep(0.35, 0.86, bgDrift);
          col = mix(col, C_RED, bgDust * (0.068 + transit * 0.05) * uniMask);

          // Sweeping Inter-Star Galactic Ribbon: silky diagonal nebula river crossing smoothly mid-flight
          if (transit > 0.008) {
            vec2 fwd = normalize(uTravelDir + vec2(0.0001));
            vec2 perp = vec2(-fwd.y, fwd.x);
            float alongCoord = dot(screenP, fwd);
            float acrossCoord = dot(screenP, perp);

            float waveBend = sin(alongCoord * 1.15 + uTime * 0.42) * 0.24;
            float streamBand = exp(-pow((acrossCoord - waveBend) / 0.78, 2.0));
            float dustSilk = fbm3(vec2(alongCoord * 1.15 - uPan.x * 0.00045, acrossCoord * 1.35 - uPan.y * 0.00045) + uTime * 0.06);
            float dustFine = fbm3(vec2(alongCoord * 2.4 - uTime * 0.14, acrossCoord * 2.2));
            float ribbonMask = streamBand * smoothstep(0.24, 0.85, dustSilk) * transit;

            col = mix(col, C_RED, ribbonMask * 0.25);
            col = mix(col, C_SNOW, ribbonMask * smoothstep(0.42, 0.86, dustFine) * 0.15);

            // Soft radial galactic tunnel halo opening gracefully during light-year traversal
            float angScreen = atan(screenP.y, screenP.x);
            float dirBias = 0.58 + 0.42 * dot(normalize(screenP + vec2(0.0001)), fwd);
            float dWarpRing = (screenR - mix(1.02, 0.76, warpSoft)) * 1.25;
            float warpHalo = smoothstep(0.18, 1.35, screenR) * exp(-(dWarpRing * dWarpRing));
            float warpBand = pow(0.5 + 0.5 * fbm3(vec2(cos(angScreen), sin(angScreen)) * 2.9 + vec2(uTime * 0.6, -uPan.x * 0.0005)), 1.45);

            col = mix(col, C_RED, warpHalo * warpBand * dirBias * transit * 0.20);
            col = mix(col, C_SNOW, warpHalo * pow(warpBand, 2.2) * dirBias * transit * 0.10);
          }

          // Four smooth parallax star planes calibrated to vNdc space with continuous capsule warp streaks
          vec2 stretchAxis = normalize(screenP * 0.68 + uTravelDir * 0.68 + vec2(0.0001));
          vec2 warpVec = stretchAxis * warpSoft * (0.045 + screenR * 0.055);

          vec2 pDeep = screenP * 0.84 - uPan * 0.00018;
          vec2 pFar  = screenP * 0.94 - uPan * 0.00038;
          vec2 pMid  = screenP * 1.02 - uPan * 0.00086;
          vec2 pNear = screenP * 1.10 - uPan * 0.00180;

          float sDeep = starLayer(pDeep, 7.2, 0.88, 0.4, warpVec * 0.18);
          float sFar  = starLayer(pFar, 5.1, 0.86, 1.3, warpVec * 0.35);
          float sMid  = starLayer(pMid, 3.4, 0.90, 7.9, warpVec * 0.72);
          float sNear = starLayer(pNear, 2.1, 0.946, 19.4, warpVec * 1.35);

          float redTint = step(0.80, hash21(floor(pMid * 3.4) + 4.1));
          float nearTint = step(0.86, hash21(floor(pNear * 2.1) + 9.2));
          col = mix(col, C_SNOW, sDeep * 0.24 * uniMask);
          col = mix(col, C_SNOW, sFar * 0.34 * uniMask);
          col = mix(col, mix(C_SNOW, C_RED, redTint * 0.82), sMid * (0.48 + warpSoft * 0.16) * uniMask);
          col = mix(col, mix(C_SNOW, C_RED, nearTint * 0.65), sNear * (0.60 + warpSoft * 0.22) * uniMask);

          // Distinct tilted spiral galaxies distributed seamlessly through every star sector & bridge
          for (int i = 0; i < ${MAX_SHADER_GALAXIES}; i++) {
            if (i >= uGalaxyCount) break;
            vec2 gCenter = uGalaxies[i];
            vec4 gp = uGalaxyParams[i]; // x=radius, y=tilt, z=squash, w=spinDir
            vec2 delta = worldP - gCenter;
            float gR = gp.x;
            if (dot(delta, delta) > gR * gR * 5.6) continue;

            float ct = cos(gp.y);
            float st = sin(gp.y);
            vec2 local = vec2(delta.x * ct - delta.y * st, delta.x * st + delta.y * ct);
            local.y /= max(gp.z, 0.24);

            float r = length(local) / max(gR, 1.0);
            float ang = atan(local.y, local.x);

            float rot = uTime * (0.038 + transit * 0.025) * gp.w;
            float twist1 = ang * 2.0 - log(max(r, 0.045)) * 3.15 - rot;
            float twist2 = ang * 2.0 - log(max(r, 0.045)) * 2.45 - rot * 0.72 + 0.58;
            float arm1 = pow(0.5 + 0.5 * cos(twist1), 2.25);
            float arm2 = pow(0.5 + 0.5 * cos(twist2), 2.75);

            float dNoise = fbm3(vec2(cos(ang - r * 2.2), sin(ang - r * 2.2)) * (1.85 + r * 2.4) + float(i) * 3.7);
            float halo = exp(-r * r * 1.40);
            float arms = (arm1 * 0.66 + arm2 * 0.34) * smoothstep(0.05, 0.35, r) * exp(-r * r * 1.08);
            float dustEnergy = clamp((arms * (0.50 + dNoise * 0.66) + halo * 0.24) * smoothstep(2.25, 0.18, r), 0.0, 1.0);

            float core = exp(-r * r * 9.0);
            float innerGlow = exp(-r * r * 3.0);
            col = mix(col, C_RED, dustEnergy * (0.36 + transit * 0.09) * uniMask);
            col = mix(col, C_SNOW, (innerGlow * 0.16 + core * 0.58 + arms * dNoise * 0.16) * uniMask);

            float armStars = starLayer(local / max(gR * 0.52, 1.0), 9.5, 0.86, float(i) * 11.1, vec2(0.0));
            col = mix(col, C_SNOW, armStars * dustEnergy * 0.52 * uniMask);
          }

          // Focal background atmospheric glow centered cleanly behind active gas star
          if (uFocusStar.z > 0.008) {
            vec2 dsFocus = screenP - uFocusStar.xy;
            float dF = length(dsFocus);
            float breathe = 1.0 + 0.05 * sin(uTime * 1.5);
            float fHalo = exp(-pow(dF / (0.62 * breathe), 2.0));
            col = mix(col, C_RED, fHalo * 0.14 * clamp(uFocusStar.z, 0.0, 1.0) * uniMask);
          }

          // Render interactive GitHub repository real 3D gas-giant stars
          for (int s = 0; s < ${MAX_SHADER_STARS}; s++) {
            if (s >= uStarCount) break;
            vec4 sp = uStarPos[s];
            vec4 sm = uStarMeta[s];
            if (sp.w < 0.008 || sp.z < 0.002) continue;

            int variant = int(sm.y + 0.5);
            if (variant == 3) {
              // Binary gas star system: luminous Snow primary + glowing Crimson gas companion orbiting cleanly
              float orbitAng = sm.x * 1.7 + uTime * 0.24 * sm.z;
              vec2 off = vec2(cos(orbitAng), sin(orbitAng) * 0.65) * sp.z * 0.92;
              vec2 p1 = sp.xy - off * 0.55;
              vec2 p2 = sp.xy + off * 0.85;
              // Soft gravitational tidal plasma bridge between twin gas spheres
              vec2 seg = p2 - p1;
              float segLenSq = max(0.0001, dot(seg, seg));
              float tProj = clamp(dot(screenP - p1, seg) / segLenSq, 0.0, 1.0);
              float distToLine = length(screenP - (p1 + seg * tProj));
              float bridge = exp(-pow(distToLine / max(sp.z * 0.42, 0.01), 2.0)) * sin(tProj * 3.14159);
              col = mix(col, C_RED, bridge * 0.28 * sp.w * uniMask);
              shadeSingleGasSphere(screenP - p2, sp.z * 0.54, sm.x + 17.3, 1, -sm.z * 1.3, sm.w + 0.3, sp.w * uniMask, col);
              shadeSingleGasSphere(screenP - p1, sp.z * 0.86, sm.x, 0, sm.z, sm.w, sp.w * uniMask, col);
            } else {
              shadeSingleGasSphere(screenP - sp.xy, sp.z, sm.x, variant, sm.z, sm.w, sp.w * uniMask, col);
            }
          }
        }

        // =====================================================================
        // 2. THE BIG BANG EXPANSION (smooth radial wave blossoming from the dot)
        // =====================================================================
        if (uBang > 0.004 && uBang < 0.996) {
          float b = uBang;
          float easeOut = 1.0 - pow(1.0 - b, 2.5);
          float fadeBang = 1.0 - smoothstep(0.55, 1.0, b);

          float waveR = mix(0.015, 2.35, easeOut);
          float ringDist = screenR - waveR;

          float crest = exp(-pow(ringDist / mix(0.035, 0.26, b), 2.0));
          float wake = exp(-pow((ringDist + mix(0.03, 0.34, b)) / mix(0.06, 0.52, b), 2.0));
          float innerMist = smoothstep(waveR + 0.14, 0.0, screenR) * (1.0 - smoothstep(0.18, 0.88, b));

          float ang = atan(screenP.y, screenP.x);
          float rip = fbm3(vec2(cos(ang), sin(ang)) * 2.4 + vec2(b * 3.2, -uTime * 0.35));
          float burstRays = pow(0.5 + 0.5 * fbm3(vec2(cos(ang), sin(ang)) * 4.2 + b * 1.4), 1.6);

          float flash = exp(-pow(screenR / mix(0.05, 1.45, easeOut), 2.0)) * sin(clamp(b, 0.0, 1.0) * 3.14159);
          float coreBloom = pow(flash, 1.25) * (1.0 - smoothstep(0.28, 0.88, b));

          col = mix(col, C_RED, clamp((wake * 0.62 + innerMist * (0.28 + rip * 0.28)) * fadeBang, 0.0, 0.85));
          col = mix(col, C_SNOW, clamp((crest * (0.72 + burstRays * 0.26) + coreBloom * 0.92) * fadeBang, 0.0, 0.96));
        }

        // =====================================================================
        // 3. PRIMORDIAL TINY WHITE (SNOW) DOT IN DEEP SUBTLE-BLACK VOID
        // =====================================================================
        float dotFadeOut = 1.0 - smoothstep(0.04, 0.36, uBang);
        float dotVis = uDot * dotFadeOut;
        if (dotVis > 0.004) {
          float pulse = 1.0 + 0.14 * sin(uTime * 3.2);
          float compress = 1.0 - smoothstep(0.0, 0.09, uBang) * 0.42;
          float dotR = mix(0.006, 0.024, dotVis) * pulse * compress;
          float pinpoint = smoothstep(dotR * 1.65, dotR * 0.25, screenR);
          float softRedRim = exp(-pow(screenR / max(dotR * 5.2, 0.04), 2.0)) * 0.26;
          float halo = exp(-pow(screenR / max(dotR * 9.5, 0.08), 2.0)) * 0.32;

          col = mix(col, C_RED, softRedRim * dotVis);
          col = mix(col, C_SNOW, (halo + pinpoint * 0.98) * dotVis);
        }

        gl_FragColor = vec4(col, uActive);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  disposables.push(mat);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, 0, -3.2);
  mesh.renderOrder = -3;
  mesh.visible = false;
  scene.add(mesh);

  const setGalaxies = (galaxies: GalaxyAnchor[]) => {
    const count = Math.min(MAX_SHADER_GALAXIES, galaxies.length);
    mat.uniforms.uGalaxyCount.value = count;
    for (let i = 0; i < MAX_SHADER_GALAXIES; i++) {
      if (i < count) {
        const g = galaxies[i];
        galaxyCenters[i].set(g.x, -g.y);
        galaxyParams[i].set(g.radius, g.tilt, g.squash, g.spin);
      } else {
        galaxyCenters[i].set(99999, 99999);
        galaxyParams[i].set(1, 0, 0.5, 1);
      }
    }
  };

  const setStars = (stars: VisibleStarAnchor[]) => {
    const count = Math.min(MAX_SHADER_STARS, stars.length);
    mat.uniforms.uStarCount.value = count;
    for (let i = 0; i < MAX_SHADER_STARS; i++) {
      if (i < count) {
        const st = stars[i];
        starPos[i].set(st.screenX, -st.screenY, st.radius, st.alpha);
        starMeta[i].set(st.seed, st.variant, st.spin, st.tilt);
      } else {
        starPos[i].set(0, 0, 0, 0);
        starMeta[i].set(0, 0, 0, 0);
      }
    }
  };

  const update = (
    elapsed: number,
    singularity: number,
    primordialDot: number,
    bigBang: number,
    universe: number,
    panX: number,
    panY: number,
    zoom: number,
    aspect: number,
    warp = 0,
    travelDirX = 1,
    travelDirY = 0,
    transit = 0,
    focusStarX = 0,
    focusStarY = 0,
    focusStarGlow = 0,
  ) => {
    const active = Math.max(
      THREE.MathUtils.smoothstep(singularity, 0.72, 0.96),
      primordialDot,
      bigBang,
      universe,
    );
    mesh.visible = active > 0.004;
    if (!mesh.visible) return;

    mat.uniforms.uTime.value = elapsed;
    mat.uniforms.uActive.value = active;
    mat.uniforms.uDot.value = primordialDot;
    mat.uniforms.uBang.value = bigBang;
    mat.uniforms.uUniverse.value = universe;
    mat.uniforms.uPan.value.set(panX, -panY);
    mat.uniforms.uZoom.value = zoom;
    mat.uniforms.uAspect.value = aspect;
    mat.uniforms.uWarp.value = warp;
    mat.uniforms.uTransit.value = transit;
    mat.uniforms.uTravelDir.value.set(travelDirX, -travelDirY);
    mat.uniforms.uFocusStar.value.set(focusStarX, -focusStarY, focusStarGlow);
  };

  const setVisibleForCompile = (visible: boolean) => {
    mesh.visible = visible;
  };

  return {
    update,
    setGalaxies,
    setStars,
    setVisibleForCompile,
    dispose: () => {
      scene.remove(mesh);
      disposables.forEach((d) => d.dispose());
    },
  };
}
