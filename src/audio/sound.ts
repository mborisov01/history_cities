// Procedural sound (Web Audio, no audio files): ambience by terrain, footsteps, short stings for game events
// and directional "hint" sounds of undiscovered hidden places (camel bells, drums, herds, birds).
// The AudioContext starts on the first user gesture (browsers block sound before that).

import type { HiddenKind } from "../data/hiddenPlaces";
import type { TransportKind } from "../game/progress";
import type { TerrainKind } from "../world/terrain";

const STORAGE_KEY = "history-cities:sound";

export type SoundState = {
  dt: number;
  terrain: TerrainKind | null; // null = on water
  /** Distance to the nearest river in km (Infinity if far). */
  riverKm: number;
  onWater: boolean;
  inCity: boolean;
  altitudeKm: number; // camera height
  movingKmS: number; // how fast the traveller actually moves (0 = standing)
  transport: TransportKind;
  running: boolean;
  /** Undiscovered places that can be sensed: pan −1…1 (left…right on screen), gain 0…1 (closer = louder). */
  hints: { id: string; kind: HiddenKind; pan: number; gain: number }[];
};

type HintVoice = { gain: GainNode; pan: StereoPannerNode; next: number; seen: boolean };

/** D minor pentatonic-ish notes for the lyre (Hz). */
const LYRE = [146.83, 174.61, 220, 261.63, 293.66, 349.23, 440, 523.25, 587.33];

