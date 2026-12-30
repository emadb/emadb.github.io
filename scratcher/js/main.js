// App state and event wiring. Everything the inspector or the loop view can
// change leads to one place, rebuild(), which writes the phrase, turns it
// into curves, and plays the curves into audio.

import { decodeAudioFile, encodeWav, downloadBlob } from "./wav.js";
import { mixToMono, findAttacks, strongest, guessBeats } from "./attacks.js";
import { GESTURES } from "./gestures.js";
import { writePhrase } from "./phrase.js";
import { buildCurves } from "./curves.js";
import { renderScratch, mixDown } from "./render.js";
import { createPlayer } from "./audio.js";
import { paintLoop, paintScore, drawWithMark } from "./views.js";
import { SLIDERS, MIX_STEP, DENSITIES, STYLES, defaultSettings } from "./settings.js";

const LIMIT_SECONDS = 30;
const SHORTEST_SECONDS = 0.2;
const MAX_BEATS = 64;
const MAX_SEED = 9999;
const REBUILD_DELAY_MS = 40;
const SLOW_MS = 60;
const SLOW_DELAY_MS = 140;
const LEAD_IN_SECONDS = 0.009;
const SNAP_PIXELS = 7;
const AUDITION_SECONDS = 0.3;

const $ = (id) => document.getElementById(id);
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const player = createPlayer();

const state = {
  loop: null, // { name, sampleRate, frames, channels, mono, peak, attacks }
  beats: 4, // how many the loop lasts
  cue: 0, // source frame the hand returns to
  settings: defaultSettings(),
  take: null, // { phrase, needle, fader, scratch, output, cue }
};

function setStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("status-error", isError);
}

/* ---------- the take ---------- */

let timer = 0;
let pending = null; // rebuild or remix
let lastCost = 0; // ms

// Follow a moving slider live as long as the work keeps up with it; with a
// long loop, wait for a pause instead of stuttering all the way.
function schedule(work) {
  if (pending !== rebuild) pending = work;
  const slow = lastCost > SLOW_MS;
  if (timer && !slow) return;
  clearTimeout(timer);
  timer = setTimeout(flush, slow ? SLOW_DELAY_MS : REBUILD_DELAY_MS);
}

function flush() {
  if (!pending) return;
  const work = pending;
  const began = performance.now();
  work();
  lastCost = performance.now() - began;
}

function settle() {
  clearTimeout(timer);
  timer = 0;
  pending = null;
}

const scheduleRebuild = () => schedule(rebuild);

function rebuild() {
  settle();
  const { loop, beats, cue, settings } = state;
  if (!loop) return;
  const phrase = writePhrase({
    ...settings, beats,
    beatSeconds: loop.frames / loop.sampleRate / beats,
    unit: DENSITIES.find((d) => d.id === settings.density).unit,
  });
  const curves = buildCurves({ ...settings, phrase, beats, frames: loop.frames, sampleRate: loop.sampleRate });
  const scratch = renderScratch({
    ...curves,
    channels: loop.channels,
    // Attacks are cut a moment early, so the record is moving when the hit
    // comes. One right at the start of the loop needs its lead-in borrowed
    // from the end.
    cue: cue || -LEAD_IN_SECONDS * loop.sampleRate,
  });
  state.take = { phrase, cue, ...curves, scratch };
  remix();
}

