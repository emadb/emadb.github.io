// App state and event wiring. A line of patterns leads from the loop to the
// current parent; the children are worked out from the parent, the settings
// and a number, so the same three always give the same children.

import { decodeAudioFile, encodeWav, downloadBlob } from "./wav.js";
import { KINDS, mixToMono, analyze, findAttacks, cutHits, numberSounds, guessBeats } from "./hits.js";
import { originalPattern, breed } from "./breed.js";
import { render } from "./render.js";
import { createPlayer } from "./audio.js";
import { paintLoop, paintPattern, drawWithMark, kindAt, GUTTER } from "./views.js";
import { SLIDERS, MUTATIONS, CHILDREN, MAX_BROOD, MAX_BEATS, STEPS_PER_BEAT, defaultSettings } from "./settings.js";

const LIMIT_SECONDS = 30;
const SHORTEST_SECONDS = 0.2;
const LONGEST_LINE_SECONDS = 300;
const REPEATS = [1, 2, 4, 8];

const $ = (id) => document.getElementById(id);
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const player = createPlayer();

const state = {
  loop: null, // { name, sampleRate, frames, channels, mono, peak, analysis }
  beats: 4,
  hits: [], // { frame, length, kind, sound, corrected }
  cutByHits: true, // or evenly, when there are none
  line: [], // patterns, from the loop itself to the current parent
  children: [], // patterns
  // What Play, Breed and Export are about.
  chosen: { from: "line", index: 0 },
  whole: false, // the whole line is playing instead
  repeats: 2,
  settings: defaultSettings(),
};

function setStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("status-error", isError);
}

const steps = () => state.beats * STEPS_PER_BEAT;
const loopSeconds = () => state.loop.frames / state.loop.sampleRate;
const chosenPattern = () => state[state.chosen.from === "line" ? "line" : "children"][state.chosen.index];

/* ---------- sound ---------- */

let rendered = new WeakMap(); // patterns never change once made, hits do

function soundOf(pattern) {
  const { loop, hits } = state;
  if (!rendered.has(pattern)) rendered.set(pattern, render([pattern], { ...loop, hits, steps: steps() }));
  return rendered.get(pattern);
}

const wholeLine = () => state.line.flatMap((pattern) => Array(state.repeats).fill(pattern));
const lineSeconds = () => (state.loop ? state.line.length * state.repeats * loopSeconds() : 0);
const soundOfLine = () => render(wholeLine(), { ...state.loop, hits: state.hits, steps: steps() });

// Whatever plays goes over to what is chosen now, at the same place.
function follow() {
  if (player.playing()) player.swap(state.whole ? soundOfLine() : soundOf(chosenPattern()), state.loop.sampleRate);
}

/* ---------- the family ---------- */

// A new loop, or new cuts in it: everything starts over.
function startOver() {
  const { loop, hits } = state;
  rendered = new WeakMap();
  state.line = [originalPattern(hits, loop.frames, steps())];
  state.chosen = { from: "line", index: 0 };
  state.whole = false;
  raise();
}

function cut() {
  const { loop, settings } = state;
  const frames = findAttacks(loop.analysis, settings.sensitivity);
  const found = frames.length > 0;
  // Without anything that stands out, cut on every half beat.
  const cuts = found ? frames : Array.from({ length: state.beats * 2 }, (_, i) => Math.round((i * loop.frames) / state.beats / 2));
  const corrected = new Map(state.hits.filter((hit) => hit.corrected).map((hit) => [hit.frame, hit.kind]));
  state.hits = cutHits(loop.analysis, cuts);
  for (const hit of state.hits) if (corrected.has(hit.frame)) Object.assign(hit, { kind: corrected.get(hit.frame), corrected: true });
  numberSounds(state.hits, loop.channels, loop.sampleRate);
  state.cutByHits = found;
  startOver();
  setStatus(found ? `${frames.length} hits` : "No clear hits found, so the loop is cut on every half beat. More Sensitivity may help.");
}

let stillShown = false; // that nothing can change

