export interface SpaceAudioState {
  dt: number;
  scrollVelocity: number;
  toPad: number;
  armRetract: number;
  ignition: number;
  thrustPower: number;
  liftoff: number;
  spaceFactor?: number;
  progress: number;
  tourIndex: number;
}

export interface SpaceAudioController {
  toggle: () => boolean;
  play: (cue: SoundCue) => void;
  quietScene: () => void;
  isEnabled: () => boolean;
  update: (state: SpaceAudioState) => void;
  dispose: () => void;
}

type AudioContextConstructor = typeof AudioContext;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function createNoiseBuffer(
  ctx: AudioContext,
  durationSec: number,
  kind: 'white' | 'pink' | 'brown'
): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    let lastOut = 0;

    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (kind === 'white') {
        data[i] = white;
      } else if (kind === 'pink') {
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.095;
        b6 = white * 0.115926;
      } else {
        lastOut = (lastOut + 0.024 * white) / 1.024;
        data[i] = lastOut * 3.1;
      }
    }

    // Crossfade loop seam to prevent clicks on buffer wrap
    const fadeSamples = Math.min(Math.floor(ctx.sampleRate * 0.08), Math.floor(length * 0.1));
    for (let i = 0; i < fadeSamples; i++) {
      const t = i / fadeSamples;
      data[i] = data[i] * t + data[length - fadeSamples + i] * (1 - t);
    }
  }

  return buffer;
}

interface AudioGraph {
  ctx: AudioContext;
  masterGain: GainNode;
  sceneGateGain: GainNode;
  cabin: GainNode;
  cryoFilter: BiquadFilterNode;
  cryoGain: GainNode;
  gantryFilter: BiquadFilterNode;
  gantryGain: GainNode;
  subNoiseFilter: BiquadFilterNode;
  subNoiseGain: GainNode;
  subOsc: OscillatorNode;
  subOscGain: GainNode;
  roarFilter: BiquadFilterNode;
  roarBodyFilter: BiquadFilterNode;
  roarGain: GainNode;
  crackleFilter: BiquadFilterNode;
  crackleGain: GainNode;
  flutterGain: GainNode;
  whiteBuffer: AudioBuffer;
  brownBuffer: AudioBuffer;
  sources: AudioScheduledSourceNode[];
}

