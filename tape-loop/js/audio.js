// Looped playback. What is playing can be replaced under a running playhead,
// by a new version of the tape or by the original, without a break.

const FADE_SECONDS = 0.005;
const SWAP_SECONDS = 0.025;

export function createPlayer() {
  let ctx = null;
  let voice = null; // { node, gain, startedAt, offset, duration }

  function start(channels, sampleRate, level, offset, fadeIn) {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    ctx.resume();
    const buffer = ctx.createBuffer(channels.length, channels[0].length, sampleRate);
    channels.forEach((samples, c) => buffer.copyToChannel(samples, c));
    const node = ctx.createBufferSource();
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    node.buffer = buffer;
    node.loop = true;
    node.connect(gain).connect(ctx.destination);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(level, now + fadeIn);
    const from = offset % buffer.duration;
    node.start(now, from);
    voice = { node, gain, startedAt: now, offset: from, duration: buffer.duration };
  }

  function stop(seconds = FADE_SECONDS) {
    if (!voice) return;
    const { node, gain } = voice;
    const now = ctx.currentTime;
    const level = gain.gain.value;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(level, now);
    gain.gain.linearRampToValueAtTime(0, now + seconds);
    node.stop(now + seconds);
    voice = null;
  }

  const currentTime = () => (voice ? (voice.offset + ctx.currentTime - voice.startedAt) % voice.duration : 0);

  return {
    stop, currentTime,
    playing: () => voice !== null,
    play(channels, sampleRate, { level = 1, offset = 0 } = {}) {
      const fade = voice ? SWAP_SECONDS : FADE_SECONDS;
      stop(fade);
      start(channels, sampleRate, level, offset, fade);
    },
    swap(channels, sampleRate, level) {
      if (!voice) return;
      const offset = currentTime();
      stop(SWAP_SECONDS);
      start(channels, sampleRate, level, offset, SWAP_SECONDS);
    },
  };
}
