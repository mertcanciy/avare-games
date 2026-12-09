// Procedural Web Audio sound engine for Drift (zero external audio files).
// Synthesises a tuned street-car exhaust (RPM-tracked), turbo spool + BOV
// flutter, exhaust backfire pops, slip-modulated tyre screech, N2O jet roar,
// and crisp event chimes. Balanced to sit cleanly under the background song.

import { keepAudioContextUnlocked } from "../shared/input";

type Ctx = AudioContext;

export interface AudioFrame {
  rpm: number;
  throttle: boolean;
  boost: number;
  /** 0..1 tyre slide intensity */
  tireSlip: number;
  speed: number;
  nitro: boolean;
  active: boolean;
}

function makeNoiseBuffer(ctx: Ctx, secs = 2): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * secs);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

function makeClipCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 512;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const denom = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive) / denom;
  }
  return curve;
}

export class DriftAudio {
  private ctx: Ctx | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private unlock: (() => void) | null = null;
  private muted = false;

  // continuous engine nodes
  private oscMain: OscillatorNode | null = null;
  private oscHarm: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private engFilter: BiquadFilterNode | null = null;
  private engGain: GainNode | null = null;

  // turbo spool
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;

  // tyre screech
  private tireFilter1: BiquadFilterNode | null = null;
  private tireFilter2: BiquadFilterNode | null = null;
  private tireGain: GainNode | null = null;

  // nitrous jet
  private nitroGain: GainNode | null = null;
  private nitroFilter: BiquadFilterNode | null = null;

  private sources: AudioScheduledSourceNode[] = [];

  private ensure(): Ctx | null {
    if (this.ctx) return this.ctx;
    if (typeof window === "undefined") return null;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;

    const ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.42;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    master.connect(comp).connect(ctx.destination);

    const noiseBuf = makeNoiseBuffer(ctx, 2);

    // ---- engine (inline-6 / tuned JDM exhaust) ----
    const engMix = ctx.createGain();
    engMix.gain.value = 0.5;

    const oscMain = ctx.createOscillator();
    oscMain.type = "sawtooth";
    oscMain.frequency.value = 55;
    const gMain = ctx.createGain();
    gMain.gain.value = 0.55;
    oscMain.connect(gMain).connect(engMix);

    const oscHarm = ctx.createOscillator();
    oscHarm.type = "triangle";
    oscHarm.frequency.value = 110;
    const gHarm = ctx.createGain();
    gHarm.gain.value = 0.38;
    oscHarm.connect(gHarm).connect(engMix);

    const oscSub = ctx.createOscillator();
    oscSub.type = "sine";
    oscSub.frequency.value = 28;
    const gSub = ctx.createGain();
    gSub.gain.value = 0.45;
    oscSub.connect(gSub).connect(engMix);

    const shaper = ctx.createWaveShaper();
    shaper.curve = makeClipCurve(2.4);
    shaper.oversample = "2x";

    const engFilter = ctx.createBiquadFilter();
    engFilter.type = "lowpass";
    engFilter.frequency.value = 420;
    engFilter.Q.value = 1.6;

    const engGain = ctx.createGain();
    engGain.gain.value = 0;

    engMix.connect(shaper).connect(engFilter).connect(engGain).connect(master);
    oscMain.start();
    oscHarm.start();
    oscSub.start();

    // ---- turbo spool whine ----
    const turboOsc = ctx.createOscillator();
    turboOsc.type = "sine";
    turboOsc.frequency.value = 1500;
    const turboGain = ctx.createGain();
    turboGain.gain.value = 0;
    turboOsc.connect(turboGain).connect(master);
    turboOsc.start();

    // ---- tyre screech (dual resonant bandpass over noise) ----
    const tireSrc = ctx.createBufferSource();
    tireSrc.buffer = noiseBuf;
    tireSrc.loop = true;

    const tireFilter1 = ctx.createBiquadFilter();
    tireFilter1.type = "bandpass";
    tireFilter1.frequency.value = 1100;
    tireFilter1.Q.value = 5.5;

    const tireFilter2 = ctx.createBiquadFilter();
    tireFilter2.type = "bandpass";
    tireFilter2.frequency.value = 2250;
    tireFilter2.Q.value = 8.0;

    const tireGain = ctx.createGain();
    tireGain.gain.value = 0;

    tireSrc.connect(tireFilter1).connect(tireGain);
    tireSrc.connect(tireFilter2).connect(tireGain);
    tireGain.connect(master);
    tireSrc.start();

    // ---- nitrous jet roar ----
    const nitroSrc = ctx.createBufferSource();
    nitroSrc.buffer = noiseBuf;
    nitroSrc.loop = true;

    const nitroFilter = ctx.createBiquadFilter();
    nitroFilter.type = "bandpass";
    nitroFilter.frequency.value = 480;
    nitroFilter.Q.value = 1.1;

    const nitroGain = ctx.createGain();
    nitroGain.gain.value = 0;
    nitroSrc.connect(nitroFilter).connect(nitroGain).connect(master);
    nitroSrc.start();

    this.ctx = ctx;
    this.master = master;
    this.noiseBuf = noiseBuf;
    this.oscMain = oscMain;
    this.oscHarm = oscHarm;
    this.oscSub = oscSub;
    this.engFilter = engFilter;
    this.engGain = engGain;
    this.turboOsc = turboOsc;
    this.turboGain = turboGain;
    this.tireFilter1 = tireFilter1;
    this.tireFilter2 = tireFilter2;
    this.tireGain = tireGain;
    this.nitroFilter = nitroFilter;
    this.nitroGain = nitroGain;
    this.sources = [oscMain, oscHarm, oscSub, turboOsc, tireSrc, nitroSrc];
    this.unlock = keepAudioContextUnlocked(ctx);
    return ctx;
  }

