// App state and event wiring. Every change of the settings asks the worker
// for the whole texture again; what comes back is what is drawn, heard and
// exported.

import { encodeWav, downloadBlob } from "./wav.js";
import { createPlayer } from "./audio.js";
import { paintBlock } from "./views.js";
import {
  SLIDERS, CHORDS, FIGURES, ROOTS, LENGTHS, MAX_BLOCK, SAMPLE_RATE,
  figure, noteName, secondsOf, toHash, fromHash,
} from "./settings.js";

const $ = (id) => document.getElementById(id);
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const player = createPlayer();

const state = {
  settings: fromHash(location.hash),
  result: null, // { channels, levels, settings } as last carved
};

function setStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("status-error", isError);
}

/* ---------- carving ---------- */

let worker = null;
let working = null; // the settings being carved
let stale = false; // they have moved on since
let exportWaiting = false;

// One job at a time. Whatever changes meanwhile goes into the next one, so a
// moving slider is followed as closely as the machine allows.
function render() {
  if (working) {
    stale = true;
    return;
  }
  stale = false;
  working = { ...state.settings };
  if (!worker) {
    worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    worker.onmessage = receive;
    worker.onerror = fail;
  }
  worker.postMessage(working);
}

function receive({ data }) {
  state.result = { ...data, settings: working };
  working = null;
  player.swap(data.channels, SAMPLE_RATE);
  refreshTransport();
  repaint();
  if (stale) render();
  else if (exportWaiting) exportWav();
}

// The next render starts over with a new worker.
function fail(e) {
  e.preventDefault();
  worker.terminate();
  worker = working = null;
  exportWaiting = stale = false;
  setStatus("The texture could not be carved. Reload the page and try again.", true);
}

let addressTimer = 0;

function change(edit) {
  edit(state.settings);
  if (!exportWaiting) setStatus("");
  refreshInspector();
  repaint();
  render();
  // Browsers limit how often the address may change.
  clearTimeout(addressTimer);
  addressTimer = setTimeout(() => history.replaceState(null, "", toHash(state.settings)), 300);
}

// Another address typed or pasted over this one.
window.addEventListener("hashchange", () => change((settings) => Object.assign(settings, fromHash(location.hash))));

function exportWav() {
  if (!state.result) return;
  if (working) {
    exportWaiting = true;
    setStatus("Exporting as soon as the texture is ready…");
    return;
  }
  exportWaiting = false;
  const { channels, settings } = state.result;
  const filename = `marble-${noteName(settings.root).replace("♯", "sharp").replace("♭", "flat")}-${settings.chord}-${settings.block}.wav`;
  downloadBlob(encodeWav(channels, SAMPLE_RATE), filename);
  setStatus(`Exported ${filename}`);
}

/* ---------- transport ---------- */

function toggle() {
  if (player.playing()) player.stop();
  else if (state.result) player.play(state.result.channels, SAMPLE_RATE);
  refreshTransport();
  requestDraw();
}

function refreshTransport() {
  $("btn-play").textContent = player.playing() ? "Stop" : "Play";
  $("btn-play").disabled = $("btn-export").disabled = !state.result;
}

/* ---------- drawing ---------- */

const dpr = () => window.devicePixelRatio || 1;
const canvas = $("block");
let paintedDensity = 0;
let repaintNeeded = false;
let drawPending = false;

function repaint() {
  repaintNeeded = true;
  requestDraw();
}

function requestDraw() {
  if (drawPending) return;
  drawPending = true;
  requestAnimationFrame(draw);
}

function draw() {
  drawPending = false;
  if (dpr() !== paintedDensity) repaintNeeded = true;
  if (repaintNeeded) paint();
  const seconds = secondsOf((state.result?.settings ?? state.settings).length);
  $("time-readout").textContent = `${player.currentTime().toFixed(1)} / ${seconds.toFixed(1)} s`;
  if (player.playing()) requestDraw();
}

function paint() {
  repaintNeeded = false;
  paintedDensity = dpr();
  const box = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(box.width * dpr()));
  canvas.height = Math.max(1, Math.round(box.height * dpr()));
  paintBlock(canvas, { settings: state.settings, levels: state.result?.levels, dpr: dpr() });
}

// Resizing empties a canvas, so fill it again before the browser paints.
new ResizeObserver(paint).observe(canvas);
// Moving to a screen of another density resizes nothing.
window.addEventListener("pointermove", () => { if (dpr() !== paintedDensity) requestDraw(); });

/* ---------- carving by hand ---------- */

let drag = null; // { pointerId, x, y, carve, color }
const SPAN = 0.8; // of the canvas, from one end of a control to the other
const hundredth = (v) => Math.round(v * 100) / 100;

canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || drag) return;
  canvas.setPointerCapture(e.pointerId);
  const { carve, color } = state.settings;
  drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, carve, color };
});
canvas.addEventListener("pointermove", (e) => {
  if (drag?.pointerId !== e.pointerId) return;
  const box = canvas.getBoundingClientRect();
  const carve = hundredth(clamp(drag.carve + (e.clientY - drag.y) / box.height / SPAN, 0, 1));
  const color = hundredth(clamp(drag.color + (e.clientX - drag.x) / box.width / SPAN, 0, 1));
  if (carve === state.settings.carve && color === state.settings.color) return;
  change((settings) => Object.assign(settings, { carve, color }));
});
for (const type of ["pointerup", "pointercancel"]) {
  canvas.addEventListener(type, (e) => { if (drag?.pointerId === e.pointerId) drag = null; });
}

/* ---------- inspector ---------- */

for (const slot of document.querySelectorAll("[data-sliders]")) {
  for (const id of slot.dataset.sliders.split(" ")) {
    const { label, title, min, max, step } = SLIDERS[id];
    const row = document.createElement("label");
    row.className = "slider-row";
    row.title = title;
    row.innerHTML = `<span class="slider-head"><span class="field-name"></span><span class="slider-value mono"></span></span>`;
    row.querySelector(".field-name").textContent = label;
    const input = document.createElement("input");
    Object.assign(input, { type: "range", id: `slider-${id}`, min, max, step });
    input.addEventListener("input", () => change((settings) => { settings[id] = Number(input.value); }));
    // A finger that turns out to scroll the page has moved the slider already.
    let before = null;
    input.addEventListener("pointerdown", () => { before = state.settings[id]; });
    input.addEventListener("pointercancel", () => change((settings) => { settings[id] = before; }));
    row.append(input);
    slot.append(row);
  }
}

for (const [id, { label }] of Object.entries(FIGURES)) {
  const button = document.createElement("button");
  button.className = "btn";
  button.id = `figure-${id}`;
  button.textContent = label;
  button.addEventListener("click", () => change((settings) => Object.assign(settings, figure(id))));
  $("figures").append(button);
}

for (let note = ROOTS.min; note <= ROOTS.max; note++) $("root").append(new Option(noteName(note), note));
for (const [id, { label }] of Object.entries(CHORDS)) $("chord").append(new Option(label, id));
for (const length of LENGTHS) $("length").append(new Option(`${secondsOf(length).toFixed(1)} seconds`, length));

function refreshInspector() {
  const { settings } = state;
  for (const [id, { format }] of Object.entries(SLIDERS)) {
    const input = $(`slider-${id}`);
    if (Number(input.value) !== settings[id]) input.value = settings[id];
    input.parentElement.querySelector(".slider-value").textContent = format(settings[id]);
  }
  for (const id of Object.keys(FIGURES)) {
    const same = Object.entries(figure(id)).every(([key, value]) => settings[key] === value);
    $(`figure-${id}`).setAttribute("aria-pressed", String(same));
  }
  for (const id of ["root", "chord", "length"]) $(id).value = settings[id];
  $("block-number").value = settings.block;
}

$("chord").addEventListener("change", (e) => change((settings) => { settings.chord = e.target.value; }));
for (const id of ["root", "length"]) {
  $(id).addEventListener("change", (e) => change((settings) => { settings[id] = Number(e.target.value); }));
}
$("block-number").addEventListener("change", (e) => {
  const value = Math.round(Number(e.target.value));
  if (e.target.value !== "" && Number.isFinite(value)) change((settings) => { settings.block = clamp(value, 1, MAX_BLOCK); });
  else refreshInspector();
});
$("btn-block").addEventListener("click", () => change((settings) => {
  // Any block but this one.
  settings.block = ((settings.block + Math.floor(Math.random() * (MAX_BLOCK - 1))) % MAX_BLOCK) + 1;
}));
$("btn-play").addEventListener("click", toggle);
$("btn-export").addEventListener("click", exportWav);

/* ---------- keys ---------- */

// Space belongs to the transport, unless a control that uses it has keyboard
// focus. Controls operated with the pointer give focus up right away, or the
// next Space would press them again.
const USES_SPACE = "select, button";
let lastInput = "key";
let focusedBy = "key"; // the control that has focus now
window.addEventListener("focusin", () => { focusedBy = lastInput; });
window.addEventListener("pointerdown", () => { lastInput = "pointer"; });
window.addEventListener("click", () => {
  if (lastInput === "pointer" && document.activeElement?.matches("button")) document.activeElement.blur();
});
window.addEventListener("change", (e) => { if (lastInput === "pointer" && e.target.matches("select")) e.target.blur(); });
window.addEventListener("keydown", (e) => {
  lastInput = "key";
  if (e.code !== "Space" || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  // A list opened with the pointer and closed unchanged still has focus.
  const leftBehind = focusedBy === "pointer" && e.target.matches?.("select");
  if (!leftBehind && e.target.closest?.(USES_SPACE)) return;
  e.preventDefault();
  if (e.target.matches?.("select, input[type=number]")) e.target.blur(); // takes in what was typed
  toggle();
});

refreshInspector();
refreshTransport();
render();
