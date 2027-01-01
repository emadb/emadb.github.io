// Looped playback. What is playing can be replaced under a running playhead by
// a newly carved texture, without a break.

const FADE_SECONDS = 0.02;
const SWAP_SECONDS = 0.12; // they are different noises, so neither may leave early
const LEAD_SECONDS = 0.03; // notice the audio thread gets of a swap

export function createPlayer() {
  let ctx = null;
  let bus = null; // from Play to Stop, whatever goes through it
  let voice = null; // { node, gain, startedAt, fadeIn, offset, duration }

  function bufferOf(channels, sampleRate) {
    const buffer = ctx.createBuffer(channels.length, channels[0].length, sampleRate);
    channels.forEach((samples, c) => buffer.copyToChannel(samples, c));
    return buffer;
  }

  // Equal power: the two sounds of a swap do not add up like the same one.
  const ramp = (rising) => Float32Array.from({ length: 33 }, (_, i) => Math.sin(((rising ? i : 32 - i) / 32) * (Math.PI / 2)));
  const RISE = ramp(true);
  const FALL = ramp(false);

  function start(buffer, offset, at, fadeIn) {
    const node = ctx.createBufferSource();
    const gain = ctx.createGain();
    node.buffer = buffer;
    node.loop = true;
    node.connect(gain).connect(bus);
    gain.gain.value = 0;
    gain.gain.setValueCurveAtTime(RISE, at, fadeIn);
    node.start(at, offset);
    voice = { node, gain, startedAt: at, fadeIn, offset, duration: buffer.duration };
  }

  function stop() {
    if (!voice) return;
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

  return {
    stop,
    playing: () => voice !== null,
    currentTime: () => (voice ? positionAt(ctx.currentTime) : 0),
    play(channels, sampleRate) {
      // At the rate of the texture, so that the browser does not convert it
      // itself, which it does roughly, but only what comes out in the end.
      ctx ??= new AudioContext({ sampleRate });
      ctx.resume();
      bus = ctx.createGain();
      bus.connect(ctx.destination);
      start(bufferOf(channels, sampleRate), 0, ctx.currentTime, FADE_SECONDS);
    },
    // Everything slow comes first; then one moment, a little ahead, is the one
    // at which the old sound starts to leave and the new one to arrive.
    swap(channels, sampleRate) {
      if (!voice) return;
      const buffer = bufferOf(channels, sampleRate);
      const old = voice;
      const at = Math.max(ctx.currentTime + LEAD_SECONDS, old.startedAt + old.fadeIn);
      const offset = positionAt(at) % buffer.duration;
      old.gain.gain.setValueCurveAtTime(FALL, at, SWAP_SECONDS);
      old.node.stop(at + SWAP_SECONDS);
      start(buffer, offset, at, SWAP_SECONDS);
    },
  };
}