export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private enabledFlag = true;
  private white!: AudioBuffer;
  private brown!: AudioBuffer;
  // ambience layers
  private wind!: { gain: GainNode; filter: BiquadFilterNode };
  private river!: { lap: GainNode; flow: GainNode };
  private riverLevel = 0;
  private sea!: { gain: GainNode };
  private crowd!: { gain: GainNode; filter: BiquadFilterNode };
  private birdLevel = 0;
  private cityLevel = 0;
  private time = 0;
  private stepClock = 0;
  private stepIndex = 0;
  private hintVoices = new Map<string, HintVoice>();

  constructor() {
    try {
      this.enabledFlag = localStorage.getItem(STORAGE_KEY) !== "off";
    } catch {
      // doesn't matter
    }
    const unlock = () => {
      this.start();
      if (this.ctx?.state === "suspended") void this.ctx.resume();
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
  }

  get enabled() {
    return this.enabledFlag;
  }

  set enabled(on: boolean) {
    this.enabledFlag = on;
    try {
      localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
    } catch {
      // doesn't matter
    }
    if (this.ctx) this.master.gain.setTargetAtTime(on ? 0.8 : 0, this.ctx.currentTime, 0.1);
  }

  // ---------- Setup ----------

  private start() {
    if (this.ctx) return;
    const ctx = new AudioContext();
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.enabledFlag ? 0.8 : 0;
    this.master.connect(comp);

    // noise buffers (6 s, looped)
    const len = ctx.sampleRate * 6;
    this.white = ctx.createBuffer(1, len, ctx.sampleRate);
    this.brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const w = this.white.getChannelData(0);
    const b = this.brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      w[i] = Math.random() * 2 - 1;
      last = (last + 0.02 * w[i]) / 1.02;
      b[i] = last * 3.5;
    }
    // make the brown noise loop seamlessly: no jump between the end and the start (that was a click every loop),
    // and no DC offset
    const drift = b[len - 1] - b[0];
    let mean = 0;
    for (let i = 0; i < len; i++) {
      b[i] -= (drift * i) / (len - 1);
      mean += b[i] / len;
    }
    for (let i = 0; i < len; i++) b[i] -= mean;

    // wind: brown noise through a wandering band-pass
    {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 500;
      filter.Q.value = 0.9;
      const gain = this.layer(this.brown, filter);
      this.wind = { gain, filter };
    }
    // river (the Euphrates and the Nile are wide and slow — they don't roar):
    //   flow — a soft, distant wash of moving water;  lap — small waves lapping at the bank (modulated in update)
    {
      const flowLp = ctx.createBiquadFilter();
      flowLp.type = "lowpass";
      flowLp.frequency.value = 700;
      const flowHp = ctx.createBiquadFilter();
      flowHp.type = "highpass";
      flowHp.frequency.value = 120;
      flowLp.connect(flowHp);
      const flow = this.layer(this.brown, flowLp, flowHp);
      const lapBp = ctx.createBiquadFilter();
      lapBp.type = "bandpass";
      lapBp.frequency.value = 1100;
      lapBp.Q.value = 0.6;
      const lap = this.layer(this.white, lapBp);
      this.river = { lap, flow };
    }
    // sea: brown noise, low-passed; the surf swell is a slow gain modulation (in update)
    {
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 600;
      this.sea = { gain: this.layer(this.brown, lp) };
    }
    // city murmur: mid-band noise with an irregular amplitude (voices in the distance)
    {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 650;
      filter.Q.value = 1.4;
      this.crowd = { gain: this.layer(this.brown, filter), filter };
    }
  }

  /** A looped noise source → filters → gain (starting silent) → master. */
  private layer(buffer: AudioBuffer, first: AudioNode, last: AudioNode = first) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(first);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    last.connect(gain);
    gain.connect(this.master);
    src.start(0, Math.random() * 2);
    return gain;
  }

  // ---------- Building blocks ----------

  /** A plucked string (lyre-like): two partials with a fast attack and a long decay. */
  private pluck(freq: number, at: number, volume = 0.18, out: AudioNode = this.master) {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(volume, at + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0008, at + 1.6);
    g.connect(out);
    for (const [mult, type, v] of [[1, "triangle", 1], [2, "sine", 0.35], [3, "sine", 0.12]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq * mult;
      const pg = ctx.createGain();
      pg.gain.value = v;
      o.connect(pg).connect(g);
      o.start(at);
      o.stop(at + 1.7);
    }
  }

  /** A frame drum: a pitch-dropping sine thump plus a little noise slap. */
  private drum(at: number, volume = 0.5, pitch = 110, out: AudioNode = this.master) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(pitch, at);
    o.frequency.exponentialRampToValueAtTime(pitch * 0.5, at + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(volume, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.5);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + 0.55);
    this.noiseBurst(at, 0.05, 1800, volume * 0.25, out);
  }

  /** A short filtered noise burst (footsteps, slaps, crackles). */
  private noiseBurst(at: number, length: number, freq: number, volume: number, out: AudioNode = this.master, type: BiquadFilterType = "lowpass") {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.white;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(volume, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + length);
    src.connect(f).connect(g).connect(out);
    src.start(at, Math.random() * 2, length + 0.02);
  }

  /** A small metal bell: inharmonic partials, used for camel bells and coins. */
  private bell(freq: number, at: number, volume: number, decay = 0.5, out: AudioNode = this.master) {
    const ctx = this.ctx!;
    for (const [mult, v] of [[1, 1], [2.76, 0.5], [5.4, 0.25]]) {
      const o = ctx.createOscillator();
      o.frequency.value = freq * mult;
      const g = ctx.createGain();
      g.gain.setValueAtTime(volume * v, at);
      g.gain.exponentialRampToValueAtTime(0.0005, at + decay / mult ** 0.3);
      o.connect(g).connect(out);
      o.start(at);
      o.stop(at + decay + 0.05);
    }
  }

  /** A bird chirp: a quick sine sweep. */
  private chirp(at: number, volume: number, out: AudioNode = this.master) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const f0 = 2600 + Math.random() * 2000;
    const len = 0.04 + Math.random() * 0.08;
    o.frequency.setValueAtTime(f0, at);
    o.frequency.exponentialRampToValueAtTime(f0 * (Math.random() < 0.5 ? 1.5 : 0.7), at + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(volume, at + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0005, at + len);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + len + 0.02);
  }

  /** A tiny bubble: a very short, quiet rising sine — many of them make the trickle of water. */
  private bubble(at: number, volume: number, out: AudioNode = this.master) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const f0 = 900 + Math.random() * 1700;
    const len = 0.012 + Math.random() * 0.03;
    o.frequency.setValueAtTime(f0, at);
    o.frequency.exponentialRampToValueAtTime(f0 * 1.5, at + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(volume, at + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0003, at + len);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + len + 0.01);
  }

  /** A fish jumping: a soft splash of noise with a few bubbles after it. */
  private splash(at: number, volume: number) {
    this.noiseBurst(at, 0.18, 1500, volume, this.master, "bandpass");
    this.noiseBurst(at, 0.08, 600, volume * 0.6);
    for (let i = 0; i < 4; i++) this.bubble(at + 0.06 + Math.random() * 0.25, volume * 0.25);
  }

  /** A goat/sheep bleat: a vibrating sawtooth through a band-pass. */
  private bleat(at: number, volume: number, out: AudioNode = this.master) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    const base = 380 + Math.random() * 160;
    o.frequency.setValueAtTime(base, at);
    o.frequency.linearRampToValueAtTime(base * 0.85, at + 0.5);
    const vib = ctx.createOscillator();
    vib.frequency.value = 22;
    const vibGain = ctx.createGain();
    vibGain.gain.value = 30;
    vib.connect(vibGain).connect(o.frequency);
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 1100;
    f.Q.value = 3;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(volume, at + 0.05);
    g.gain.linearRampToValueAtTime(0, at + 0.55);
    o.connect(f).connect(g).connect(out);
    for (const n of [o, vib]) {
      n.start(at);
      n.stop(at + 0.6);
    }
  }

  // ---------- Stings (one-off sounds for game events) ----------

  private ready() {
    return this.ctx && this.enabledFlag && this.ctx.state === "running";
  }

  /** An event card opens: a drum and a short lyre phrase. */
  eventSting() {
    if (!this.ready()) return;
    const t = this.ctx!.currentTime + 0.02;
    this.drum(t, 0.45, 95);
    [0, 2, 4, 3].forEach((n, i) => this.pluck(LYRE[n + 2], t + 0.18 + i * 0.11, 0.14));
  }

  /** Gold, water or food gained. */
  coin() {
    if (!this.ready()) return;
    const t = this.ctx!.currentTime + 0.01;
    this.bell(2100, t, 0.08, 0.3);
    this.bell(2650, t + 0.07, 0.06, 0.3);
  }

  /** A hidden place discovered or a new city reached: a rising lyre figure. */
  discovery() {
    if (!this.ready()) return;
    const t = this.ctx!.currentTime + 0.02;
    [2, 4, 6].forEach((n, i) => this.pluck(LYRE[n], t + i * 0.12, 0.15));
  }

  /** A new era or animal: drum and a longer phrase. */
  fanfare() {
    if (!this.ready()) return;
    const t = this.ctx!.currentTime + 0.02;
    this.drum(t, 0.5, 90);
    this.drum(t + 0.3, 0.4, 110);
    [0, 2, 4, 6, 8, 6].forEach((n, i) => this.pluck(LYRE[n], t + 0.35 + i * 0.13, 0.15));
  }

  /** A soft "no" (blocked path, nothing to buy). */
  bump() {
    if (!this.ready()) return;
    this.drum(this.ctx!.currentTime + 0.01, 0.2, 70);
  }

  // ---------- Every frame ----------

  update(s: SoundState) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    const now = ctx.currentTime;
    this.time += s.dt;
    const t = this.time;

    // everything fades as the camera rises (from orbit there is only a faint wind)
    const near = 1 - smooth(40, 600, s.altitudeKm);
    const close = 1 - smooth(8, 90, s.altitudeKm); // footsteps: only when the camera is close

    // wind: only in gusts that come and go, with calm in between; a little stronger in the desert and mountains
    const swirl = Math.sin(t * 0.11) * 0.6 + Math.sin(t * 0.29 + 1.3) * 0.4;
    const gust = 0.04 + 0.96 * smooth(0.25, 0.85, swirl);
    const windBase = s.terrain === "desert" ? 0.1 : s.terrain === "mountain" || s.terrain === "ice" ? 0.09 : s.onWater ? 0.05 : 0.035;
    const riverHush = 1 - 0.6 * this.riverLevel; // by the water you hear the water, not the wind
    this.wind.gain.gain.setTargetAtTime(windBase * Math.max(0.3, near) * gust * riverHush, now, 0.8);
    this.wind.filter.frequency.setTargetAtTime(260 + 480 * gust, now, 0.6);

    // river: a soft wash heard from ~10 km; close to the bank small waves lap, bubbles trickle, now and then a fish
    const riverTarget = s.onWater ? 0 : 1 - smooth(0.8, 10, s.riverKm);
    this.riverLevel += (riverTarget - this.riverLevel) * Math.min(1, s.dt * 1.5);
    const r = this.riverLevel * near;
    const bank = r * r; // the near-bank sounds come in late
    const waves = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.1) * Math.sin(t * 1.3 + 0.7), 2);
    this.river.flow.gain.setTargetAtTime(0.09 * r, now, 0.4);
    this.river.lap.gain.setTargetAtTime(0.035 * bank * waves, now, 0.12);
    if (bank > 0.1 && Math.random() < s.dt * 10 * bank) this.bubble(now + 0.01 + Math.random() * 0.05, 0.02 + Math.random() * 0.02 * bank);
    if (bank > 0.3 && Math.random() < s.dt * 0.06) this.splash(now + 0.02, 0.08 * bank);

    // sea: slow surf
    const swell = 0.5 + 0.5 * Math.sin(t * 0.8);
    this.sea.gain.gain.setTargetAtTime(s.onWater ? (0.12 + 0.18 * swell) * near : 0, now, 0.3);

    // city: murmur and the odd hammer on metal
    this.cityLevel += ((s.inCity ? 1 : 0) - this.cityLevel) * Math.min(1, s.dt * 0.8);
    const murmur = 0.6 + 0.4 * Math.sin(t * 5.3) * Math.sin(t * 3.1 + 2);
    this.crowd.gain.gain.setTargetAtTime(0.1 * this.cityLevel * near * murmur, now, 0.1);
    if (this.cityLevel > 0.3 && Math.random() < s.dt * 0.5 * this.cityLevel) this.bell(900 + Math.random() * 500, now + 0.01, 0.025 * near, 0.25);

    // birds by the rivers and in green land
    const birdTarget = s.riverKm < 6 ? 1 : s.terrain === "grass" || s.terrain === "forest" ? 0.5 : 0;
    this.birdLevel += (birdTarget - this.birdLevel) * Math.min(1, s.dt * 0.5);
    if (Math.random() < s.dt * 0.35 * this.birdLevel * near) {
      const n = 2 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) this.chirp(now + 0.02 + i * (0.09 + Math.random() * 0.07), 0.035 * near);
    }

    this.footsteps(s, close, now);
    this.updateHints(s, near, now);
  }

  private footsteps(s: SoundState, close: number, now: number) {
    if (s.movingKmS <= 0 || close <= 0.01 || s.onWater || s.transport === "plane") {
      this.stepClock = 0;
      return;
    }
    // steps per second by the way of travel
    const rate = s.transport === "horse" ? 7 : s.transport === "camel" ? 1.8 : s.transport === "foot" ? (s.running ? 3.4 : 2.2) : 0;
    if (!rate) return;
    this.stepClock += s.dt * rate;
    if (this.stepClock < 1) return;
    this.stepClock -= 1;
    this.stepIndex++;
    const sand = s.terrain === "desert";
    const v = 0.22 * close;
    if (s.transport === "horse") {
      // hoof clops in a 4-beat pattern: the 4th is a pause
      if (this.stepIndex % 4 === 3) return;
      this.noiseBurst(now, 0.04, sand ? 900 : 2200, v * 0.9, this.master, "bandpass");
      this.drum(now, v * 0.25, 240);
    } else if (s.transport === "camel") {
      this.noiseBurst(now, 0.16, sand ? 500 : 350, v * 1.2);
      if (this.stepIndex % 2 === 0) this.bell(1500, now + 0.05, 0.03 * close, 0.4); // the camel's bell
    } else {
      this.noiseBurst(now, sand ? 0.09 : 0.05, sand ? 1600 : 800, v, this.master, sand ? "highpass" : "lowpass");
    }
  }

  /** Directional sounds of the places you can sense: they come from where the place is. */
  private updateHints(s: SoundState, near: number, now: number) {
    const ctx = this.ctx!;
    for (const v of this.hintVoices.values()) v.seen = false;
    for (const h of s.hints) {
      let v = this.hintVoices.get(h.id);
      if (!v) {
        const pan = ctx.createStereoPanner();
        const gain = ctx.createGain();
        gain.gain.value = 0;
        pan.connect(gain).connect(this.master);
        v = { gain, pan, next: now + Math.random(), seen: true };
        this.hintVoices.set(h.id, v);
      }
      v.seen = true;
      v.pan.pan.setTargetAtTime(h.pan, now, 0.15);
      v.gain.gain.setTargetAtTime(h.gain * near, now, 0.5);
      if (now >= v.next) v.next = now + this.hintSound(h.kind, now + 0.02, v.pan);
    }
    for (const [id, v] of this.hintVoices) {
      if (v.seen) continue;
      v.gain.gain.setTargetAtTime(0, now, 0.4);
      if (v.gain.gain.value < 0.002) {
        v.pan.disconnect();
        v.gain.disconnect();
        this.hintVoices.delete(id);
      }
    }
  }

  /** Plays one "phrase" of a place's sound into out; returns seconds until the next one. */
  private hintSound(kind: HiddenKind, at: number, out: AudioNode): number {
    switch (kind) {
      case "trader": {
        // camel bells of a caravan, swinging
        const n = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) this.bell(1300 + Math.random() * 500, at + i * (0.12 + Math.random() * 0.1), 0.12, 0.6, out);
        return 0.8 + Math.random() * 1.2;
      }
      case "tribe": {
        // a drum by the fire and some crackle
        this.drum(at, 0.5, 100, out);
        this.drum(at + 0.32, 0.35, 120, out);
        for (let i = 0; i < 4; i++) this.noiseBurst(at + Math.random() * 0.8, 0.02, 3000, 0.08, out, "highpass");
        return 1.4 + Math.random() * 0.8;
      }
      case "settlement": {
        // herds: bleating and a low bell
        if (Math.random() < 0.6) this.bleat(at, 0.25, out);
        else this.bell(520 + Math.random() * 120, at, 0.12, 0.8, out);
        return 1.5 + Math.random() * 2;
      }
      case "oasis": {
        const n = 3 + Math.floor(Math.random() * 4);
        for (let i = 0; i < n; i++) this.chirp(at + i * (0.08 + Math.random() * 0.08), 0.12, out);
        return 0.9 + Math.random() * 1.4;
      }
      default:
        return 5;
    }
  }
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