function buildAudioGraph(): AudioGraph | null {
  const win = window as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  const AudioCtx = win.AudioContext || win.webkitAudioContext;
  if (!AudioCtx) return null;

  const ctx = new AudioCtx();
  const sources: AudioScheduledSourceNode[] = [];

  // Master compressor -> gain -> destination
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -16;
  compressor.knee.value = 18;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.015;
  compressor.release.value = 0.22;

  const sceneGateGain = ctx.createGain();
  sceneGateGain.gain.value = 0;

  const masterGain = ctx.createGain();
  masterGain.gain.value = 0;

  compressor.connect(sceneGateGain);
  sceneGateGain.connect(masterGain);
  masterGain.connect(ctx.destination);

  const brownBuffer = createNoiseBuffer(ctx, 4.5, 'brown');
  const pinkBuffer = createNoiseBuffer(ctx, 4.0, 'pink');
  const whiteBuffer = createNoiseBuffer(ctx, 3.0, 'white');

  const startLoop = (buffer: AudioBuffer, rate = 1): AudioBufferSourceNode => {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = rate;
    src.start();
    sources.push(src);
    return src;
  };

  // --- Launchpad Only: Cryogenic LOX Vent Hiss & Gantry Retract Air Whoosh ---
  // Air moving through a cabin vent, heard only while travelling.
  const cabin = ctx.createGain();
  cabin.gain.value = 0;
  const vent = ctx.createBiquadFilter();
  vent.type = 'bandpass';
  vent.frequency.value = 290;
  vent.Q.value = 0.8;
  startLoop(pinkBuffer, .76).connect(vent).connect(cabin).connect(masterGain);

  const cryoSrc = startLoop(whiteBuffer, 1.05);
  const cryoFilter = ctx.createBiquadFilter();
  cryoFilter.type = 'bandpass';
  cryoFilter.frequency.value = 2400;
  cryoFilter.Q.value = 1.6;
  const cryoGain = ctx.createGain();
  cryoGain.gain.value = 0;
  cryoSrc.connect(cryoFilter).connect(cryoGain).connect(compressor);

  const gantrySrc = startLoop(pinkBuffer, 0.9);
  const gantryFilter = ctx.createBiquadFilter();
  gantryFilter.type = 'bandpass';
  gantryFilter.frequency.value = 520;
  gantryFilter.Q.value = 1.1;
  const gantryGain = ctx.createGain();
  gantryGain.gain.value = 0;
  gantrySrc.connect(gantryFilter).connect(gantryGain).connect(compressor);

  // --- Layer 3: Realistic Layered Rocket Thruster ---
  // 3a. Deep sub-bass engine rumble (brown noise + low sine body)
  const subNoiseSrc = startLoop(brownBuffer, 0.85);
  const subNoiseFilter = ctx.createBiquadFilter();
  subNoiseFilter.type = 'lowpass';
  subNoiseFilter.frequency.value = 110;
  subNoiseFilter.Q.value = 1.3;
  const subNoiseGain = ctx.createGain();
  subNoiseGain.gain.value = 0;
  subNoiseSrc.connect(subNoiseFilter).connect(subNoiseGain).connect(compressor);

  const subOsc = ctx.createOscillator();
  subOsc.type = 'triangle';
  subOsc.frequency.value = 41;
  const subOscFilter = ctx.createBiquadFilter();
  subOscFilter.type = 'lowpass';
  subOscFilter.frequency.value = 95;
  const subOscGain = ctx.createGain();
  subOscGain.gain.value = 0;
  subOsc.connect(subOscFilter).connect(subOscGain).connect(compressor);
  subOsc.start();
  sources.push(subOsc);

  // 3b. Mid-range turbulent exhaust roar
  const roarSrc = startLoop(pinkBuffer, 1.0);
  const roarFilter = ctx.createBiquadFilter();
  roarFilter.type = 'lowpass';
  roarFilter.frequency.value = 340;
  roarFilter.Q.value = 0.85;
  const roarBodyFilter = ctx.createBiquadFilter();
  roarBodyFilter.type = 'peaking';
  roarBodyFilter.frequency.value = 185;
  roarBodyFilter.Q.value = 1.1;
  roarBodyFilter.gain.value = 5.5;
  const roarGain = ctx.createGain();
  roarGain.gain.value = 0;
  roarSrc.connect(roarBodyFilter).connect(roarFilter).connect(roarGain).connect(compressor);

  // 3c. High-frequency supersonic crackle / sizzle
  const crackleSrc = startLoop(whiteBuffer, 1.15);
  const crackleFilter = ctx.createBiquadFilter();
  crackleFilter.type = 'bandpass';
  crackleFilter.frequency.value = 1850;
  crackleFilter.Q.value = 0.55;
  const crackleGain = ctx.createGain();
  crackleGain.gain.value = 0;

  // Gentle organic flutter on thruster crackle (amplitude strictly scaled by thrust so zero idle leak!)
  const flutterLfo = ctx.createOscillator();
  flutterLfo.type = 'triangle';
  flutterLfo.frequency.value = 11.5;
  const flutterGain = ctx.createGain();
  flutterGain.gain.value = 0;
  flutterLfo.connect(flutterGain).connect(crackleGain.gain);
  flutterLfo.start();
  sources.push(flutterLfo);

  crackleSrc.connect(crackleFilter).connect(crackleGain).connect(compressor);

  return {
    ctx,
    masterGain,
    sceneGateGain, cabin,
    cryoFilter,
    cryoGain,
    gantryFilter,
    gantryGain,
    subNoiseFilter,
    subNoiseGain,
    subOsc,
    subOscGain,
    roarFilter,
    roarBodyFilter,
    roarGain,
    crackleFilter,
    crackleGain,
    flutterGain,
    whiteBuffer,
    brownBuffer,
    sources,
  };
}

