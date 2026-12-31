// The engine, as fast as it will go. Posts the file in pieces as they are
// ready; the page stops it by terminating the worker.

import { createRender } from "./engine.js";
import { wavHeader, encodeFrames } from "./wav.js";

const PIECE_SECONDS = 2;

self.onmessage = ({ data: { patch, sampleRate } }) => {
  const engine = createRender(patch, sampleRate);
  const frames = patch.duration * sampleRate;
  const header = wavHeader(frames, sampleRate);
  self.postMessage({ piece: header }, [header]);
  let peak = 0;
  for (let at = 0; at < frames; at += PIECE_SECONDS * sampleRate) {
    const length = Math.min(PIECE_SECONDS * sampleRate, frames - at);
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    engine.process(left, right);
    for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    const piece = encodeFrames(left, right);
    self.postMessage({ piece, progress: (at + length) / frames }, [piece]);
  }
  self.postMessage({ done: true, peak });
};