// The scratch is unchanged; only what goes with it.
function remix() {
  if (pending === rebuild) return; // which ends in a remix of its own
  settle();
  const { loop, take, settings } = state;
  if (!take) return;
  take.output = mixDown({
    scratch: take.scratch, channels: loop.channels,
    beatLevel: settings.withBeat ? settings.beatLevel : 0,
  });
  if (player.playing() === "scratch") player.swap(take.output, loop.sampleRate);
  const count = take.phrase.length;
  setStatus(`${count} gesture${count === 1 ? "" : "s"} over ${state.beats} beat${state.beats === 1 ? "" : "s"}`);
  refreshTransport();
  repaint();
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
    if (loop.frames < SHORTEST_SECONDS * loop.sampleRate) {
      throw new Error(`"${file.name}" is too short to scratch.`);
    }
    loop.mono = mixToMono(loop.channels);
    loop.peak = loop.channels.reduce((p, c) => c.reduce((q, v) => Math.max(q, Math.abs(v)), p), 0);
    if (loop.peak < 1e-4) throw new Error(`"${file.name}" is silent.`);
  } catch (err) {
    if (run === loadRun) setStatus(err.message, true);
    return;
  }
  if (run !== loadRun) return;
  loop.attacks = findAttacks(loop.mono, loop.sampleRate);
  player.stop();
  state.loop = loop;
  state.beats = guessBeats(loop.frames / loop.sampleRate);
  state.cue = strongest(loop.attacks);
  $("loop-name").textContent = `${loop.name} · ${(loop.frames / loop.sampleRate).toFixed(2)} s`;
  refreshInspector();
  rebuild();
}

function exportWav() {
  flush();
  const { loop, take, settings } = state;
  if (!take) return;
  const stem = loop.name.replace(/\.[^.]*$/, "") || "loop";
  downloadBlob(encodeWav(take.output, loop.sampleRate), `${stem}-scratch${settings.withBeat ? "-beat" : ""}.wav`);
}

/* ---------- transport ---------- */

function play(what, offset = 0) {
  flush();
  const { loop, take } = state;
  if (!take) return;
  player.play(what, what === "scratch" ? take.output : loop.channels, loop.sampleRate, { offset });
  refreshTransport();
  requestDraw();
}

function stop() {
  player.stop();
  refreshTransport();
  requestDraw();
}

function refreshTransport() {
  const ready = !!state.take;
  for (const id of ["btn-play", "btn-play-loop", "btn-export"]) $(id).disabled = !ready;
  $("btn-stop").disabled = !player.playing();
}

/* ---------- drawing ---------- */

const loopLayer = document.createElement("canvas");
const scoreLayer = document.createElement("canvas");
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
  fitCanvas($("loop-canvas"), loopLayer);
  paintLoop(loopLayer, { loop: state.loop, cue: state.cue, reach: state.settings.reach, beats: state.beats, dpr: dpr() });
  requestDraw();
}

function repaint() {
  paintedDensity = dpr();
  fitCanvas($("score-canvas"), scoreLayer);
  paintScore(scoreLayer, { take: state.take, beats: state.beats, dpr: dpr() });
  $("loop-empty").hidden = $("score-empty").hidden = !!state.loop;
  repaintLoop();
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
  const { loop, take } = state;
  const playing = player.playing();
  const time = player.currentTime();
  let playhead = null; // on the score
  let needle = null; // on the loop
  if (playing && loop) {
    const at = (time * loop.sampleRate) / loop.frames;
    if (playing === "scratch") {
      playhead = at;
      const frame = take.cue + take.needle[Math.min(loop.frames - 1, Math.floor(time * loop.sampleRate))];
      needle = (frame % loop.frames) / loop.frames;
    } else {
      needle = at;
    }
  }
  drawWithMark($("loop-canvas"), loopLayer, needle, dpr());
  drawWithMark($("score-canvas"), scoreLayer, playhead, dpr());
  $("time-readout").textContent = `${time.toFixed(2)} s`;
}

/* ---------- choosing the sound ---------- */

function setCue(frame, { listen = true } = {}) {
  const { loop } = state;
  state.cue = clamp(Math.round(frame), 0, loop.frames - 1);
  refreshCue();
  repaintLoop();
  scheduleRebuild();
  if (listen) player.hear(loop.channels, loop.sampleRate, state.cue / loop.sampleRate, AUDITION_SECONDS);
}

function refreshCue() {
  const { loop, cue } = state;
  $("cue-readout").textContent = loop ? `at ${(cue / loop.sampleRate).toFixed(3)} s` : "";
  $("btn-previous").disabled = $("btn-next").disabled = !loop?.attacks.length;
}

