// Looped playback. What is playing can be replaced by another rhythm of the
// same loop under a running playhead, without a break. Also plays single hits.

const FADE_SECONDS = 0.005;
const SWAP_SECONDS = 0.015;
const HUSH_SECONDS = 0.002;
const LEAD_SECONDS = 0.03; // notice the audio thread gets of a swap

const COMPARED = 1024; // samples, to tell how alike two rhythms are

// A crossfade that keeps the level. Two different sounds need more of both
// halfway through than the same one twice, which adds up fully.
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
  let rate = 0; // what the context was asked for
  let bus = null; // from Play to Stop, whatever goes through it
  let voice = null; // { node, gain, buffer, startedAt, fadeIn, offset, duration }
  let single = null; // { node, gain } of a hit on its own
  let waiting = null; // { timer } of the next swap, while one is under way

  function bufferOf(channels, sampleRate) {
    const buffer = ctx.createBuffer(channels.length, channels[0].length, sampleRate);
    channels.forEach((samples, c) => buffer.copyToChannel(samples, c));
    return buffer;
  }

  // At the rate of the loop, so that the browser does not convert the loop
  // itself, which it does roughly, but only what comes out in the end.
  function prepare(sampleRate) {
    if (rate !== sampleRate) {
      const old = ctx;
      if (old) setTimeout(() => old.close(), 200);
      try {
        ctx = new AudioContext({ sampleRate });
      } catch {
        ctx = new AudioContext(); // a rate the browser won't take
      }
      rate = sampleRate;
    }
    ctx.resume();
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

  function hush() {
    if (!single) return;
    const { node, gain } = single;
    gain.gain.setTargetAtTime(0, ctx.currentTime, HUSH_SECONDS);
    node.stop(ctx.currentTime + 6 * HUSH_SECONDS);
    single = null;
  }

  function stop() {
    hush();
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
    // Not before the last swap is over. Only the latest rhythm waits for it.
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
    play(channels, sampleRate, offset = 0) {
      stop();
      prepare(sampleRate);
      bus = ctx.createGain();
      bus.connect(ctx.destination);
      start(bufferOf(channels, sampleRate), offset, ctx.currentTime, curves(0).rise, FADE_SECONDS);
    },
    hear(channels, sampleRate) {
      if (voice) return;
      hush();
      prepare(sampleRate);
      const node = ctx.createBufferSource();
      const gain = ctx.createGain();
      node.buffer = bufferOf(channels, sampleRate);
      node.connect(gain).connect(ctx.destination);
      node.start();
      single = { node, gain };
    },
  };
}
