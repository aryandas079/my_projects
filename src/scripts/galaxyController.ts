import { renderProjectDetails } from './projectDetails';
import type { GalaxyAnchor, VisibleStarAnchor } from './bigBangUniverse';
import {
  subscribeGitHubProjects,
  type GitHubProject,
  type GitHubProjectsSnapshot,
} from './githubProjects';

interface StarNode {
  project: GitHubProject;
  index: number;
  // Vast galactic coordinates (light-years apart in world units)
  x: number;
  y: number;
  sizePx: number;
  variant: number;
  seed: number;
  spin: number;
  tilt: number;
  birthTime: number;
  button: HTMLButtonElement;
}

export interface GalaxyController {
  update: (
    dt: number,
    elapsed: number,
    universeMix: number,
    tourIndex: number,
    tourVelocity: number,
  ) => {
    panX: number;
    panY: number;
    zoom: number;
    warp: number;
    transit: number;
    focusStarX: number;
    focusStarY: number;
    focusStarGlow: number;
    galaxies: GalaxyAnchor[];
    visibleStars: VisibleStarAnchor[];
    active: boolean;
    count: number;
    travelDirX: number;
    travelDirY: number;
    cursorDockOffsetX: number;
    cursorDockOffsetY: number;
  };
  dispose: () => void;
}

export const STAR_STEP_VH = 220;
export const PLANET_STEP_VH = STAR_STEP_VH;

// Fallback ambient spiral galaxies visible as Big Bang opens before stars populate
const BASE_GALAXIES: GalaxyAnchor[] = [
  { id: 0, name: 'G1', x: -340, y: -180, radius: 335, tilt: -0.24, squash: 0.54, spin: 1 },
  { id: 1, name: 'G2', x: 520, y: 170, radius: 315, tilt: 0.42, squash: 0.48, spin: -1 },
  { id: 2, name: 'G3', x: -190, y: 340, radius: 295, tilt: -0.52, squash: 0.50, spin: 1 },
  { id: 3, name: 'G4', x: 880, y: -210, radius: 280, tilt: 0.22, squash: 0.56, spin: -1 },
];

