import * as THREE from 'three';

/**
 * Deterministic periodic 2D value noise so procedural textures tile seamlessly
 * without visible seam lines in scrolling fire and billowing cloud shaders.
 */
function hash2(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function tileableValueNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);

  const a = hash2(xi, yi, period, seed);
  const b = hash2(xi + 1, yi, period, seed);
  const c = hash2(xi, yi + 1, period, seed);
  const d = hash2(xi + 1, yi + 1, period, seed);

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function tileableFbm(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = baseFreq;
  let norm = 0;

  for (let o = 0; o < octaves; o++) {
    sum += amp * tileableValueNoise(u * freq, v * freq, freq, seed + o * 17.3);
    norm += amp;
    freq *= 2;
    amp *= 0.5;
  }

  return sum / norm;
}

export interface FireTexturePack {
  noiseMap: THREE.DataTexture;
  fireballMap: THREE.CanvasTexture;
  smokeMap: THREE.CanvasTexture;
  sparkMap: THREE.CanvasTexture;
  dispose: () => void;
}

/**
 * Generates high-detail seamless procedural textures for ultra-realistic
 * turbulent 3D fire, glowing cauliflower smoke billows, and incandescent sparks.
 */
export function createFireTexturePack(): FireTexturePack {
  // 1. Tileable RGBA Noise Map (R: smooth fbm, G: ridged flame turbulence, B: fine detail, A: offset fbm)
  const nSize = 128;
  const nData = new Uint8Array(nSize * nSize * 4);
  for (let y = 0; y < nSize; y++) {
    const v = y / nSize;
    for (let x = 0; x < nSize; x++) {
      const u = x / nSize;
      const fbm1 = tileableFbm(u, v, 4, 5, 1.1);
      const ridgeBase = tileableFbm(u + 0.17, v + 0.31, 4, 4, 5.7);
      const ridge = 1.0 - Math.abs(ridgeBase * 2.0 - 1.0);
      const fine = tileableFbm(u, v, 8, 4, 11.3);
      const fbm2 = tileableFbm(u + 0.53, v + 0.21, 5, 4, 19.9);

      const idx = (y * nSize + x) * 4;
      nData[idx] = Math.round(Math.min(1, Math.max(0, fbm1)) * 255);
      nData[idx + 1] = Math.round(Math.min(1, Math.max(0, ridge * ridge)) * 255);
      nData[idx + 2] = Math.round(Math.min(1, Math.max(0, fine)) * 255);
      nData[idx + 3] = Math.round(Math.min(1, Math.max(0, fbm2)) * 255);
    }
  }
  const noiseMap = new THREE.DataTexture(nData, nSize, nSize, THREE.RGBAFormat);
  noiseMap.wrapS = THREE.RepeatWrapping;
  noiseMap.wrapT = THREE.RepeatWrapping;
  noiseMap.magFilter = THREE.LinearFilter;
  noiseMap.minFilter = THREE.LinearMipmapLinearFilter;
  noiseMap.generateMipmaps = true;
  noiseMap.needsUpdate = true;

  // 2. Sculpted Turbulent Cauliflower Fireball Sprite Texture (sharp billowing combustion folds!)
  const fSize = 256;
  const fCanvas = document.createElement('canvas');
  fCanvas.width = fSize;
  fCanvas.height = fSize;
  const fCtx = fCanvas.getContext('2d')!;
  const fImg = fCtx.createImageData(fSize, fSize);
  for (let y = 0; y < fSize; y++) {
    const ny = (y / (fSize - 1)) * 2 - 1;
    for (let x = 0; x < fSize; x++) {
      const nx = (x / (fSize - 1)) * 2 - 1;
      const dist = Math.sqrt(nx * nx + ny * ny);
      const warpX = tileableFbm(x / fSize, y / fSize, 3, 4, 3.2) - 0.5;
      const warpY = tileableFbm(x / fSize, y / fSize, 3, 4, 9.8) - 0.5;
      const billow = tileableFbm(x / fSize + warpX * 0.24, y / fSize + warpY * 0.24, 5, 5, 22.1);
      const detail = tileableFbm(x / fSize, y / fSize, 10, 3, 41.4);

      const warpedDist = dist - (billow - 0.42) * 0.56 - (detail - 0.5) * 0.14;
      const alphaRaw = Math.max(0, Math.min(1, 1.0 - (warpedDist - 0.34) / 0.58));
      const alpha = alphaRaw * alphaRaw * (3 - 2 * alphaRaw);

      // Encode heat & self-shadowing across RGB:
      // R: incandescent heat (brightest in inner turbulent pockets)
      // G: directional billow lighting (top-lit fold contrast)
      // B: density/thickness for realistic soot edge transition
      const heat = Math.max(0, Math.min(1, (1.0 - dist * 0.92) * 0.85 + billow * 0.52 - 0.18));
      const topShade = Math.max(0, Math.min(1, 0.58 - ny * 0.28 + (billow - 0.46) * 0.72));
      const thick = Math.max(0, Math.min(1, alphaRaw * 0.85 + detail * 0.25));

      const i = (y * fSize + x) * 4;
      fImg.data[i] = Math.round(heat * 255);
      fImg.data[i + 1] = Math.round(topShade * 255);
      fImg.data[i + 2] = Math.round(thick * 255);
      fImg.data[i + 3] = Math.round(alpha * 255);
    }
  }
  fCtx.putImageData(fImg, 0, 0);
  const fireballMap = new THREE.CanvasTexture(fCanvas);
  fireballMap.colorSpace = THREE.NoColorSpace;

  // 3. Detailed Volumetric Smoke Billow Texture (organic fractal folds + lit rim)
  const sSize = 256;
  const sCanvas = document.createElement('canvas');
  sCanvas.width = sSize;
  sCanvas.height = sSize;
  const sCtx = sCanvas.getContext('2d')!;
  const sImg = sCtx.createImageData(sSize, sSize);
  for (let y = 0; y < sSize; y++) {
    const ny = (y / (sSize - 1)) * 2 - 1;
    for (let x = 0; x < sSize; x++) {
      const nx = (x / (sSize - 1)) * 2 - 1;
      const dist = Math.sqrt(nx * nx + ny * ny);
      const n1 = tileableFbm(x / sSize, y / sSize, 3, 4, 7.1);
      const n2 = tileableFbm(x / sSize + (n1 - 0.5) * 0.2, y / sSize + (n1 - 0.5) * 0.2, 6, 4, 15.6);

      const warpedDist = dist - (n2 - 0.44) * 0.48;
      const edge = Math.max(0, Math.min(1, 1.0 - (warpedDist - 0.36) / 0.6));
      const alpha = edge * edge * (3 - 2 * edge) * 0.92;

      const shade = Math.max(0, Math.min(1, 0.72 + (n2 - 0.5) * 0.58 - ny * 0.16));
      const val = Math.round(shade * 255);

      const i = (y * sSize + x) * 4;
      sImg.data[i] = val;
      sImg.data[i + 1] = val;
      sImg.data[i + 2] = val;
      sImg.data[i + 3] = Math.round(alpha * 255);
    }
  }
  sCtx.putImageData(sImg, 0, 0);
  const smokeMap = new THREE.CanvasTexture(sCanvas);
  smokeMap.colorSpace = THREE.SRGBColorSpace;

  // 4. Crisp graphic snow spark streak texture (strictly 3-color palette compatible)
  const spSize = 64;
  const spCanvas = document.createElement('canvas');
  spCanvas.width = spSize;
  spCanvas.height = spSize;
  const spCtx = spCanvas.getContext('2d')!;
  const g = spCtx.createRadialGradient(spSize / 2, spSize / 2, 0.5, spSize / 2, spSize / 2, spSize / 2);
  g.addColorStop(0, 'rgba(245, 243, 240, 1)');
  g.addColorStop(0.42, 'rgba(245, 243, 240, 0.92)');
  g.addColorStop(0.68, 'rgba(200, 67, 59, 0.55)');
  g.addColorStop(1, 'rgba(200, 67, 59, 0)');
  spCtx.fillStyle = g;
  spCtx.fillRect(0, 0, spSize, spSize);
  const sparkMap = new THREE.CanvasTexture(spCanvas);
  sparkMap.colorSpace = THREE.SRGBColorSpace;

  return {
    noiseMap,
    fireballMap,
    smokeMap,
    sparkMap,
    dispose: () => {
      noiseMap.dispose();
      fireballMap.dispose();
      smokeMap.dispose();
      sparkMap.dispose();
    },
  };
}