// The children of the last of the line.
function raise() {
  const { loop, hits, line, settings } = state;
  state.children = breed(line.at(-1), {
    hits, size: loop.frames, steps: steps(), stepSeconds: loopSeconds() / steps(), settings,
  });
  refresh();
  if (state.chosen.from === "children" && !state.whole) follow();
  const still = hits.every((hit) => settings.locks.includes(hit.kind)) ? "Every hit is locked: the children are all like their parent"
    : Object.keys(MUTATIONS).every((id) => settings[id] === 0) ? "All mutations are at 0%: the children are all like their parent" : "";
  if (still || stillShown) setStatus(still);
  stillShown = !!still;
}

const otherBrood = () => ((state.settings.brood + Math.floor(Math.random() * (MAX_BROOD - 1))) % MAX_BROOD) + 1;

// What is chosen becomes the parent. An ancestor takes up its line again from
// where it stands.
function breedChosen() {
  const { line, chosen } = state;
  if (!line.length) return;
  const wasWhole = state.whole;
  if (chosen.from === "children") line.push(chosenPattern());
  else line.length = chosen.index + 1;
  state.chosen = { from: "line", index: line.length - 1 };
  state.whole = false;
  state.settings.brood = otherBrood();
  raise();
  if (wasWhole) follow();
  setStatus(line.length > 1 ? `Generation ${line.length - 1}` : "");
  $("line").lastChild.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function choose(from, index) {
  if (index >= state[from].length) return;
  state.chosen = { from, index };
  state.whole = false;
  setStatus("");
  if (player.playing()) follow();
  else play();
  refresh();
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
    if (loop.frames < SHORTEST_SECONDS * loop.sampleRate) throw new Error(`"${file.name}" is too short.`);
    loop.mono = mixToMono(loop.channels);
    loop.peak = loop.channels.reduce((p, c) => c.reduce((q, v) => Math.max(q, Math.abs(v)), p), 0);
    if (loop.peak < 1e-4) throw new Error(`"${file.name}" is silent.`);
    loop.analysis = analyze(loop.channels, loop.sampleRate);
  } catch (err) {
    if (run === loadRun) setStatus(err.message, true);
    return;
  }
  if (run !== loadRun) return;
  player.stop();
  state.loop = loop;
  state.hits = [];
  state.beats = guessBeats(loop.frames / loop.sampleRate);
  $("loop-name").textContent = `${loop.name} · ${loopSeconds().toFixed(2)} s`;
  cut();
}

const stem = () => state.loop.name.replace(/\.[^.]*$/, "") || "loop";

function exportWav() {
  const { loop, line, chosen } = state;
  const generation = chosen.from === "line" ? chosen.index : line.length;
  const filename = `${stem()}-gen${generation}${chosen.from === "children" ? `-child${chosen.index + 1}` : ""}.wav`;
  downloadBlob(encodeWav(soundOf(chosenPattern()), loop.sampleRate), filename);
  setStatus(`Exported ${filename}`);
}

function exportLine() {
  const filename = `${stem()}-line.wav`;
  downloadBlob(encodeWav(soundOfLine(), state.loop.sampleRate), filename);
  setStatus(`Exported ${filename}`);
}

/* ---------- transport ---------- */

function play() {
  player.play(state.whole ? soundOfLine() : soundOf(chosenPattern()), state.loop.sampleRate);
  refresh();
}

function toggle() {
  if (!state.loop) return;
  if (player.playing()) {
    player.stop();
    state.whole = false;
    refresh();
  } else {
    play();
  }
}

function playLine() {
  state.whole = true;
  state.chosen = { from: "line", index: state.line.length - 1 };
  player.play(soundOfLine(), state.loop.sampleRate);
  refresh();
}

/* ---------- drawing ---------- */

const loopLayer = document.createElement("canvas");
const layers = new WeakMap(); // by the canvas of a card
const dpr = () => window.devicePixelRatio || 1;
let paintNeeded = true;
let paintedDensity = 0;
let drawPending = false;

function fit(canvas, layer) {
  const box = canvas.getBoundingClientRect();
  for (const c of [canvas, layer]) {
    c.width = Math.max(1, Math.round(box.width * dpr()));
    c.height = Math.max(1, Math.round(box.height * dpr()));
  }
}

