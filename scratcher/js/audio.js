// Looped playback of one voice at a time, plus a short audition of the sound
// at the cue point.

const FADE_SECONDS = 0.005;
const SWAP_SECONDS = 0.02;

export function createPlayer() {
  let ctx = null;
  let main = null; // { what, node, gain, startedAt, offset, duration }
  let audition = null;

  function context() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    return ctx;
  }

  function startVoice(channels, sampleRate, { offset = 0, loop, seconds, fadeIn }) {
    context().resume();
    const buffer = ctx.createBuffer(channels.length, channels[0].length, sampleRate);
    channels.forEach((samples, c) => buffer.copyToChannel(samples, c));
    const node = ctx.createBufferSource();
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    node.buffer = buffer;
    node.loop = loop;
    node.connect(gain).connect(ctx.destination);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + fadeIn);
    node.start(now, offset);
    if (seconds) {
      gain.gain.setValueAtTime(1, now + seconds - FADE_SECONDS);
      gain.gain.linearRampToValueAtTime(0, now + seconds);
      node.stop(now + seconds);
    }
    return { node, gain, startedAt: now, offset, duration: buffer.duration };
  }

  function release(voice, seconds) {
    const now = ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + seconds);
    voice.node.stop(now + seconds);
  }

  function stop(seconds = FADE_SECONDS) {
    if (audition) release(audition, FADE_SECONDS);
    if (main) release(main, seconds);
    audition = main = null;
  }

  function play(what, channels, sampleRate, { offset = 0, fadeIn = 0.001 } = {}) {
    stop(fadeIn);
    const from = offset % (channels[0].length / sampleRate);
    main = { what, ...startVoice(channels, sampleRate, { offset: from, loop: true, fadeIn }) };
  }

  const currentTime = () => (main ? (main.offset + ctx.currentTime - main.startedAt) % main.duration : 0);

  // Replace the audio under a running playhead.
  function swap(channels, sampleRate) {
    if (main) play(main.what, channels, sampleRate, { offset: currentTime(), fadeIn: SWAP_SECONDS });
  }

  // Let the record run from a point for a moment.
  function hear(channels, sampleRate, offset, seconds) {
    if (main) return;
    if (audition) release(audition, FADE_SECONDS);
    const voice = startVoice(channels, sampleRate, { offset, loop: true, seconds, fadeIn: FADE_SECONDS });
    voice.node.onended = () => { if (audition === voice) audition = null; };
    audition = voice;
  }

  return { play, stop, swap, hear, currentTime, playing: () => (main ? main.what : null) };
}
