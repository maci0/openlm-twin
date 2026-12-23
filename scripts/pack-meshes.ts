// Pack binary STLs into one file of indexed meshes. Layout, little endian:
// uint32 header length, JSON header padded to 4 bytes, then per part
// float32 xyz vertices followed by uint16 triangle indices padded to 4 bytes.
import { join } from "node:path";
import type { PartEntry } from "../src/web/parts.ts";

export async function packMeshes(directory: string, names: readonly string[]): Promise<Uint8Array> {
  const entries: PartEntry[] = [];
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const push = (bytes: Uint8Array): void => {
    const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    chunks.push(padded);
    offset += padded.length;
  };
  for (const name of names) {
    const view = new DataView(await Bun.file(join(directory, `${name}.stl`)).arrayBuffer());
    const triangles = view.getUint32(80, true);
    if (view.byteLength !== 84 + triangles * 50) throw new Error(`${name}.stl is not a binary STL`);
    const seen = new Map<string, number>();
    const vertices: number[] = [];
    const indices = new Uint16Array(triangles * 3);
    for (let t = 0; t < triangles; t++) {
      for (let corner = 0; corner < 3; corner++) {
        const at = 84 + t * 50 + 12 + corner * 12;
        const xyz = [0, 4, 8].map((o) => view.getFloat32(at + o, true));
        const key = xyz.map((v) => v.toFixed(4)).join();
        let index = seen.get(key);
        if (index === undefined) {
          index = seen.size;
          seen.set(key, index);
          vertices.push(...xyz);
        }
        indices[t * 3 + corner] = index;
      }
    }
    if (seen.size > 65535) throw new Error(`${name} has too many vertices for 16-bit indices`);
    entries.push({ name, offset, vertices: seen.size, triangles });
    push(new Uint8Array(new Float32Array(vertices).buffer));
    push(new Uint8Array(indices.buffer));
  }
  const text = new TextEncoder().encode(JSON.stringify(entries));
  const header = new Uint8Array(4 + Math.ceil(text.length / 4) * 4).fill(32);
  new DataView(header.buffer).setUint32(0, header.length - 4, true);
  header.set(text, 4);
  return Buffer.concat([header, ...chunks]);
}
