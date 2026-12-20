import { siteAudio } from './spaceAudio';
import { countLabel, renderProjectDetails } from './projectDetails';
import {
  getSocialImageUrl,
  resolveSocialImageUrl,
  subscribeGitHubProjects,
  type GitHubProject,
  type GitHubProjectsSnapshot,
} from './githubProjects';



interface TileEntry {
  project: GitHubProject;
  numLabel: string;
  el: HTMLElement;
  flipper: HTMLElement;
  backFace: HTMLElement;
  frontFace: HTMLElement;
  depthVeil: HTMLElement;
  peekHint: HTMLElement;
  watchersValEl: HTMLElement;
  flipped: boolean;
}

export interface ProjectViewController {
  setActive: (active: boolean) => void;
  dispose: () => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** Quintic C2-continuous easing: zero velocity and zero acceleration at both ends */
function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}



export function createProjectViewController(): ProjectViewController {
  const scroller = document.getElementById('project-view');
  const runway = document.getElementById('project-view-runway');
  const deck = document.getElementById('project-view-deck');
  const emptyBox = document.getElementById('project-view-empty');
  const emptyTitle = document.getElementById('project-view-empty-title');
  const emptyBody = document.getElementById('project-view-empty-body');
  const retryBtn = document.getElementById('project-view-retry');
  const counterEl = document.getElementById('project-view-counter');
  const progressBar = document.getElementById('project-view-progress');

  let tiles: TileEntry[] = [];
  let active = false;
  let disposed = false;
  let rafId = 0;
  let lastTime = performance.now();
  let targetIndex = 0;
  let midIndex = 0;
  let smoothIndex = 0;
  const controls = document.getElementById('deck-actions');
  const prev = document.querySelector<HTMLButtonElement>('#previous-project');
  const next = document.querySelector<HTMLButtonElement>('#next-project');
  const flip = document.getElementById('flip-project');
  const prefersStill = matchMedia('(prefers-reduced-motion: reduce)');
  let lastCounterText = '';

  const setTileFlipped = (tile: TileEntry, next: boolean) => {
    if (tile.flipped === next) return;
    tile.flipped = next;
    tile.backFace.inert = !next;
    if (flip) flip.textContent = next ? 'flip back' : 'flip card';
    tile.flipper.style.transform = next ? 'rotateY(180deg)' : 'rotateY(0deg)';
    // Keep front face cleanly non-bleeding after rotating away
    tile.frontFace.style.opacity = next ? '0' : '1';
    tile.backFace.style.opacity = next ? '1' : '0';
    tile.backFace.style.pointerEvents = next ? 'auto' : 'none';
    tile.flipper.setAttribute('aria-pressed', String(next));
    tile.flipper.setAttribute(
      'aria-label',
      next
        ? `Show preview image for ${tile.project.name}`
        : `Show details for ${tile.project.name}`,
    );
  };

  const readScrollTarget = () => {
    if (!scroller || tiles.length <= 1) {
      targetIndex = 0;
      return;
    }
    const maxScroll = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
    const ratio = clamp(scroller.scrollTop / maxScroll, 0, 1);
    targetIndex = ratio * (tiles.length - 1);
  };

  const renderEmptyState = (snapshot: GitHubProjectsSnapshot) => {
    if (!emptyBox || !emptyTitle || !emptyBody || !deck || !counterEl || !runway) return;

    if (controls) controls.hidden = !snapshot.projects.length;
    if (snapshot.projects.length > 0) {
      emptyBox.classList.add('hidden');
      deck.classList.remove('hidden');
      counterEl.classList.remove('hidden');
      const steps = Math.max(1, snapshot.projects.length);
      runway.style.height = steps === 1 ? '100vh' : `${steps * 105 + 10}vh`;
      return;
    }

    deck.classList.add('hidden');
    counterEl.classList.add('hidden');
    emptyBox.classList.remove('hidden');
    runway.style.height = '100vh';

    if (snapshot.status === 'loading') {
      emptyTitle.textContent = 'Loading projects';
      emptyBody.textContent = 'Syncing public repositories from aryandas079.';
    } else if (snapshot.status === 'rate-limited') {
      emptyTitle.textContent = 'Rate limit reached';
      emptyBody.textContent = 'GitHub API limit reached. Projects will refresh automatically after reset.';
    } else if (snapshot.status === 'error') {
      emptyTitle.textContent = 'Could not reach GitHub';
      emptyBody.textContent = 'Please check your connection and try again.';
    } else {
      emptyTitle.textContent = 'No featured projects yet';
      emptyBody.textContent = 'Add the topic portfolio-featured to any public repository under aryandas079.';
    }
  };

  const buildTiles = (snapshot: GitHubProjectsSnapshot) => {
    if (!deck) return;

    // Fast in-place sync when only metadata/watcher counts updated (preserves smooth flip & scroll state)
    const sameOrder =
      tiles.length === snapshot.projects.length &&
      tiles.every((t, i) => t.project.id === snapshot.projects[i]?.id);
    if (sameOrder && tiles.length > 0) {
      snapshot.projects.forEach((proj, i) => {
        const entry = tiles[i];
        if (entry.project.homepage !== proj.homepage || entry.project.url !== proj.url) {
          entry.watchersValEl = renderProjectDetails(entry.backFace, proj);
        }
        entry.project = proj;
        entry.watchersValEl.textContent = countLabel(proj.watchers, 'watcher');
      });
      return;
    }

    const previouslyFlipped = new Set(tiles.filter((t) => t.flipped).map((t) => t.project.id));
    deck.innerHTML = '';
    tiles = [];

    snapshot.projects.forEach((project, idx) => {
      const displayIdx = project.order !== null ? project.order : idx + 1;
      const numLabel = String(displayIdx).padStart(2, '0');

      const card = document.createElement('article');
      card.setAttribute('role', 'listitem');
      card.className = 'absolute inset-0 will-change-transform';
      card.style.opacity = '0';
      card.style.pointerEvents = 'none';
      card.style.perspective = '1400px';

      // Inner 3D flip wrapper
      const flipper = document.createElement('div');
      flipper.className = 'relative w-full h-full cursor-pointer rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-[#c8433b]';
      flipper.style.transformStyle = 'preserve-3d';
      flipper.style.transition = 'transform 620ms cubic-bezier(0.22, 1, 0.36, 1)';
      flipper.setAttribute('role', 'button');
      flipper.setAttribute('tabindex', '0');
      flipper.setAttribute('aria-pressed', 'false');
      flipper.setAttribute('aria-label', `Show details for ${project.name}`);

      // --- FRONT FACE: Pure GitHub social image with resilient 3-color typographic fallback ---
      const front = document.createElement('div');
      front.className =
        'absolute inset-0 overflow-hidden rounded-lg bg-[#262529] border border-[#f5f3f0]/20 transition-opacity duration-200';
      front.style.backfaceVisibility = 'hidden';
      front.style.webkitBackfaceVisibility = 'hidden';

      // Fallback canvas shown behind image (or if social image ever fails to load)
      const fallback = document.createElement('div');
      fallback.className =
        'absolute inset-0 flex flex-col items-center justify-center p-8 text-center bg-[#262529]';
      const fbTitle = document.createElement('p');
      fbTitle.className =
        'text-2xl sm:text-4xl font-bold tracking-[-0.03em] text-[#f5f3f0] leading-tight break-words';
      fbTitle.textContent = project.name;
      fallback.append(fbTitle);

      const initialSrc = getSocialImageUrl(project);
      const fallbackCardSrc = project.socialImageUrl;
      const img = document.createElement('img');
      img.alt = `${project.name} social preview`;
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.className = 'relative w-full h-full object-cover opacity-0 transition-opacity duration-300';
      const showPreview = (url: string) => {
        if (disposed || !img.isConnected || !url) return;
        if (img.getAttribute('src') !== url) {
          img.src = url;
        }
        if (img.complete && img.naturalWidth > 0) {
          img.style.opacity = '1';
        }
      };
      img.addEventListener('load', () => {
        if (img.getAttribute('src') && img.naturalWidth > 0) {
          img.style.opacity = '1';
        }
      });
      img.addEventListener('error', () => {
        const current = img.getAttribute('src') || '';
        if (fallbackCardSrc && current !== fallbackCardSrc) {
          img.src = fallbackCardSrc;
          return;
        }
        img.style.opacity = '0';
      });
      if (initialSrc) {
        showPreview(initialSrc);
      }

      // Subtle ink veil darkening deeper cards in the stack (strictly #262529)
      const depthVeil = document.createElement('div');
      depthVeil.className = 'absolute inset-0 pointer-events-none bg-[#262529]';
      depthVeil.style.opacity = '0';

      // Subtle bottom peek strip visible ONLY when this card sits stacked underneath the active card
      const peekHint = document.createElement('div');
      peekHint.className =
        'absolute inset-x-0 bottom-0 h-[58px] px-5 sm:px-6 flex items-center justify-between gap-4 bg-[#262529] pointer-events-none';
      peekHint.classList.add('card-peek');
      peekHint.style.opacity = '0';
      const peekName = document.createElement('span');
      peekName.className = 'text-xs sm:text-sm font-medium tracking-[-0.01em] text-[#f5f3f0]/86 truncate';
      peekName.textContent = project.name;
      const peekNum = document.createElement('span');
      peekNum.className = 'text-xs font-mono text-[#c8433b] tabular-nums shrink-0';
      peekNum.textContent = numLabel;
      peekHint.append(peekName, peekNum);

      front.append(fallback, img, depthVeil, peekHint);

      // Dynamically resolve and display the repository's original uploaded Social preview image (og:image)
      void resolveSocialImageUrl(project).then((realUrl) => {
        if (disposed || !img.isConnected) return;
        const candidate = realUrl || fallbackCardSrc;
        if (!candidate) return;
        if (img.getAttribute('src') === candidate) {
          if (img.complete && img.naturalWidth > 0) {
            img.style.opacity = '1';
          }
          return;
        }
        const preloader = new Image();
        preloader.referrerPolicy = 'no-referrer';
        preloader.onload = () => {
          if (disposed || !img.isConnected) return;
          img.src = candidate;
          img.style.opacity = '1';
        };
        preloader.onerror = () => {
          if (disposed || !img.isConnected) return;
          if (fallbackCardSrc && candidate !== fallbackCardSrc) {
            showPreview(fallbackCardSrc);
          }
        };
        preloader.src = candidate;
      });

      const back = document.createElement('div');
      back.className = 'project-info absolute inset-0 overflow-y-auto transition-opacity duration-200';
      back.inert = true;
      back.style.backfaceVisibility = 'hidden';
      back.style.webkitBackfaceVisibility = 'hidden';
      back.style.opacity = '0';
      back.style.pointerEvents = 'none';
      back.style.transform = 'rotateY(180deg)';

      const watchersValEl = renderProjectDetails(back, project);
      flipper.append(front, back);
      card.appendChild(flipper);
      deck.appendChild(card);

      const entry: TileEntry = {
        project,
        numLabel,
        el: card,
        flipper,
        backFace: back,
        frontFace: front,
        depthVeil,
        peekHint,
        watchersValEl,
        flipped: false,
      };

      if (previouslyFlipped.has(project.id)) {
        setTileFlipped(entry, true);
      }

      const activateOrPeek = () => {
        const distFromFocus = Math.abs(smoothIndex - idx);
        if (distFromFocus > 0.42) {
          scrollToTile(idx);
          return;
        }
        siteAudio.play('flip');
        setTileFlipped(entry, !entry.flipped);
      };

      flipper.addEventListener('click', activateOrPeek);
      flipper.addEventListener('keydown', (e) => {
        if (e.target !== flipper) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activateOrPeek();
        }
      });

      tiles.push(entry);
    });

    renderEmptyState(snapshot);
    readScrollTarget();
    targetIndex = clamp(targetIndex, 0, Math.max(0, tiles.length - 1));
    midIndex = clamp(midIndex, 0, Math.max(0, tiles.length - 1));
    smoothIndex = clamp(smoothIndex, 0, Math.max(0, tiles.length - 1));
    applyTransforms();
  };

  const scrollToTile = (index: number) => {
    if (!scroller || tiles.length <= 1) return;
    const clampedIdx = clamp(index, 0, tiles.length - 1);
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    scroller.scrollTo({
      top: (clampedIdx / (tiles.length - 1)) * maxScroll,
      behavior: prefersStill.matches ? 'instant' : 'smooth',
    });
  };

  const applyTransforms = () => {
    const count = tiles.length;
    if (count === 0) return;

    const deckHeight = deck?.clientHeight || 360;

    tiles.forEach((tile, i) => {
      // offset > 0 means card sits ahead (stacked below); offset < 0 means card already scrolled past above
      const offset = i - smoothIndex;
      const dist = Math.abs(offset);
      tile.flipper.tabIndex = Math.round(smoothIndex) === i ? 0 : -1;

      // Automatically reset flipped cards once they scroll out of focus
      if (tile.flipped && dist > 0.55) {
        setTileFlipped(tile, false);
      }

      if (offset < -1.15 || offset > 2.65) {
        tile.el.style.opacity = '0';
        tile.el.style.pointerEvents = 'none';
        tile.el.style.visibility = 'hidden';
        return;
      }

      let translateY = 0;
      let scale = 1;
      let opacity = 1;
      let veilOpacity = 0;
      let peekOpacity = 0;

      if (offset < 0) {
        // Active card smoothly peels upward off the top of the stack
        const out = clamp(-offset, 0, 1);
        const eased = smootherstep(0, 1, out);
        translateY = -eased * deckHeight * 0.72;
        scale = 1 - eased * 0.03;
        opacity = 1 - smootherstep(0.08, 0.88, out);
        veilOpacity = eased * 0.14;
      } else {
        // Upcoming cards sit stacked directly underneath, 100% opaque so zero bleed-through onto flipped cards
        const depth = Math.min(offset, 2.65);
        const step1 = Math.max(45, deckHeight * 0.175);
        const step2 = step1 + Math.max(20, deckHeight * 0.083);
        if (depth <= 1) {
          translateY = depth * step1;
          scale = 1 - depth * 0.055;
          opacity = 1;
          veilOpacity = tile.flipped ? 0 : depth * 0.28;
          peekOpacity = smootherstep(0.28, 0.88, depth);
        } else if (depth <= 2) {
          const t = depth - 1;
          translateY = step1 + t * (step2 - step1);
          scale = 0.945 - t * 0.055;
          opacity = 1 - t * 0.22;
          veilOpacity = 0.28 + t * 0.28;
          peekOpacity = 1 - smootherstep(0.0, 0.55, t);
        } else {
          const t = clamp(depth - 2, 0, 0.65);
          translateY = step2 + t * (deckHeight * 0.06);
          scale = 0.89 - t * 0.04;
          opacity = (1 - t / 0.65) * 0.78;
          veilOpacity = 0.56 + t * 0.24;
        }
      }

      tile.el.style.visibility = 'visible';
      tile.el.style.opacity = clamp(opacity, 0, 1).toFixed(3);
      tile.el.style.transform = `translate3d(0, ${translateY.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
      tile.el.style.pointerEvents = offset >= -0.35 && offset <= 1.35 ? 'auto' : 'none';
      tile.el.style.zIndex = String(Math.round((4 - offset) * 10));
      tile.depthVeil.style.opacity = clamp(veilOpacity, 0, 0.78).toFixed(3);
      tile.peekHint.style.opacity = clamp(peekOpacity, 0, 1).toFixed(3);
    });

    const focused = clamp(Math.round(smoothIndex), 0, count - 1);
    if (prev) prev.disabled = focused === 0;
    if (next) next.disabled = focused === count - 1;
    const nextCounter = tiles[focused]?.numLabel ?? String(focused + 1).padStart(2, '0');
    if (counterEl && nextCounter !== lastCounterText) {
      if (active && lastCounterText) siteAudio.play('slide');
      lastCounterText = nextCounter;
      counterEl.textContent = nextCounter;
    }

    if (progressBar) {
      const p = count <= 1 ? 1 : clamp(smoothIndex / (count - 1), 0, 1);
      progressBar.style.transform = `scaleX(${p.toFixed(4)})`;
    }
  };

  const frame = (now: number) => {
    if (disposed || !active) return;
    const dt = Math.min((now - lastTime) * 0.001, 0.04);
    lastTime = now;

    if (Math.abs(smoothIndex - targetIndex) < .0001 && Math.abs(midIndex - targetIndex) < .0001) {
      rafId = requestAnimationFrame(frame);
      return;
    }
    // Two-stage critically smooth damping: absorbs chunky wheel notches into liquid glide
    midIndex = damp(midIndex, targetIndex, 10.5, dt);
    smoothIndex = damp(smoothIndex, midIndex, 6.2, dt);
    if (prefersStill.matches) smoothIndex = midIndex = targetIndex;
    applyTransforms();

    rafId = requestAnimationFrame(frame);
  };

  const setActive = (next: boolean) => {
    if (active === next) return;
    active = next;
    if (!scroller) return;

    scroller.classList.toggle('hidden', !active);
    if (active) {
      document.body.style.overflow = 'hidden';
      lastTime = performance.now();
      readScrollTarget();
      midIndex = targetIndex;
      smoothIndex = targetIndex;
      applyTransforms();
      rafId = requestAnimationFrame(frame);
    } else {
      document.body.style.overflow = '';
      cancelAnimationFrame(rafId);
    }
  };

  const onScroll = () => {
    if (!active) return;
    readScrollTarget();
  };

  const onRetry = () => {
    void sub.refresh(true);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!active || !scroller || tiles.length <= 1) return;
    if (e.key === 'ArrowDown' || e.key === 'PageDown') {
      e.preventDefault();
      scrollToTile(Math.round(targetIndex) + 1);
    } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
      e.preventDefault();
      scrollToTile(Math.round(targetIndex) - 1);
    }
  };

  const previousCard = () => scrollToTile(Math.round(targetIndex) - 1);
  const nextCard = () => scrollToTile(Math.round(targetIndex) + 1);
  const flipCard = () => {
    const tile = tiles[Math.round(smoothIndex)];
    if (tile) {
      siteAudio.play('flip');
      setTileFlipped(tile, !tile.flipped);
    }
  };
  prev?.addEventListener('click', previousCard);
  next?.addEventListener('click', nextCard);
  flip?.addEventListener('click', flipCard);
  const resizeDeck = () => {
    if (!active || !scroller) return;
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    scroller.scrollTop = targetIndex * maxScroll / Math.max(1, tiles.length - 1);
    applyTransforms();
  };
  window.addEventListener('resize', resizeDeck);
  scroller?.addEventListener('scroll', onScroll, { passive: true });
  retryBtn?.addEventListener('click', onRetry);
  window.addEventListener('keydown', onKeyDown);

  const sub = subscribeGitHubProjects((snapshot) => {
    buildTiles(snapshot);
  });

  return {
    setActive,
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      document.body.style.overflow = '';
      prev?.removeEventListener('click', previousCard);
      next?.removeEventListener('click', nextCard);
      flip?.removeEventListener('click', flipCard);
      scroller?.removeEventListener('scroll', onScroll);
      retryBtn?.removeEventListener('click', onRetry);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', resizeDeck);
      sub.unsubscribe();
    },
  };
}

