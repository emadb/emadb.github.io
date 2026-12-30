// App state and event wiring. The flow is one-way:
//   files -> analyze (cut + describe) -> rebuild (match + render) -> draw
// Changing a setting re-enters it at the earliest stage that setting affects.

import { decodeAudioFile, encodeWav, downloadBlob } from "./wav.js";
import { fragmentFrames } from "./segment.js";
import { analyze } from "./describe.js";
import { matchTarget, matchPath, layOutMap } from "./match.js";
import { tilesFromTarget, tilesFromPath, pathSteps, renderTiles } from "./render.js";
import { createPlayer } from "./audio.js";
import { fragmentColor, paintPoints, drawMap, toMapX, toMapY, MAP_PADDING } from "./map-view.js";
import { paintTimeline, drawTimeline, tileAt } from "./timeline-view.js";
import { SLIDERS, PATH_SECONDS, defaultSettings, getSlider, setSlider, clamp } from "./settings.js";
import { toProject, parseProject, sameSource } from "./project.js";

const LIMIT_SECONDS = { corpus: 300, target: 120 };
const REBUILD_DELAY_MS = 60;
const RECUT_DELAY_MS = 250;
const HOVER_RADIUS = 22; // CSS pixels
const DRAG_THRESHOLD = 6;
const MAX_PATH_POINTS = 2000;

const $ = (id) => document.getElementById(id);

const state = {
  corpus: null, // { name, fingerprint, sampleRate, frames, samples, analysis, cut, map, colors }
  target: null, // { name, fingerprint, sampleRate, frames, samples, analysis, cut }
  settings: defaultSettings(),
  path: null, // [{ x, y, t }] in map coordinates, t from 0 to 1
  mosaic: null, // { driver, samples, sampleRate, frames, tiles, used }
  expected: {}, // recordings the loaded project asks for, by role
  notices: {}, // file problems to keep on screen, by role
  hover: null, // { x, y } on the map
  hoverTile: null,
  drawing: null, // a path being drawn
};

const player = createPlayer({ onEnded: () => { refreshTransport(); requestDraw(); } });

/* ---------- status ---------- */

function setStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("status-error", isError);
}

// A problem with a file has to outlive the progress messages of whatever is
// being analyzed meanwhile; it stays until the next file or setting.
function setNotice(role, text) {
  state.notices[role] = text;
  if (!analyzing) setStatus(text, true);
}

/* ---------- analysis ---------- */

const cutKey = () => `${state.settings.method}/${state.settings.sizeMs}`;
const isCurrent = (source) => !!source && source.cut === cutKey();

let analysisRun = 0;
let analyzing = false;

async function analyzeSources() {
  const run = ++analysisRun;
  const isCancelled = () => run !== analysisRun;
  analyzing = true;
  refreshTransport();
  for (const role of ["corpus", "target"]) {
    const source = state[role];
    if (!source || isCurrent(source)) continue;
    const { method, sizeMs } = state.settings;
    const cut = cutKey();
    const analysis = await analyze(source.samples, source.sampleRate, { method, sizeMs }, {
      onProgress: (p) => setStatus(`Listening to the ${role}… ${Math.round(p * 100)}%`),
      isCancelled,
    });
    if (!analysis || isCancelled()) return; // a newer run has taken over
    source.analysis = analysis;
    source.cut = cut;
    if (role === "corpus") {
      source.map = layOutMap(analysis);
      source.colors = Array.from(source.map.x, (x, u) => fragmentColor(x, source.map.y[u]));
      state.hover = null;
    }
  }
  analyzing = false;
  rebuild();
}

/* ---------- mosaic ---------- */

let rebuildTimer = 0;
let recutTimer = 0;

function scheduleRebuild() {
  state.notices = {};
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(rebuild, REBUILD_DELAY_MS);
}

function scheduleRecut() {
  state.notices = {};
  clearTimeout(recutTimer);
  analysisRun++; // whatever is being analyzed now is already out of date
  analyzing = true;
  refreshTransport();
  recutTimer = setTimeout(analyzeSources, RECUT_DELAY_MS);
}