function requestPaint() {
  paintNeeded = true;
  requestDraw();
}

function requestDraw() {
  if (drawPending) return;
  drawPending = true;
  requestAnimationFrame(draw);
}

const cards = () => [...document.querySelectorAll(".card")].map((card) => {
  const { from, index } = card.dataset;
  const parent = from === "children" ? state.line.at(-1) : state.line[index - 1];
  return { canvas: card.querySelector("canvas"), from, index: Number(index), events: state[from][index], parent };
});

function paint() {
  paintNeeded = false;
  paintedDensity = dpr();
  const { loop, hits, beats } = state;
  fit($("loop-canvas"), loopLayer);
  paintLoop(loopLayer, { loop, hits, beats, dpr: dpr() });
  for (const { canvas, events, parent } of cards()) {
    if (!layers.has(canvas)) layers.set(canvas, document.createElement("canvas"));
    fit(canvas, layers.get(canvas));
    if (events) paintPattern(layers.get(canvas), { events, parent, hits, steps: steps(), beats, dpr: dpr() });
  }
}

function draw() {
  drawPending = false;
  if (dpr() !== paintedDensity) paintNeeded = true;
  if (paintNeeded) paint();
  paintFrame();
  if (player.playing()) requestDraw();
}

function paintFrame() {
  const time = player.currentTime();
  const playing = player.playing();
  const turns = playing ? time / loopSeconds() : 0;
  const at = playing ? turns - Math.floor(turns) : null;
  const heard = state.whole ? { from: "line", index: Math.floor(turns / state.repeats) } : state.chosen;
  // The loop itself is the first of the line.
  drawWithMark($("loop-canvas"), loopLayer, heard.from === "line" && heard.index === 0 ? at : null, dpr(), 0, GUTTER);
  for (const { canvas, from, index } of cards()) {
    const here = from === heard.from && index === heard.index;
    drawWithMark(canvas, layers.get(canvas), here ? at : null, dpr(), 6);
  }
  $("time-readout").textContent = `${time.toFixed(2)} s`;
}

/* ---------- the page ---------- */

function makeCards(slot, from, labels) {
  while (slot.children.length > labels.length) slot.lastChild.remove();
  while (slot.children.length < labels.length) {
    const index = slot.children.length;
    const card = document.createElement("button");
    card.className = "card";
    Object.assign(card.dataset, { from, index });
    card.append(document.createElement("canvas"), document.createElement("span"));
    card.addEventListener("click", () => choose(from, index));
    card.addEventListener("dblclick", breedChosen);
    slot.append(card);
  }
  labels.forEach((label, i) => {
    const card = slot.children[i];
    const pressed = state.chosen.from === from && state.chosen.index === i;
    card.querySelector("span").textContent = label;
    card.setAttribute("aria-label", from === "children" ? `Child ${label}` : label);
    card.setAttribute("aria-pressed", String(pressed));
  });
}