function hashInt(n: number): number {
  let x = (n ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Quintic C2-continuous easing: zero velocity AND zero acceleration at both ends */
function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}



/** Catmull-Rom spline interpolation for sweeping curved flight paths between stars */
function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

export function createGalaxyController(
  onBackgroundClick?: (clientX: number, clientY: number) => void,
): GalaxyController {
  const layer = document.getElementById('galaxy-layer');
  const dragSurface = document.getElementById('galaxy-drag-surface');
  const linksSvg = document.getElementById('galaxy-links-svg');
  const starsContainer = document.getElementById('galaxy-stars');

  const modal = document.getElementById('repo-modal');
  const modalPanel = document.getElementById('repo-modal-panel');
  const modalClose = document.getElementById('repo-modal-close');

  // Keep legacy constellation links hidden (pure deep-space star flight)
  if (linksSvg) {
    linksSvg.innerHTML = '';
    linksSvg.style.display = 'none';
  }

  let stars: StarNode[] = [];
  let worldGalaxies: GalaxyAnchor[] = [...BASE_GALAXIES];
  let nearestGalaxies: GalaxyAnchor[] = [...BASE_GALAXIES];
  const visibleStarsBuffer: VisibleStarAnchor[] = [];
  let lastGalSelectCamX = Number.NaN;
  let lastGalSelectCamY = Number.NaN;
  let lastElapsed = 0;
  let camMidX = 0;
  let camMidY = 0;
  let camX = 0;
  let camY = 0;
  let lastCamX = 0;
  let lastCamY = 0;
  let smoothWarp = 0;
  let smoothTransit = 0;
  let smoothDirX = 1;
  let smoothDirY = 0;
  let layerVisible = false;
  let selectedProjectId: number | null = null;
  let lastFocusedTrigger: HTMLElement | null = null;

  const selectNearestGalaxies = (cx: number, cy: number) => {
    // Only re-rank when camera moves cleanly by >65 units or after star list changes
    if (
      Number.isFinite(lastGalSelectCamX) &&
      Math.hypot(cx - lastGalSelectCamX, cy - lastGalSelectCamY) < 65
    ) {
      return;
    }
    lastGalSelectCamX = cx;
    lastGalSelectCamY = cy;
    // Shader operates in parallaxed space (uPan * 0.34)
    const refX = cx * 0.34;
    const refY = cy * 0.34;
    nearestGalaxies = [...worldGalaxies]
      .sort(
        (a, b) =>
          (a.x - refX) * (a.x - refX) +
          (a.y - refY) * (a.y - refY) -
          ((b.x - refX) * (b.x - refX) + (b.y - refY) * (b.y - refY)),
      )
      .slice(0, 10);
  };

  const openModal = (node: StarNode, trigger: HTMLElement) => {
    if (!modal || !modalPanel) return;
    const opening = modal.classList.contains('hidden');
    selectedProjectId = node.project.id;
    lastFocusedTrigger = trigger;
    renderProjectDetails(modalPanel, node.project, true);
    modal.classList.remove('hidden');
    if (opening) modalClose?.focus();
  };

  const closeModal = () => {
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    selectedProjectId = null;
    if (lastFocusedTrigger && document.contains(lastFocusedTrigger)) {
      lastFocusedTrigger.focus();
    }
    lastFocusedTrigger = null;
  };

  const rebuildStars = (snapshot: GitHubProjectsSnapshot) => {
    if (!starsContainer) return;
    const prevSelected = selectedProjectId;
    const addedSet = new Set(snapshot.addedIds);

    const sameOrder =
      stars.length === snapshot.projects.length &&
      stars.every((n, i) => n.project.id === snapshot.projects[i]?.id);
    if (sameOrder && stars.length > 0) {
      snapshot.projects.forEach((p, i) => {
        stars[i].project = p;
      });
      if (prevSelected !== null && modal && !modal.classList.contains('hidden')) {
        const updatedNode = stars.find((n) => n.project.id === prevSelected);
        if (updatedNode) {
          openModal(updatedNode, updatedNode.button);
        }
      }
      return;
    }

    starsContainer.innerHTML = '';
    stars = [];
    const generatedGalaxies: GalaxyAnchor[] = [];

    // Place stars light-years apart along an organic sweeping celestial trajectory
    let cursorX = 0;
    let cursorY = 0;

    snapshot.projects.forEach((project, idx) => {
      if (idx > 0) {
        const prevX = cursorX;
        const prevY = cursorY;
        const angle = (hashInt(project.id + idx * 17) - 0.5) * 1.24;
        const stepDist = 1780 + hashInt(project.id + 53) * 480;
        cursorX += Math.cos(angle) * stepDist;
        cursorY += Math.sin(angle) * stepDist * 0.78;

        // Place a tilted transitional spiral galaxy framing the galactic corridor between star idx-1 and star idx
        const midX = ((prevX + cursorX) * 0.5) * 0.34;
        const midY = ((prevY + cursorY) * 0.5) * 0.34;
        const sideSign = idx % 2 === 0 ? 1 : -1;
        const nx = -Math.sin(angle);
        const ny = Math.cos(angle);
        const perpDrift = sideSign * (135 + hashInt(project.id + 89) * 120);
        generatedGalaxies.push({
          id: 100 + idx,
          name: `Bridge_${idx}`,
          x: midX + nx * perpDrift,
          y: midY + ny * perpDrift,
          radius: 310 + hashInt(project.id + 101) * 95,
          tilt: (hashInt(project.id + 131) - 0.5) * 1.25,
          squash: 0.44 + hashInt(project.id + 151) * 0.16,
          spin: sideSign,
        });
      }

      // Companion host spiral galaxy subtly orbiting near each repository star's neighborhood
      const hostAngle = hashInt(project.id + 31) * Math.PI * 2;
      const hostDist = 230 + hashInt(project.id + 41) * 145;
      generatedGalaxies.push({
        id: idx,
        name: `Sector_${project.name}`,
        x: cursorX * 0.34 + Math.cos(hostAngle) * hostDist,
        y: cursorY * 0.34 + Math.sin(hostAngle) * hostDist,
        radius: 270 + hashInt(project.id + 71) * 110,
        tilt: (hashInt(project.id + 73) - 0.5) * 1.3,
        squash: 0.45 + hashInt(project.id + 79) * 0.16,
        spin: idx % 2 === 0 ? 1 : -1,
      });

      const variant = Math.floor(hashInt(project.id * 7 + idx * 3) * 4) % 4;
      const starBoost = Math.min(1, Math.log10(project.stars + 1) / 2.2);
      const sizePx = Math.round(
        (project.order !== null && project.order <= 3 ? 230 : 206) + starBoost * 42,
      );
      const seed = Number((hashInt(project.id + 109) * 10).toFixed(3));
      const spin = (idx % 2 === 0 ? 1 : -1) * (0.85 + hashInt(project.id + 173) * 0.45);
      const tilt = (hashInt(project.id + 199) - 0.5) * 0.52;

      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'listitem');
      button.setAttribute(
        'aria-label',
        `${project.name}${project.language ? `, ${project.language}` : ''}, ${project.stars} stars`,
      );
      button.className =
        'group absolute left-0 top-0 pointer-events-auto cursor-pointer flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[#c8433b] rounded-full will-change-transform';
      button.style.width = `${sizePx}px`;
      button.style.height = `${sizePx}px`;
      button.style.opacity = '0';
      button.style.visibility = 'hidden';

      // Keep project names visible on touch screens.
      const nameEl = document.createElement('span');
      nameEl.setAttribute('aria-hidden', 'true');
      nameEl.textContent = project.name;
      nameEl.className =
        'absolute left-1/2 -translate-x-1/2 pointer-events-none';
      nameEl.style.textShadow = '0 2px 14px rgba(38, 37, 41, 0.94)';

      button.append(nameEl);

      const node: StarNode = {
        project,
        index: idx,
        x: cursorX,
        y: cursorY,
        sizePx,
        variant,
        seed,
        spin,
        tilt,
        birthTime: addedSet.has(project.id) ? lastElapsed : -10,
        button,
      };

      button.addEventListener('click', (e) => {
        e.stopPropagation();
        openModal(node, button);
      });

      starsContainer.appendChild(button);
      stars.push(node);
    });

    worldGalaxies = generatedGalaxies.length > 0 ? generatedGalaxies : [...BASE_GALAXIES];
    lastGalSelectCamX = Number.NaN;
    lastGalSelectCamY = Number.NaN;
    selectNearestGalaxies(camX, camY);

    if (prevSelected !== null) {
      const updatedNode = stars.find((n) => n.project.id === prevSelected);
      if (updatedNode && modal && !modal.classList.contains('hidden')) {
        openModal(updatedNode, updatedNode.button);
      } else if (!updatedNode) {
        closeModal();
      }
    }
  };

  // Let clicking empty deep space gently steer the 3D cursor toward that spot
  const onSpaceClick = (e: MouseEvent) => {
    if (!layerVisible) return;
    onBackgroundClick?.(e.clientX, e.clientY);
  };
  const onModalBackdrop = (e: MouseEvent) => {
    if (e.target === modal) closeModal();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && modal && !modal.classList.contains('hidden')) {
      closeModal();
    }
  };

  if (dragSurface) {
    dragSurface.classList.remove('cursor-grab', 'active:cursor-grabbing');
    dragSurface.addEventListener('click', onSpaceClick);
  }
  modalClose?.addEventListener('click', closeModal);
  modal?.addEventListener('click', onModalBackdrop);
  window.addEventListener('keydown', onKeyDown);

  const sub = subscribeGitHubProjects((snapshot) => {
    rebuildStars(snapshot);
  });

  const samplePath = (idxFloat: number): { x: number; y: number } => {
    const n = stars.length;
    if (n === 0) return { x: 0, y: 0 };
    if (n === 1) return { x: stars[0].x, y: stars[0].y };

    const clamped = clamp(idxFloat, 0, n - 1);
    const i1 = Math.floor(clamped);
    const i2 = Math.min(n - 1, i1 + 1);
    const i0 = Math.max(0, i1 - 1);
    const i3 = Math.min(n - 1, i2 + 1);
    // Quintic local easing slows softly on star arrival/departure
    const t = smootherstep(0, 1, clamped - i1);

    return {
      x: catmullRom(stars[i0].x, stars[i1].x, stars[i2].x, stars[i3].x, t),
      y: catmullRom(stars[i0].y, stars[i1].y, stars[i2].y, stars[i3].y, t),
    };
  };

  const update = (
    dt: number,
    elapsed: number,
    universeMix: number,
    tourIndex: number,
    tourVelocity: number,
  ) => {
    lastElapsed = elapsed;
    const visAlpha = smoothstep(0.18, 0.88, universeMix);
    const interactive = universeMix > 0.55;

    if (layer && (visAlpha > 0.002 || layerVisible)) {
      layerVisible = visAlpha > 0.002;
      layer.style.opacity = layerVisible ? visAlpha.toFixed(3) : '0';
      layer.style.pointerEvents = interactive ? 'auto' : 'none';
    }

    if (dragSurface) {
      dragSurface.style.pointerEvents = interactive ? 'auto' : 'none';
    }

    // Two-stage critically damped galactic flight camera for effortless acceleration & liquid star docking
    const targetPos = samplePath(tourIndex);
    lastCamX = camX;
    lastCamY = camY;
    camMidX = damp(camMidX, targetPos.x, 7.4, dt);
    camMidY = damp(camMidY, targetPos.y, 7.4, dt);
    camX = damp(camX, camMidX, 4.5, dt);
    camY = damp(camY, camMidY, 4.5, dt);

    const panX = -camX;
    const panY = -camY;

    selectNearestGalaxies(camX, camY);

    // Smooth flight heading vector & warp intensity for both cursor banking and galactic dust trails
    const dvx = camX - lastCamX;
    const dvy = camY - lastCamY;
    const speed = Math.hypot(dvx, dvy);
    if (speed > 0.12) {
      smoothDirX = damp(smoothDirX, dvx / speed, 7.2, dt);
      smoothDirY = damp(smoothDirY, dvy / speed, 7.2, dt);
    }
    const dirLen = Math.hypot(smoothDirX, smoothDirY) || 1;
    const travelDirX = smoothDirX / dirLen;
    const travelDirY = smoothDirY / dirLen;

    // Inter-star galactic transition bell curve peaking halfway between star N and star N+1
    const maxIdx = Math.max(0, stars.length - 1);
    const clampedIdx = clamp(tourIndex, 0, maxIdx);
    const segFrac = clampedIdx - Math.floor(clampedIdx);
    const rawTransit =
      stars.length > 1 && clampedIdx < maxIdx
        ? Math.pow(Math.sin(segFrac * Math.PI), 1.25)
        : 0;
    smoothTransit = damp(smoothTransit, rawTransit, 6.0, dt);

    const rawWarp = clamp(Math.max(Math.abs(tourVelocity) * 1.45, smoothTransit * 0.42), 0, 1);
    smoothWarp = damp(smoothWarp, rawWarp, rawWarp > smoothWarp ? 7.8 : 4.0, dt);

    visibleStarsBuffer.length = 0;

    if (!layerVisible) {
      return {
        panX,
        panY,
        zoom: 0.92,
        warp: 0,
        transit: 0,
        focusStarX: 0,
        focusStarY: 0,
        focusStarGlow: 0,
        galaxies: nearestGalaxies,
        visibleStars: visibleStarsBuffer,
        active: false,
        count: stars.length,
        travelDirX,
        travelDirY,
        cursorDockOffsetX: 0,
        cursorDockOffsetY: 0,
      };
    }

    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    const cx = w * 0.5;
    const cy = h * 0.5;

    // Expansive wide galactic breath mid-jump, settling smoothly in close orbit at each star
    const zoom = 1.0 - Math.max(smoothWarp * 0.22, smoothTransit * 0.16);

    // Alternating left/right docking so the 3D cursor & luminous repository star compose harmoniously
    const dockSide = Math.cos(tourIndex * Math.PI);
    const cursorDockOffsetX = dockSide * (w < 640 ? 0.65 : 1.82);
    const cursorDockOffsetY = w < 640 ? 0.95 : -0.14;

    let bestFocus = 0;
    let focusStarX = 0;
    let focusStarY = 0;

    stars.forEach((node, idx) => {
      const dist = Math.abs(tourIndex - idx);
      if (dist > 1.85) {
        node.button.style.opacity = '0';
        node.button.style.visibility = 'hidden';
        node.button.style.pointerEvents = 'none';
        return;
      }

      // Continuous quintic approach: distant star emerges cleanly from pinpoint starlight into blazing gas star
      const focus = 1 - smootherstep(0.0, 1.05, dist);
      const bobY = Math.sin(elapsed * 0.88 + idx * 1.7) * 6.5;
      const breathe = 1 + Math.sin(elapsed * 1.45 + idx * 2.1) * 0.025;
      const birthBoost =
        node.birthTime >= 0 && elapsed - node.birthTime < 1.6
          ? 1 + Math.sin(clamp((elapsed - node.birthTime) / 1.6, 0, 1) * Math.PI) * 0.28
          : 1;

      const sideOffsetX = Math.cos(idx * Math.PI) * (w < 640 ? 0 : -w * 0.11);
      const sx = cx + (node.x - camX) * zoom * 0.92 + sideOffsetX * focus;
      const sy = cy + (node.y - camY) * zoom * 0.92 + bobY;
      const normX = ((sx - cx) / h) * 2;
      const normY = ((sy - cy) / h) * 2;

      if (focus > bestFocus) {
        bestFocus = focus;
        focusStarX = normX;
        focusStarY = normY;
      }

      const arriveScale =
        (0.026 + Math.pow(focus, 1.48) * 0.974) *
        (0.42 + 0.58 * smoothstep(0.0, 0.78, universeMix)) *
        breathe *
        birthBoost;
      const starAlpha = Math.pow(focus, 0.76) * smoothstep(0.16, 0.85, universeMix);

      node.button.style.visibility = 'visible';
      node.button.style.opacity = starAlpha.toFixed(3);
      const selectable = dist < 0.42 && interactive;
      node.button.style.pointerEvents = selectable ? 'auto' : 'none';
      node.button.tabIndex = selectable ? 0 : -1;
      node.button.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${arriveScale.toFixed(4)})`;
      node.button.style.zIndex = String(Math.round(focus * 10));

      if (visibleStarsBuffer.length < 4 && starAlpha > 0.008) {
        const visualRadiusNdc = ((node.sizePx * arriveScale * 0.41) / h) * 2;
        visibleStarsBuffer.push({
          screenX: normX,
          screenY: normY,
          radius: visualRadiusNdc,
          alpha: starAlpha,
          seed: node.seed,
          variant: node.variant,
          spin: node.spin,
          tilt: node.tilt,
        });
      }
    });

    const focusStarGlow = bestFocus * (1 - smoothTransit * 0.45);

    return {
      panX,
      panY,
      zoom,
      warp: smoothWarp,
      transit: smoothTransit,
      focusStarX,
      focusStarY,
      focusStarGlow,
      galaxies: nearestGalaxies,
      visibleStars: visibleStarsBuffer,
      active: true,
      count: stars.length,
      travelDirX,
      travelDirY,
      cursorDockOffsetX,
      cursorDockOffsetY,
    };
  };

  return {
    update,
    dispose: () => {
      sub.unsubscribe();
      if (dragSurface) dragSurface.removeEventListener('click', onSpaceClick);
      modalClose?.removeEventListener('click', closeModal);
      modal?.removeEventListener('click', onModalBackdrop);
      window.removeEventListener('keydown', onKeyDown);
      if (modalPanel) modalPanel.blur();
    },
  };
}