function chooseTiles() {
  const { corpus, target, settings, path } = state;
  if (settings.driver === "path") {
    if (!path) return null;
    const totalFrames = Math.round(settings.pathSeconds * corpus.sampleRate);
    const size = fragmentFrames(settings.sizeMs, corpus.sampleRate);
    const steps = pathSteps(totalFrames, size);
    const chosen = matchPath(path, steps, corpus.analysis, corpus.map, settings);
    return { totalFrames, tiles: tilesFromPath({ chosen, corpus: corpus.analysis, totalFrames, size }) };
  }
  if (!target) return null;
  const chosen = matchTarget(target.analysis, corpus.analysis, settings);
  return {
    totalFrames: Math.max(1, Math.round((target.frames / target.sampleRate) * corpus.sampleRate)),
    tiles: tilesFromTarget({
      chosen, settings,
      target: target.analysis, targetRate: target.sampleRate,
      corpus: corpus.analysis, corpusRate: corpus.sampleRate,
    }),
  };
}

function rebuild() {
  clearTimeout(rebuildTimer);
  rebuildTimer = 0;
  if (analyzing) return; // ends in a rebuild of its own
  const { corpus, settings } = state;
  const choice = corpus ? chooseTiles() : null;
  state.hoverTile = null;

  if (!choice || !choice.tiles.length) {
    state.mosaic = null;
    if (player.playing() === "mosaic") player.stop();
  } else {
    const samples = renderTiles({
      ...choice,
      samples: corpus.samples,
      sampleRate: corpus.sampleRate,
      crossfadeMs: settings.crossfadeMs,
    });
    state.mosaic = {
      driver: settings.driver,
      samples,
      sampleRate: corpus.sampleRate,
      frames: choice.totalFrames,
      used: new Set(choice.tiles.map((tile) => tile.unit)),
      // Tiles keep their own look, so they stay right while the corpus is
      // being cut again.
      tiles: choice.tiles.map((tile) => ({
        ...tile,
        color: corpus.colors[tile.unit],
        x: corpus.map.x[tile.unit],
        y: corpus.map.y[tile.unit],
      })),
    };
    if (player.playing() === "mosaic") player.swap(samples, corpus.sampleRate);
  }
  reportState(choice);
  refreshTransport();
  repaint();
}

function reportState(choice) {
  const { corpus, target, settings, mosaic } = state;
  const missing = ["corpus", "target"].find((role) => !state[role] && state.expected[role]);
  const [notice] = Object.values(state.notices);
  if (notice) {
    setStatus(notice, true);
  } else if (missing) {
    setStatus(`This project uses "${state.expected[missing].name}" — open it as the ${missing}.`);
  } else if (corpus && !corpus.analysis.peakRms) {
    setStatus("The corpus is silent: there is nothing to build with.", true);
  } else if (mosaic) {
    const total = corpus.analysis.silent.reduce((n, s) => n + (s ? 0 : 1), 0);
    setStatus(`${mosaic.tiles.length} tiles from ${mosaic.used.size} of ${total} fragments`);
  } else if (choice) {
    setStatus("The target is silent: there is nothing to follow.", true);
  } else if (!corpus) {
    setStatus(target ? "Now open a corpus to build it from." : "");
  } else {
    setStatus(settings.driver === "path" ? "Draw a path across the map." : "Open a target, or draw a path across the map.");
  }
}

/* ---------- files ---------- */

const loadRuns = { corpus: 0, target: 0 };

async function loadSource(role, file) {
  if (!file) return;
  const run = ++loadRuns[role];
  delete state.notices[role];
  setStatus(`Opening ${file.name}…`);
  let source;
  try {
    source = await decodeAudioFile(file, LIMIT_SECONDS[role]);
    if (!source.frames) throw new Error(`"${file.name}" contains no audio.`);
  } catch (err) {
    if (run === loadRuns[role]) setNotice(role, err.message);
    return;
  }
  if (run !== loadRuns[role]) return;

  const expected = state.expected[role];
  delete state.expected[role];
  if (expected && !sameSource(source, expected)) {
    state.notices[role] = `"${source.name}" is not the recording this project was made with (${expected.name}); the result will differ.`;
  }

  player.stop();
  state[role] = source;
  state.mosaic = null;
  state.hoverTile = null;
  if (role === "corpus") state.hover = null;
  // A target opened by hand is there to be followed; one opened because the
  // project asked for it leaves the project's own choice alone.
  if (role === "target" && !expected) setDriver("target");
  $(`${role}-name`).textContent = `${source.name} · ${(source.frames / source.sampleRate).toFixed(1)} s`;
  repaint();
  analyzeSources();
}

