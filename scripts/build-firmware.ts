// Compile the OpenLM firmware to WebAssembly, once per profile, into build/firmware/.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const out = join(root, "build/firmware");
/** Globals the twin reads back. Names come from the firmware sources. */
const images = [
  { source: "main.cpp", name: "axis", globals: ["mode", "count", "zeroCount", "direction", "target"] },
  { source: "powered_winder.cpp", name: "winder", globals: ["mode", "rotations", "target"] },
];

await mkdir(out, { recursive: true });
for (const profile of ["reference", "compact"]) {
  for (const image of images) {
    const args = [
      process.env.CLANGXX ?? "clang++",
      "--target=wasm32",
      "-std=c++17",
      "-O2",
      "-nostdlib",
      "-ffreestanding",
      "-fno-exceptions",
      "-fno-rtti",
      "-Wall",
      "-Wextra",
      "-Werror",
      `-I${join(root, "shim")}`,
      `-I${join(root, "design", profile)}`,
      join(root, "firmware", image.source),
      "-Wl,--no-entry",
      "-Wl,--export-table",
      "-Wl,--strip-debug",
      ...image.globals.map((name) => `-Wl,--export=${name}`),
      "-o",
      join(out, `${image.name}-${profile}.wasm`),
    ];
    const run = Bun.spawnSync(args, { stdout: "inherit", stderr: "inherit" });
    if (run.exitCode !== 0) process.exit(run.exitCode);
  }
}
console.log(`Built ${images.length * 2} firmware images in build/firmware`);
