// Looped playback. What is playing can be replaced under a running playhead by
// a newly carved texture, without a break.

const FADE_SECONDS = 0.02;
const SWAP_SECONDS = 0.12;
const LEAD_SECONDS = 0.03; // notice the audio thread gets of a swap

const COMPARED = 8192; // samples, to tell how alike two textures are

// A crossfade that keeps the level. Two different noises need more of both
// halfway through than two versions of the same one, which add up fully.
function curves(alike) {
  const at = (i) => {
    const sin = Math.sin(((i / 32) * Math.PI) / 2);
    const cos = Math.cos(((i / 32) * Math.PI) / 2);
    return sin / Math.sqrt(1 + 2 * alike * sin * cos);
  };
  const rise = Float32Array.from({ length: 33 }, (_, i) => at(i));
  return { rise, fall: rise.slice().reverse() };
}

// From 0, unrelated, to 1, the same but for its level.
function likeness(a, b, position) {
  let aa = 1e-12, bb = 1e-12, ab = 0;
  for (let c = 0; c < a.numberOfChannels; c++) {
    const x = a.getChannelData(c);
    const y = b.getChannelData(c);
    const start = Math.floor(position * a.sampleRate);
    for (let i = start; i < start + COMPARED; i++) {
      const u = x[i % x.length];
      const v = y[i % y.length];
      aa += u * u;
      bb += v * v;
      ab += u * v;
    }
  }
  return Math.max(0, Math.min(1, ab / Math.sqrt(aa * bb)));
}

export function createPlayer() {
  let ctx = null;
  let bus = null; // from Play to Stop, whatever goes through it
  let voice = null; // { node, gain, buffer, startedAt, fadeIn, offset, duration }
  let waiting = null; // { timer } of the next swap, while one is under way

  function bufferOf(channels, sampleRate) {
    const buffer = ctx.createBuffer(channels.length, channels[0].length, sampleRate);
    channels.forEach((samples, c) => buffer.copyToChannel(samples, c));
    return buffer;
  }

  function start(buffer, offset, at, rise, fadeIn) {
    const node = ctx.createBufferSource();
    const gain = ctx.createGain();
    node.buffer = buffer;
    node.loop = true;
    node.connect(gain).connect(bus);
    gain.gain.value = 0;
    gain.gain.setValueCurveAtTime(rise, at, fadeIn);
    node.start(at, offset);
    voice = { node, gain, buffer, startedAt: at, fadeIn, offset, duration: buffer.duration };
  }

  function stop() {
    if (!voice) return;
    clearTimeout(waiting?.timer);
    waiting = null;
    const end = ctx.currentTime + FADE_SECONDS;
    bus.gain.setValueAtTime(1, ctx.currentTime);
    bus.gain.linearRampToValueAtTime(0, end);
    voice.node.stop(end);
    voice = null;
  }

  function positionAt(time) {
    const p = voice.offset + Math.max(0, time - voice.startedAt);
    return p - voice.duration * Math.floor(p / voice.duration);
  }

  // Everything slow comes first; then one moment, a little ahead, is the one
  // at which the old sound starts to leave and the new one to arrive.
  function swap(channels, sampleRate) {
    if (!voice) return;
    // Not before the last swap is over. Only the latest texture waits for it.
    clearTimeout(waiting?.timer);
    waiting = null;
    const left = voice.startedAt + voice.fadeIn - ctx.currentTime - LEAD_SECONDS;
    if (left > 0) {
      waiting = { timer: setTimeout(() => {
        waiting = null;
        swap(channels, sampleRate);
      }, left * 1000 + 1) };
      return;
    }
    const buffer = bufferOf(channels, sampleRate);
    const old = voice;
    const { rise, fall } = curves(likeness(old.buffer, buffer, positionAt(ctx.currentTime + LEAD_SECONDS)));
    const at = Math.max(ctx.currentTime + LEAD_SECONDS, old.startedAt + old.fadeIn);
    const offset = positionAt(at) % buffer.duration;
    old.gain.gain.setValueCurveAtTime(fall, at, SWAP_SECONDS);
    old.node.stop(at + SWAP_SECONDS);
    start(buffer, offset, at, rise, SWAP_SECONDS);
  }

  return {
    stop,
    swap,
    playing: () => voice !== null,
    currentTime: () => (voice ? positionAt(ctx.currentTime) : 0),
    play(channels, sampleRate) {
      // At the rate of the texture, so that the browser does not convert it
      // itself, which it does roughly, but only what comes out in the end.
      ctx ??= new AudioContext({ sampleRate });
      ctx.resume();
      bus = ctx.createGain();
      bus.connect(ctx.destination);
      start(bufferOf(channels, sampleRate), 0, ctx.currentTime, curves(0).rise, FADE_SECONDS);
    },
  };
}
