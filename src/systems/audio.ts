/**
 * Procedural audio (Web Audio) — no external files needed.
 *  - footsteps (per surface), landing thud
 *  - map ambience: wind, gorge water, industrial hum, birds (day), crickets (night), distant clanks
 *  - flight wind
 */
import type { PlayerState } from "./gx";
import type { DayInfo } from "./daycycle";

type Surface = "concrete" | "metal" | "gravel" | "water" | "grass";

export function surfaceAt(s: PlayerState): Surface {
  if (s.y > 22) return "metal"; // expansion decks
  if (s.y < -2.8 && s.z < -92 && s.z > -135) return "water";
  if (s.z < -140 || s.x > -118) return s.y < 0 ? "gravel" : "grass";
  if (s.y < -9) return "metal";
  if (s.z > -100 && s.z < -60 && s.y > 5) return "metal";
  return "concrete";
}

class AudioSys {
  ctx: AudioContext | null = null;
  master!: GainNode;
  sfx!: GainNode;
  amb!: GainNode;
  noise!: AudioBuffer;
  wind!: GainNode;
  windFilter!: BiquadFilterNode;
  fly!: GainNode;
  flyFilter!: BiquadFilterNode;
  water!: GainNode;
  hum!: GainNode;
  crickets!: GainNode;
  vols = { master: 0.8, sfx: 1, ambient: 0.8 };
  stepDist = 0;
  wasGrounded = true;
  lastVy = 0;
  nextBird = 2;
  nextClank = 6;
  t = 0;

