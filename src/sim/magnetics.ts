// Field of the magnet shaft and thrust of the six coils, computed from the
// same ideal cylinders and copper packs as simulation/axis.py.
import { type Dimensions, SLOT_PHASE, SLOT_SIGN } from "./design.ts";

const MAGNET_RADIUS_MM = 6;

/** Bulirsch complete elliptic integral cel(kc, p, c, s). */
export function cel(kcIn: number, pIn: number, cIn: number, sIn: number): number {
  let kc = Math.abs(kcIn);
  if (kc === 0) return Number.NaN;
  let p = pIn;
  let c = cIn;
  let s = sIn;
  let em = 1;
  if (p > 0) {
    p = Math.sqrt(p);
    s /= p;
  } else {
    let f = kc * kc;
    let q = 1 - f;
    const g = 1 - p;
    f -= p;
    q *= s - c * p;
    p = Math.sqrt(f / g);
    c = (c - s) / g;
    s = -q / (g * g * p) + c * p;
  }
  let f = c;
  c += s / p;
  let g = kc / p;
  s = 2 * (s + f * g);
  p += g;
  g = em;
  em += kc;
  let kk = kc;
  while (Math.abs(g - kc) > g * 1e-10) {
    kc = 2 * Math.sqrt(kk);
    kk = kc * em;
    f = c;
    c += s / p;
    g = kk / p;
    s = 2 * (s + f * g);
    p += g;
    g = em;
    em += kc;
  }
  return ((Math.PI / 2) * (s + c * em)) / (em * (em + p));
}

/** Radial flux density of one +axially magnetized cylinder centered at z=0 (Derby & Olbert 2010). */
export function cylinderRadialField(remanence: number, radius: number, halfLength: number, r: number, z: number): number {
  const face = (distance: number): number => {
    const outer = distance * distance + (r + radius) * (r + radius);
    const inner = distance * distance + (r - radius) * (r - radius);
    return (radius / Math.sqrt(outer)) * cel(Math.sqrt(inner / outer), 1, 1, -1);
  };
  return (remanence / Math.PI) * (face(z + halfLength) - face(z - halfLength));
}

/** Radial flux density of the whole shaft. First magnet points along +z. */
export function shaftRadialField(d: Dimensions, remanence: number, r: number, z: number): number {
  let sum = 0;
  for (let i = 0; i < d.count; i++) {
    const center = (i - (d.count - 1) / 2) * d.magnet_length_mm;
    const field = cylinderRadialField(remanence, MAGNET_RADIUS_MM, d.magnet_length_mm / 2, r, z - center);
    sum += i % 2 === 0 ? field : -field;
  }
  return sum;
}

/** Thrust per amp of each phase against carriage position, on a uniform grid. */
export class ForceTable {
  readonly start: number;
  readonly step = 0.25;
  readonly phases: Float64Array[];
  private readonly last: number;

  constructor(d: Dimensions, remanence: number, grid = 8) {
    const limit = d.stack / 2 - 15;
    this.start = -limit;
    const samples = Math.round((2 * limit) / this.step) + 1;
    this.last = samples - 1;
    this.phases = [new Float64Array(samples), new Float64Array(samples), new Float64Array(samples)];

    // Tabulate the field once per radius, then slide the six packs over it.
    const fine = 0.125;
    const reach = limit + 2.5 * d.pitch + d.width;
    const points = Math.ceil((2 * reach) / fine) + 2;
    const field = new Float64Array(points);
    for (let ri = 0; ri < grid; ri++) {
      const r = d.bore_mm / 2 + ((ri + 0.5) / grid) * d.radial;
      for (let i = 0; i < points; i++) field[i] = shaftRadialField(d, remanence, r, -reach + i * fine);
      const gain = (-d.turns * 2 * Math.PI * (r / 1000)) / (grid * grid);
      for (let slot = 0; slot < 6; slot++) {
        const phase = this.phases[SLOT_PHASE[slot]!]!;
        const signed = gain * SLOT_SIGN[slot]!;
        for (let zi = 0; zi < grid; zi++) {
          const offset = (slot - 2.5) * d.pitch + ((zi + 0.5) / grid - 0.5) * d.width;
          for (let i = 0; i < samples; i++) {
            const at = (this.start + i * this.step + offset + reach) / fine;
            const low = Math.floor(at);
            const a = field[low]!;
            phase[i]! += signed * (a + (at - low) * (field[low + 1]! - a));
          }
        }
      }
    }
  }

  /** Newtons per amp for one phase. Positions beyond the table use its end value. */
  at(phase: number, positionMm: number): number {
    const table = this.phases[phase]!;
    const at = Math.min(this.last, Math.max(0, (positionMm - this.start) / this.step));
    const low = Math.min(this.last - 1, Math.floor(at));
    const a = table[low]!;
    return a + (at - low) * (table[low + 1]! - a);
  }

  /** Where the alignment field (A = 1, B = C = -1/2) holds the carriage, nearest to mid-travel. */
  get alignmentMm(): number {
    const pull = (mm: number): number => this.at(0, mm) - (this.at(1, mm) + this.at(2, mm)) / 2;
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < this.last; i++) {
      const mm = this.start + i * this.step;
      const [before, after] = [pull(mm), pull(mm + this.step)];
      if (before <= 0 || after > 0) continue;
      const rest = mm + (this.step * before) / (before - after);
      if (Math.abs(rest) < Math.abs(best)) best = rest;
    }
    return best;
  }

  /** Thrust at 1 A phase peak with the current vector aligned for maximum force. */
  peak(positionMm: number): number {
    const a = this.at(0, positionMm);
    const b = this.at(1, positionMm);
    const c = this.at(2, positionMm);
    return Math.hypot(a - (b + c) / 2, (Math.sqrt(3) / 2) * (b - c));
  }
}
