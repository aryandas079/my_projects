import * as THREE from 'three';

export interface CosmicPortalsRig {
  update: (
    elapsed: number,
    wormhole: number,
    blackHole: number,
    singularity: number,
    aspect: number,
    afterSingularity?: number,
  ) => void;
  setVisibleForCompile: (visible: boolean) => void;
  dispose: () => void;
}

/**
 * Silky-smooth, minimalist 2D atmospheric Wormhole & Gargantua Black Hole.
 * STRICTLY 3 colors only:
 * - Snow (#f5f3f0)
 * - Subtle Light Black (#262529)
 * - Subtle Red (#c8433b)
 *
 * Zero halftone dots, zero hard comic cutouts, zero stepped artifacts, and zero
 * branch-cut seams (all polar coordinates use periodic cos/sin embeddings).
 * Every gradient smoothly dissolves between the three pigment colors for a
 * calm, refined, gallery-grade 2.5D depth illusion.
 */
export function createCosmicPortalsRig(scene: THREE.Scene): CosmicPortalsRig {
  const disposables: Array<{ dispose: () => void }> = [];

  const SHARED_HELPERS = /* glsl */ `
    const vec3 C_SNOW = vec3(0.961, 0.953, 0.941); // #f5f3f0
    const vec3 C_INK  = vec3(0.149, 0.145, 0.161); // #262529
    const vec3 C_RED  = vec3(0.784, 0.263, 0.231); // #c8433b

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash(i);
      float b = hash(i + vec2(1.0, 0.0));
      float c = hash(i + vec2(0.0, 1.0));
      float d = hash(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }

    float fbm3(vec2 p) {
      float v = 0.0;
      float amp = 0.52;
      for (int i = 0; i < 3; i++) {
        v += amp * noise(p);
        p *= 2.06;
        amp *= 0.48;
      }
      return v;
    }

    // Smooth continuous tonal ramp strictly blending Ink -> Subtle Red -> Snow
    vec3 triSmooth(float t) {
      float x = clamp(t, 0.0, 1.0);
      vec3 c = mix(C_INK, C_RED, smoothstep(0.06, 0.56, x));
      c = mix(c, C_SNOW, smoothstep(0.50, 0.96, x));
      return c;
    }
  `;

  // =========================================================================
  // 1. SILKY 2D WORMHOLE TUNNEL (whisper-smooth perspective rings & flow)
  // =========================================================================
  const whGeo = new THREE.PlaneGeometry(36, 20);
  disposables.push(whGeo);

  const whMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uProgress: { value: 0 },
      uAspect: { value: 1.77 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uProgress;
      uniform float uAspect;
      varying vec2 vUv;

      ${SHARED_HELPERS}

      void main() {
        if (uIntensity < 0.004) discard;

        vec2 p = (vUv - 0.5) * vec2(1.8, 1.0) * 2.0;
        float r = length(p);
        float angle = atan(p.y, p.x);

        float throatR = mix(0.16, 0.30, uProgress);
        float depth = 1.0 / max(r * 1.12, 0.11);
        float travel = uTime * 1.25 + uProgress * 6.5;

        // Strictly periodic 360° flow (zero horizontal branch-cut seam!)
        float tw1 = angle + depth * 0.42 - uTime * 0.24;
        float tw2 = angle * 2.0 - depth * 0.34 + uTime * 0.18;
        vec2 d1 = vec2(cos(tw1), sin(tw1));
        vec2 d2 = vec2(cos(tw2), sin(tw2));

        float flow = depth * 0.78 - travel * 0.78;
        float w1 = fbm3(d1 * (1.6 + depth * 0.12) + vec2(flow * 0.42, -flow * 0.34));
        float w2 = fbm3(d2 * (2.1 + depth * 0.18) + vec2(-flow * 0.58, flow * 0.46));
        float silk = w1 * 0.58 + w2 * 0.42;

        // Delicate concentric perspective waves (receding cleanly into the throat)
        float wave = 0.5 + 0.5 * sin(depth * 4.4 - travel * 2.4 + w1 * 1.2);
        float ringGlow = pow(wave, 4.0) * 0.48;

        // Velvet outer tunnel atmosphere: subtle light black -> muted red ribbons -> whisper snow highlights
        float radialEnergy = smoothstep(0.08, 0.88, silk * 0.84 + ringGlow * 0.45);
        float throatFade = smoothstep(throatR * 0.75, throatR * 1.95, r);
        vec3 col = mix(C_INK, C_RED, radialEnergy * (0.28 + throatFade * 0.34));

        // Soft glowing snow inner lip & delicate wide atmospheric halo
        float innerHalo = exp(-pow((r - throatR) * 7.2, 2.0));
        float outerHalo = exp(-pow((r - throatR * 1.38) * 2.4, 2.0));
        col = mix(col, C_RED, outerHalo * 0.28);
        col = mix(col, C_SNOW, innerHalo * 0.78);

        // Whisper-thin precision radial highlights along tunnel walls
        float fineStream = smoothstep(0.56, 0.92, w2) * smoothstep(throatR, throatR * 2.8, r) * 0.36;
        col = mix(col, C_SNOW, fineStream * (0.45 + ringGlow * 0.85));

        // Soft dark tunnel core brightening smoothly only at exit into the black hole reveal
        float inside = smoothstep(throatR * 1.06, throatR * 0.24, r);
        float exitGlow = smoothstep(0.72, 0.99, uProgress);
        vec3 coreCol = mix(C_INK, C_SNOW, exitGlow * 0.65);
        col = mix(col, coreCol, inside * 0.94);

        // Soft outer vignette well inside plane bounds (zero sharp borders at any aspect ratio)
        float edgeLimit = max(1.0, uAspect * 0.65);
        float edgeFade = 1.0 - smoothstep(0.68, 1.52 * edgeLimit, r);
        float alpha = clamp((edgeFade * 0.92 + innerHalo * 0.35) * uIntensity, 0.0, 1.0);
        alpha = max(alpha, smoothstep(0.06, 0.52, edgeFade) * 0.88 * uIntensity);

        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  disposables.push(whMat);

  const wormholeMesh = new THREE.Mesh(whGeo, whMat);
  wormholeMesh.position.set(0, 0, -2.6);
  wormholeMesh.renderOrder = -2;
  wormholeMesh.visible = false;
  scene.add(wormholeMesh);

  // =========================================================================
  // 2. SILKY 2D GARGANTUA BLACK HOLE (smooth laminar swirls, zero halftone!)
  // =========================================================================
  const bhGroup = new THREE.Group();
  bhGroup.visible = false;
  bhGroup.position.set(0, 0.06, -2.1);
  scene.add(bhGroup);

  const bhBackdropGeo = new THREE.PlaneGeometry(36, 20);
  disposables.push(bhBackdropGeo);

  const bhMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uSingularity: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSingularity;
      varying vec2 vUv;

      ${SHARED_HELPERS}

      void main() {
        if (uIntensity < 0.004) discard;

        vec2 p = (vUv - 0.5) * vec2(1.8, 1.0) * 2.0;

        float ct = cos(0.11);
        float st = sin(0.11);
        vec2 pr = vec2(p.x * ct - p.y * st, p.x * st + p.y * ct);

        float zoom = mix(0.84, 1.52, pow(uSingularity, 1.35));
        float bhR = 0.20 * zoom;
        float dist = length(pr);
        float haloR = dist / bhR;

        // --- A. Silky laminar Keplerian accretion disk (smooth feathered streaks!) ---
        vec2 diskP = vec2(pr.x, pr.y * 5.6);
        float dR = length(diskP);
        float dAng = atan(diskP.y, diskP.x);
        float t1 = dAng + dR * 3.8 - uTime * 0.42;
        float t2 = dAng * 2.0 - dR * 2.4 - uTime * 0.68;
        float swirl = fbm3(vec2(cos(t1), sin(t1)) * (1.7 + dR * 3.0) + vec2(uTime * 0.12, -dR * 1.8));
        float fine = fbm3(vec2(cos(t2), sin(t2)) * (2.6 + dR * 4.4) + vec2(-uTime * 0.18, dR * 1.4));
        float stream = swirl * 0.56 + fine * 0.44;

        float diskMask = smoothstep(bhR * 0.90, bhR * 1.18, dR) * (1.0 - smoothstep(bhR * 2.35, bhR * 4.45, dR));
        float doppler = 0.78 + 0.34 * clamp(-pr.x / max(bhR * 2.3, 0.01), -1.0, 1.0);
        float diskHeat = ((1.0 - smoothstep(bhR * 0.98, bhR * 4.0, dR)) * 0.66 + stream * 0.42) * doppler;
        float diskEnergy = clamp(diskMask * (0.62 + fine * 0.48), 0.0, 1.0);

        // --- B. Smooth gravitationally lensed upper & lower warped halo arcs ---
        float lensMask = smoothstep(0.95, 1.08, haloR) * (1.0 - smoothstep(1.22, 2.08, haloR));
        float polarBias = pow(abs(pr.y) / max(dist, 0.001), 0.85);
        float lAng = atan(pr.y, pr.x);
        float lTwist = lAng - uTime * 0.30 + haloR * 1.2;
        float lensSwirl = fbm3(vec2(cos(lTwist), sin(lTwist)) * (1.6 + haloR * 1.5) + vec2(uTime * 0.10, haloR * 0.6));
        float lensHeat = (1.0 - smoothstep(1.0, 1.92, haloR)) * 0.68 + lensSwirl * 0.38;
        float lensEnergy = clamp(lensMask * (0.28 + polarBias * 0.72) * (0.62 + lensSwirl * 0.44), 0.0, 1.0);

        // --- C. Delicate luminous soft corona & razor-fine photon ring ---
        float corona = exp(-max(0.0, haloR - 1.0) * 2.15) * 0.36;
        float photonRing = exp(-pow((haloR - 1.02) * 28.0, 2.0));
        float redRim = exp(-pow((haloR - 1.08) * 14.0, 2.0));

        // Compose cleanly in pure smooth 3-color tonal space (zero dots, zero hard cuts!)
        vec3 col = C_INK;
        col = mix(col, C_RED, clamp(corona * 0.9, 0.0, 0.65));
        col = mix(col, triSmooth(lensHeat), lensEnergy * 0.86);
        col = mix(col, triSmooth(diskHeat), diskEnergy * 0.96);
        col = mix(col, C_RED, clamp(redRim * 0.62, 0.0, 0.68));
        col = mix(col, C_SNOW, clamp(photonRing * 0.94, 0.0, 0.96));

        // --- D. Clean velvet event horizon disc with subtle front-arc crossing ---
        float horizonMask = 1.0 - smoothstep(bhR * 0.95, bhR * 1.01, dist);
        float frontDisk = smoothstep(-0.03, 0.05, -pr.y) * smoothstep(bhR * 0.88, bhR * 1.06, dist);
        float abyssFill = smoothstep(0.52, 0.90, uSingularity);

        col = mix(col, C_INK, horizonMask * (1.0 - frontDisk * diskEnergy * 0.88));

        // Delicate snow singularity flash clearing completely before the tranquil charcoal void
        float sparkFade = 1.0 - smoothstep(0.58, 0.90, uSingularity);
        float spark = exp(-pow(dist * (24.0 - abyssFill * 10.0), 2.0)) * sin(clamp(uSingularity, 0.0, 1.0) * 3.14159);
        col = mix(col, C_SNOW, clamp(spark * 0.72 * sparkFade, 0.0, 0.8));

        float featureMask = clamp(corona * 1.4 + lensEnergy + diskEnergy + photonRing + horizonMask, 0.0, 1.0);
        float edgeMask = 1.0 - smoothstep(0.95, 1.82, dist);
        col = mix(col, C_INK, abyssFill);
        float alpha = clamp(mix(featureMask * edgeMask, 1.0, abyssFill), 0.0, 1.0) * uIntensity;

        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  disposables.push(bhMat);

  const bhBackdrop = new THREE.Mesh(bhBackdropGeo, bhMat);
  bhBackdrop.renderOrder = -1;
  bhGroup.add(bhBackdrop);

  // Smooth subtle-black (#262529) veil swallowing screen cleanly at singularity crossing
  const veilGeo = new THREE.PlaneGeometry(40, 24);
  const veilMat = new THREE.MeshBasicMaterial({
    color: '#262529',
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  disposables.push(veilGeo, veilMat);
  const singularityVeil = new THREE.Mesh(veilGeo, veilMat);
  singularityVeil.position.set(0, 0, 2.2);
  singularityVeil.renderOrder = 25;
  singularityVeil.visible = false;
  scene.add(singularityVeil);

  const update = (
    elapsed: number,
    wormhole: number,
    blackHole: number,
    singularity: number,
    aspect: number,
    afterSingularity = 0,
  ) => {
    // Fully extinguish both wormhole and black hole before the primordial dot appears
    // so zero residual circular ring footprint can ever show behind the snow dot.
    const bhGone = 1 - THREE.MathUtils.smoothstep(singularity, 0.78, 0.96);
    const postClear = 1 - THREE.MathUtils.smoothstep(afterSingularity, 0.0, 0.14);

    const whOut = 1 - THREE.MathUtils.smoothstep(blackHole, 0.12, 0.65);
    const whAlpha = wormhole * whOut * bhGone;
    wormholeMesh.visible = whAlpha > 0.005;
    if (wormholeMesh.visible) {
      whMat.uniforms.uTime.value = elapsed;
      whMat.uniforms.uIntensity.value = whAlpha;
      whMat.uniforms.uProgress.value = wormhole;
      whMat.uniforms.uAspect.value = aspect;
    }

    const bhAlpha = THREE.MathUtils.smoothstep(blackHole, 0.0, 0.55) * bhGone;
    bhGroup.visible = bhAlpha > 0.005;
    if (bhGroup.visible) {
      bhMat.uniforms.uTime.value = elapsed;
      bhMat.uniforms.uIntensity.value = bhAlpha;
      bhMat.uniforms.uSingularity.value = singularity;
    }

    const veilAlpha = THREE.MathUtils.smoothstep(singularity, 0.72, 0.96) * postClear;
    singularityVeil.visible = veilAlpha > 0.004;
    if (singularityVeil.visible) {
      veilMat.opacity = veilAlpha;
    }
  };

  const setVisibleForCompile = (visible: boolean) => {
    wormholeMesh.visible = visible;
    bhGroup.visible = visible;
    singularityVeil.visible = visible;
  };

  return {
    update,
    setVisibleForCompile,
    dispose: () => {
      scene.remove(wormholeMesh);
      scene.remove(bhGroup);
      scene.remove(singularityVeil);
      disposables.forEach((d) => d.dispose());
    },
  };
}
