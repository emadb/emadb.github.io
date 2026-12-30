// From phrase to motion: where the needle is and how far the fader is open
// at every output sample. These two curves are the whole scratch; the screen
// draws them and render.js plays them.

import { GESTURES, rampOf, strokeProgress } from "./gestures.js";

const FADER_SECONDS = 0.002;

// `needle` is in source frames away from the cue point and has one extra
// entry, so that needle[i + 1] - needle[i] is always the speed.
export function buildCurves({ phrase, frames, beats, sampleRate, speed, snap, reach, cuts }) {
  const needle = new Float64Array(frames + 1);
  const fader = new Float32Array(frames);
  const ramp = rampOf(snap);
  const edge = FADER_SECONDS * sampleRate;
  const framesPerBeat = frames / beats;

  for (const note of phrase) {
    const start = note.start * framesPerBeat;
    const slot = (note.length * framesPerBeat) / sampleRate;
    const hand = { speed, ramp, reach: reach * note.reach, cuts };
    const { strokes, open } = GESTURES[note.gesture].plan(slot, hand, note.roll);

    strokes.forEach((stroke, s) => {
      const from = start + stroke.t * sampleRate;
      const length = stroke.dur * sampleRate;
      // Hold the end position until the next stroke, for pauses mid-gesture.
      const next = strokes[s + 1];
      const until = next ? start + next.t * sampleRate : from + length;
      for (let i = Math.ceil(from); i < until && i <= frames; i++) {
        const p = strokeProgress((i - from) / length, ramp);
        needle[i] = (stroke.from + (stroke.to - stroke.from) * p) * sampleRate;
      }
    });

    for (const [a, b] of open) {
      const from = start + a * sampleRate;
      const to = start + b * sampleRate;
      const fade = Math.min(edge, (to - from) / 2);
      for (let i = Math.max(0, Math.ceil(from)); i < to && i < frames; i++) {
        fader[i] = Math.min(1, (i - from) / fade, (to - i) / fade);
      }
    }
  }
  needle[frames] = 0;
  return { needle, fader };
}
