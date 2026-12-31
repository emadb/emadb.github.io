// App state and event wiring. Every change of the settings asks the worker
// for the whole loop again; what comes back is what is drawn, heard and
// exported.

import { decodeAudioFile, encodeWav, downloadBlob } from "./wav.js";
import { createPlayer } from "./audio.js";
import { paintLoop, paintTape, drawWithMark } from "./views.js";
import { SLIDERS, MACHINES, MAX_TAPE, settingsOf, defaultSettings } from "./settings.js";

const LIMIT_SECONDS = 60;
const SHORTEST_SECONDS = 0.2;
const LOG_STEPS = 1000;

const $ = (id) => document.getElementById(id);
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const player = createPlayer();

const state = {
  loop: null, // { name, sampleRate, frames, channels }
  settings: defaultSettings(),
  hearing: "tape", // or "original"
  result: null, // { channels, trim }
};

let passing = false; // the status is only about the render under way

function setStatus(text, isError = false) {
  passing = false;
  $("status").textContent = text;
  $("status").classList.toggle("status-error", isError);
}

/* ---------- rendering ---------- */

let worker = null;
let working = null; // the job in the worker: { loop }
let stale = false; // the settings have moved on since it left
let workerLoop = null; // the loop the worker has
let exportWaiting = false;

// One job at a time. Whatever changes meanwhile goes into the next one, so a
// moving slider is followed as closely as the machine allows.
function render() {
  const { loop, settings } = state;
  if (!loop) return;
  if (working) {
    stale = true;
    return;
  }
  stale = false;
  working = { loop };
  if (!worker) {
    worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    worker.onmessage = receive;
    worker.onerror = fail;
  }
  const message = { settings: { ...settings } };
  if (workerLoop !== loop) {
    message.source = { channels: loop.channels, sampleRate: loop.sampleRate };
    workerLoop = loop;
  }
  worker.postMessage(message);
}

function receive({ data }) {
  const { loop } = working;
  working = null;
  if (loop === state.loop) {
    state.result = data;
    if (passing) setStatus("");
    if (player.playing()) player.swap(...sound());
    refreshTransport();
    repaintLoop();
  }
  if (stale) render();
  else if (exportWaiting) exportWav();
}

// The next render starts over with a new worker.
function fail(e) {
  e.preventDefault();
  worker.terminate();
  worker = working = workerLoop = null;
  exportWaiting = stale = false;
  setStatus("The tape could not be rendered. Reload the page and try again.", true);
}

// What to hear, at the same loudness either way.
function sound() {
  const { loop, result, hearing } = state;
  return hearing === "tape" ? [result.channels, loop.sampleRate, 1] : [loop.channels, loop.sampleRate, result.trim];
}

function change(edit) {
  edit(state.settings);
  if (!exportWaiting && !passing) setStatus("");
  refreshInspector();
  repaintTape();
  render();
}

/* ---------- files ---------- */

let loadRun = 0;

async function loadLoop(file) {
  if (!file) return;
  const run = ++loadRun;
  setStatus(`Opening ${file.name}…`);
  let loop;
  try {
    loop = await decodeAudioFile(file, LIMIT_SECONDS);
    if (loop.frames < SHORTEST_SECONDS * loop.sampleRate) throw new Error(`"${file.name}" is too short to loop.`);
    if (!loop.channels.some((c) => c.some((v) => Math.abs(v) > 1e-4))) throw new Error(`"${file.name}" is silent.`);
  } catch (err) {
    if (run === loadRun) setStatus(err.message, true);
    return;
  }
  if (run !== loadRun) return;
  player.stop();
  const lost = exportWaiting ? state.loop.name : null;
  exportWaiting = false;
  Object.assign(state, { loop, result: null });
  $("loop-name").textContent = `${loop.name} · ${(loop.frames / loop.sampleRate).toFixed(2)} s`;
  if (lost) {
    setStatus(`"${lost}" was not exported: another loop was opened first.`, true);
  } else {
    setStatus("Recording to tape…");
    passing = true;
  }
  refreshTransport();
  repaint();
  render();
}