// Step to the neighboring attack, around the end of the loop if need be.
function stepCue(direction) {
  const frames = state.loop.attacks.map((a) => a.frame);
  if (direction < 0) frames.reverse();
  setCue(frames.find((f) => (f - state.cue) * direction > 0) ?? frames[0]);
}

const loopCanvas = $("loop-canvas");
let dragging = null; // pointer id

function cueFromPointer(e) {
  const { loop } = state;
  const box = loopCanvas.getBoundingClientRect();
  const perPixel = loop.frames / box.width;
  const frame = (e.clientX - box.left) * perPixel;
  let nearest = null;
  for (const a of loop.attacks) {
    if (nearest === null || Math.abs(a.frame - frame) < Math.abs(nearest - frame)) nearest = a.frame;
  }
  return nearest !== null && Math.abs(nearest - frame) < SNAP_PIXELS * perPixel ? nearest : frame;
}

loopCanvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || dragging !== null || !state.loop) return;
  dragging = e.pointerId;
  loopCanvas.setPointerCapture(e.pointerId);
  setCue(cueFromPointer(e), { listen: false });
});
loopCanvas.addEventListener("pointermove", (e) => {
  if (e.pointerId === dragging) setCue(cueFromPointer(e), { listen: false });
});
loopCanvas.addEventListener("pointerup", (e) => {
  if (e.pointerId !== dragging) return;
  dragging = null;
  setCue(state.cue); // heard once, where it was let go
});
loopCanvas.addEventListener("pointercancel", (e) => {
  if (e.pointerId === dragging) dragging = null;
});

$("score-canvas").addEventListener("click", (e) => {
  if (!state.loop) return;
  const box = $("score-canvas").getBoundingClientRect();
  const at = clamp((e.clientX - box.left) / box.width, 0, 1);
  play("scratch", (at * state.loop.frames) / state.loop.sampleRate);
});

/* ---------- inspector ---------- */

function addSlider(slot, id, spec, onInput) {
  const row = document.createElement("label");
  row.className = "slider-row";
  row.innerHTML = `<span class="slider-head"><span class="field-name"></span><span class="slider-value mono"></span></span>`;
  row.querySelector(".field-name").textContent = spec.label;
  const input = document.createElement("input");
  Object.assign(input, { type: "range", id, min: spec.min, max: spec.max, step: spec.step });
  input.addEventListener("input", () => {
    onInput(Number(input.value));
    refreshInspector();
  });
  row.append(input);
  slot.append(row);
}

function buildInspector() {
  for (const slot of document.querySelectorAll("[data-sliders]")) {
    for (const id of slot.dataset.sliders.split(" ")) {
      addSlider(slot, `slider-${id}`, SLIDERS[id], (value) => {
        state.settings[id] = value;
        schedule(id === "beatLevel" ? remix : rebuild);
      });
    }
  }
  for (const [id, { label }] of Object.entries(GESTURES)) {
    addSlider($("mix"), `mix-${id}`, { label, min: 0, max: 1, step: MIX_STEP }, (value) => {
      state.settings.mix[id] = value;
      state.settings.style = "custom";
      scheduleRebuild();
    });
  }
  $("density").append(...DENSITIES.map(({ id, label }) => new Option(label, id)));
  $("style").append(...Object.entries(STYLES).map(([id, { label }]) => new Option(label, id)), new Option("Custom", "custom"));
}

function refreshInspector() {
  const { settings, loop, beats } = state;
  for (const [id, spec] of Object.entries(SLIDERS)) {
    const input = $(`slider-${id}`);
    input.value = settings[id];
    input.parentElement.querySelector(".slider-value").textContent = spec.format(settings[id]);
  }
  for (const id of Object.keys(GESTURES)) $(`mix-${id}`).value = settings.mix[id];
  $("density").value = settings.density;
  $("style").value = settings.style;
  const cutting = settings.mix.flare > 0 || settings.mix.transformer > 0;
  $("slider-cuts").disabled = !cutting;
  $("slider-cuts").parentElement.title = cutting ? "" : "Used by Transformer and Flare, which are not in the mix";
  $("seed").value = settings.seed;
  $("beats").value = beats;
  $("tempo").textContent = loop ? `beats · ${((beats * 60 * loop.sampleRate) / loop.frames).toFixed(1)} BPM` : "beats";
  $("mode-scratch").checked = !settings.withBeat;
  $("mode-beat").checked = settings.withBeat;
  $("beat-level").hidden = !settings.withBeat;
  refreshCue();
}

