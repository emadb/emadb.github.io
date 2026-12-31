// Live playback: one engine at a time in an AudioWorklet, faded in and out so
// that starting, stopping and jumping around never click.

export const SAMPLE_RATE = 48000;
const FADE_SECONDS = 0.08;

export function createPlayer() {
  let ctx = null;
  let loading = null;
  let voice = null; // { node, gain, startedAt, from }
  let latest = 0; // the most recent request to start or stop

  async function prepare() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: SAMPLE_RATE });
    ctx.resume();
    if (!loading) {
      loading = ctx.audioWorklet.addModule(new URL("./worklet.js", import.meta.url));
      loading.catch(() => { loading = null; }); // so that the next try is a real one
    }
    await loading;
  }

  function release() {
    if (!voice) return;
    const { node, gain } = voice;
    voice = null;
    const now = ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0, now + FADE_SECONDS);
    setTimeout(() => { node.port.postMessage("quit"); gain.disconnect(); }, FADE_SECONDS * 1000 + 100);
  }

  // `patch` is asked for once the audio thread is ready, by which time it may
  // have changed.
  async function play(getPatch, from) {
    const request = ++latest;
    await prepare();
    if (request !== latest) return;
    release();
    const node = new AudioWorkletNode(ctx, "orbits", {
      numberOfInputs: 0, outputChannelCount: [2],
      processorOptions: { patch: getPatch(), startSeconds: from },
    });
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(1, ctx.currentTime + FADE_SECONDS);
    node.connect(gain).connect(ctx.destination);
    voice = { node, gain, startedAt: ctx.currentTime, from };
  }

  function stop() {
    latest++;
    release();
  }

  return {
    play, stop,
    update: (patch) => voice?.node.port.postMessage(patch),
    playing: () => voice !== null,
    time: () => (voice ? voice.from + Math.max(0, ctx.currentTime - voice.startedAt) : 0),
  };
}
