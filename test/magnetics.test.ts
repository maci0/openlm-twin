import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { cel, cylinderRadialField, ForceTable } from "../src/sim/magnetics.ts";
import { profiles } from "./helpers.ts";

test("cel reproduces the complete elliptic integrals K and E", () => {
  // Abramowitz & Stegun table 17.1 at m = 0.5.
  const kc = Math.sqrt(0.5);
  expect(cel(kc, 1, 1, 1)).toBeCloseTo(1.85407467730137, 9);
  expect(cel(kc, 1, 1, kc * kc)).toBeCloseTo(1.35064388104768, 9);
});

test("radial field is odd in z and falls with distance", () => {
  const at = (r: number, z: number): number => cylinderRadialField(1.3, 6, 10, r, z);
  expect(at(10, 7)).toBeCloseTo(-at(10, -7), 12);
  expect(at(10, 0)).toBeCloseTo(0, 12);
  expect(Math.abs(at(20, 10))).toBeLessThan(Math.abs(at(10, 10)));
});

describe.each(profiles)("$name thrust", ({ name, dimensions }) => {
  test("matches the project's Magpylib force table over the working travel", async () => {
    const text = await Bun.file(join(import.meta.dir, "../design", name, "force.csv")).text();
    const rows = text
      .trim()
      .split("\n")
      .slice(1)
      .map((row) => row.split(",").map(Number));
    const table = new ForceTable(dimensions, 1.3);
    let checked = 0;
    for (const [x = Number.NaN, newtons = Number.NaN] of rows) {
      if (Math.abs(x) > dimensions.travel_mm / 2) continue;
      expect(Math.abs(table.peak(x) / newtons - 1)).toBeLessThan(0.002);
      checked++;
    }
    expect(checked).toBeGreaterThan(150);
  });
});