for (const [id, withBeat] of [["mode-scratch", false], ["mode-beat", true]]) {
  $(id).addEventListener("change", () => {
    state.settings.withBeat = withBeat;
    refreshInspector();
    remix();
  });
}

$("density").addEventListener("change", (e) => {
  state.settings.density = e.target.value;
  scheduleRebuild();
});
$("style").addEventListener("change", (e) => {
  state.settings.style = e.target.value;
  if (e.target.value !== "custom") state.settings.mix = { ...STYLES[e.target.value].mix };
  refreshInspector();
  scheduleRebuild();
});

function wireInteger(id, min, max, apply) {
  $(id).addEventListener("change", (e) => {
    const value = Math.round(Number(e.target.value));
    if (e.target.value !== "" && Number.isFinite(value)) apply(clamp(value, min, max));
    refreshInspector();
    scheduleRebuild();
  });
}
wireInteger("beats", 1, MAX_BEATS, (v) => { state.beats = v; });
wireInteger("seed", 1, MAX_SEED, (v) => { state.settings.seed = v; });

$("btn-again").addEventListener("click", () => {
  const { settings } = state;
  // Any seed but this one.
  settings.seed = ((settings.seed + Math.floor(Math.random() * (MAX_SEED - 1))) % MAX_SEED) + 1;
  refreshInspector();
  scheduleRebuild();
});
$("btn-previous").addEventListener("click", () => stepCue(-1));
$("btn-next").addEventListener("click", () => stepCue(1));

/* ---------- buttons, files, keys ---------- */

$("btn-play").addEventListener("click", () => play("scratch"));
$("btn-play-loop").addEventListener("click", () => play("loop"));
$("btn-stop").addEventListener("click", stop);
$("btn-export").addEventListener("click", exportWav);
$("btn-open").addEventListener("click", () => $("file-loop").click());
$("file-loop").addEventListener("change", (e) => {
  const [file] = e.target.files;
  e.target.value = ""; // so the same file can be picked again
  loadLoop(file);
});

const workspace = $("canvases");
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  workspace.classList.add("drop");
});
window.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) workspace.classList.remove("drop");
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  workspace.classList.remove("drop");
  loadLoop(e.dataTransfer.files[0]);
});

// Space belongs to the transport, unless a control that uses it has keyboard
// focus. Controls operated with the pointer give focus up right away, or the
// next Space would press them again.
const USES_SPACE = "input:not([type=range], [type=number]), select, button";
let lastInput = "key";
window.addEventListener("pointerdown", () => { lastInput = "pointer"; });
window.addEventListener("click", () => {
  if (lastInput === "pointer" && document.activeElement?.matches("button, input[type=radio]")) {
    document.activeElement.blur();
  }
});
window.addEventListener("change", (e) => {
  if (lastInput === "pointer" && e.target.matches("select")) e.target.blur();
});
window.addEventListener("keydown", (e) => {
  lastInput = "key";
  if (e.code !== "Space" || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest?.(USES_SPACE)) return;
  e.preventDefault();
  if (e.target.matches?.("input[type=number]")) e.target.blur(); // takes in what was typed
  if (player.playing()) stop();
  else play("scratch");
});

// Resizing a canvas empties it, so fill it again before the browser paints.
const onResize = () => { repaint(); paintFrame(); };
new ResizeObserver(onResize).observe($("loop-canvas"));
new ResizeObserver(onResize).observe($("score-canvas"));

// Moving to a screen of another density resizes nothing. draw() notices it,
// but has to be asked when nothing is playing.
window.addEventListener("pointermove", () => {
  if (dpr() !== paintedDensity) requestDraw();
});

buildInspector();
refreshInspector();
refreshTransport();
repaint();
