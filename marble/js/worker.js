// Carves away from the page, which stays responsive meanwhile.

import { render } from "./carve.js";

self.onmessage = ({ data }) => {
  const result = render(data);
  self.postMessage(result, [...result.channels.map((c) => c.buffer), result.levels.buffer]);
};