function exportWav() {
  if (!state.result) return;
  if (working || stale) {
    exportWaiting = true;
    setStatus("Exporting as soon as the tape is ready…");
    return;
  }
  exportWaiting = false;
  const { loop, result } = state;
  const filename = `${loop.name.replace(/\.[^.]*$/, "") || "loop"}-tape.wav`;
  downloadBlob(encodeWav(result.channels, loop.sampleRate), filename);
  setStatus(`Exported ${filename}`);
}

/* ---------- transport ---------- */

function play(offset = 0) {
  if (!state.result) return;
  const [channels, sampleRate, level] = sound();
  player.play(channels, sampleRate, { level, offset });
  refreshTransport();
  requestDraw();
}

function stop() {
  player.stop();
  refreshTransport();
  requestDraw();
}

function hear(what) {
  state.hearing = what;
  if (player.playing()) player.swap(...sound());
  refreshTransport();
  repaintLoop();
}

function refreshTransport() {
  const { result, hearing } = state;
  $("btn-play").textContent = player.playing() ? "Stop" : "Play";
  $("btn-play").disabled = $("btn-export").disabled = !result;
  $("hear-tape").checked = hearing === "tape";
  $("hear-original").checked = hearing === "original";
  $("trim").textContent = result && result.trim < 0.999 ? `turned down ${(-20 * Math.log10(result.trim)).toFixed(1)} dB to fit` : "";
}

/* ---------- drawing ---------- */

const loopLayer = document.createElement("canvas");
const tapeLayer = document.createElement("canvas");
const dpr = () => window.devicePixelRatio || 1;
let paintedDensity = 0;
let drawPending = false;

function fitCanvas(canvas, layer) {
  const box = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.round(box.width * dpr()));
  const height = Math.max(1, Math.round(box.height * dpr()));
  for (const c of [canvas, layer]) {
    if (c.width !== width) c.width = width;
    if (c.height !== height) c.height = height;
  }
}

function repaintLoop() {
  const { loop, result, hearing } = state;
  fitCanvas($("loop-canvas"), loopLayer);
  paintLoop(loopLayer, { original: loop?.channels, taped: result?.channels, trim: result?.trim, hearing });
  $("loop-empty").hidden = $("tape-empty").hidden = !!loop;
  requestDraw();
}

function repaintTape() {
  const { loop, settings } = state;
  fitCanvas($("tape-canvas"), tapeLayer);
  paintTape(tapeLayer, { settings, seconds: loop ? loop.frames / loop.sampleRate : 0, stereo: loop?.channels.length === 2, dpr: dpr() });
  requestDraw();
}

function repaint() {
  paintedDensity = dpr();
  repaintLoop();
  repaintTape();
}

function requestDraw() {
  if (drawPending) return;
  drawPending = true;
  requestAnimationFrame(draw);
}

function draw() {
  drawPending = false;
  if (dpr() !== paintedDensity) repaint();
  paintFrame();
  if (player.playing()) requestDraw();
}

function paintFrame() {
  const time = player.currentTime();
  const at = player.playing() ? (time * state.loop.sampleRate) / state.loop.frames : null;
  drawWithMark($("loop-canvas"), loopLayer, at, dpr());
  drawWithMark($("tape-canvas"), tapeLayer, at, dpr());
  $("time-readout").textContent = `${time.toFixed(2)} s`;
}

/* ---------- inspector ---------- */

const toSlider = (spec, v) => (spec.log ? (LOG_STEPS * Math.log(v / spec.min)) / Math.log(spec.max / spec.min) : v);
const fromSlider = (spec, v) => (spec.log ? spec.min * (spec.max / spec.min) ** (v / LOG_STEPS) : v);

for (const slot of document.querySelectorAll("[data-sliders]")) {
  for (const id of slot.dataset.sliders.split(" ")) {
    const spec = SLIDERS[id];
    const row = document.createElement("label");
    row.className = "slider-row";
    row.title = spec.title;
    row.innerHTML = `<span class="slider-head"><span class="field-name"></span><span class="slider-value mono"></span></span>`;
    row.querySelector(".field-name").textContent = spec.label;
    const input = document.createElement("input");
    Object.assign(input, { type: "range", id: `slider-${id}` }, spec.log
      ? { min: 0, max: LOG_STEPS, step: 1 }
      : { min: spec.min, max: spec.max, step: spec.step });
    input.addEventListener("input", () => change((settings) => { settings[id] = fromSlider(spec, Number(input.value)); }));
    row.append(input);
    slot.append(row);
  }
}

