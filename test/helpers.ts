import { loadProfile } from "../src/sim/profiles.ts";

const read = (path: string): Promise<ArrayBuffer> => Bun.file(path).arrayBuffer();
export const reference = await loadProfile("reference", read);
export const compact = await loadProfile("compact", read);
export const profiles = [reference, compact] as const;