function refresh() {
  const { loop, beats, line, children, settings, chosen, repeats } = state;
  for (const [id, spec] of Object.entries({ ...SLIDERS, ...MUTATIONS })) {
    const input = $(`slider-${id}`);
    if (Number(input.value) !== settings[id]) input.value = settings[id];
    input.parentElement.querySelector(".slider-value").textContent = spec.format(settings[id]);
  }
  for (const kind of KINDS) $(`lock-${kind}`).checked = settings.locks.includes(kind);
  $("brood").value = settings.brood;
  $("beats").value = beats;
  $("tempo").textContent = loop ? `· ${((beats * 60) / loopSeconds()).toFixed(1)} BPM` : "";

  // The patterns are made of these cuts on this grid.
  const settled = line.length > 1;
  $("beats").disabled = $("slider-sensitivity").disabled = settled;
  $("loop-hint").textContent = !loop ? "" : settled
    ? "To change these, or the kind of a hit, go back to the loop: choose it among the ancestors and breed it."
    : "When nothing plays, click a hit to hear it. Click another row under it if it is not the drum it was taken for.";

  makeCards($("line"), "line", line.map((_, i) => (i === 0 ? "Loop" : `Gen ${i}`)));
  makeCards($("children"), "children", children.length ? children.map((_, i) => `${i + 1}`) : Array(CHILDREN).fill(""));
  for (const card of $("children").children) card.disabled = !loop;
  $("loop-empty").hidden = !!loop;
  $("line-hint").textContent = loop ? "from the loop to the parent of the children below" : "the line you have bred so far will be here";

  for (const id of ["btn-play", "btn-breed", "btn-brood", "btn-export"]) $(id).disabled = !loop;
  $("btn-play").textContent = player.playing() ? "Stop" : "Play";
  $("btn-breed").textContent = chosen.from === "children" || !loop ? "Breed This One" : `Breed ${chosen.index === 0 ? "the Loop" : `Gen ${chosen.index}`} Again`;
  const seconds = Math.round(lineSeconds());
  const tooLong = lineSeconds() > LONGEST_LINE_SECONDS;
  $("btn-play-line").disabled = $("btn-export-line").disabled = !loop || line.length < 2 || tooLong;
  $("line-length").textContent = line.length < 2 ? "Breed a child to begin a line."
    : `${line.length} patterns, ${(line.length * repeats * beats) / 4} bars, ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}${tooLong ? ": too long, the limit is 5 minutes" : ""}`;
  requestPaint();
}

/* ---------- inspector ---------- */

for (const slot of document.querySelectorAll("[data-sliders]")) {
  for (const id of slot.dataset.sliders.split(" ")) {
    const { label, title, min, max, step } = { ...SLIDERS, ...MUTATIONS }[id];
    const row = document.createElement("label");
    row.className = "slider-row";
    row.title = title;
    row.innerHTML = `<span class="slider-head"><span class="field-name"></span><span class="slider-value mono"></span></span>`;
    row.querySelector(".field-name").textContent = label;
    const input = document.createElement("input");
    Object.assign(input, { type: "range", id: `slider-${id}`, min, max, step });
    const set = (value) => {
      if (state.settings[id] === value) return;
      state.settings[id] = value;
      if (!state.loop) refresh();
      else if (id === "sensitivity") recut();
      else raise();
    };
    input.addEventListener("input", () => set(Number(input.value)));
    // A finger that turns out to scroll the page has moved the slider already.
    let before = null;
    input.addEventListener("pointerdown", () => { before = state.settings[id]; });
    input.addEventListener("pointercancel", () => set(before));
    row.append(input);
    slot.append(row);
  }
}

// New cuts under a loop that may be playing. The loop itself sounds the same.
function recut() {
  const wasLoop = state.chosen.from === "line" && !state.whole;
  cut();
  if (!wasLoop) follow();
}

// Another grid under the same cuts.
function setBeats(beats) {
  if (beats === state.beats) return;
  state.beats = beats;
  if (!state.loop) return;
  if (!state.cutByHits) return recut();
  startOver();
  follow();
}

for (const kind of KINDS) {
  $(`lock-${kind}`).addEventListener("change", (e) => {
    const others = state.settings.locks.filter((k) => k !== kind);
    state.settings.locks = e.target.checked ? [...others, kind] : others;
    if (state.loop) raise();
  });
}

function wireInteger(id, min, max, apply) {
  $(id).addEventListener("change", (e) => {
    const value = Math.round(Number(e.target.value));
    if (e.target.value !== "" && Number.isFinite(value)) apply(clamp(value, min, max));
    refresh(); // also puts back what was there
  });
}
wireInteger("beats", 1, MAX_BEATS, setBeats);
wireInteger("brood", 1, MAX_BROOD, (v) => { state.settings.brood = v; if (state.loop) raise(); });
$("btn-brood").addEventListener("click", () => { state.settings.brood = otherBrood(); raise(); });

$("repeats").append(...REPEATS.map((n) => new Option(n === 1 ? "once" : `${n} times`, n)));
$("repeats").value = state.repeats;
$("repeats").addEventListener("change", (e) => {
  state.repeats = Number(e.target.value);
  if (state.whole && lineSeconds() > LONGEST_LINE_SECONDS) toggle();
  refresh();
  if (state.whole) follow();
});

