// The sound of the system. This one class runs inside the AudioWorklet for
// listening and inside a worker for export.
//
// Fifty times a second it asks system.js where everything is, and glides
// every level and pitch to its new value over the following 20 ms.

import { CONTROL_RATE, MAX_PLANETS, pacesOf, sunPaceOf, placeAt, levelOf, pullAt, ratioOf, rootHz, envelopeAt, phasingAt } from "./system.js";
import { Space, tailSeconds } from "./space.js";

const PARTIALS = 14;
const TABLE_SIZE = 4096;
const TOP_HZ = 15000;
const BREATH_Q = 55;
const BREATH_MODES = 3;
const BREATH_GAINS = [1, 0.45, 0.25];
const OUTPUT_GAIN = 0.42;
const KNEE = 0.7; // where the output starts to round off
const NUDGE_SECONDS = 1;

const SUN = MAX_PLANETS; // voice index
const SUN_NEAR = 0.6;

const sine = new Float32Array(TABLE_SIZE + 1);
for (let i = 0; i <= TABLE_SIZE; i++) sine[i] = Math.sin((2 * Math.PI * i) / TABLE_SIZE);

// White noise by position rather than by sequence, so that it can loop.
function noiseAt(n, seed) {
  let h = Math.imul(n ^ Math.imul(seed, 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x27d4eb2f);
  return (h ^ (h >>> 15)) / 2147483648;
}

// Unit slope up to the knee, then ever closer to 1 without reaching it.
function soften(x) {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  const over = (a - KNEE) / (1 - KNEE);
  return Math.sign(x) * (KNEE + (1 - KNEE) * Math.tanh(over));
}

function createVoice(seed) {
  return {
    seed,
    phase: 0,
    nudge: 0, // added to every step while catching up with the phase it should have
    step: 0, stepTo: 0, // cycles per sample
    left: new Float64Array(PARTIALS), leftTo: new Float64Array(PARTIALS),
    right: new Float64Array(PARTIALS), rightTo: new Float64Array(PARTIALS),
    active: 0, // partials worth computing
    breathLeft: 0, breathLeftTo: 0,
    breathRight: 0, breathRightTo: 0,
    filters: Array.from({ length: BREATH_MODES }, () => ({ a1: 0, a2: 0, a3: 0, gain: 0, s: new Float64Array(4) })),
  };
}

export class Engine {
  // `phasing` is phasingAt(patch, startSeconds).
  constructor(patch, sampleRate, { startSeconds, phasing }) {
    this.sampleRate = sampleRate;
    this.block = sampleRate / CONTROL_RATE;
    this.position = Math.round(startSeconds * CONTROL_RATE) * this.block; // in samples
    this.voices = Array.from({ length: MAX_PLANETS + 1 }, (_, i) => createVoice(i + 1));
    this.tuning = phasing.tuning;
    this.voices.forEach((v, i) => { v.phase = phasing.phases[i]; });
    this.nudgeLeft = 0; // blocks
    this.pendingPhasing = null;
    this.pull = new Float64Array(MAX_PLANETS);
    this.space = new Space(sampleRate);
    this.nextPatch = null;
    this.takePatch(patch);
    this.previous = patch;
    this.aim(this.position / sampleRate);
    this.arrive();
  }

  // Heard from the next block on, so that no glide is redirected midway.
  setPatch(patch) {
    this.nextPatch = patch;
  }

  // Editing while playing leaves the voices in phases of their own. This
  // brings them, over a second, to where they would be had the patch been
  // like this from the start. `phasing` is for the moment `time`, which has
  // to be still to come.
  setPhasing(phasing, time) {
    this.pendingPhasing = { ...phasing, position: Math.round(time * CONTROL_RATE) * this.block };
  }

  takePhasing({ tuning, phases }) {
    this.tuning = tuning;
    const samples = NUDGE_SECONDS * this.sampleRate;
    this.voices.forEach((v, i) => {
      const behind = phases[i] - v.phase;
      v.nudge = (behind - Math.round(behind)) / samples;
    });
    this.nudgeLeft = NUDGE_SECONDS * CONTROL_RATE;
  }

  takePatch(patch) {
    this.patch = patch;
    this.paces = pacesOf(patch);
    this.sunPace = sunPaceOf(patch);
    this.space.setAmount(patch.space);
    // Fuller systems are turned down, though not to the point of all
    // sounding equally loud.
    let power = patch.sun ** 3;
    for (const p of patch.planets) power += p.size ** 3;
    this.mixTo = 1 / Math.sqrt(Math.max(1, power));
    this.volumeTo = OUTPUT_GAIN * patch.volume ** 2;
    this.driveTo = 1 + 11 * patch.drive ** 2;
  }

  // Set every target for the end of the coming block.
  aim(time) {
    const { patch } = this;
    const places = patch.planets.map((planet, i) => placeAt(planet, this.paces[i], time));
    this.space.aim(time, patch.ending === "loop" ? patch.duration : 0);
    pullAt(patch, places, this.pull);
    const root = rootHz(patch.root);
    for (let i = 0; i < MAX_PLANETS; i++) {
      const planet = patch.planets[i];
      if (!planet) {
        this.silence(this.voices[i]);
        continue;
      }
      const { x, near, turns } = places[i];
      this.aimVoice(i, {
        hz: root * ratioOf(patch, planet.ring) * 2 ** (this.pull[i] / 1200),
        level: levelOf(patch, planet, near), matter: planet.matter, near, turns, pan: x,
      });
    }
    this.aimVoice(SUN, {
      hz: root, level: patch.sun ** 1.5, matter: "harmonics", near: SUN_NEAR, turns: patch.sunAngle + this.sunPace * time, pan: 0,
    });
  }

  silence(voice) {
    voice.leftTo.fill(0);
    voice.rightTo.fill(0);
    voice.breathLeftTo = voice.breathRightTo = 0;
  }

  aimVoice(index, { hz, level, matter, near, turns, pan }) {
    const voice = this.voices[index];
    const { sampleRate, patch } = this;
    const tuned = hz * this.tuning[index];
    voice.stepTo = tuned / sampleRate;
    this.silence(voice);
    const angle = ((1 + 0.85 * pan) * Math.PI) / 4;
    const left = level * Math.cos(angle);
    const right = level * Math.sin(angle);

    if (matter === "breath") {
      voice.breathLeftTo = left;
      voice.breathRightTo = right;
      const shine = 0.3 + 1.7 * patch.brightness * near;
      const gains = BREATH_GAINS.map((gain, m) => (m === 0 ? gain : gain * shine));
      const norm = 0.7 / Math.hypot(...gains);
      voice.filters.forEach((filter, m) => {
        const f = Math.min(tuned * (m + 1), 0.45 * sampleRate);
        const g = Math.tan((Math.PI * f) / sampleRate);
        const k = 1 / BREATH_Q;
        filter.a1 = 1 / (1 + g * (g + k));
        filter.a2 = g * filter.a1;
        filter.a3 = g * filter.a2;
        // Level out the power that gets through a band this narrow.
        const through = (Math.PI * f) / BREATH_Q / sampleRate / 3;
        filter.gain = (k * norm * gains[m]) / Math.sqrt(through);
      });
      return;
    }

    const count = matter === "sine" ? 1 : PARTIALS;
    const tilt = 2.7 - 2 * patch.brightness * (0.35 + 0.65 * near);
    let power = 0;
    for (let k = 1; k <= count; k++) {
      let amount = k ** -tilt;
      // Overtones come and go a few times per orbit, each at its own pace.
      if (k > 1) amount *= 0.55 + 0.45 * Math.cos(2 * Math.PI * ((2 + ((k * 5) % 7)) * turns + ((k * 0.381966) % 1)));
      amount *= Math.max(0, Math.min(1, (TOP_HZ - k * tuned) / 3000));
      voice.leftTo[k - 1] = amount;
      power += amount * amount;
    }
    const norm = power > 0 ? 1 / Math.sqrt(power) : 0;
    for (let k = 0; k < count; k++) {
      const amount = voice.leftTo[k] * norm;
      voice.leftTo[k] = amount * left;
      voice.rightTo[k] = amount * right;
    }
  }

  // Take on the targets, making them the starting point of the next glide.
  arrive() {
    for (const v of this.voices) {
      v.step = v.stepTo;
      v.left.set(v.leftTo);
      v.right.set(v.rightTo);
      v.breathLeft = v.breathLeftTo;
      v.breathRight = v.breathRightTo;
    }
    this.mix = this.mixTo;
    this.volume = this.volumeTo;
    this.drive = this.driveTo;
    this.space.arrive();
  }

  process(outLeft, outRight, length = outLeft.length) {
    let done = 0;
    while (done < length) {
      const within = this.position % this.block;
      const inBlock = within < 0 ? within + this.block : within;
      if (inBlock === 0) {
        this.arriveAtBlock();
      }
      const count = Math.min(length - done, this.block - inBlock);
      this.fill(outLeft, outRight, done, count, inBlock);
      this.position += count;
      done += count;
    }
  }

  arriveAtBlock() {
    this.arrive();
    this.previous = this.patch;
    if (this.nextPatch) {
      this.takePatch(this.nextPatch);
      this.nextPatch = null;
    }
    if (this.nudgeLeft && --this.nudgeLeft === 0) for (const v of this.voices) v.nudge = 0;
    if (this.pendingPhasing && this.position >= this.pendingPhasing.position) {
      if (this.position === this.pendingPhasing.position) this.takePhasing(this.pendingPhasing);
      this.pendingPhasing = null;
    }
    this.aim(this.position / this.sampleRate + 1 / CONTROL_RATE);
    for (const v of this.voices) {
      v.active = 0;
      for (let k = 0; k < PARTIALS; k++) {
        if (v.left[k] + v.right[k] + v.leftTo[k] + v.rightTo[k] > 1e-7) v.active = k + 1;
      }
    }
  }

  fill(outLeft, outRight, offset, count, inBlock) {
    const { block, space } = this;
    outLeft.fill(0, offset, offset + count);
    outRight.fill(0, offset, offset + count);
    for (const v of this.voices) this.addVoice(v, outLeft, outRight, offset, count, inBlock);
    for (let i = 0; i < count; i++) {
      const f = (inBlock + i) / block;
      const drive = this.drive + (this.driveTo - this.drive) * f;
      const volume = this.volume + (this.volumeTo - this.volume) * f;
      const mix = this.mix + (this.mixTo - this.mix) * f;
      const n = offset + i;
      const inLeft = outLeft[n] * mix;
      const inRight = outRight[n] * mix;
      // Harder drive adds more grit than loudness.
      const push = 0.5 * drive;
      const makeup = 1 / Math.tanh(push) / (1 + 0.6 * Math.log(drive));
      const dryLeft = drive > 1.0001 ? this.mixDrive(inLeft, push, makeup, drive) : inLeft;
      const dryRight = drive > 1.0001 ? this.mixDrive(inRight, push, makeup, drive) : inRight;
      space.run(dryLeft, dryRight, f);
      let envelope = envelopeAt(this.patch, (this.position + i) / this.sampleRate);
      if (this.previous !== this.patch) {
        const was = envelopeAt(this.previous, (this.position + i) / this.sampleRate);
        envelope = was + (envelope - was) * f;
      }
      outLeft[n] = soften(space.left * volume) * envelope;
      outRight[n] = soften(space.right * volume) * envelope;
    }
  }

  // Blends from clean to saturated over the first part of the range, so the
  // slider starts from nothing.
  mixDrive(x, push, makeup, drive) {
    const wet = Math.min(1, drive - 1);
    return x + wet * (makeup * Math.tanh(push * x) - x);
  }

  addVoice(v, outLeft, outRight, offset, count, inBlock) {
    const { block } = this;
    const slope = (v.stepTo - v.step) / block;
    if (v.active) {
      const phases = this.phases || (this.phases = new Float64Array(block));
      let phase = v.phase;
      for (let i = 0; i < count; i++) {
        phases[i] = phase;
        phase += v.step + v.nudge + slope * (inBlock + i);
        phase -= Math.floor(phase);
      }
      v.phase = phase;
      for (let k = 0; k < v.active; k++) {
        const fromL = v.left[k];
        const fromR = v.right[k];
        const slopeL = (v.leftTo[k] - fromL) / block;
        const slopeR = (v.rightTo[k] - fromR) / block;
        for (let i = 0; i < count; i++) {
          const p = phases[i] * (k + 1);
          const at = (p - Math.floor(p)) * TABLE_SIZE;
          const j = at | 0;
          const s = sine[j] + (sine[j + 1] - sine[j]) * (at - j);
          const b = inBlock + i;
          outLeft[offset + i] += s * (fromL + slopeL * b);
          outRight[offset + i] += s * (fromR + slopeR * b);
        }
      }
    } else {
      v.phase += count * (v.step + v.nudge) + slope * (count * inBlock + (count * (count - 1)) / 2);
      v.phase -= Math.floor(v.phase);
    }

    if (v.breathLeft + v.breathLeftTo + v.breathRight + v.breathRightTo > 1e-7) {
      const slopeL = (v.breathLeftTo - v.breathLeft) / block;
      const slopeR = (v.breathRightTo - v.breathRight) / block;
      const wrap = this.patch.ending === "loop" ? this.patch.duration * this.sampleRate : 0;
      for (let i = 0; i < count; i++) {
        let n = this.position + i;
        if (wrap) n = ((n % wrap) + wrap) % wrap;
        const inL = noiseAt(n, 2 * v.seed);
        const inR = noiseAt(n, 2 * v.seed + 1);
        let l = 0;
        let r = 0;
        for (const { a1, a2, a3, gain, s } of v.filters) {
          let v3 = inL - s[1];
          let v1 = a1 * s[0] + a2 * v3;
          let v2 = s[1] + a2 * s[0] + a3 * v3;
          s[0] = 2 * v1 - s[0];
          s[1] = 2 * v2 - s[1];
          l += gain * v1;
          v3 = inR - s[3];
          v1 = a1 * s[2] + a2 * v3;
          v2 = s[3] + a2 * s[2] + a3 * v3;
          s[2] = 2 * v1 - s[2];
          s[3] = 2 * v2 - s[3];
          r += gain * v1;
        }
        const b = inBlock + i;
        outLeft[offset + i] += l * (v.breathLeft + slopeL * b);
        outRight[offset + i] += r * (v.breathRight + slopeR * b);
      }
    }
  }
}

// Everything needed to render a patch to a file from its first sample. A loop
// starts early enough for the reverb to be already full of its own ending.
export function createRender(patch, sampleRate) {
  const warmUp = patch.ending === "loop" ? Math.ceil(1.6 * tailSeconds(patch.space)) + 3 : 0;
  const engine = new Engine(patch, sampleRate, { startSeconds: -warmUp, phasing: phasingAt(patch, -warmUp) });
  const left = new Float32Array(sampleRate);
  const right = new Float32Array(sampleRate);
  for (let s = 0; s < warmUp; s++) engine.process(left, right);
  return engine;
}
