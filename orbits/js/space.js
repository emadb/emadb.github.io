// The room: a feedback delay network of eight lines. Nothing in it moves, so
// a sound that repeats exactly still repeats exactly after going through it.

const LINES = 8;
const LENGTHS = [0.0371, 0.0459, 0.0557, 0.0673, 0.0797, 0.0941, 0.1103, 0.1291]; // seconds
const DIFFUSERS = [[0.0047, 0.0083], [0.0053, 0.0091]]; // seconds, per side
const DIFFUSION = 0.62;
const DAMPING_HZ = 3800;

// Time to fall by 60 dB.
export const tailSeconds = (amount) => 1.5 + 12.5 * amount;

export class Space {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.lines = LENGTHS.map((s) => new Float32Array(Math.round(s * sampleRate) | 1));
    this.at = new Int32Array(LINES);
    this.lowpass = new Float64Array(LINES);
    this.feedback = new Float64Array(LINES);
    this.taps = new Float64Array(LINES);
    this.smooth = 1 - Math.exp((-2 * Math.PI * DAMPING_HZ) / sampleRate);
    this.diffusers = DIFFUSERS.map((side) => side.map((s) => ({ buffer: new Float32Array(Math.round(s * sampleRate)), at: 0 })));
    this.wet = this.wetTo = 0;
    this.left = this.right = 0;
  }

  setAmount(amount) {
    this.wetTo = amount;
    for (let i = 0; i < LINES; i++) this.feedback[i] = 10 ** ((-3 * LENGTHS[i]) / tailSeconds(amount));
    // A longer tail piles up more sound; keep its level about the same.
    this.gain = 0.9 * Math.sqrt(1 - this.feedback[4] ** 2);
  }

  arrive() {
    this.wet = this.wetTo;
  }

  diffuse(side, x) {
    for (const d of this.diffusers[side]) {
      const delayed = d.buffer[d.at];
      const into = x + DIFFUSION * delayed;
      d.buffer[d.at] = into;
      x = delayed - DIFFUSION * into;
      if (++d.at === d.buffer.length) d.at = 0;
    }
    return x;
  }

  // One sample in; the mix comes back in this.left and this.right. `f` is
  // how far the glide to the latest amount has got.
  run(left, right, f) {
    const { lines, at, taps, lowpass, feedback, smooth } = this;
    const inLeft = this.diffuse(0, left);
    const inRight = this.diffuse(1, right);
    let sum = 0;
    let wetLeft = 0;
    let wetRight = 0;
    for (let i = 0; i < LINES; i++) {
      lowpass[i] += smooth * (lines[i][at[i]] - lowpass[i]);
      taps[i] = lowpass[i];
      sum += taps[i];
      const signed = i & 2 ? -taps[i] : taps[i];
      if (i & 1) wetRight += signed;
      else wetLeft += signed;
    }
    sum *= 2 / LINES;
    for (let i = 0; i < LINES; i++) {
      lines[i][at[i]] = feedback[i] * (taps[i] - sum) + (i & 1 ? inRight : inLeft);
      if (++at[i] === lines[i].length) at[i] = 0;
    }
    const wet = this.wet + (this.wetTo - this.wet) * f;
    const dry = 1 - 0.6 * wet;
    this.left = dry * left + wet * this.gain * wetLeft;
    this.right = dry * right + wet * this.gain * wetRight;
  }
}