function fileStem() {
  return $("project-name").value.trim().replace(/[\\/:*?"<>|]+/g, "-") || "untitled";
}

function saveProject() {
  const project = toProject({
    name: $("project-name").value.trim() || "untitled",
    // Recordings still being waited for are part of the project too.
    corpus: state.corpus || state.expected.corpus,
    target: state.target || state.expected.target,
    settings: state.settings,
    path: state.path,
  });
  downloadBlob(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }), `${fileStem()}.json`);
}

async function loadProject(file) {
  let project;
  try {
    project = parseProject(await file.text());
  } catch (err) {
    setNotice("project", err.message);
    return;
  }
  player.stop();
  state.notices = {};
  $("project-name").value = project.name;
  state.settings = project.settings;
  state.path = project.path;
  state.expected = {};
  for (const role of ["corpus", "target"]) {
    if (!project[role]) continue;
    // Recordings already open are kept if they are the right ones.
    if (state[role] && sameSource(state[role], project[role])) continue;
    state.expected[role] = project[role];
    dropSource(role);
  }
  refreshInspector();
  analyzeSources();
}

function dropSource(role) {
  loadRuns[role]++;
  state[role] = null;
  state.mosaic = null;
  state.hover = state.hoverTile = null;
  $(`${role}-name`).textContent = "";
}

function exportWav() {
  if (rebuildTimer) rebuild();
  const mosaic = shownMosaic();
  if (!mosaic) return;
  downloadBlob(encodeWav(mosaic.samples, mosaic.sampleRate), `${fileStem()}.wav`);
}

/* ---------- transport ---------- */

function playMosaic(offset = 0) {
  if (rebuildTimer) rebuild();
  const mosaic = shownMosaic();
  if (!mosaic) return;
  player.play("mosaic", mosaic.samples, mosaic.sampleRate, { offset, loop: $("loop").checked });
  refreshTransport();
  requestDraw();
}

function playTarget() {
  const { target } = state;
  if (!target) return;
  player.play("target", target.samples, target.sampleRate, { loop: $("loop").checked });
  refreshTransport();
  requestDraw();
}

function stopPlayback() {
  player.stop();
  refreshTransport();
  requestDraw();
}

function refreshTransport() {
  $("btn-play").disabled = !shownMosaic();
  $("btn-play-target").disabled = !state.target;
  $("btn-stop").disabled = !player.playing();
  $("btn-export").disabled = !shownMosaic() || analyzing;
  $("btn-save").disabled = !state.corpus;
  $("btn-clear-path").disabled = !state.path;
}

/* ---------- drawing ---------- */

const mapLayer = document.createElement("canvas");
const timelineLayer = document.createElement("canvas");
const dpr = () => window.devicePixelRatio || 1;

function fitCanvas(canvas, layer) {
  const box = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.round(box.width * dpr()));
  const height = Math.max(1, Math.round(box.height * dpr()));
  for (const c of [canvas, layer]) {
    if (c.width !== width) c.width = width;
    if (c.height !== height) c.height = height;
  }
}

// What the timeline shows: the target being replaced, or, for a drawn path,
// the sound it made.
function timelineSamples() {
  if (state.settings.driver === "target") return state.target?.samples ?? null;
  return state.mosaic?.driver === "path" ? state.mosaic.samples : null;
}

// The mosaic, unless it was made by the driver that is not selected now.
const shownMosaic = () => (state.mosaic?.driver === state.settings.driver ? state.mosaic : null);

