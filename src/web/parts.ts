// Reads the packed printed parts written by scripts/pack-meshes.ts.
import { BufferAttribute, BufferGeometry } from "three";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

export interface PartEntry {
  name: string;
  offset: number;
  vertices: number;
  triangles: number;
}

const CREASE_RAD = 0.5;

export function readParts(buffer: ArrayBuffer): Map<string, BufferGeometry> {
  const headerLength = new DataView(buffer).getUint32(0, true);
  const text = new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength));
  const base = 4 + headerLength;
  const parts = new Map<string, BufferGeometry>();
  for (const entry of JSON.parse(text) as PartEntry[]) {
    const at = base + entry.offset;
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(buffer, at, entry.vertices * 3), 3));
    geometry.setIndex(new BufferAttribute(new Uint16Array(buffer, at + entry.vertices * 12, entry.triangles * 3), 1));
    parts.set(entry.name, toCreasedNormals(geometry, CREASE_RAD));
  }
  return parts;
}
