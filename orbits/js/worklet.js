// The engine, live. Loaded into the audio thread by player.js.

import { Engine } from "./engine.js";

registerProcessor("orbits", class extends AudioWorkletProcessor {
  constructor({ processorOptions: { patch, startSeconds, phasing } }) {
    super();
    this.engine = new Engine(patch, sampleRate, { startSeconds, phasing });
    this.running = true;
    this.port.onmessage = ({ data }) => {
      if (data.quit) this.running = false;
      if (data.patch) this.engine.setPatch(data.patch);
      if (data.phasing) this.engine.setPhasing(data.phasing, data.time);
    };
  }

  process(inputs, [[left, right]]) {
    this.engine.process(left, right);
    return this.running;
  }
});
