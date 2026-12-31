// The room: a feedback delay network of eight lines.
//
// A drone is made of steady tones, and a room that stands still answers each
// one differently: some ring, some vanish, some end up in one ear. So the
// walls drift a little, each at its own pace, and every tone gets its turn.
// The drift is a function of time, and in a loop it comes round with it.

const LINES = 8;
const LENGTHS = [0.0371, 0.0459, 0.0557, 0.0673, 0.0797, 0.0941, 0.1103, 0.1291]; // seconds
const DRIFT = 0.0035; // seconds, either way
const DRIFT_PERIODS = [6.1, 9.7, 7.3, 11.9, 8.3, 13.1, 6.7, 10.3]; // seconds
const DIFFUSERS = [[0.0047, 0.0083], [0.0053, 0.0091]]; // seconds, per side
const DIFFUSION = 0.62;
const DAMPING_HZ = 3800;
const WET_LEVEL = 0.48;

// Time to fall by 60 dB.
export const tailSeconds = (amount) => 1.5 + 12.5 * amount;

export class Space {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    const size = 2 ** Math.ceil(Math.log2((LENGTHS[LINES - 1] + DRIFT) * sampleRate + 4));
    this.mask = size - 1;
    this.lines = LENGTHS.map(() => new Float32Array(size));
    this.at = 0;
    this.lowpass = new Float64Array(LINES);
    this.taps = new Float64Array(LINES);
    this.delay = new Float64Array(LINES); // samples
    this.delayTo = new Float64Array(LINES);
    this.feedback = new Float64Array(LINES);
    this.feedbackTo = new Float64Array(LINES);
    this.dry = this.dryTo = 1;
    this.wet = this.wetTo = 0;
    this.smooth = 1 - Math.exp((-2 * Math.PI * DAMPING_HZ) / sampleRate);
    this.diffusers = DIFFUSERS.map((side) => side.map((s) => ({ buffer: new Float32Array(Math.round(s * sampleRate)), at: 0 })));
    this.left = this.right = 0;
  }

  setAmount(amount) {
    for (let i = 0; i < LINES; i++) this.feedbackTo[i] = 10 ** ((-3 * LENGTHS[i]) / tailSeconds(amount));
    // A longer tail piles up more sound; keep its level about the same.
    this.wetTo = amount * WET_LEVEL * Math.sqrt(1 - this.feedbackTo[4] ** 2);
    this.dryTo = 1 - 0.4 * amount;
  }

  // Where the walls will be. `loop` is the length of the loop, or 0.
  aim(time, loop) {
    for (let i = 0; i < LINES; i++) {
      const wanted = DRIFT_PERIODS[i];
      const period = loop ? loop / Math.max(1, Math.round(loop / wanted)) : wanted;
      const drift = DRIFT * Math.sin(2 * Math.PI * (time / period + i * 0.381966));
      this.delayTo[i] = (LENGTHS[i] + drift) * this.sampleRate;
    }
  }

  arrive() {
    this.wet = this.wetTo;
    this.dry = this.dryTo;
    this.delay.set(this.delayTo);
    this.feedback.set(this.feedbackTo);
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
  // how far the glide from one set of values to the next has got.
  run(left, right, f) {
    const { lines, mask, at, taps, lowpass, delay, delayTo, feedback, feedbackTo, smooth } = this;
    const inLeft = this.diffuse(0, left);
    const inRight = this.diffuse(1, right);
    let sum = 0;
    let wetLeft = 0;
    let wetRight = 0;
    for (let i = 0; i < LINES; i++) {
      const back = delay[i] + (delayTo[i] - delay[i]) * f;
      const whole = Math.floor(back);
      const newer = lines[i][(at - whole) & mask];
      const older = lines[i][(at - whole - 1) & mask];
      lowpass[i] += smooth * (newer + (older - newer) * (back - whole) - lowpass[i]);
      taps[i] = lowpass[i];
      sum += taps[i];
      const signed = i & 2 ? -taps[i] : taps[i];
      if (i & 1) wetRight += signed;
      else wetLeft += signed;
    }
    sum *= 2 / LINES;
    for (let i = 0; i < LINES; i++) {
      const gain = feedback[i] + (feedbackTo[i] - feedback[i]) * f;
      lines[i][at] = gain * (taps[i] - sum) + (i & 1 ? inRight : inLeft);
    }
    this.at = (at + 1) & mask;
    const dry = this.dry + (this.dryTo - this.dry) * f;
    const wet = this.wet + (this.wetTo - this.wet) * f;
    this.left = dry * left + wet * wetLeft;
    this.right = dry * right + wet * wetRight;
  }
}
