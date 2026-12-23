// Copy the inputs the twin needs from the OpenLM project.
// Usage: bun scripts/sync-design.ts [--check] <openlm root> <generated compact build>
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { packMeshes } from "./pack-meshes.ts";

const args = process.argv.slice(2);
const check = args[0] === "--check";
const [root, compact] = check ? args.slice(1) : args;
if (!root || !compact) {
  console.error("Usage: bun scripts/sync-design.ts [--check] <openlm root> <generated compact build>");
  process.exit(2);
}
const twin = join(import.meta.dir, "..");
const firmware = ["main.cpp", "powered_winder.cpp", "encoder_scale.h", "winding_plan.h"];
const parts = [
  "tube-end",
  "carriage",
  "scale-tower",
  "winder-stand",
  "winder-cheek",
  "winder-core",
  "winder-motor-foot",
  "winder-rod-support",
  "winder-wire-slide",
  "winder-index-cam",
  "winder-switch-foot",
];

const files = new Map<string, Uint8Array>();
const take = async (from: string, to: string): Promise<void> => {
  files.set(to, await Bun.file(from).bytes());
};
for (const name of firmware) await take(join(root, "electronics/src", name), `firmware/${name}`);
await take(join(root, "electronics/src/geometry.h"), "design/reference/geometry.h");
await take(join(root, "mechanical/reference-dimensions.json"), "design/reference/dimensions.json");
await take(join(root, "simulation/force.csv"), "design/reference/force.csv");
await take(join(compact, "electronics/src/geometry.h"), "design/compact/geometry.h");
await take(join(compact, "dimensions.json"), "design/compact/dimensions.json");
await take(join(compact, "simulation/force.csv"), "design/compact/force.csv");
for (const [profile, base] of [
  ["reference", root],
  ["compact", compact],
] as const) {
  files.set(`design/${profile}/parts.bin`, await packMeshes(join(base, "mechanical/stl"), parts));
}

let stale = 0;
for (const [name, bytes] of files) {
  const target = Bun.file(join(twin, name));
  const same = (await target.exists()) && Buffer.from(await target.bytes()).equals(Buffer.from(bytes));
  if (same) continue;
  stale++;
  console.log(`${check ? "stale" : "wrote"} ${name}`);
  if (!check) {
    await mkdir(join(twin, name, ".."), { recursive: true });
    await Bun.write(join(twin, name), bytes);
  }
}
console.log(stale === 0 ? "Design files are current." : `${stale} of ${files.size} files changed.`);
process.exit(check && stale > 0 ? 1 : 0);