  start() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.sfx = ctx.createGain();
    this.amb = ctx.createGain();
    this.sfx.connect(this.master);
    this.amb.connect(this.master);
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp);
    comp.connect(ctx.destination);
    this.applyVolumes();

    // noise buffer (pinkish)
    const len = ctx.sampleRate * 3;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    }

    const loopNoise = () => {
      const s = ctx.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      s.loopStart = Math.random() * 1.5;
      s.start();
      return s;
    };

    // wind
    {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = 520;
      const g = ctx.createGain();
      g.gain.value = 0;
      loopNoise().connect(f);
      f.connect(g);
      g.connect(this.amb);
      this.wind = g;
      this.windFilter = f;
    }
    // flight wind
    {
      const f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = 500;
      f.Q.value = 0.7;
      const g = ctx.createGain();
      g.gain.value = 0;
      loopNoise().connect(f);
      f.connect(g);
      g.connect(this.sfx);
      this.fly = g;
      this.flyFilter = f;
    }
    // gorge water
    {
      const f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = 850;
      f.Q.value = 0.5;
      const f2 = ctx.createBiquadFilter();
      f2.type = "highpass";
      f2.frequency.value = 250;
      const g = ctx.createGain();
      g.gain.value = 0;
      loopNoise().connect(f);
      f.connect(f2);
      f2.connect(g);
      g.connect(this.amb);
      this.water = g;
    }
    // industrial hum
    {
      const g = ctx.createGain();
      g.gain.value = 0;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 190;
      for (const [fr, type] of [
        [50, "sawtooth"],
        [50.6, "sawtooth"],
        [100.3, "triangle"],
      ] as [number, OscillatorType][]) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = fr;
        const og = ctx.createGain();
        og.gain.value = type === "triangle" ? 0.25 : 0.5;
        o.connect(og);
        og.connect(lp);
        o.start();
      }
      lp.connect(g);
      g.connect(this.amb);
      this.hum = g;
    }
    // crickets
    {
      const g = ctx.createGain();
      g.gain.value = 0;
      const o = ctx.createOscillator();
      o.frequency.value = 4300;
      const am = ctx.createGain();
      am.gain.value = 0;
      const lfo = ctx.createOscillator();
      lfo.type = "square";
      lfo.frequency.value = 11;
      const lg = ctx.createGain();
      lg.gain.value = 0.5;
      const lfo2 = ctx.createOscillator();
      lfo2.frequency.value = 0.7;
      const lg2 = ctx.createGain();
      lg2.gain.value = 0.5;
      lfo.connect(lg);
      lg.connect(am.gain);
      lfo2.connect(lg2);
      lg2.connect(am.gain);
      o.connect(am);
      am.connect(g);
      g.connect(this.amb);
      o.start();
      lfo.start();
      lfo2.start();
      this.crickets = g;
    }
  }

  setVolumes(v: { master: number; sfx: number; ambient: number }) {
    this.vols = v;
    this.applyVolumes();
  }
  private applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.vols.master, t, 0.05);
    this.sfx.gain.setTargetAtTime(this.vols.sfx, t, 0.05);
    this.amb.gain.setTargetAtTime(this.vols.ambient, t, 0.05);
  }

  private burst(opts: { freq: number; q?: number; type?: BiquadFilterType; dur: number; gain: number; delay?: number; pan?: number }) {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime + (opts.delay || 0);
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = opts.type || "bandpass";
    f.frequency.value = opts.freq;
    f.Q.value = opts.q ?? 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(opts.gain, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.dur);
    s.connect(f);
    f.connect(g);
    let out: AudioNode = g;
    if (opts.pan !== undefined && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = opts.pan;
      g.connect(p);
      out = p;
    }
    out.connect(this.sfx);
    s.start(t0, Math.random() * 2);
    s.stop(t0 + opts.dur + 0.05);
  }
  private tone(freq: number, dur: number, gain: number, type: OscillatorType = "sine", delay = 0, to?: AudioNode, slideTo?: number) {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + Math.min(0.02, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(to || this.sfx);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  step(surface: Surface, running: boolean, side: number) {
    if (!this.ctx) return;
    const v = running ? 1.35 : 1;
    const pan = side * 0.18;
    const j = 0.9 + Math.random() * 0.25;
    switch (surface) {
      case "metal":
        this.burst({ freq: 2200 * j, q: 1.2, dur: 0.07, gain: 0.22 * v, pan });
        this.tone(330 * j, 0.18, 0.09 * v, "triangle");
        this.tone(560 * j, 0.14, 0.05 * v, "sine");
        this.tone(80, 0.1, 0.18 * v, "sine");
        break;
      case "gravel":
        for (let i = 0; i < 4; i++)
          this.burst({ freq: 3200 * j, q: 0.7, type: "highpass", dur: 0.05, gain: 0.1 * v, delay: i * 0.02 + Math.random() * 0.015, pan });
        this.burst({ freq: 380, q: 0.8, type: "lowpass", dur: 0.1, gain: 0.2 * v, pan });
        break;
      case "grass":
        this.burst({ freq: 1500 * j, q: 0.6, dur: 0.12, gain: 0.12 * v, pan });
        this.burst({ freq: 260, type: "lowpass", dur: 0.1, gain: 0.16 * v, pan });
        break;
      case "water":
        this.burst({ freq: 1100 * j, q: 1.6, dur: 0.22, gain: 0.2 * v, pan });
        this.burst({ freq: 2600, q: 1, dur: 0.1, gain: 0.08 * v, delay: 0.04, pan });
        this.tone(220 * j, 0.12, 0.05, "sine", 0, undefined, 120);
        break;
      default:
        this.burst({ freq: 700 * j, q: 0.9, type: "lowpass", dur: 0.09, gain: 0.3 * v, pan });
        this.burst({ freq: 2400, q: 0.8, dur: 0.035, gain: 0.07 * v, pan });
        this.tone(95 * j, 0.1, 0.2 * v, "sine");
    }
  }

  land(power: number, surface: Surface) {
    if (!this.ctx) return;
    const p = Math.min(1, power / 12);
    this.burst({ freq: 500, type: "lowpass", dur: 0.18, gain: 0.35 * p + 0.1 });
    this.tone(70, 0.22, 0.35 * p + 0.1, "sine");
    if (surface === "metal") this.tone(260, 0.3, 0.12 * p, "triangle");
  }

  chirp() {
    const ctx = this.ctx!;
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) {
      pan.pan.value = Math.random() * 2 - 1;
      pan.connect(this.amb);
    }
    const base = 2600 + Math.random() * 2200;
    const n = 2 + Math.floor(Math.random() * 4);
    const gap = 0.09 + Math.random() * 0.06;
    for (let i = 0; i < n; i++) {
      this.tone(base * (1 + (i % 2) * 0.12), 0.08, 0.05, "sine", i * gap, pan || this.amb, base * (1.3 + Math.random() * 0.3));
    }
  }

  update(dt: number, s: PlayerState, day: DayInfo, speedSettings: { walk: number }) {
    if (!this.ctx) return;
    this.t += dt;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const surface = surfaceAt(s);

    // ---- footsteps / landing
    const hs = Math.hypot(s.vx, s.vz);
    if (s.playing && !s.flying) {
      if (s.grounded) {
        if (!this.wasGrounded && this.lastVy < -4) this.land(-this.lastVy, surface);
        if (hs > 0.8) {
          this.stepDist += hs * dt;
          const stride = hs > speedSettings.walk * 1.25 ? 2.7 : 2.05;
          if (this.stepDist >= stride) {
            this.stepDist = 0;
            this.step(surface, hs > speedSettings.walk * 1.25, Math.random() > 0.5 ? 1 : -1);
          }
        } else this.stepDist = Math.max(this.stepDist, 1.4);
      }
      this.wasGrounded = s.grounded;
      this.lastVy = s.vy;
    } else {
      this.wasGrounded = true;
      this.lastVy = 0;
    }

    // ---- wind & flight whoosh
    const speed3 = Math.hypot(s.vx, s.vy, s.vz);
    const falling = !s.flying && !s.grounded && s.vy < -6 ? Math.min(1, (-s.vy - 6) / 14) : 0;
    const flyAmt = s.playing ? (s.flying ? Math.min(1, speed3 / 26) : falling) : 0;
    this.fly.gain.setTargetAtTime(flyAmt * 0.55 + (s.flying ? 0.04 : 0), now, 0.15);
    this.flyFilter.frequency.setTargetAtTime(350 + speed3 * 55 + falling * 600, now, 0.15);

    const high = Math.min(1, Math.max(0, (s.y - 4) / 30));
    const windBase = (0.06 + 0.07 * Math.sin(this.t * 0.31) ** 2 + 0.1 * high) * (0.7 + 0.5 * day.night);
    this.wind.gain.setTargetAtTime(s.playing || !s.active ? windBase : windBase * 0.5, now, 0.5);
    this.windFilter.frequency.setTargetAtTime(380 + 260 * Math.sin(this.t * 0.2) ** 2 + high * 400, now, 0.5);

    // ---- zone based layers
    const dGorge = Math.hypot(s.x + 152, s.z + 112) / 70;
    const gorgeAmt = Math.max(0, 1 - dGorge) * (s.y < 2 ? 1 : 0.55);
    this.water.gain.setTargetAtTime(gorgeAmt * gorgeAmt * 0.32 + (surface === "water" ? 0.08 : 0), now, 0.6);

    const dInd = Math.min(Math.hypot(s.x + 153, s.z + 38) / 55, Math.hypot(s.x + 168, s.z + 85) / 45);
    const underground = s.y < -8 ? 0.7 : 0;
    this.hum.gain.setTargetAtTime(Math.max(0, 1 - dInd) * 0.07 + underground * 0.12, now, 0.6);

    const forest = Math.min(1, Math.max(0, (Math.max(-s.z - 120, 0) / 60 + Math.max(s.x + 125, 0) / 25) * 0.7 + 0.25));
    this.crickets.gain.setTargetAtTime(day.night * forest * 0.035, now, 1);

    // ---- occasional birds (day) and clanks
    if (this.t > this.nextBird) {
      this.nextBird = this.t + 3 + Math.random() * 8;
      if (day.daylight > 0.4 && s.y > -8 && Math.random() < forest + 0.3) this.chirp();
    }
    if (this.t > this.nextClank) {
      this.nextClank = this.t + 7 + Math.random() * 14;
      if (dInd < 1.2 && s.playing) {
        const far = Math.random() * 0.5 + 0.5;
        this.burst({ freq: 180 + Math.random() * 120, q: 4, dur: 0.5, gain: 0.05 * far, pan: Math.random() * 2 - 1 });
        this.tone(110 + Math.random() * 60, 0.4, 0.06 * far, "triangle");
      }
    }
  }
}

export const audio = new AudioSys();
