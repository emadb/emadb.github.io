// Playback. One main voice (the mosaic or the target) and one short audition
// voice for fragments touched on the map.

const SWAP_SECONDS = 0.02;
const AUDITION_FADE_SECONDS = 0.004;

export function createPlayer({ onEnded }) {
  let ctx = null;
  let main = null; // { what, node, gain, startedAt, offset, duration, loop }
  let audition = null;
  let corpus = null; // { samples, buffer }

  function context() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    return ctx;
  }

  function toBuffer(samples, sampleRate) {
    const buffer = context().createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    return buffer;
  }

  function release(voice, seconds) {
    const now = ctx.currentTime;
    voice.node.onended = null;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + seconds);
    voice.node.stop(now + seconds);
  }

  function play(what, samples, sampleRate, { offset = 0, loop = false, fadeIn = 0 } = {}) {
    stopAudition();
    stop();
    context().resume();
    const buffer = toBuffer(samples, sampleRate);
    const node = ctx.createBufferSource();
    const gain = ctx.createGain();
    node.buffer = buffer;
    node.loop = loop;
    node.connect(gain).connect(ctx.destination);
    if (fadeIn) {
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(1, ctx.currentTime + fadeIn);
    }
    const from = offset < buffer.duration ? Math.max(0, offset) : 0;
    const voice = { what, node, gain, startedAt: ctx.currentTime, offset: from, duration: buffer.duration, loop };
    node.onended = () => {
      if (main !== voice) return;
      main = null;
      onEnded();
    };
    node.start(0, from);
    main = voice;
  }

  function stop() {
    if (!main) return;
    release(main, AUDITION_FADE_SECONDS);
    main = null;
  }

  function currentTime() {
    if (!main) return 0;
    const t = main.offset + (ctx.currentTime - main.startedAt);
    return main.loop ? t % main.duration : Math.min(t, main.duration);
  }

  // Replace the audio under a running playhead, so settings can be heard
  // changing without starting over.
  function swap(samples, sampleRate) {
    if (!main) return;
    const offset = currentTime();
    // Already over, even if the browser has yet to say so.
    if (!main.loop && offset >= Math.min(main.duration, samples.length / sampleRate)) {
      stop();
      return;
    }
    play(main.what, samples, sampleRate, { offset, loop: main.loop, fadeIn: SWAP_SECONDS });
  }

  function setLoop(loop) {
    if (!main || main.loop === loop) return;
    main.offset = currentTime();
    main.startedAt = ctx.currentTime;
    main.loop = loop;
    main.node.loop = loop;
  }

  // Browsers only let sound start from a click or key press.
  function unlock() {
    context().resume();
  }

  function playFragment(samples, sampleRate, startFrame, endFrame) {
    if (main || !ctx || ctx.state !== "running") return;
    if (!corpus || corpus.samples !== samples) corpus = { samples, buffer: toBuffer(samples, sampleRate) };
    stopAudition();
    const start = startFrame / sampleRate;
    const length = (endFrame - startFrame) / sampleRate;
    const fade = Math.min(AUDITION_FADE_SECONDS, length / 2);
    const now = ctx.currentTime;
    const node = ctx.createBufferSource();
    const gain = ctx.createGain();
    node.buffer = corpus.buffer;
    node.connect(gain).connect(ctx.destination);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + fade);
    gain.gain.setValueAtTime(1, now + length - fade);
    gain.gain.linearRampToValueAtTime(0, now + length);
    const voice = { node, gain };
    node.onended = () => { if (audition === voice) audition = null; };
    node.start(now, start, length);
    audition = voice;
  }

  function stopAudition() {
    if (!audition) return;
    release(audition, AUDITION_FADE_SECONDS);
    audition = null;
  }

  return {
    play, stop, swap, setLoop, unlock, playFragment, currentTime,
    playing: () => (main ? main.what : null),
  };
}
