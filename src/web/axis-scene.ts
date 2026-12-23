// The assembled axis, placed as in mechanical/parts.py.
import { type BufferGeometry, Color, Group, type Mesh, MeshStandardMaterial } from "three";
import { type Dimensions, SLOT_PHASE } from "../sim/design.ts";
import { block, material, ring, rod, solid } from "./shapes.ts";
import type { View } from "./stage.ts";
import { PHASE_COLORS } from "./theme.ts";

const RAIL_TOP = 13;
const BASE_THICKNESS = 12;

export class AxisScene {
  readonly root = new Group();
  readonly matZ = -BASE_THICKNESS;
  readonly view: View;
  private readonly mover = new Group();
  private readonly bands: MeshStandardMaterial[] = [];

  constructor(d: Dimensions, parts: Map<string, BufferGeometry>) {
    const part = (name: string, x = 0, y = 0, z = 0): Mesh => {
      const geometry = parts.get(name);
      if (!geometry) throw new Error(`Missing part ${name}`);
      return solid(geometry, material.petg, x, y, z);
    };
    const height = d.axis_height_mm;
    this.view = {
      from: [90, 400, 205],
      min: [-d.base / 2, -60, -BASE_THICKNESS],
      max: [d.base / 2, 60, height + 12],
      ruler: true,
    };

    this.root.add(
      block(d.base, 120, BASE_THICKNESS, material.board, 0, 0, -BASE_THICKNESS),
      block(d.rail_mm, 12, 8, material.steel),
      part("tube-end", -d.support_spacing / 2),
      part("tube-end", d.support_spacing / 2),
      solid(ring(12.1, 13, d.tube, "x"), material.sleeve, 0, 0, height),
    );
    for (let i = 0; i < d.count; i++) {
      const x = (i - (d.count - 1) / 2) * d.magnet_length_mm;
      const half = rod(12, d.magnet_length_mm / 2 - 0.15, "x");
      const northRight = i % 2 === 0;
      this.root.add(
        solid(half, northRight ? material.south : material.north, x - d.magnet_length_mm / 4, 0, height),
        solid(half, northRight ? material.north : material.south, x + d.magnet_length_mm / 4, 0, height),
      );
    }

    // Reader on the outboard wall, sizes from the EM1 drawing. The strip track is 4.77 mm above its bolts.
    const boltZ = RAIL_TOP + 18;
    const readerZ = boltZ - 2.79;
    const stripZ = boltZ + 4.77;
    const stripY = 33.3;
    const towerX = Math.max(d.rail_mm / 2, d.support_spacing / 2) + 12;
    this.root.add(
      block(2 * towerX + 8, 0.4, 10, material.film, 0, stripY, stripZ - 5),
      part("scale-tower", -towerX, stripY + 3.2),
      part("scale-tower", towerX, stripY + 3.2),
    );

    this.mover.add(
      block(45.4, 27, 10, material.darkSteel, 0, 0, 3),
      part("carriage", 0, 0, RAIL_TOP),
      block(26.6, 5.4, 11.4, material.black, 0, 29.7, readerZ),
      block(26.6, 2.9, 11.4, material.black, 0, 35.65, readerZ),
      block(26.6, 1.8, 2.4, material.black, 0, 33.3, readerZ),
      block(12.7, 7, 13.2, material.darkSteel, 0, 35.1, readerZ - 13.2),
    );
    const outer = d.bore_mm + 2 * d.radial;
    for (let slot = 0; slot < 6; slot++) {
      const x = (slot - 2.5) * d.pitch;
      const color = new Color(PHASE_COLORS[SLOT_PHASE[slot]!]);
      const band = new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0, roughness: 0.5 });
      this.bands.push(band);
      this.mover.add(
        solid(ring(d.bore_mm, outer, d.width, "x"), material.copper, x, 0, height),
        solid(ring(outer, outer + 0.7, d.width * 0.62, "x"), band, x, 0, height),
      );
    }
    this.root.add(this.mover);
  }

  /** Move the carriage and light each coil by its current. */
  update(positionMm: number, amps: ArrayLike<number>): void {
    this.mover.position.x = positionMm;
    this.bands.forEach((band, slot) => {
      band.emissiveIntensity = Math.min(1.4, Math.abs(amps[SLOT_PHASE[slot]!] ?? 0) * 2.6);
    });
  }
}
