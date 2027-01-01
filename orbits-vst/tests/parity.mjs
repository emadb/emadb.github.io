// Checks that the engine in src/ sounds like the one of the web page.
// node tests/parity.mjs <path to OrbitsRender>

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Engine } from "../../orbits/js/engine.js";
import { defaultPatch, toProject } from "../../orbits/js/patch.js";
import { HARMONIES, MATTERS, MAX_PLANETS, phasingAt } from "../../orbits/js/system.js";

const TOLERANCE_DB = -80; // relative to the sound itself
const SECONDS = 6;

const random = (() => {
  let seed = 7;
  return () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 2 ** 32;
  };
})();
const pick = (list) => list[Math.floor(random() * list.length)];

function randomPatch(i) {
  const patch = { ...defaultPatch(), harmony: Object.keys(HARMONIES)[i % 6], ending: i % 2 ? "loop" : "endless" };
  for (const id of ["sun", "friction", "depth", "brightness", "drive", "space", "volume"]) patch[id] = random();
  Object.assign(patch, {
    root: 24 + Math.floor(34 * random()), tuning: pick(["pure", "equal"]), slowness: 0.25 * 32 ** random(),
    duration: 10 + Math.floor(100 * random()), sunAngle: random(), sunPhase: random(),
  });
  patch.planets = Array.from({ length: 1 + Math.floor(MAX_PLANETS * random()) }, () => ({
    ring: Math.floor(8 * random()), angle: random(), phase: random(), year: 4 * 150 ** random(),
    size: 0.05 + 0.95 * random(), matter: pick(Object.keys(MATTERS)), spin: pick([1, -1]),
  }));
  return patch;
}

const folder = mkdtempSync(join(tmpdir(), "orbits-"));
let failures = 0;
const cases = [
  ["default", { ...defaultPatch(), ending: "endless" }, 0, 48000],
  ["default, looped", defaultPatch(), 30, 44100],
  ...Array.from({ length: 12 }, (_, i) => [`random ${i}`, randomPatch(i), Math.floor(200 * random()), pick([44100, 48000, 96000])]),
];
for (const [name, patch, start, rate] of cases) {
  const project = join(folder, "project.json");
  const out = join(folder, "out.f32");
  writeFileSync(project, toProject(name, { ...patch, ending: patch.ending === "loop" ? "loop" : "fade" }));
  execFileSync(process.argv[2], [project, out, String(start), String(SECONDS), String(rate)]);
  const bytes = readFileSync(out);
  const plugin = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));

  // The plugin starts every wave at its own beginning, wherever it starts.
  const phases = [...Array(MAX_PLANETS).fill(0), patch.sunPhase];
  patch.planets.forEach((p, i) => { phases[i] = p.phase; });
  const { tuning } = phasingAt(patch, start);
  const engine = new Engine(patch, rate, { startSeconds: start, phasing: { tuning, phases } });
  const left = new Float32Array(SECONDS * rate);
  const right = new Float32Array(SECONDS * rate);
  engine.process(left, right);

  let difference = 0;
  let sound = 0;
  for (let i = 0; i < left.length; i++) {
    difference += (plugin[2 * i] - left[i]) ** 2 + (plugin[2 * i + 1] - right[i]) ** 2;
    sound += left[i] ** 2 + right[i] ** 2;
  }
  const db = 10 * Math.log10(difference / sound + 1e-30);
  const ok = sound > 0 && plugin.length === 2 * left.length && db < TOLERANCE_DB;
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: differs by ${db.toFixed(0)} dB`);
}
rmSync(folder, { recursive: true });
process.exit(failures ? 1 : 0);
