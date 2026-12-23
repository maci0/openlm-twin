// Canvas plots: field at the windings, wire lay and the two time traces.
import { type Dimensions, SLOT_PHASE, WIRE_PITCH_MM } from "../sim/design.ts";
import { shaftRadialField } from "../sim/magnetics.ts";
import type { WinderTwin } from "../sim/winder.ts";
import { COPPER, GRID, INK, MUTED, PHASE_COLORS, PHASE_NAMES } from "./theme.ts";

const FONT = "'Archivo Variable', system-ui, sans-serif";

interface Surface {
  g: CanvasRenderingContext2D;
  width: number;
  height: number;
}

function surface(canvas: HTMLCanvasElement): Surface | null {
  const { clientWidth: width, clientHeight: height } = canvas;
  if (width === 0 || height === 0) return null;
  const ratio = Math.min(devicePixelRatio, 2);
  const w = Math.round(width * ratio);
  const h = Math.round(height * ratio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const g = canvas.getContext("2d")!;
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, width, height);
  g.lineJoin = "round";
  return { g, width, height };
}

function text(g: CanvasRenderingContext2D, value: string, x: number, y: number, color = MUTED, weight = 450): void {
  g.fillStyle = color;
  g.font = `${weight} 12px ${FONT}`;
  g.fillText(value, x, y);
}

function line(g: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, color: string): void {
  g.strokeStyle = color;
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
  g.stroke();
}

/** Radial field along the shaft with the six coils over it, seen from the reader side. */
export class FieldPlot {
  private readonly field: Float64Array;
  private readonly from: number;
  private readonly peak: number;
  private readonly d: Dimensions;

  constructor(d: Dimensions, remanence: number) {
    this.d = d;
    this.from = -d.stack / 2 - 8;
    const radius = d.bore_mm / 2 + d.radial / 2;
    this.field = Float64Array.from({ length: 2 * -this.from + 1 }, (_, i) =>
      shaftRadialField(d, remanence, radius, this.from + i),
    );
    this.peak = this.field.reduce((max, b) => Math.max(max, Math.abs(b)), 0);
  }

  draw(canvas: HTMLCanvasElement, positionMm: number, amps: ArrayLike<number>): void {
    const s = surface(canvas);
    if (!s) return;
    const { g, width, height } = s;
    const { d } = this;
    const left = 44;
    const scale = (width - left - 10) / (2 * -this.from);
    const x = (mm: number): number => left + (-mm - this.from) * scale;
    const magnetTop = height - 24;
    // The coil letters sit above the curve.
    const crest = 26;
    const zero = (crest + magnetTop - 12) / 2;
    const gain = (zero - crest) / this.peak;

    g.textAlign = "right";
    for (const value of [this.peak, 0, -this.peak]) {
      line(g, left, zero - value * gain, width - 10, zero - value * gain, GRID);
      text(g, trimZeros(value), left - 6, zero - value * gain + 4);
    }

    g.textAlign = "center";
    const half = (d.magnet_length_mm * scale) / 2;
    for (let i = 0; i < 2 * d.count; i++) {
      const center = x((i + 0.5 - d.count) * (d.magnet_length_mm / 2));
      // South face first, then alternating magnets: S N, N S, S N ...
      const north = i % 4 === 1 || i % 4 === 2;
      g.fillStyle = north ? "#d3cdbd" : "#46545c";
      g.fillRect(center - half / 2 + 0.5, magnetTop, half - 1, 18);
      if (half > 11) text(g, north ? "N" : "S", center, magnetTop + 13, north ? INK : "#fff", 650);
    }

    for (let slot = 0; slot < 6; slot++) {
      const phase = SLOT_PHASE[slot]!;
      const center = positionMm + (slot - 2.5) * d.pitch;
      const amp = amps[phase] ?? 0;
      const w = d.width * scale;
      g.globalAlpha = 0.16 + Math.min(0.6, Math.abs(amp) * 1.3);
      g.fillStyle = PHASE_COLORS[phase]!;
      g.fillRect(x(center) - w / 2, 4, w, magnetTop - 10);
      g.globalAlpha = 1;
      g.strokeStyle = PHASE_COLORS[phase]!;
      g.lineWidth = 1.5;
      g.strokeRect(x(center) - w / 2, 4, w, magnetTop - 10);
      if (w > 11) text(g, PHASE_NAMES[phase]!, x(center), 17, INK, 650);
    }

    g.strokeStyle = INK;
    g.lineWidth = 2;
    g.beginPath();
    this.field.forEach((b, i) => {
      if (i === 0) g.moveTo(x(this.from), zero - b * gain);
      else g.lineTo(x(this.from + i), zero - b * gain);
    });
    g.stroke();
  }
}

