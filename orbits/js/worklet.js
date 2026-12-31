// The engine, live. Loaded into the audio thread by player.js.

import { Engine } from "./engine.js";

registerProcessor("orbits", class extends AudioWorkletProcessor {
  constructor({ processorOptions: { patch, startSeconds } }) {
    super();
    this.engine = new Engine(patch, sampleRate, { startSeconds });
    this.running = true;
    this.port.onmessage = ({ data }) => {
      if (data === "quit") this.running = false;
      else this.engine.setPatch(data);
    };
  }

  process(inputs, [[left, right]]) {
    this.engine.process(left, right);
    return this.running;
  }
});