for (const [id, { label }] of Object.entries(MACHINES)) {
  const button = document.createElement("button");
  button.className = "btn";
  button.id = `machine-${id}`;
  button.textContent = label;
  button.addEventListener("click", () => change((settings) => Object.assign(settings, settingsOf(id))));
  $("machines").append(button);
}

function refreshInspector() {
  const { settings } = state;
  for (const [id, spec] of Object.entries(SLIDERS)) {
    const input = $(`slider-${id}`);
    const value = toSlider(spec, settings[id]);
    // A log slider rounds; leave it alone if it already says this value.
    if (Math.abs(Number(input.value) - value) > (spec.log ? 0.51 : 0)) input.value = value;
    input.parentElement.querySelector(".slider-value").textContent = spec.format(settings[id]);
  }
  for (const id of Object.keys(MACHINES)) {
    const same = Object.entries(settingsOf(id)).every(([key, value]) => settings[key] === value);
    $(`machine-${id}`).setAttribute("aria-pressed", String(same));
  }
  $("tape").value = settings.tape;
}

$("tape").addEventListener("change", (e) => {
  const value = Math.round(Number(e.target.value));
  if (e.target.value !== "" && Number.isFinite(value)) change((settings) => { settings.tape = clamp(value, 1, MAX_TAPE); });
  else refreshInspector();
});
$("btn-tape").addEventListener("click", () => change((settings) => {
  // Any tape but this one.
  settings.tape = ((settings.tape + Math.floor(Math.random() * (MAX_TAPE - 1))) % MAX_TAPE) + 1;
}));
$("hear-tape").addEventListener("change", () => hear("tape"));
$("hear-original").addEventListener("change", () => hear("original"));

/* ---------- buttons, files, keys ---------- */

$("btn-play").addEventListener("click", () => (player.playing() ? stop() : play()));
$("btn-export").addEventListener("click", exportWav);
$("btn-open").addEventListener("click", () => $("file-loop").click());
$("file-loop").addEventListener("change", (e) => {
  const [file] = e.target.files;
  e.target.value = ""; // so the same file can be picked again
  loadLoop(file);
});

for (const id of ["loop-canvas", "tape-canvas"]) {
  $(id).addEventListener("click", (e) => {
    if (!state.result) return;
    const box = e.target.getBoundingClientRect();
    const at = clamp((e.clientX - box.left) / box.width, 0, 0.9999);
    play((at * state.loop.frames) / state.loop.sampleRate);
  });
}

const dropZone = $("loop-zone");
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("drop");
});
window.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) dropZone.classList.remove("drop");
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("drop");
  loadLoop(e.dataTransfer.files[0]);
});

// Space belongs to the transport, unless a control that uses it has keyboard
// focus. Controls operated with the pointer give focus up right away, or the
// next Space would press them again.
const USES_SPACE = "input[type=radio], button";
let lastInput = "key";
window.addEventListener("pointerdown", () => { lastInput = "pointer"; });
window.addEventListener("click", () => {
  if (lastInput === "pointer" && document.activeElement?.matches(USES_SPACE)) document.activeElement.blur();
});
window.addEventListener("keydown", (e) => {
  lastInput = "key";
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key.toLowerCase() === "o" && !e.target.closest?.("input[type=number]")) {
    hear(state.hearing === "tape" ? "original" : "tape");
    return;
  }
  if (e.code !== "Space" || e.target.closest?.(USES_SPACE)) return;
  e.preventDefault();
  if (e.target.matches?.("input[type=number]")) e.target.blur(); // takes in what was typed
  if (player.playing()) stop();
  else play();
});

// Resizing a canvas empties it, so fill it again before the browser paints.
const resized = new ResizeObserver(() => { repaint(); paintFrame(); });
resized.observe($("loop-canvas"));
resized.observe($("tape-canvas"));

// Moving to a screen of another density resizes nothing. draw() notices it,
// but has to be asked when nothing is playing.
window.addEventListener("pointermove", () => { if (dpr() !== paintedDensity) requestDraw(); });

refreshInspector();
refreshTransport();
repaint();