/** Cross-section of the winding window. Each dot is one turn where it landed. */
export function drawLay(canvas: HTMLCanvasElement, twin: WinderTwin): void {
  const s = surface(canvas);
  if (!s) return;
  const { g, width, height } = s;
  const d = twin.dimensions;
  const inner = d.bore_mm / 2;
  const limit = d.bore_mm / 2 + d.radial + 1.15 / 2;
  const top = Math.max(limit + 0.5, twin.outsideDiameterMm / 2 + 0.3);
  const scale = Math.min((width - 150) / (d.width + 1.6), (height - 26) / (top - inner));
  const left = (width - d.width * scale) / 2;
  const right = left + d.width * scale;
  const base = height - 20;
  const y = (r: number): number => base - (r - inner) * scale;

  g.fillStyle = "#e2e7df";
  g.fillRect(left - 0.6 * scale, y(top), 0.6 * scale, base - y(top));
  g.fillRect(right, y(top), 0.6 * scale, base - y(top));
  g.fillRect(left - 0.6 * scale, base, (d.width + 1.2) * scale, 5);
  g.textAlign = "center";
  text(g, "Core", (left + right) / 2, height - 3);
  for (const turn of twin.laying ? [...twin.turns, twin.laying] : twin.turns) {
    g.beginPath();
    g.arc(left + turn.axialMm * scale, y(turn.radiusMm), Math.max(1, (WIRE_PITCH_MM / 2) * scale - 0.75), 0, 7);
    g.fillStyle = turn === twin.laying ? "#e9a573" : COPPER;
    g.fill();
  }
  g.setLineDash([5, 4]);
  line(g, left - 0.6 * scale, y(limit), right + 0.6 * scale + 8, y(limit), INK);
  g.setLineDash([]);
  g.textAlign = "left";
  text(g, "Cradle limit", right + 0.6 * scale + 12, y(limit) + 1, INK, 600);
  text(g, `Ø${(2 * limit).toFixed(1)} mm`, right + 0.6 * scale + 12, y(limit) + 16);
  g.textAlign = "right";
  const outlet = left + twin.guideMm * scale;
  g.beginPath();
  g.moveTo(outlet, y(top) + 9);
  g.lineTo(outlet - 5, y(top));
  g.lineTo(outlet + 5, y(top));
  g.fillStyle = INK;
  g.fill();
  text(g, "Wire guide", left - 0.6 * scale - 8, y(top) + 9);
}

export interface Series {
  name: string;
  color: string;
  dash?: readonly number[];
}

/** Samples with one or more series, drawn against time. */
export class Trace {
  readonly series: readonly Series[];
  readonly unit: string;
  readonly digits: number;
  private readonly times: number[] = [];
  private readonly rows: (number | null)[][] = [];
  private readonly floor: number;

  constructor(series: readonly Series[], unit: string, digits: number, floor: number) {
    this.series = series;
    this.unit = unit;
    this.digits = digits;
    this.floor = floor;
  }

  get samples(): readonly { time: number; values: readonly (number | null)[] }[] {
    return this.times.map((time, i) => ({ time, values: this.rows[i]! }));
  }

  push(time: number, values: (number | null)[]): void {
    this.times.push(time);
    this.rows.push(values);
  }

  /** Drop samples before `time`. */
  trim(time: number): void {
    let count = 0;
    while (count < this.times.length && this.times[count]! < time) count++;
    if (count > 0) {
      this.times.splice(0, count);
      this.rows.splice(0, count);
    }
  }