/* ---------- the loop, by hand ---------- */

$("loop-canvas").addEventListener("click", (e) => {
  const { loop, hits, line } = state;
  if (!loop) return;
  const box = $("loop-canvas").getBoundingClientRect();
  const frame = ((e.clientX - box.left) / (box.width - GUTTER)) * loop.frames;
  if (frame >= loop.frames) return;
  const hit = hits.find((h) => (frame - h.frame + loop.frames) % loop.frames < h.length);
  const kind = kindAt(e.clientY - box.top, box.height);
  if (kind && kind !== hit.kind && line.length === 1) {
    Object.assign(hit, { kind, corrected: true });
    numberSounds(hits, loop.channels, loop.sampleRate);
    raise();
  }
  const { frame: from, length } = hit;
  const fade = Math.min(length, Math.round(0.005 * loop.sampleRate));
  player.hear(loop.channels.map((c) => Float32Array.from({ length }, (_, i) =>
    c[(from + i) % loop.frames] * Math.min(1, (length - i) / fade))), loop.sampleRate);
});

/* ---------- buttons, files, keys ---------- */

$("btn-play").addEventListener("click", toggle);
$("btn-breed").addEventListener("click", breedChosen);
$("btn-export").addEventListener("click", exportWav);
$("btn-play-line").addEventListener("click", playLine);
$("btn-export-line").addEventListener("click", exportLine);
$("btn-open").addEventListener("click", () => $("file-loop").click());
$("file-loop").addEventListener("change", (e) => {
  const [file] = e.target.files;
  e.target.value = ""; // so the same file can be picked again
  loadLoop(file);
});

window.addEventListener("dragover", (e) => {
  e.preventDefault();
  $("family").classList.add("drop");
});
window.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) $("family").classList.remove("drop");
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  $("family").classList.remove("drop");
  loadLoop(e.dataTransfer.files[0]);
});

// Space and Enter belong to the page, unless a control that uses them has
// keyboard focus. Controls operated with the pointer give focus up right
// away, or the next Space would press them again.
const USES_KEYS = "select, button, input[type=checkbox]";
let lastInput = "key";
let focusedBy = "key"; // the control that has focus now
window.addEventListener("focusin", () => { focusedBy = lastInput; });
window.addEventListener("pointerdown", () => { lastInput = "pointer"; });
window.addEventListener("click", () => {
  if (lastInput === "pointer" && document.activeElement?.matches("button, input[type=checkbox]")) document.activeElement.blur();
});
window.addEventListener("change", (e) => { if (lastInput === "pointer" && e.target.matches("select, input[type=number]")) e.target.blur(); });
window.addEventListener("keydown", (e) => {
  lastInput = "key";
  if (e.repeat && e.code === "Space" && !e.target.closest?.(USES_KEYS)) e.preventDefault(); // or the page scrolls
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !state.loop) return;
  const typing = e.target.matches?.("input[type=number], select");
  const number = Number(e.key);
  if (!typing && e.key.trim() && Number.isInteger(number) && number <= CHILDREN) {
    if (number === 0) choose("line", state.line.length - 1);
    else choose("children", number - 1);
    return;
  }
  if (e.code !== "Space" && e.key !== "Enter") return;
  // A list opened with the pointer and closed unchanged still has focus.
  const leftBehind = focusedBy === "pointer" && e.target.matches?.("select");
  if (!leftBehind && e.target.closest?.(USES_KEYS)) return;
  if (e.key === "Enter" && e.target.matches?.("input[type=number]")) {
    e.target.blur(); // takes in what was typed; the next key is for the page
    return;
  }
  if (typing && !leftBehind && e.key === "Enter") return;
  e.preventDefault();
  if (typing || leftBehind) e.target.blur(); // takes in what was typed
  if (e.key === "Enter") breedChosen();
  else toggle();
});

// Resizing a canvas empties it, so fill it again before the browser paints.
new ResizeObserver(() => { paint(); paintFrame(); }).observe($("family"));
window.addEventListener("pointermove", () => { if (dpr() !== paintedDensity) requestDraw(); });

refresh();