// Repaint the static layers, then the frame on top of them.
function repaint() {
  const { corpus } = state;
  const mosaic = shownMosaic();
  paintedDensity = dpr();
  fitCanvas($("map"), mapLayer);
  fitCanvas($("timeline"), timelineLayer);
  paintPoints(mapLayer, {
    corpus: corpus?.analysis, map: corpus?.map, colors: corpus?.colors,
    used: mosaic && isCurrent(corpus) ? mosaic.used : null, dpr: dpr(),
  });
  paintTimeline(timelineLayer, {
    samples: timelineSamples(), tiles: mosaic?.tiles, totalFrames: mosaic?.frames, dpr: dpr(),
  });
  $("timeline-title").textContent = state.settings.driver === "path" ? "Path" : "Target";
  $("target-name").hidden = state.settings.driver === "path";
  $("map-empty").hidden = !!corpus;
  $("timeline-empty").hidden = !!timelineSamples();
  $("timeline-empty-title").textContent = state.settings.driver === "path" ? "No path yet." : "No target loaded.";
  $("timeline-empty-hint").textContent = state.settings.driver === "path"
    ? "Drag across the map: the gesture becomes the sound."
    : "Drop the sound to imitate here: a voice, a beat, a gesture. Up to 2 minutes.";
  requestDraw();
}

let drawPending = false;
let paintedDensity = 0;

function requestDraw() {
  if (drawPending) return;
  drawPending = true;
  requestAnimationFrame(draw);
}

function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  return `${m}:${(seconds - m * 60).toFixed(2).padStart(5, "0")}`;
}

function draw() {
  drawPending = false;
  // The window moved to a screen of another density: no size changed, so
  // nothing else will notice that the layers are at the wrong resolution.
  if (dpr() !== paintedDensity) repaint();
  paintFrame();
  if (player.playing()) requestDraw();
}

function paintFrame() {
  const mosaic = shownMosaic();
  const playing = player.playing();
  const time = player.currentTime();
  const { settings, target } = state;

  let playhead = null;
  let tileIndex = -1;
  if (playing === "mosaic" && mosaic) {
    playhead = (time * mosaic.sampleRate) / mosaic.frames;
    tileIndex = tileAt(mosaic.tiles, time * mosaic.sampleRate);
  } else if (playing === "target" && settings.driver === "target" && target) {
    playhead = (time * target.sampleRate) / target.frames;
  }

  drawTimeline($("timeline"), timelineLayer, {
    playhead, hoverTile: state.hoverTile, totalFrames: mosaic?.frames, dpr: dpr(),
  });
  drawMap($("map"), mapLayer, {
    path: state.drawing?.points || (settings.driver === "path" ? state.path : null),
    tiles: mosaic?.tiles, tileIndex,
    hover: state.hoverTile || state.hover, dpr: dpr(),
  });
  $("time-readout").textContent = formatTime(time);
}

/* ---------- map interaction ---------- */

function mapPosition(e) {
  const box = $("map").getBoundingClientRect();
  const px = e.clientX - box.left;
  const py = e.clientY - box.top;
  return {
    px, py, width: box.width, height: box.height,
    x: clamp((px - MAP_PADDING) / (box.width - 2 * MAP_PADDING), 0, 1),
    y: clamp((box.height - MAP_PADDING - py) / (box.height - 2 * MAP_PADDING), 0, 1),
  };
}

function nearestFragment({ px, py, width, height }) {
  const { corpus } = state;
  if (!corpus?.map) return -1;
  let best = -1;
  let bestDistance = HOVER_RADIUS;
  for (let u = 0; u < corpus.analysis.count; u++) {
    if (corpus.analysis.silent[u]) continue;
    const d = Math.hypot(toMapX(corpus.map.x[u], width, MAP_PADDING) - px, toMapY(corpus.map.y[u], height, MAP_PADDING) - py);
    if (d < bestDistance) { bestDistance = d; best = u; }
  }
  return best;
}

function touchFragment(position, { listen, force = false }) {
  const { corpus } = state;
  const unit = nearestFragment(position);
  const changed = unit !== (state.hover ? state.hover.unit : -1);
  if (changed) {
    state.hover = unit < 0 ? null : { unit, x: corpus.map.x[unit], y: corpus.map.y[unit] };
    requestDraw();
  }
  if (unit >= 0 && listen && (changed || force)) {
    const { starts, ends } = corpus.analysis;
    player.playFragment(corpus.samples, corpus.sampleRate, starts[unit], ends[unit]);
  }
}

const mapCanvas = $("map");

