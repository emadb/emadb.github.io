// Looped playback. What is playing can be replaced under a running playhead,
// by a new version of the tape or by the original, without a break.

const FADE_SECONDS = 0.005;
const SWAP_SECONDS = 0.025;
const LEAD_SECONDS = 0.03; // notice the audio thread gets of a swap

export function createPlayer() {
  let ctx = null;
  let rate = 0; // what the context was asked for
  let voice = null; // { node, gain, level, startedAt, offset, duration }
  const buffers = new WeakMap(); // by channels, which never change once made

  // At the rate of the loop, so that the browser does not convert the loop
  // itself, which it does roughly, but only what comes out in the end.
  function prepare(sampleRate) {
    if (rate !== sampleRate) {
      const old = ctx;
      if (old) setTimeout(() => old.close(), 200);
      const Context = window.AudioContext || window.webkitAudioContext;
      try {
        ctx = new Context({ sampleRate });
      } catch {
        ctx = new Context(); // a rate the browser won't take
      }
      rate = sampleRate;
    }
    ctx.resume();
  }

  function bufferOf(channels, sampleRate) {
    if (!buffers.has(channels)) {
      const buffer = ctx.createBuffer(channels.length, channels[0].length, sampleRate);
      channels.forEach((samples, c) => buffer.copyToChannel(samples, c));
      buffers.set(channels, buffer);
    }
    return buffers.get(channels);
  }

  function start(buffer, level, offset, at, fadeIn) {
    const node = ctx.createBufferSource();
    const gain = ctx.createGain();
    node.buffer = buffer;
    node.loop = true;
    node.connect(gain).connect(ctx.destination);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + fadeIn);
    node.start(at, offset);
    voice = { node, gain, level, startedAt: at, offset, duration: buffer.duration };
  }

  function stop() {
    if (!voice) return;
    const { node, gain } = voice;
    const now = ctx.currentTime;
    const level = gain.gain.value;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(level, now);
    gain.gain.linearRampToValueAtTime(0, now + FADE_SECONDS);
    node.stop(now + FADE_SECONDS);
    voice = null;
  }

  function positionAt(time) {
    const p = voice.offset + time - voice.startedAt;
    return p - voice.duration * Math.floor(p / voice.duration);
  }

  // Everything slow comes first; then one moment, a little ahead, is the one
  // at which the old sound starts to leave and the new one to arrive.
  function swap(channels, sampleRate, level, offset = null) {
    const buffer = bufferOf(channels, sampleRate);
    const old = voice;
    const at = Math.max(ctx.currentTime + LEAD_SECONDS, old.startedAt + SWAP_SECONDS);
    old.gain.gain.setValueAtTime(old.level, at);
    old.gain.gain.linearRampToValueAtTime(0, at + SWAP_SECONDS);
    old.node.stop(at + SWAP_SECONDS);
    start(buffer, level, offset ?? positionAt(at), at, SWAP_SECONDS);
  }

  return {
    stop,
    playing: () => voice !== null,
    currentTime: () => (voice ? positionAt(ctx.currentTime) : 0),
    swap(channels, sampleRate, level) {
      if (voice) swap(channels, sampleRate, level);
    },
    play(channels, sampleRate, { level = 1, offset = 0 } = {}) {
      if (voice) {
        swap(channels, sampleRate, level, offset);
        return;
      }
      prepare(sampleRate);
      start(bufferOf(channels, sampleRate), level, offset, ctx.currentTime, FADE_SECONDS);
    },
  };
}