  warm() {
    this.ensure();
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
  }

  isMuted() {
    return this.muted;
  }

  update(f: AudioFrame) {
    if (!f.active) {
      if (this.ctx && this.engGain && this.tireGain && this.turboGain && this.nitroGain) {
        const t = this.ctx.currentTime;
        this.engGain.gain.setTargetAtTime(0, t, 0.08);
        this.tireGain.gain.setTargetAtTime(0, t, 0.06);
        this.turboGain.gain.setTargetAtTime(0, t, 0.06);
        this.nitroGain.gain.setTargetAtTime(0, t, 0.06);
      }
      return;
    }
    const ctx = this.ctx;
    if (!ctx || !this.oscMain || !this.oscHarm || !this.oscSub || !this.engFilter || !this.engGain) return;
    if (ctx.state === "suspended" && !this.muted) void ctx.resume();

    const t = ctx.currentTime;
    const rpmNorm = Math.max(0, Math.min(1, (f.rpm - 1000) / 7400));
    const baseFreq = 26 + (f.rpm / 60) * 1.48;

    this.oscMain.frequency.setTargetAtTime(baseFreq, t, 0.025);
    this.oscHarm.frequency.setTargetAtTime(baseFreq * 2.008, t, 0.025);
    this.oscSub.frequency.setTargetAtTime(baseFreq * 0.5, t, 0.025);

    const load = f.nitro ? 1.15 : f.throttle ? 1.0 : 0.42;
    this.engFilter.frequency.setTargetAtTime(340 + rpmNorm * 2300 * load, t, 0.035);
    this.engGain.gain.setTargetAtTime(0.085 + rpmNorm * 0.13 * load, t, 0.04);

    if (this.turboOsc && this.turboGain) {
      this.turboOsc.frequency.setTargetAtTime(1450 + f.boost * 3100, t, 0.05);
      this.turboGain.gain.setTargetAtTime(Math.max(0, f.boost - 0.15) * 0.036, t, 0.05);
    }

    if (this.tireFilter1 && this.tireFilter2 && this.tireGain) {
      const slip = Math.max(0, Math.min(1, f.tireSlip));
      const spdFactor = Math.min(1, f.speed / 28);
      this.tireFilter1.frequency.setTargetAtTime(920 + slip * 380 + spdFactor * 160, t, 0.04);
      this.tireFilter2.frequency.setTargetAtTime(1980 + slip * 540, t, 0.04);
      this.tireGain.gain.setTargetAtTime(slip * 0.19 * (0.4 + spdFactor * 0.6), t, 0.035);
    }

    if (this.nitroFilter && this.nitroGain) {
      this.nitroFilter.frequency.setTargetAtTime(f.nitro ? 640 + rpmNorm * 320 : 380, t, 0.05);
      this.nitroGain.gain.setTargetAtTime(f.nitro ? 0.24 : 0, t, 0.045);
    }
  }

  /** Classic JDM turbo blow-off valve flutter ("psshhh-tututu"). */
  triggerBov() {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuf || this.muted || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(3200, t);
    bp.frequency.exponentialRampToValueAtTime(1400, t + 0.26);
    bp.Q.value = 3.2;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.14, t + 0.02);
    g.gain.linearRampToValueAtTime(0.04, t + 0.08);
    g.gain.linearRampToValueAtTime(0.09, t + 0.13);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);

    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.3);
  }

  /** Exhaust backfire pop on upshift / high-RPM lift. */
  triggerBackfire() {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuf || this.muted || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(680, t);
    lp.frequency.exponentialRampToValueAtTime(120, t + 0.09);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.28, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);

    src.connect(lp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.12);
  }

  /** Crisp checkpoint chime. */
  playGate() {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.muted || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(587.3, t); // D5
    osc.frequency.setValueAtTime(880, t + 0.06); // A5
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.14, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.24);
  }

  /** Style bonus / combo bank chime. */
  playBonus(high = false) {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.muted || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const notes = high ? [659.25, 880, 1174.66] : [523.25, 783.99];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t + i * 0.055);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.12, t + i * 0.055);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.055 + 0.18);
      osc.connect(g).connect(this.master!);
      osc.start(t + i * 0.055);
      osc.stop(t + i * 0.055 + 0.2);
    });
  }

  /** Wall impact or cone thud. */
  playImpact(intensity: number) {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuf || this.muted || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const vol = Math.min(0.35, 0.08 + intensity * 0.022);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(340 + intensity * 20, t);
    lp.frequency.exponentialRampToValueAtTime(75, t + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    src.connect(lp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.2);
  }

  dispose() {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.sources = [];
    this.unlock?.();
    this.unlock = null;
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.noiseBuf = null;
    if (ctx) void ctx.close();
  }
}