mapCanvas.addEventListener("pointerdown", (e) => {
  // One gesture at a time: a second finger must not take over the first's.
  if (e.button !== 0 || state.drawing || !state.corpus?.map) return;
  mapCanvas.setPointerCapture(e.pointerId);
  const position = mapPosition(e);
  state.drawing = { from: position, startedAt: e.timeStamp, points: null, pointerId: e.pointerId };
  touchFragment(position, { listen: true, force: true });
});

mapCanvas.addEventListener("pointermove", (e) => {
  const position = mapPosition(e);
  touchFragment(position, { listen: $("audition").checked || !!state.drawing });
  const { drawing } = state;
  if (!drawing || drawing.pointerId !== e.pointerId) return;
  if (!drawing.points) {
    if (Math.hypot(position.px - drawing.from.px, position.py - drawing.from.py) < DRAG_THRESHOLD) return;
    drawing.points = [{ x: drawing.from.x, y: drawing.from.y, t: 0 }];
    player.stop(); // so the fragments under the pointer can be heard
    refreshTransport();
  }
  drawing.points.push({ x: position.x, y: position.y, t: (e.timeStamp - drawing.startedAt) / 1000 });
  requestDraw();
});

mapCanvas.addEventListener("pointerup", (e) => finishPath(e, true));
mapCanvas.addEventListener("pointercancel", (e) => finishPath(e, false));
mapCanvas.addEventListener("pointerleave", () => {
  if (state.drawing) return;
  state.hover = null;
  requestDraw();
});

function finishPath(e, keep) {
  const { drawing } = state;
  if (!drawing || drawing.pointerId !== e.pointerId) return;
  state.drawing = null;
  requestDraw();
  if (!keep || !drawing.points) return;
  // Holding still at the end counts: the gesture lasts until release.
  const seconds = Math.max(1e-3, (e.timeStamp - drawing.startedAt) / 1000);
  const last = drawing.points[drawing.points.length - 1];
  const points = [...drawing.points, { ...last, t: seconds }];
  const stride = Math.ceil(points.length / MAX_PATH_POINTS);
  state.path = points
    .filter((_, i) => i % stride === 0 || i === points.length - 1)
    .map((p) => ({ x: p.x, y: p.y, t: Math.min(1, p.t / seconds) }));
  state.settings.pathSeconds = clamp(Math.round(seconds * 10) / 10, PATH_SECONDS.min, PATH_SECONDS.max);
  state.notices = {};
  setDriver("path");
  rebuild();
}

/* ---------- timeline interaction ---------- */

const timelineCanvas = $("timeline");

function timelineFraction(e) {
  const box = timelineCanvas.getBoundingClientRect();
  return clamp((e.clientX - box.left) / box.width, 0, 1);
}

timelineCanvas.addEventListener("pointermove", (e) => {
  const mosaic = shownMosaic();
  const index = mosaic ? tileAt(mosaic.tiles, timelineFraction(e) * mosaic.frames) : -1;
  const tile = index < 0 ? null : mosaic.tiles[index];
  if (tile !== state.hoverTile) {
    state.hoverTile = tile;
    requestDraw();
  }
});

timelineCanvas.addEventListener("pointerleave", () => {
  state.hoverTile = null;
  requestDraw();
});

timelineCanvas.addEventListener("click", (e) => {
  const mosaic = shownMosaic();
  if (mosaic) playMosaic((timelineFraction(e) * mosaic.frames) / mosaic.sampleRate);
});

/* ---------- inspector ---------- */

function buildSliders() {
  for (const slot of document.querySelectorAll("[data-sliders]")) {
    for (const id of slot.dataset.sliders.split(" ")) {
      const spec = SLIDERS[id];
      const row = document.createElement("label");
      row.className = "slider-row";
      row.innerHTML = `<span class="slider-head"><span class="field-name"></span><span class="slider-value mono"></span></span>`;
      row.querySelector(".field-name").textContent = spec.label;
      const input = document.createElement("input");
      Object.assign(input, { type: "range", id: `slider-${id}`, min: spec.min, max: spec.max, step: spec.step });
      input.addEventListener("input", () => {
        setSlider(state.settings, id, Number(input.value));
        refreshInspector();
        if (id === "sizeMs") scheduleRecut();
        else scheduleRebuild();
      });
      row.append(input);
      slot.append(row);
    }
  }
}