function triggerIgnitionThump(graph: AudioGraph): void {
  const { ctx, brownBuffer } = graph;
  const now = ctx.currentTime;

  const boom = ctx.createBufferSource();
  boom.buffer = brownBuffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(240, now);
  filter.frequency.exponentialRampToValueAtTime(52, now + 0.95);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.001, now);
  env.gain.linearRampToValueAtTime(0.30, now + 0.045);
  env.gain.exponentialRampToValueAtTime(0.001, now + 1.05);

  boom.connect(filter).connect(env).connect(graph.sceneGateGain);
  boom.start(now);
  boom.stop(now + 1.1);
}

type SoundCue = 'click' | 'flip' | 'slide' | 'lock' | 'pass' | 'dock' | 'vent' |
  'lift' | 'open' | 'close' | 'switch' | 'catch' | 'hover';

// Short filtered bursts model the attack, friction and settling of physical objects.
function foley(g: AudioGraph, cue: SoundCue) {
  const { ctx } = g;
  const base = ctx.currentTime;
  const pitch = .95 + Math.random() * .1;
  const burst = (delay: number, duration: number, from: number, to: number,
    level: number, attack: number, resonance = .85, low = false) => {
    const start = base + delay;
    const source = ctx.createBufferSource();
    source.buffer = low ? g.brownBuffer : g.whiteBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = resonance;
    filter.frequency.setValueAtTime(from * pitch, start);
    filter.frequency.exponentialRampToValueAtTime(to * pitch, start + duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(level, start + attack);
    env.gain.exponentialRampToValueAtTime(.00001, start + duration);
    source.connect(filter).connect(env).connect(g.masterGain);
    source.start(start, .2 + Math.random());
    source.stop(start + duration);
  };
  if (cue === 'dock') {
    // A heavy latch seats, then its smaller retaining pin catches.
    burst(0, .25, 205, 78, .33, .006, 1.3, true);
    burst(.026, .11, 1050, 460, .15, .002, 3);
    burst(.119, .093, 1750, 690, .13, .003, 2);
  } else if (cue === 'vent') {
    burst(0, .65, 3200, 930, .067, .032);
    burst(.035, .56, 825, 380, .085, .086);
  } else if (cue === 'lift') {
    burst(0, .87, 92, 46, .37, .085, .7, true);
    burst(.06, .56, 240, 720, .08, .07);
  } else if (cue === 'open' || cue === 'close') {
    const opening = cue === 'open';
    burst(0, .27, opening ? 440 : 1450, opening ? 1600 : 340, .072, .042);
    burst(opening ? .02 : .11, .12, 540, 215, .21, .003, 1.5);
  } else if (cue === 'switch' || cue === 'catch') {
    burst(0, .065, 1550, 610, .16, .002, 1.4);
    burst(.04, .097, 415, 230, .23, .003, 1.7);
    if (cue === 'catch') burst(.11, .055, 1150, 520, .095, .002);
  } else if (cue === 'hover') {
    burst(0, .052, 1080, 750, .055, .004, 1.6);
  } else if (cue === 'click' || cue === 'lock') {
    burst(0, .046, 2700, 1350, .18, .0015, 1.8);
    burst(.004, .085, 640, 290, .31, .003, 2);
    burst(.032, .036, 1700, 850, .09, .002);
    if (cue === 'lock') burst(.075, .24, 280, 110, .27, .005, 1, true);
  } else if (cue === 'pass') {
    burst(0, 1.25, 135, 48, .17, .26, 1.1, true);
    burst(.05, .9, 460, 1250, .044, .18);
  } else {
    const flip = cue === 'flip';
    burst(0, flip ? .42 : .26, 680, 2350, .076, .065);
    burst(.04, flip ? .44 : .24, 2100, 360, .055, .067);
    if (flip) burst(.21, .115, 530, 230, .18, .004, 1.3);
  }
}

export function createSpaceAudio(): SpaceAudioController {
  let graph: AudioGraph | null = null;
  let enabled = false;
  let disposed = false;
  let prevArmRetract = 0;
  let prevIgnition = 0;
  let timeAcc = 0;

  const ensureGraph = (): AudioGraph | null => {
    if (disposed) return null;
    if (!graph) {
      try {
        graph = buildAudioGraph();
      } catch {
        return null;
      }
    }
    return graph;
  };

  let lastSound = -Infinity;
  let lastStage = -1;
  let lastStageTime = -Infinity;
  let lastHover = -Infinity;
  let lastStop = -1;
  let lastIgnition = -Infinity;
  const play = (cue: SoundCue) => {
    if (!graph || !enabled || disposed || document.hidden) return;
    const now = graph.ctx.currentTime;
    if (cue === 'hover') {
      if (now - lastHover > .32 && now - lastSound > .2) {
        lastHover = now;
        foley(graph, cue);
      }
      return;
    }
    if (now - lastSound < .065) return;
    lastSound = now;
    foley(graph, cue);
  };
  const quietScene = () => {
    if (!graph) return;
    const now = graph.ctx.currentTime;
    graph.sceneGateGain.gain.setTargetAtTime(0, now, .045);
    graph.cabin.gain.setTargetAtTime(0, now, .06);
  };

  const toggle = (): boolean => {
    if (disposed) return false;
    const g = ensureGraph();
    if (!g) return false;

    enabled = !enabled;
    const now = g.ctx.currentTime;

    if (enabled) {
      if (g.ctx.state === 'suspended') {
        void g.ctx.resume().catch(() => {});
      }
      g.masterGain.gain.cancelScheduledValues(now);
      g.masterGain.gain.setTargetAtTime(0.36, now, 0.018);
    } else {
      g.masterGain.gain.cancelScheduledValues(now);
      g.masterGain.gain.setTargetAtTime(0, now, 0.012);
      quietScene();
    }

    return enabled;
  };

  const update = (state: SpaceAudioState): void => {
    const dt = Math.max(0.001, state.dt);
    const toPad = clamp01(state.toPad);
    const armRetract = clamp01(state.armRetract);
    const ignition = clamp01(state.ignition);
    const thrustPower = clamp01(state.thrustPower);
    const liftoff = clamp01(state.liftoff);
    const spaceFactor = clamp01(state.spaceFactor ?? 0);
    const scrollVel = Math.min(3.5, Math.abs(state.scrollVelocity));

    const armSpeed = Math.min(1, Math.abs(armRetract - prevArmRetract) / (dt * 2.4));
    const crossedIgnition = prevIgnition < 0.08 && ignition >= 0.08;
    prevArmRetract = armRetract;
    prevIgnition = ignition;

    if (!graph || !enabled || disposed || graph.ctx.state === 'closed') return;

    timeAcc += dt;
    const now = graph.ctx.currentTime;

    const stage = state.progress < .103 ? 0 : state.progress < .128 ? 1 :
      state.progress < .196 ? 2 : state.progress < .35 ? 3 : state.progress < .43 ? 4 :
      state.progress < .56 ? 5 : state.progress < .79 ? 6 : state.progress < .95 ? 7 : 8;
    const stop = Math.round(state.tourIndex);
    if (lastStage >= 0 && stage > lastStage && now - lastStageTime > .28) {
      lastStageTime = now;
      play(stage === 1 ? 'dock' : stage === 2 || stage === 4 ? 'vent' :
        stage === 3 ? 'lift' : stage === 8 ? 'open' : 'pass');
    }
    else if (lastStop >= 0 && stop !== lastStop) play('slide');
    lastStage = stage;
    lastStop = stop;
    graph.cabin.gain.setTargetAtTime(.085 * clamp01(scrollVel * 7) * (1 - .8 * thrustPower + .8 * spaceFactor), now, .12);

    const launchIn = clamp01((toPad - 0.65) / 0.35);
    const launchOut = 1 - clamp01(spaceFactor / 0.55);
    const launchGate = launchIn * launchOut;

    // Hard scene gate ensures mathematical silence everywhere outside the launchpad launching scene
    graph.sceneGateGain.gain.setTargetAtTime(launchGate > 0.005 ? 1 : 0, now, 0.08);

    if (crossedIgnition && launchGate > 0.05 && now - lastIgnition > 1.2) {
      lastIgnition = now;
      triggerIgnitionThump(graph);
    }

    // Subtle organic turbulence shimmer for exhaust realism
    const flutter =
      0.92 +
      0.08 * Math.sin(timeAcc * 17.3) +
      0.05 * Math.sin(timeAcc * 31.7 + 1.4);

    const altitudeThin = (1 - Math.pow(liftoff, 2.0) * 0.42) * launchOut;
    const rocketActive = Math.max(ignition * 0.65, thrustPower) * launchGate;

    // Pre-launch cryogenic venting hiss & pneumatic gantry arm retract (only right on the launchpad)
    const cryoLevel = launchGate * (1 - thrustPower * 0.85) * 0.045;
    graph.cryoGain.gain.setTargetAtTime(cryoLevel, now, 0.1);
    graph.cryoFilter.frequency.setTargetAtTime(2100 + Math.sin(timeAcc * 3.2) * 320, now, 0.14);

    const gantryLevel = launchGate * armSpeed * (1 - thrustPower) * 0.09;
    graph.gantryGain.gain.setTargetAtTime(gantryLevel, now, 0.07);
    graph.gantryFilter.frequency.setTargetAtTime(420 + armRetract * 380, now, 0.1);

    // Layered Rocket Thruster Roar (strictly 0 outside launchpad launching scene)
    const subDrive = rocketActive * (0.65 + liftoff * 0.35) * altitudeThin;
    graph.subNoiseGain.gain.setTargetAtTime(subDrive * 0.92 * flutter, now, 0.06);
    graph.subNoiseFilter.frequency.setTargetAtTime(
      68 + thrustPower * 155 + liftoff * 40,
      now,
      0.08
    );

    graph.subOsc.frequency.setTargetAtTime(36 + thrustPower * 16 + liftoff * 6, now, 0.09);
    graph.subOscGain.gain.setTargetAtTime(subDrive * 0.28, now, 0.07);

    const roarDrive = rocketActive * altitudeThin;
    graph.roarGain.gain.setTargetAtTime(roarDrive * 0.54 * flutter, now, 0.065);
    graph.roarFilter.frequency.setTargetAtTime(
      240 + thrustPower * 1150 + scrollVel * 180 - Math.pow(liftoff, 2.0) * 480,
      now,
      0.085
    );
    graph.roarBodyFilter.frequency.setTargetAtTime(140 + thrustPower * 120, now, 0.1);

    const crackleDrive = Math.pow(rocketActive, 1.35) * (0.85 + Math.min(0.4, scrollVel * 0.18));
    graph.crackleGain.gain.setTargetAtTime(
      crackleDrive * 0.22 * (1 - Math.pow(liftoff, 2.0) * 0.55) * launchOut,
      now,
      0.06
    );
    graph.flutterGain.gain.setTargetAtTime(crackleDrive * 0.04 * launchOut, now, 0.06);
    graph.crackleFilter.frequency.setTargetAtTime(
      1400 + thrustPower * 1650 - liftoff * 400,
      now,
      0.09
    );
  };

  const isEnabled = (): boolean => enabled;
  const resume = () => {
    if (enabled && graph?.ctx.state === 'suspended' && !document.hidden) {
      void graph.ctx.resume().catch(() => {});
    }
  };
  const visibility = () => {
    if (document.hidden && graph) {
      quietScene();
      void graph.ctx.suspend().catch(() => {});
    } else resume();
  };
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pointerdown', resume);
  window.addEventListener('keydown', resume);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('pointerdown', resume);
    window.removeEventListener('keydown', resume);
    enabled = false;
    if (!graph) return;
    const g = graph;
    graph = null;

    for (const src of g.sources) {
      try {
        src.stop();
      } catch {
        // Already stopped
      }
      try {
        src.disconnect();
      } catch {
        // Already disconnected
      }
    }
    void g.ctx.close().catch(() => {});
  };

  return { toggle, isEnabled, update, dispose, play, quietScene };
}

// One mixer per page, shared by the launch, project deck and sound control.
export const siteAudio = createSpaceAudio();
