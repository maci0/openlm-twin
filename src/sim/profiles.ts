// Loads both generated builds. Imports resolve to URLs in the browser and to
// embedded files in the executable.
import axisCompact from "../../build/firmware/axis-compact.wasm" with { type: "file" };
import axisReference from "../../build/firmware/axis-reference.wasm" with { type: "file" };
import winderCompact from "../../build/firmware/winder-compact.wasm" with { type: "file" };
import winderReference from "../../build/firmware/winder-reference.wasm" with { type: "file" };
import compact from "../../design/compact/dimensions.json";
import reference from "../../design/reference/dimensions.json";
import { type Profile, type ProfileName, readDimensions } from "./design.ts";

type ReadWasm = (path: string) => Promise<ArrayBuffer>;

async function load(
  name: ProfileName,
  raw: Record<string, number>,
  axis: string,
  winder: string,
  read: ReadWasm,
): Promise<Profile> {
  const [axisFirmware, winderFirmware] = await Promise.all(
    [axis, winder].map(async (path) => WebAssembly.compile(await read(path))),
  );
  if (!axisFirmware || !winderFirmware) throw new Error(`Missing firmware for ${name}`);
  return { name, dimensions: readDimensions(raw), axisFirmware, winderFirmware };
}

export function loadProfile(name: ProfileName, read: ReadWasm): Promise<Profile> {
  return name === "reference"
    ? load(name, reference, axisReference, winderReference, read)
    : load(name, compact, axisCompact, winderCompact, read);
}
