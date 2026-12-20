import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { createCursorRig } from './cursorGeometry';
import { createRealisticFireRig } from './fireSystem';
import { siteAudio as audio } from './spaceAudio';
import { createCosmicPortalsRig } from './cosmicPortals';
import { createBigBangUniverseRig } from './bigBangUniverse';
import { createGalaxyController, STAR_STEP_VH } from './galaxyController';
import { createProjectViewController } from './projectViewController';

// Reusable scratch math objects (zero GC in render loop)
const _targetPos = new THREE.Vector3();
const _redNozzle = new THREE.Color('#c8433b');
const _snowNozzle = new THREE.Color('#f5f3f0');

/** Quintic C2-continuous easing: zero velocity AND zero acceleration at both ends */
function smootherstep(x: number, edge0: number, edge1: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function detectSoftwareGl(): boolean | null {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return null;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

export interface CursorRocketController {
  launch: () => void;
  dispose: () => void;
  setViewMode: (mode: 'default' | 'projects') => void;
}

export function mountCursorRocketScene(container: HTMLElement): CursorRocketController {
  const isSoftwareGl = detectSoftwareGl();
  if (isSoftwareGl === null) {
    const projects = createProjectViewController();
    document.body.classList.add('static-sky');
    return {
      launch: () => projects.setActive(true),
      setViewMode: mode => projects.setActive(mode === 'projects'),
      dispose: projects.dispose,
    };
  }


  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.set(0, 0, 10);

  // Studio environment reflections so thick dark-chrome edges gleam realistically
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  pmremGenerator.dispose();

  const hemi = new THREE.HemisphereLight('#f5f3f0', '#262529', 1.15);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight('#f5f3f0', 2.55);
  keyLight.position.set(5.5, 8.5, 7.5);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight('#c8433b', 1.35);
  rimLight.position.set(-6.0, 3.2, -4.5);
  scene.add(rimLight);

  const fillLight = new THREE.DirectionalLight('#f5f3f0', 0.85);
  fillLight.position.set(-4.5, -1.5, 5.5);
  scene.add(fillLight);

  if (!isSoftwareGl) {
    RectAreaLightUniformsLib.init();
    const softboxTop = new THREE.RectAreaLight('#f5f3f0', 4.8, 8, 2.2);
    softboxTop.position.set(-2.6, 5.5, 4.5);
    softboxTop.lookAt(0, 0, 0);
    scene.add(softboxTop);

    const softboxRight = new THREE.RectAreaLight('#f5f3f0', 3.4, 1.8, 7.0);
    softboxRight.position.set(5.2, 0.8, 4.2);
    softboxRight.lookAt(0, 0, 0);
    scene.add(softboxRight);
  }

  const cursor = createCursorRig(isSoftwareGl);
  cursor.bodyGroup.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      child.renderOrder = 10;
    }
  });
  scene.add(cursor.group);

  const fire = createRealisticFireRig(scene, isSoftwareGl);
  const portals = createCosmicPortalsRig(scene);
  const bigBangRig = createBigBangUniverseRig(scene);

  // Subtle universe target for the 3D cursor when clicking empty cosmos
  let uniCursorTargetX = 0.0;
  let uniCursorTargetY = 0.15;
  let uniCursorTargetZ = -0.35;
  let uniClickHold = 0;

  const galaxyCtrl = createGalaxyController((clientX, clientY) => {
    pixelToWorld(clientX, clientY, _targetPos);
    uniCursorTargetX = THREE.MathUtils.clamp(_targetPos.x, -hHalf * 0.78, hHalf * 0.78);
    uniCursorTargetY = THREE.MathUtils.clamp(_targetPos.y, -vHalf * 0.65, vHalf * 0.65);
    uniCursorTargetZ = -0.15 + (Math.random() - 0.5) * 0.9;
    uniClickHold = 2.8;
    spawnClickRipple(clientX, clientY);
  });
  const scrollRunway = document.getElementById('scroll-runway');
  const projectViewCtrl = createProjectViewController();
  let viewMode: 'default' | 'projects' = 'default';
  let lastStarCount = -1;
  let lastTravelDirX = 1;
  let lastTravelDirY = 0;
  let lastDockX = 1.82;
  let lastDockY = -0.14;
  let lastWarp = 0;
  let lastTransit = 0;

  // Subtle snow starlight bounce light illuminating the cursor's underside in orbit
  const planetShine = new THREE.DirectionalLight('#f5f3f0', 0);
  planetShine.position.set(0, -7.5, 3.8);
  scene.add(planetShine);


  const launchpadLayer = document.getElementById('launchpad-layer');
  const lpSkyRect = document.getElementById('lp-sky-rect');
  const padGroup = document.getElementById('lp-pad-group');
  const padArt = document.getElementById('pad-art') as SVGGElement | null;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const armUpper = document.getElementById('lp-arm-upper');
  const armLower = document.getElementById('lp-arm-lower');
  const hillsEl = document.getElementById('lp-hills');
  const starsEl = document.getElementById('lp-stars');
  const ignitionGlow = document.getElementById('lp-ignition-glow');
  const throatGlow = document.getElementById('lp-throat-glow');
  const spaceLayer = document.getElementById('space-layer');
  const spaceNebula = document.getElementById('space-nebula');
  const spaceStarsFar = document.getElementById('space-stars-far');
  const skyMoonLayer = document.getElementById('sky-moon-layer');
  const skyMoonGroup = document.getElementById('sky-moon-group');
  const skyMoonHalo = document.getElementById('sky-moon-halo');
  const spacePlanetLayer = document.getElementById('space-planet-layer');
  const spacePlanetWrap = document.getElementById('space-planet-wrap');
  const brandHero = document.getElementById('brand-hero');
  let previousBlur = -1;
  const scrollCue = document.getElementById('scroll-cue');
  const projectsLabel = document.getElementById('projects-label');

  let vHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * camera.position.z;
  let hHalf = vHalf * camera.aspect;

  const pixelToWorld = (px: number, py: number, out: THREE.Vector3) => {
    const ndcX = (px / window.innerWidth) * 2 - 1;
    const ndcY = -(py / window.innerHeight) * 2 + 1;
    out.set(ndcX * hHalf, ndcY * vHalf, 0);
    return out;
  };

  let padRocketX = 0.7;
  let padRocketY = -1.35;
  let padDeckFloorY = -2.2;
  let padRocketScale = 0.82;

  const syncPadAnchor = () => {
    vHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * camera.position.z;
    hHalf = vHalf * camera.aspect;
    // Measure the original pad coordinates even if the launch group has already dropped.
    const matrix = padArt?.getScreenCTM();
    if (!matrix) return;
    const nozzle = document.getElementById('pad-rocket-anchor') as SVGCircleElement | null;
    if (!nozzle) return;
    const anchor = new DOMPoint(nozzle.cx.baseVal.value, nozzle.cy.baseVal.value).matrixTransform(matrix);
    pixelToWorld(anchor.x, anchor.y, _targetPos);
    const unitsPerPixel = 2 * vHalf / window.innerHeight;
    padRocketScale = Math.min(0.54, unitsPerPixel * matrix.a * 85);
    padRocketX = _targetPos.x * .905;
    padRocketY = _targetPos.y * .905 + 0.62 * padRocketScale;
    padDeckFloorY = _targetPos.y - 108 * matrix.a * unitsPerPixel;
  };
  syncPadAnchor();

  // Start with the cursor tilted to expose the chrome rim.
  let roamX = -hHalf * 0.51;
  let roamY = vHalf * 0.24;
  let roamZ = 0.3;
  let roamRotX = 0.62;
  let roamRotY = -0.34;
  let roamRotZ = 0.68;
  let roamTimer = 2.4;

  // Home-screen click-to-point state: cursor moves playfully & randomly while keeping nose aimed at clicked pixel
  let clickAimActive = false;
  let clickWorldX = 0;
  let clickWorldY = 0;
  let clickHoldTimer = 0;
  let clickHopTimer = 0;
  const activeRipples = new Set<HTMLDivElement>();

  let curX = roamX;
  let curY = roamY;
  let curZ = roamZ;
  let curRotX = roamRotX;
  let curRotY = roamRotY;
  let curRotZ = roamRotZ;
  let curScale = 1.08 * 0.6;

  const INTRO_VH = 1580;
  let scrollVh = 0;
  let scrollSpeed = 0;
  let smoothScrollVh = 0;
  let scrollProgress = 0;
  let smoothScroll = 0;
  let prevSmoothScroll = 0;
  let prevTourIndex = 0;

  // Cached DOM state so unchanged/hidden layers never trigger browser repaints or blur rebuilds

  let cachedLpVis = true;
  let cachedMoonVis = true;
  let cachedSpaceVis = false;
  let cachedPlanetVis = false;
  let cachedBrandVis = true;
  let cachedCueVis = true;
  let cachedProjVis = false;

  const updateScroll = () => {
    const vh = Math.max(1, window.innerHeight);
    scrollVh = Math.max(0, (window.scrollY / vh) * 100);
    scrollProgress = THREE.MathUtils.clamp(scrollVh / INTRO_VH, 0, 1);
  };
  updateScroll();
  smoothScrollVh = scrollVh;
  window.addEventListener('scroll', updateScroll, { passive: true });

  // The launch button follows the same runway. Direct input takes over immediately.
  let autoStart: number | null = null;
  let autoFrom = 0;
  const launch = () => {
    autoStart = performance.now();
    autoFrom = scrollVh;
  };
  const cancelLaunch = () => { autoStart = null; };
  const interruptEvents = ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const;
  for (const event of interruptEvents) window.addEventListener(event, cancelLaunch, { passive: true });

  const pickNextRoamTarget = () => {
    roamTimer = 1.9 + Math.random() * 1.5;
    const prevX = roamX;
    const prevY = roamY;
    const marginX = hHalf * (camera.aspect < 1 ? .51 : .68);
    const minY = -vHalf * 0.22; // keep clear above horizontal bottom-left wordmark
    const maxY = vHalf * 0.60;

    roamX = (Math.random() * 2 - 1) * marginX;
    roamY = THREE.MathUtils.lerp(minY, maxY, Math.random());
    // Keep the face on the moon visible while the cursor is exploring on its own.
    if (roamX > hHalf * .22 && roamY > vHalf * .1) roamY = -vHalf * .06;
    roamZ = (Math.random() - 0.5) * 0.9;

    const dx = roamX - prevX;
    const dy = roamY - prevY;
    // Always preserve a rich oblique 3D angle so the thick dark-chrome side wall stays visible!
    roamRotZ = Math.atan2(dy, dx) - Math.PI * 0.5;
    roamRotX = THREE.MathUtils.clamp(0.45 + (Math.random() - 0.5) * 0.45, 0.2, 0.78);
    roamRotY = THREE.MathUtils.clamp(dx * 0.12 + (Math.random() - 0.5) * 0.55, -0.68, 0.68);
  };

  const spawnClickRipple = (px: number, py: number) => {
    audio.play('click');
    const ring = document.createElement('div');
    ring.setAttribute('aria-hidden', 'true');
    ring.style.cssText = `
      position: fixed;
      left: ${px}px;
      top: ${py}px;
      width: 28px;
      height: 28px;
      background: url(${import.meta.env.BASE_URL}favicon.svg) center / contain no-repeat;
      transform: translate(-50%, -50%) scale(0.35);
      opacity: 0.9;
      pointer-events: none;
      z-index: 26;
      will-change: transform, opacity;
      transition: transform 520ms cubic-bezier(0.16, 1, 0.3, 1), opacity 520ms cubic-bezier(0.16, 1, 0.3, 1);
    `;
    document.body.appendChild(ring);
    activeRipples.add(ring);
    requestAnimationFrame(() => {
      ring.style.transform = 'translate(-50%, -50%) scale(1.65)';
      ring.style.opacity = '0';
    });
    window.setTimeout(() => {
      activeRipples.delete(ring);
      ring.remove();
    }, 560);
  };

  const pickRandomSpotAimedAtClick = () => {
    const angle = Math.random() * Math.PI * 2;
    const minDist = Math.min(hHalf, vHalf) * 0.24;
    const maxDist = Math.min(hHalf, vHalf) * 0.52;
    const dist = THREE.MathUtils.lerp(minDist, maxDist, Math.random());

    const marginX = hHalf * (camera.aspect < 1 ? .5 : .72);
    const minY = -vHalf * 0.24;
    const maxY = vHalf * 0.68;

    let nx = clickWorldX + Math.cos(angle) * dist;
    let ny = clickWorldY + Math.sin(angle) * dist;
    // If clamped heavily, flip to the opposite side so the cursor always clearly points AT the clicked pixel
    if (Math.abs(nx) > marginX) {
      nx = clickWorldX - Math.cos(angle) * dist;
    }
    if (ny < minY || ny > maxY) {
      ny = clickWorldY - Math.sin(angle) * dist;
    }

    roamX = THREE.MathUtils.clamp(nx, -marginX, marginX);
    roamY = THREE.MathUtils.clamp(ny, minY, maxY);
    roamZ = (Math.random() - 0.5) * 0.85;
    roamRotX = THREE.MathUtils.clamp(0.42 + (Math.random() - 0.5) * 0.44, 0.2, 0.72);
    roamRotY = THREE.MathUtils.clamp((clickWorldX - roamX) * 0.14 + (Math.random() - 0.5) * 0.48, -0.62, 0.62);
    clickHopTimer = 0.55 + Math.random() * 0.55;
  };

  const onHomePointerDown = (e: PointerEvent) => {
    // Active only on the home screen in Default view; ignore UI buttons/links
    if (viewMode !== 'default' || scrollProgress > 0.015) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest('button, a, input, textarea, select, [role="tablist"]')) return;

    pixelToWorld(e.clientX, e.clientY, _targetPos);
    clickWorldX = _targetPos.x;
    clickWorldY = _targetPos.y;
    clickAimActive = true;
    clickHoldTimer = 2.9 + Math.random() * 1.1;

    spawnClickRipple(e.clientX, e.clientY);
    pickRandomSpotAimedAtClick();
  };
  window.addEventListener('pointerdown', onHomePointerDown, { passive: true });

  const onResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5));
    syncPadAnchor();
    updateScroll();
    curX = THREE.MathUtils.clamp(curX, -hHalf * .5, hHalf * .5);
    // Keep roaming cursor comfortably inside newly resized viewport bounds
    roamX = THREE.MathUtils.clamp(roamX, -hHalf * 0.68, hHalf * 0.68);
    roamY = THREE.MathUtils.clamp(roamY, -vHalf * 0.22, vHalf * 0.64);
  };
  window.addEventListener('resize', onResize);

  const clock = new THREE.Timer();
  clock.connect(document);
  let frameId = 0;
  let disposed = false;
  let paused = false;

  const tick = () => {
    if (disposed) return;

    clock.update();
    const dt = Math.min(clock.getDelta(), 0.05);
    if (viewMode === 'projects') {
      paused = true;
      return;
    }
    const elapsed = clock.getElapsed();
    prevSmoothScroll = smoothScroll;
    if (autoStart !== null) {
      const t = Math.min(1, (performance.now() - autoStart) / 3800);
      const position = THREE.MathUtils.lerp(autoFrom, 396, t * t * (3 - 2 * t));
      window.scrollTo({ top: position * window.innerHeight / 100, behavior: 'instant' });
      updateScroll();
      if (t === 1) cancelLaunch();
    }

    // Exact critically damped spring in viewport units. Preserve velocity on reversals.
    const omega = 13;
    const error = smoothScrollVh - scrollVh;
    const slope = scrollSpeed + omega * error;
    const decay = Math.exp(-omega * dt);
    smoothScrollVh = scrollVh + (error + slope * dt) * decay;
    scrollSpeed = (scrollSpeed - omega * slope * dt) * decay;
    if (reduceMotion.matches || (Math.abs(error) < .005 && Math.abs(scrollSpeed) < .05)) {
      smoothScrollVh = scrollVh;
      scrollSpeed = 0;
    }
    smoothScroll = THREE.MathUtils.clamp(smoothScrollVh / INTRO_VH, 0, 1);
    const scrollVelocity = dt > 0 ? (smoothScroll - prevSmoothScroll) / dt : 0;

    // Galactic star-to-star tour index after the Big Bang opens into deep space
    const tourIndex = Math.max(0, smoothScrollVh - INTRO_VH) / STAR_STEP_VH;
    const tourVelocity = dt > 0 ? (tourIndex - prevTourIndex) / dt : 0;
    prevTourIndex = tourIndex;

    // Seamless quintic C2 cosmic journey:
    // 0.000 -> 0.012: Night home screen — 0.6x 3D cursor roaming
    // 0.012 -> 0.105: Wordmark fades as the cursor docks.
    // 0.110 -> 0.160: Umbilical arms retract calmly
    // 0.145 -> 0.192: T-0 ignition — smooth 2D plume blooms
    // 0.180 -> 0.310: Heavy-inertia rocket liftoff — launchpad & hills plunge downward
    // 0.240 -> 0.370: Stratospheric breakout — curved glowing planet emerges
    // 0.300 -> 0.415: Outer space orbit — single moon enlarges, planet recedes
    // 0.400 -> 0.545: Wormhole tunnel — cursor dives nose-first into swirling warp portal
    // 0.510 -> 0.635: Black hole reveal — Gargantua accretion disk unfolds ("projects")
    // 0.610 -> 0.715: Singularity plunge — cursor pulls into event horizon blackness
    // 0.710 -> 0.795: Tiny white (snow) dot appears in deep subtle-black background
    // 0.785 -> 0.880: The Big Bang expands smoothly across space
    // 0.850 -> 1.000: Multi-galaxy universe with live GitHub repository stars unfolds on scroll
    const toPad = smootherstep(smoothScroll, 0.012, 0.105);
    const armRetract = smootherstep(smoothScroll, 0.110, 0.160);
    const ignition = smootherstep(smoothScroll, 0.145, 0.188);
    const thrustPower = smootherstep(smoothScroll, 0.145, 0.195);
    const liftoff = smootherstep(smoothScroll, 0.180, 0.310);
    const atmoExit = smootherstep(smoothScroll, 0.240, 0.370);
    const spaceMix = smootherstep(smoothScroll, 0.300, 0.415);
    const wormhole = smootherstep(smoothScroll, 0.400, 0.545);
    const blackHole = smootherstep(smoothScroll, 0.510, 0.635);
    const singularity = smootherstep(smoothScroll, 0.610, 0.715);
    const primordialDot = smootherstep(smoothScroll, 0.710, 0.795);
    const bigBang = smootherstep(smoothScroll, 0.785, 0.880);
    const universeMix = smootherstep(smoothScroll, 0.850, 0.995);

    audio.update({
      progress: smoothScroll, tourIndex,
      dt,
      scrollVelocity,
      toPad,
      armRetract,
      ignition,
      thrustPower,
      liftoff,
      spaceFactor: spaceMix,
    });

    // Blur only the artwork, never the wordmark, controls or WebGL canvas.
    const sceneChanged = previousBlur < 0 || smoothScroll !== prevSmoothScroll;
    const focus = THREE.MathUtils.smoothstep(smoothScrollVh, 0, 115);
    const blur = Math.round((1 - focus) * 1600) / 100;
    if (blur !== previousBlur) {
      previousBlur = blur;
      const filter = blur ? `blur(${blur}px)` : 'none';
      if (launchpadLayer) launchpadLayer.style.filter = filter;
      if (skyMoonLayer) skyMoonLayer.style.filter = filter;
    }

    // Smoothly fade horizontal wordmark upward on scroll (skip writes once invisible)
    const homeFade = Math.max(0, 1 - smootherstep(smoothScroll, 0.008, 0.10));
    if (brandHero && (homeFade > 0.002 || cachedBrandVis)) {
      cachedBrandVis = homeFade > 0.002;
      brandHero.style.opacity = cachedBrandVis ? homeFade.toFixed(3) : '0';

      if (cachedBrandVis) {
        brandHero.style.transform = `translate3d(0, ${(-smoothScroll * 320).toFixed(1)}px, 0)`;
      }
    }
    const cueOp = Math.max(0, 1 - smoothScroll / 0.025);
    if (scrollCue && (cueOp > 0.002 || cachedCueVis)) {
      cachedCueVis = cueOp > 0.002;
      scrollCue.inert = !cachedCueVis;
      scrollCue.style.opacity = cachedCueVis ? cueOp.toFixed(3) : '0';
    }

    // Minimal "projects" heading emerging cleanly beneath the black hole accretion disk
    if (projectsLabel) {
      const pIn = smootherstep(blackHole, 0.22, 0.72);
      const pOut = 1 - smootherstep(singularity, 0.12, 0.62);
      const pOp = pIn * pOut;
      if (pOp > 0.002 || cachedProjVis) {
        cachedProjVis = pOp > 0.002;
        projectsLabel.style.opacity = cachedProjVis ? pOp.toFixed(3) : '0';
        if (cachedProjVis) {
          projectsLabel.style.transform = `translate3d(0, ${((1 - pIn) * 18 - (1 - pOut) * 12).toFixed(1)}px, 0) scale(${(0.96 + pIn * 0.04 + (1 - pOut) * 0.06).toFixed(3)})`;
        }
      }
    }

    const lpFadeOut = 1 - smootherstep(atmoExit, 0.14, 0.74);
    const lpOpacity = THREE.MathUtils.lerp(0.94, 1.0, toPad) * lpFadeOut;
    const lpVisible = lpOpacity > 0.002;
    if (launchpadLayer && (lpVisible || cachedLpVis)) {
      cachedLpVis = lpVisible;
      launchpadLayer.style.opacity = lpVisible ? lpOpacity.toFixed(3) : '0';
    }

    if (lpVisible && sceneChanged) {
      if (lpSkyRect) {
        const skyFade = 1 - smootherstep(atmoExit, 0.0, 0.56);
        lpSkyRect.style.opacity = skyFade.toFixed(3);
      }
      const padDrop = Math.pow(liftoff, 1.48);
      const totalExitDrop = padDrop * 825 + atmoExit * 480;
      if (padGroup) {
        padGroup.setAttribute('transform', `translate(0, ${totalExitDrop.toFixed(1)})`);
      }
      if (hillsEl) {
        hillsEl.setAttribute(
          'transform',
          `translate(0, ${(Math.pow(liftoff, 1.2) * 280 + atmoExit * 420).toFixed(1)})`,
        );
      }
      if (starsEl) {
        starsEl.style.transform = `translateY(${(liftoff * 165).toFixed(1)}px)`;
      }
      if (armUpper) {
        armUpper.setAttribute('transform', `translate(${(-armRetract * 118).toFixed(1)}, 0)`);
      }
      if (armLower) {
        armLower.setAttribute('transform', `translate(${(-armRetract * 92).toFixed(1)}, 0)`);
      }
    }

    // The moon stays in frame through liftoff.
    // enlarges gracefully in outer space, then sweeps away as we plunge into the wormhole!
    const portalClear = 1 - smootherstep(wormhole, 0.08, 0.56);
    const moonVisible = portalClear > 0.002;
    if (skyMoonLayer && (moonVisible || cachedMoonVis)) {
      cachedMoonVis = moonVisible;
      skyMoonLayer.style.opacity = moonVisible ? portalClear.toFixed(3) : '0';
    }
    if (moonVisible && sceneChanged) {
      if (skyMoonGroup) {
        const moonX = spaceMix * 28 + wormhole * 180;
        const moonY = liftoff * 24 - atmoExit * 14 - spaceMix * 26 - wormhole * 95;
        const moonScale = 1 + atmoExit * 0.16 + spaceMix * 0.24 - wormhole * 0.22;
        skyMoonGroup.setAttribute(
          'transform',
          `translate(${moonX.toFixed(1)}, ${moonY.toFixed(1)}) scale(${moonScale.toFixed(3)})`,
        );
      }
      if (skyMoonHalo) {
        skyMoonHalo.style.opacity = (smootherstep(atmoExit, 0.1, 0.85) * 0.9 * portalClear).toFixed(3);
      }
    }

    // Deep-space void, nebula & curved glowing planet horizon (early-skip while hidden on home screen!)
    const spaceFadeIn = smootherstep(atmoExit, 0.0, 0.62);
    const spaceVisible = spaceFadeIn > 0.002;
    if (spaceLayer && (spaceVisible || cachedSpaceVis)) {
      cachedSpaceVis = spaceVisible;
      spaceLayer.style.opacity = spaceVisible ? spaceFadeIn.toFixed(3) : '0';
    }
    if (spaceVisible) {
      if (spaceNebula) {
        const nebOp = smootherstep(spaceMix, 0.08, 0.88) * 0.92 * portalClear;
        spaceNebula.style.opacity = nebOp.toFixed(3);
        if (nebOp > 0.002) {
          spaceNebula.style.transform = `translate3d(0, ${(spaceMix * 28).toFixed(1)}px, 0) scale(${(1.0 + spaceMix * 0.06).toFixed(3)})`;
        }
      }
      if (spaceStarsFar) {
        const starDrift = atmoExit * 42 + spaceMix * 36;
        spaceStarsFar.style.transform = `translate3d(0, ${starDrift.toFixed(1)}px, 0) scale(${(1.0 + spaceMix * 0.08 + wormhole * 0.35).toFixed(3)})`;
        spaceStarsFar.style.opacity = (1 - smootherstep(wormhole, 0.15, 0.65) * 0.68).toFixed(3);
      }
    }

    // Curved planet rises beneath the falling hills, recedes in orbit, and clears smoothly into the wormhole
    const planetAppear = smootherstep(atmoExit, 0.04, 0.56) * portalClear;
    const planetVisible = planetAppear > 0.002;
    if (spacePlanetLayer && spacePlanetWrap && (planetVisible || cachedPlanetVis)) {
      cachedPlanetVis = planetVisible;
      spacePlanetLayer.style.opacity = planetVisible ? planetAppear.toFixed(3) : '0';
      if (planetVisible) {
        const horizonY = THREE.MathUtils.lerp(76, 56, Math.pow(atmoExit, 0.85)) + spaceMix * 13 + wormhole * 38;
        const planetScale = THREE.MathUtils.lerp(1.42, 0.68, atmoExit * 0.54 + spaceMix * 0.46) * (1 - wormhole * 0.18);
        const gentleRoll = atmoExit * 1.5 + spaceMix * 2.5;
        spacePlanetWrap.style.transform = `translate3d(-50%, ${horizonY.toFixed(2)}vh, 0) scale(${planetScale.toFixed(3)}) rotate(${gentleRoll.toFixed(2)}deg)`;
      }
    }

    if (ignitionGlow) {
      const flicker = 0.93 + Math.sin(elapsed * 24) * 0.07;
      ignitionGlow.style.opacity = String(
        thrustPower * flicker * (1 - THREE.MathUtils.smoothstep(liftoff, 0.36, 0.76)),
      );
    }
    if (throatGlow) {
      throatGlow.style.opacity = String(thrustPower * (1 - THREE.MathUtils.smoothstep(liftoff, 0.2, 0.52)));
    }

    // Advance smooth random cursor roaming or playful click-to-point motion while on the home screen
    if (smoothScroll < .012) {
      if (clickAimActive) {
        clickHoldTimer -= dt;
        clickHopTimer -= dt;
        // Continuously aim the cursor's nose straight toward the clicked pixel while moving randomly around it
        const aimDx = clickWorldX - curX;
        const aimDy = clickWorldY - curY;
        if (aimDx * aimDx + aimDy * aimDy > 0.0004) {
          roamRotZ = Math.atan2(aimDy, aimDx) - Math.PI * 0.5;
        }
        if (clickHopTimer <= 0 && clickHoldTimer > 0.3) {
          pickRandomSpotAimedAtClick();
        }
        if (clickHoldTimer <= 0) {
          clickAimActive = false;
          roamTimer = 0.25;
        }
      } else {
        if (!reduceMotion.matches) roamTimer -= dt;
        if (roamTimer <= 0) {
          pickNextRoamTarget();
        }
      }
    } else if (clickAimActive) {
      clickAimActive = false;
    }

    // Smooth climb keeping cursor centered in frame as the planet falls away, then floating gracefully in outer space,
    // diving nose-first into the wormhole tunnel, emerging before the black hole, and pulling straight into its singularity!
    const idleBob = reduceMotion.matches ? 0 : Math.sin(elapsed * 1.85) * 0.075 * (1 - toPad);
    const orbitBob = Math.sin(elapsed * 1.15) * 0.11 * spaceMix * (1 - wormhole);
    const orbitDriftX = Math.sin(elapsed * 0.62) * 0.16 * spaceMix * (1 - wormhole);

    const ascentLift = THREE.MathUtils.lerp(0, vHalf * 0.42, Math.pow(liftoff, 1.15));
    const spaceX = THREE.MathUtils.lerp(padRocketX, 0, Math.pow(atmoExit, 0.9)) + Math.sin(liftoff * Math.PI * 0.85) * 0.12 * (1 - spaceMix) + orbitDriftX;
    const spaceY = padRocketY + ascentLift - spaceMix * (vHalf * 0.12) + orbitBob;

    // Gentle wormhole centering & banking into the black hole throat
    const whWobbleX = Math.sin(elapsed * 2.4) * 0.08 * wormhole * (1 - blackHole);
    const whWobbleY = Math.cos(elapsed * 1.9) * 0.05 * wormhole * (1 - blackHole);
    // Smooth 3D cursor companion gliding from planet to planet across light-years on scroll
    const uniCursorMix = smootherstep(universeMix, 0.22, 0.85);
    if (uniClickHold > 0) {
      uniClickHold -= dt;
    }

    const portalTargetX = THREE.MathUtils.lerp(spaceX, whWobbleX, wormhole) * (1 - singularity);
    const portalTargetY = THREE.MathUtils.lerp(spaceY, 0.05 + whWobbleY, wormhole) * (1 - singularity) + 0.05 * singularity;

    const baseTargetX = THREE.MathUtils.lerp(roamX, portalTargetX, toPad);
    const baseTargetY = THREE.MathUtils.lerp(roamY + idleBob, portalTargetY, toPad);
    // Push smoothly deeper into the screen as cursor plunges into the black hole event horizon
    const baseTargetZ = THREE.MathUtils.lerp(roamZ, 0.95 - spaceMix * 0.25 - wormhole * 0.55 - singularity * 2.1, toPad);

    // During galactic transitions pull forward along flight heading; on arrival hover gracefully beside star
    const cruiseBlend = THREE.MathUtils.clamp(Math.max(lastWarp, lastTransit * 0.78), 0, 1);
    const starCompanionX =
      uniClickHold > 0
        ? uniCursorTargetX
        : THREE.MathUtils.lerp(lastDockX, lastTravelDirX * 0.62, cruiseBlend) +
          Math.sin(elapsed * 0.78) * 0.14;
    const starCompanionY =
      uniClickHold > 0
        ? uniCursorTargetY
        : THREE.MathUtils.lerp(lastDockY, -lastTravelDirY * 0.46, cruiseBlend) +
          Math.cos(elapsed * 0.95) * 0.12;
    const starCompanionZ =
      uniClickHold > 0 ? uniCursorTargetZ : THREE.MathUtils.lerp(-0.15, -1.25, cruiseBlend);

    const targetX = THREE.MathUtils.lerp(baseTargetX, starCompanionX, uniCursorMix);
    const targetY = THREE.MathUtils.lerp(baseTargetY, starCompanionY, uniCursorMix);
    const targetZ = THREE.MathUtils.lerp(baseTargetZ, starCompanionZ, uniCursorMix);

    const homeScale = Math.min(.648, hHalf * .24);
    const padToOrbitScale = padRocketScale * (1 - liftoff * 0.08 - spaceMix * 0.22);
    const wormholeScale = padToOrbitScale * (1 - wormhole * 0.18 + blackHole * 0.06);
    const singularityShrink = 1 - Math.pow(singularity, 1.45) * 0.985;
    const preUniScale = THREE.MathUtils.lerp(homeScale, Math.max(0.008, wormholeScale * singularityShrink), toPad);
    const uniScale = (window.innerWidth < 640 ? 0.25 : 0.33) * (1 - cruiseBlend * 0.24);
    const targetScale = THREE.MathUtils.lerp(preUniScale, uniScale, uniCursorMix);

    // Smooth, unified velocity damping (livelier response when pointing at a clicked pixel!)
    const basePosLambda = clickAimActive && toPad < 0.08 ? 4.8 : 2.4;
    const baseRotLambda = clickAimActive && toPad < 0.08 ? 8.2 : 2.2;
    const posLambda = THREE.MathUtils.lerp(THREE.MathUtils.lerp(basePosLambda, 15, toPad), uniClickHold > 0 ? 3.8 : 2.9, uniCursorMix);
    const rotLambda = THREE.MathUtils.lerp(THREE.MathUtils.lerp(baseRotLambda, 15, toPad), 3.8, uniCursorMix);

    curX = THREE.MathUtils.damp(curX, targetX, posLambda, dt);
    curY = THREE.MathUtils.damp(curY, targetY, posLambda, dt);
    curZ = THREE.MathUtils.damp(curZ, targetZ, posLambda, dt);

    // Upright during liftoff -> sleek diagonal orbital cruise -> nose-forward warp dive -> interstellar planet flight!
    const orbitTiltZ = -0.34 + Math.sin(elapsed * 0.55) * 0.06;
    const launchRotZ = THREE.MathUtils.lerp(Math.sin(liftoff * Math.PI) * -0.05, orbitTiltZ, spaceMix);
    const portalRotZ = THREE.MathUtils.lerp(launchRotZ, Math.sin(elapsed * 1.4) * 0.09, wormhole * (1 - blackHole)) + singularity * 0.55;

    const flightRotZ = Math.atan2(-lastTravelDirY, lastTravelDirX) - Math.PI * 0.5;
    const hoverRotZ = Math.atan2(-lastDockY, -lastDockX) - Math.PI * 0.5;
    const clickRotZ = Math.atan2(uniCursorTargetY - curY, uniCursorTargetX - curX) - Math.PI * 0.5;
    const uniRotZ =
      uniClickHold > 0
        ? clickRotZ
        : THREE.MathUtils.lerp(hoverRotZ * 0.25 + orbitTiltZ * 0.75, flightRotZ, cruiseBlend);

    const desiredRotZ = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(Math.atan2(Math.sin(roamRotZ), Math.cos(roamRotZ)), portalRotZ, toPad),
      uniRotZ,
      uniCursorMix,
    );
    let dz = desiredRotZ - curRotZ;
    while (dz > Math.PI) dz -= Math.PI * 2;
    while (dz < -Math.PI) dz += Math.PI * 2;
    curRotZ += dz * (1 - Math.exp(-rotLambda * dt));

    const orbitRotY = -0.44 + Math.cos(elapsed * 0.48) * 0.14;
    const launchRotY = THREE.MathUtils.lerp(
      -0.28 + Math.sin(elapsed * 0.7) * 0.05 * (1 - liftoff) + Math.sin(liftoff * Math.PI) * 0.18,
      orbitRotY,
      spaceMix,
    );
    const preUniRotY = THREE.MathUtils.lerp(
      roamRotY + Math.cos(elapsed * 0.72) * 0.08,
      THREE.MathUtils.lerp(launchRotY, Math.sin(elapsed * 0.9) * 0.16, wormhole) + singularity * 0.4,
      toPad,
    );
    const desiredRotY = THREE.MathUtils.lerp(
      preUniRotY,
      THREE.MathUtils.clamp(lastTravelDirX * 0.38 * cruiseBlend, -0.58, 0.58) + Math.sin(elapsed * 0.6) * 0.15,
      uniCursorMix,
    );
    const orbitRotX = 0.46 + Math.sin(elapsed * 0.62) * 0.07;
    const preUniRotX = THREE.MathUtils.lerp(
      roamRotX + Math.sin(elapsed * 0.95) * 0.05,
      THREE.MathUtils.lerp(
        THREE.MathUtils.lerp(0.13 - liftoff * 0.08, orbitRotX, spaceMix),
        -0.78 - singularity * 0.35,
        wormhole,
      ),
      toPad,
    );
    const desiredRotX = THREE.MathUtils.lerp(
      preUniRotX,
      THREE.MathUtils.lerp(0.38, -0.46, cruiseBlend) + Math.cos(elapsed * 0.55) * 0.08,
      uniCursorMix,
    );
    curRotY = THREE.MathUtils.damp(curRotY, desiredRotY, rotLambda, dt);
    curRotX = THREE.MathUtils.damp(curRotX, desiredRotX, rotLambda, dt);
    curScale = THREE.MathUtils.damp(curScale, targetScale, 6 + 9 * toPad, dt);

    // Subtle heavy engine hold-down rumble fading seamlessly as rocket clears the tower into silent space
    const rumble = thrustPower * (1 - THREE.MathUtils.smoothstep(liftoff, 0.12, 0.55)) * 0.008;
    const rx = Math.sin(elapsed * 39) * rumble;
    const ry = Math.cos(elapsed * 33) * rumble;

    // Subtle gravitational spaghettification stretch as the cursor plunges straight into the black hole singularity
    const stretch = Math.sin(Math.min(1, singularity * 1.15) * Math.PI) * 0.62 * singularity;
    cursor.group.position.set(curX + rx, curY + ry, curZ);
    cursor.group.rotation.set(curRotX, curRotY, curRotZ);
    cursor.group.scale.set(
      curScale * (1 - stretch * 0.32),
      curScale * (1 + stretch * 0.72),
      curScale * (1 - stretch * 0.28),
    );
    cursor.group.updateMatrixWorld();

    // Keep the cursor's signature crimson edge glint visible except inside the deep primordial void
    const cursorInVoid = singularity > 0.94 && uniCursorMix < 0.08;
    cursor.group.visible = !cursorInVoid;
    cursor.tipGlow.visible = !cursorInVoid;

    // Strictly 3-color bounce: subtle-red combustion -> crisp snow orbital sheen -> subtle-red black hole rim
    const lightFlicker = 0.9 + Math.sin(elapsed * 38) * 0.07 + Math.cos(elapsed * 62) * 0.05;
    cursor.nozzleLight.color.copy(_redNozzle).lerp(_snowNozzle, spaceMix * 0.65).lerp(_redNozzle, blackHole * 0.85);
    cursor.nozzleLight.intensity =
      thrustPower *
      (9.5 - spaceMix * 4.5 + blackHole * 2.5) *
      (1 - singularity * 0.85) *
      (1 - primordialDot) *
      lightFlicker;

    // Advance swirling wormhole funnel, Gargantua black hole & singularity blackout -> dissolves cleanly into Big Bang dot
    portals.update(elapsed, wormhole, blackHole, singularity, camera.aspect, primordialDot);

    // Advance live GitHub repository star tour & pass galactic pan/zoom/warp/transit/galaxies straight to the shader
    const uniState = galaxyCtrl.update(dt, elapsed, universeMix, tourIndex, tourVelocity);
    lastTravelDirX = uniState.travelDirX;
    lastTravelDirY = uniState.travelDirY;
    lastDockX = uniState.cursorDockOffsetX;
    lastDockY = uniState.cursorDockOffsetY;
    lastWarp = uniState.warp;
    lastTransit = uniState.transit;

    planetShine.intensity =
      THREE.MathUtils.smoothstep(atmoExit, 0.18, 0.95) * 2.25 * portalClear +
      uniCursorMix * (0.4 + uniState.focusStarGlow * 0.85);

    // Subtle crimson/snow starlight rim boost during galactic star-to-star jumps & stellar proximity
    cursor.tipGlowMat.emissiveIntensity =
      (0.9 + thrustPower * (1.4 - spaceMix * 0.55) + uniCursorMix * (0.45 + lastTransit * 1.15)) *
      (1 - singularity * 0.65 * (1 - uniCursorMix));

    if (scrollRunway && uniState.count !== lastStarCount) {
      lastStarCount = uniState.count;
      const totalVh = INTRO_VH + 100 + Math.max(0, uniState.count - 1) * STAR_STEP_VH + 100;
      scrollRunway.style.height = `${totalVh}vh`;
    }

    bigBangRig.setGalaxies(uniState.galaxies);
    bigBangRig.setStars(uniState.visibleStars);
    bigBangRig.update(
      elapsed,
      singularity,
      primordialDot,
      bigBang,
      universeMix,
      uniState.panX,
      uniState.panY,
      uniState.zoom,
      camera.aspect,
      uniState.warp,
      uniState.travelDirX,
      uniState.travelDirY,
      uniState.transit,
      uniState.focusStarX,
      uniState.focusStarY,
      uniState.focusStarGlow,
    );

    // Advance smooth 2D plume, fading cleanly out before entering the black hole horizon
    const fireThrust =
      thrustPower *
      (1 - smootherstep(blackHole, 0.12, 0.72)) *
      (1 - THREE.MathUtils.smoothstep(singularity, 0.0, 0.45));
    fire.update(
      dt,
      elapsed,
      fireThrust,
      ignition,
      liftoff,
      toPad,
      cursor.group,
      padRocketX,
      padDeckFloorY,
      padRocketScale,
      spaceMix,
    );

    renderer.render(scene, camera);

    frameId = requestAnimationFrame(tick);
  };

  if (!isSoftwareGl) {
    // Pre-compile wormhole, black hole, singularity, Big Bang & galaxy shaders upfront so zero hitch occurs on scroll
    portals.setVisibleForCompile(true);
    bigBangRig.setVisibleForCompile(true);
    renderer.compile(scene, camera);
    portals.setVisibleForCompile(false);
    bigBangRig.setVisibleForCompile(false);
  }
  tick();

  const setViewMode = (mode: 'default' | 'projects') => {
    if (viewMode === mode) return;
    viewMode = mode;
    const isProjects = mode === 'projects';
    if (isProjects) audio.quietScene();

    // Hide the 3D cursor stage & all cosmic layers cleanly while in 2D Project view
    container.classList.toggle('hidden', isProjects);
    launchpadLayer?.classList.toggle('hidden', isProjects);
    skyMoonLayer?.classList.toggle('hidden', isProjects);
    spaceLayer?.classList.toggle('hidden', isProjects);
    spacePlanetLayer?.classList.toggle('hidden', isProjects);
    brandHero?.classList.toggle('hidden', isProjects);
    scrollCue?.classList.toggle('hidden', isProjects);
    projectsLabel?.classList.toggle('hidden', isProjects);
    document.getElementById('galaxy-layer')?.classList.toggle('hidden', isProjects);

    if (isProjects) {
      clickAimActive = false;
      activeRipples.forEach((r) => r.remove());
      activeRipples.clear();
    } else {
      syncPadAnchor();
      updateScroll();
      if (paused) {
        paused = false;
        tick();
      }
    }

    projectViewCtrl.setActive(isProjects);
  };

  const dispose = () => {
    disposed = true;
    cancelAnimationFrame(frameId);
    for (const event of interruptEvents) window.removeEventListener(event, cancelLaunch);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('scroll', updateScroll);
    window.removeEventListener('pointerdown', onHomePointerDown);
    activeRipples.forEach((r) => r.remove());
    activeRipples.clear();
    clock.dispose();
    audio.dispose();
    cursor.dispose();
    fire.dispose();
    portals.dispose();
    bigBangRig.dispose();
    galaxyCtrl.dispose();
    projectViewCtrl.dispose();
    envTex.dispose();
    renderer.dispose();
    if (renderer.domElement.parentNode === container) {
      container.removeChild(renderer.domElement);
    }
  };

  return {
    dispose,
    launch,
    setViewMode,
  };
}

