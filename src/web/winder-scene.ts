// The powered winding fixture, placed as in mechanical/powered.py.
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  type MeshStandardMaterial,
  TorusGeometry,
} from "three";
import { type Dimensions, WIRE_PITCH_MM } from "../sim/design.ts";
import { STEPS_PER_TURN, type WinderTwin } from "../sim/winder.ts";
import { block, material, ring, rod, solid } from "./shapes.ts";
import type { View } from "./stage.ts";

const SPINDLE_Z = 59;
const GUIDE_X = 62;
const OUTLET_X = 22;
const OUTLET_Z = 70;
const START_MARK_MM = 3.125;

export class WinderScene {
  readonly root = new Group();
  readonly matZ = -12;
  readonly view: View = { from: [-150, 62, 105], min: [-40, -120, 0], max: [70, 80, 86], ruler: false };
  private readonly spindle = new Group();
  private readonly guide = new Group();
  private readonly screw = new Group();
  private readonly coil = new Group();
  private readonly loops = new Map<number, BufferGeometry>();
  private readonly partial: Mesh;
  private readonly feed: Line;
  private readonly width: number;

  constructor(d: Dimensions, parts: Map<string, BufferGeometry>) {
    this.width = d.width;
    const part = (name: string, surface: MeshStandardMaterial = material.petg): Mesh => {
      const geometry = parts.get(`winder-${name}`);
      if (!geometry) throw new Error(`Missing part winder-${name}`);
      return solid(geometry, surface);
    };
    const at = (mesh: Mesh, x: number, y: number, z = 0): Mesh => {
      mesh.position.set(x, y, z);
      return mesh;
    };
    /** Parts printed flat turn so that their axis runs along +Y. */
    const onSpindle = (mesh: Mesh, y: number): Mesh => {
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(0, y, 0);
      return mesh;
    };

    this.root.add(block(180, 260, 12, material.board, 35, -30, -12));
    for (const y of [-37.5, 37.5]) {
      this.root.add(at(part("stand"), 0, y), solid(ring(8, 22, 7, "y"), material.steel, 0, y, SPINDLE_Z));
    }
    for (const x of [0, GUIDE_X]) {
      this.root.add(
        at(part("motor-foot"), x, -105),
        block(42, 40, 42, material.black, x, -128, 38),
        block(42.4, 9, 42.4, material.steel, x, -112.6, 37.8),
      );
    }
    for (const y of [-36, 36]) this.root.add(at(part("rod-support"), GUIDE_X, y));
    for (const x of [50, 74]) this.root.add(solid(rod(6, 90, "y"), material.steel, x, 0, SPINDLE_Z));
    this.root.add(at(part("switch-foot"), -31, 69));
    this.root.add(block(20, 6.4, 10, material.black, -26, 63.8, 54));

    this.spindle.position.set(0, 0, SPINDLE_Z);
    this.spindle.add(
      solid(rod(8, 160, "y"), material.steel, 0, -3, 0),
      solid(rod(5, 22, "y"), material.steel, 0, -97, 0),
      solid(ring(5, 20, 25, "y"), material.steel, 0, -84, 0),
      onSpindle(part("cheek", material.petgClear), -6.125),
      onSpindle(part("core"), -3.125),
      onSpindle(part("cheek", material.petgClear), 3.125),
      onSpindle(part("index-cam", material.brass), 64),
      this.coil,
    );
    this.partial = new Mesh(new BufferGeometry(), material.copper);
    this.spindle.add(this.partial);

    this.screw.position.set(GUIDE_X, 0, SPINDLE_Z);
    this.screw.add(
      solid(rod(5, 130, "y"), material.brass, 0, -18, 0),
      solid(rod(5, 22, "y"), material.steel, 0, -97, 0),
      solid(ring(5, 20, 25, "y"), material.steel, 0, -84, 0),
      block(2, 24.6, 2, material.darkSteel, 9.6, -84, -1),
    );
    this.guide.add(at(part("wire-slide"), GUIDE_X, 0, 52), solid(rod(2, 65, "x"), material.film, OUTLET_X + 32.5, 0, OUTLET_Z));

    const line = new BufferGeometry();
    line.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
    this.feed = new Line(line, new LineBasicMaterial({ color: "#e08a4c" }));
    this.feed.frustumCulled = false;
    this.root.add(this.spindle, this.screw, this.guide, this.feed);
  }

  update(twin: WinderTwin): void {
    const angle = (twin.spindleSteps / STEPS_PER_TURN) * 2 * Math.PI;
    // The top of the coil pulls wire away from the outlet. Seen from the +Y face, marked
    // for slot 6, the wire then runs counterclockwise from S to F.
    this.spindle.rotation.y = -angle;
    this.screw.rotation.y = -(twin.guideSteps / 200) * 2 * Math.PI;
    const outletY = twin.guideMm - START_MARK_MM;
    this.guide.position.y = outletY;

    if (this.coil.children.length > twin.turns.length) this.coil.clear();
    for (let i = this.coil.children.length; i < twin.turns.length; i++) {
      const turn = twin.turns[i]!;
      const mesh = new Mesh(this.loop(turn.radiusMm), material.copper);
      mesh.position.y = turn.axialMm - this.width / 2;
      this.coil.add(mesh);
    }

    const radius = (twin.laying ?? twin.turns.at(-1))?.radiusMm ?? twin.dimensions.bore_mm / 2;
    const points = this.feed.geometry.getAttribute("position") as BufferAttribute;
    // The wire leaves the outlet and meets the coil at its tangent point.
    const reach = Math.hypot(OUTLET_X, OUTLET_Z - SPINDLE_Z);
    const tangent = Math.atan2(OUTLET_Z - SPINDLE_Z, OUTLET_X) + Math.acos(Math.min(1, radius / reach));
    this.drawPartial(twin, tangent);
    points.setXYZ(0, OUTLET_X + 105, outletY, OUTLET_Z - 4);
    points.setXYZ(1, OUTLET_X, outletY, OUTLET_Z);
    points.setXYZ(2, radius * Math.cos(tangent), outletY, SPINDLE_Z + radius * Math.sin(tangent));
    points.needsUpdate = true;
  }

  /** The turn being laid, from its start to the point where the wire arrives. */
  private drawPartial(twin: WinderTwin, tangent: number): void {
    const turn = twin.laying;
    this.partial.visible = turn !== null;
    if (!turn) return;
    const arc = ((twin.spindleSteps % STEPS_PER_TURN) / STEPS_PER_TURN) * 2 * Math.PI;
    this.partial.geometry.dispose();
    this.partial.geometry = wireLoop(turn.radiusMm, arc);
    this.partial.position.y = turn.axialMm - this.width / 2;
    this.partial.rotation.y = arc - tangent;
  }

  /** Finished turns share one geometry per radius. */
  private loop(radius: number): BufferGeometry {
    const key = Math.round(radius * 1000);
    let geometry = this.loops.get(key);
    if (!geometry) {
      geometry = wireLoop(radius, 2 * Math.PI);
      this.loops.set(key, geometry);
    }
    return geometry;
  }
}

/** Wire around Y, from the X axis toward Z. */
function wireLoop(radius: number, arc: number): BufferGeometry {
  const segments = Math.max(2, Math.ceil((72 * arc) / (2 * Math.PI)));
  return new TorusGeometry(radius, WIRE_PITCH_MM / 2, 6, segments, arc).rotateX(Math.PI / 2);
}
