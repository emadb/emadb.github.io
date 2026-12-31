// Renders away from the page, which stays responsive with long loops.

import { analyze, renderTape } from "./tape.js";

let source = null;

self.onmessage = ({ data }) => {
  if (data.source) source = { ...data.source, ...analyze(data.source.channels, data.source.sampleRate) };
  const { channels, trim } = renderTape(source, data.settings);
  self.postMessage({ channels, trim }, channels.map((c) => c.buffer));
};