function refreshInspector() {
  const { settings } = state;
  for (const [id, spec] of Object.entries(SLIDERS)) {
    const input = $(`slider-${id}`);
    const value = getSlider(settings, id);
    input.value = value;
    input.parentElement.querySelector(".slider-value").textContent = spec.format(value);
  }
  $("method").value = settings.method;
  $("compare").value = settings.compare;
  $("mirror").checked = settings.mirror;
  $("path-seconds").value = settings.pathSeconds;
  $("driver-target").checked = settings.driver === "target";
  $("driver-path").checked = settings.driver === "path";
  $("fields-target").hidden = $("fields-follow").hidden = settings.driver !== "target";
  $("fields-path").hidden = settings.driver !== "path";
}

function setDriver(driver) {
  if (state.settings.driver === driver) {
    refreshInspector();
    return;
  }
  if (player.playing()) player.stop();
  state.settings.driver = driver;
  state.hoverTile = null;
  refreshInspector();
}

for (const driver of ["target", "path"]) {
  $(`driver-${driver}`).addEventListener("change", () => {
    state.notices = {};
    setDriver(driver);
    refreshTransport();
    repaint();
    rebuild();
  });
}

$("method").addEventListener("change", (e) => { state.settings.method = e.target.value; scheduleRecut(); });
$("compare").addEventListener("change", (e) => { state.settings.compare = e.target.value; scheduleRebuild(); });
$("mirror").addEventListener("change", (e) => { state.settings.mirror = e.target.checked; scheduleRebuild(); });
$("path-seconds").addEventListener("change", (e) => {
  const seconds = Number(e.target.value);
  if (e.target.value !== "" && Number.isFinite(seconds)) {
    state.settings.pathSeconds = clamp(seconds, PATH_SECONDS.min, PATH_SECONDS.max);
  }
  refreshInspector();
  scheduleRebuild();
});
$("btn-clear-path").addEventListener("click", () => { state.path = null; rebuild(); });

/* ---------- buttons, files, keys ---------- */

$("btn-play").addEventListener("click", () => playMosaic());
$("btn-play-target").addEventListener("click", playTarget);
$("btn-stop").addEventListener("click", stopPlayback);
$("loop").addEventListener("change", (e) => player.setLoop(e.target.checked));
$("btn-export").addEventListener("click", exportWav);
$("btn-save").addEventListener("click", saveProject);

function wireFileButton(button, input, load) {
  $(button).addEventListener("click", () => $(input).click());
  $(input).addEventListener("change", (e) => {
    const [file] = e.target.files;
    e.target.value = ""; // so the same file can be picked again
    if (file) load(file);
  });
}
wireFileButton("btn-open-corpus", "file-corpus", (file) => loadSource("corpus", file));
wireFileButton("btn-open-target", "file-target", (file) => loadSource("target", file));
wireFileButton("btn-load", "file-project", loadProject);

for (const role of ["corpus", "target"]) {
  const zone = $(`${role}-zone`);
  zone.addEventListener("dragover", () => zone.classList.add("drop"));
  zone.addEventListener("dragleave", () => zone.classList.remove("drop"));
  zone.addEventListener("drop", (e) => {
    zone.classList.remove("drop");
    player.unlock();
    loadSource(role, e.dataTransfer.files[0]);
  });
}
// A file dropped outside the zones must not navigate away from the page.
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

// Space belongs to the transport, unless a control that uses it has keyboard
// focus. Controls operated with the pointer give focus up right away, or the
// next Space would press them again.
const USES_SPACE = "input:not([type=range], [type=number]), select, button";
let lastInput = "key";
window.addEventListener("pointerdown", () => { lastInput = "pointer"; player.unlock(); });
window.addEventListener("click", () => {
  if (lastInput === "pointer" && document.activeElement?.matches("button, input[type=checkbox], input[type=radio]")) {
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
  if (player.playing()) stopPlayback();
  else playMosaic();
});

// Resizing a canvas empties it, so fill it again before the browser paints.
const onResize = () => { repaint(); paintFrame(); };
new ResizeObserver(onResize).observe($("map"));
new ResizeObserver(onResize).observe($("timeline"));

buildSliders();
refreshInspector();
refreshTransport();
repaint();
