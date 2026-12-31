// Live playback: one engine at a time in an AudioWorklet, faded in and out so
// that starting, stopping and jumping around never click.

import { CONTROL_RATE, phasingAt } from "./system.js";

export const SAMPLE_RATE = 48000;
const FADE_SECONDS = 0.08;
const SYNC_AFTER_MS = 400; // without an edit
const SYNC_AHEAD = 0.3; // seconds, for the message to get there

export function createPlayer() {
  let ctx = null;
  let loading = null;
  let voice = null; // { node, gain, startedAt, from }
  let latest = 0; // the most recent request to start or stop
  let wanted = false; // playing, or about to
  let syncTimer = 0;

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
    setTimeout(() => { node.port.postMessage({ quit: true }); gain.disconnect(); }, FADE_SECONDS * 1000 + 100);
  }

  // `patch` is asked for once the audio thread is ready, by which time it may
  // have changed.
  async function play(getPatch, from) {
    const request = ++latest;
    wanted = true;
    try {
      await prepare();
    } catch (err) {
      if (request === latest) wanted = false;
      throw err;
    }
    if (request !== latest) return;
    release();
    clearTimeout(syncTimer);
    const patch = getPatch();
    const node = new AudioWorkletNode(ctx, "orbits", {
      numberOfInputs: 0, outputChannelCount: [2],
      processorOptions: { patch, startSeconds: from, phasing: phasingAt(patch, from) },
    });
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(1, ctx.currentTime + FADE_SECONDS);
    node.connect(gain).connect(ctx.destination);
    voice = { node, gain, startedAt: ctx.currentTime, from };
  }

  function stop() {
    latest++;
    wanted = false;
    clearTimeout(syncTimer);
    release();
  }

  const time = () => (voice ? voice.from + Math.max(0, ctx.currentTime - voice.startedAt) : 0);

  function update(patch) {
    if (!voice) return;
    voice.node.port.postMessage({ patch });
    // Once the edits pause, see to it that what plays is what a file would hold.
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      const at = Math.ceil((time() + SYNC_AHEAD) * CONTROL_RATE) / CONTROL_RATE;
      voice.node.port.postMessage({ phasing: phasingAt(patch, at), time: at });
    }, SYNC_AFTER_MS);
  }

  return {
    play, stop, update, time,
    playing: () => voice !== null,
    wanted: () => wanted,
  };
}