  clear(): void {
    this.times.length = 0;
    this.rows.length = 0;
  }

  /** `hover` is a fraction of the plot width, or null. */
  draw(canvas: HTMLCanvasElement, now: number, span: number, hover: number | null): void {
    const s = surface(canvas);
    if (!s) return;
    const { g, width, height } = s;
    const left = 44;
    const right = width - 26;
    const top = 10;
    const bottom = height - 20;
    const { ticks, low, high } = scale(this.rows, this.floor);
    const x = (time: number): number => right - ((now - time) / span) * (right - left);
    const y = (value: number): number => bottom - ((value - low) / (high - low)) * (bottom - top);

    g.textAlign = "right";
    for (const value of ticks) {
      line(g, left, y(value), right, y(value), GRID);
      text(g, trimZeros(value), left - 6, y(value) + 4);
    }
    g.textAlign = "center";
    for (let ago = 0; ago <= span; ago += span / 5) {
      const label = ago === 0 ? "now" : `−${ago} s`;
      text(g, label, Math.max(left + 8, x(now - ago)), height - 4);
    }

    this.series.forEach((series, k) => {
      g.strokeStyle = series.color;
      g.lineWidth = 2;
      g.setLineDash(series.dash ? [...series.dash] : []);
      g.beginPath();
      let open = false;
      let last: [number, number] | null = null;
      this.rows.forEach((row, i) => {
        const value = row[k] ?? null;
        if (value === null) {
          open = false;
          last = null;
          return;
        }
        last = [x(this.times[i]!), y(value)];
        if (open) g.lineTo(...last);
        else g.moveTo(...last);
        open = true;
      });
      g.stroke();
      g.setLineDash([]);
    });

    if (hover === null || this.times.length === 0) return;
    const at = now - span * (1 - (hover * width - left) / (right - left));
    let nearest = 0;
    this.times.forEach((time, i) => {
      if (Math.abs(time - at) < Math.abs(this.times[nearest]! - at)) nearest = i;
    });
    const cx = x(this.times[nearest]!);
    if (cx < left || Math.abs(this.times[nearest]! - at) > span / 50) return;
    line(g, cx, top, cx, bottom, MUTED);
    const boxWidth = 124;
    const rowHeight = 17;
    const boxHeight = 10 + rowHeight * this.series.length;
    const bx = cx + boxWidth + 14 > right ? cx - boxWidth - 8 : cx + 8;
    g.fillStyle = "#ffffff";
    g.strokeStyle = GRID;
    g.beginPath();
    g.roundRect(bx, top + 2, boxWidth, boxHeight, 4);
    g.fill();
    g.stroke();
    this.series.forEach((series, k) => {
      const value = this.rows[nearest]![k] ?? null;
      const ty = top + 18 + k * rowHeight;
      g.strokeStyle = series.color;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(bx + 8, ty - 4);
      g.lineTo(bx + 20, ty - 4);
      g.stroke();
      g.textAlign = "left";
      text(g, series.name, bx + 26, ty);
      g.textAlign = "right";
      text(
        g,
        value === null ? "none" : `${value.toFixed(this.digits).replace("-", "−")} ${this.unit}`,
        bx + boxWidth - 8,
        ty,
        INK,
        650,
      );
    });
  }
}

/** Axis range around the data, at least `floor` wide, with ticks on round numbers. */
function scale(rows: readonly (readonly (number | null)[])[], floor: number): { ticks: number[]; low: number; high: number } {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    for (const value of row) {
      if (value === null) continue;
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  }
  if (low > high) low = high = 0;
  const pad = Math.max((high - low) * 0.06, (floor - high + low) / 2);
  low -= pad;
  high += pad;
  const rough = (high - low) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5].find((m) => rough <= m * power) ?? 10) * power;
  const ticks: number[] = [];
  for (let i = Math.ceil(low / step); i * step <= high; i++) ticks.push(i * step);
  return { ticks, low, high };
}

function trimZeros(value: number): string {
  return value
    .toFixed(2)
    .replace(/\.?0+$/, "")
    .replace("-", "−");
}
