// The linear axis: firmware, driver, coils, carriage and encoder on one clock.
import { Board, PIN } from "./board.ts";
import type { Dimensions, Profile } from "./design.ts";
import { ForceTable } from "./magnetics.ts";

export const AXIS_MODES = ["off", "align", "sweep", "return", "hold"] as const;
export type AxisMode = (typeof AXIS_MODES)[number];

/** Values the design files do not fix. Defaults marked "assumed" need a measurement. */
export interface AxisSettings {
  /** Supply voltage at the driver. */
  busV: number;
  /** Carriage, block, coils and payload. Assumed. */
  movingKg: number;
  /** Dry friction of rail, seals and cable. Assumed. */
  frictionN: number;
  /** Viscous drag, N s/m. Assumed, as in simulation/axis.py. */
  dragNsPerM: number;
  /** Phase inductance, henry. Assumed, as in simulation/axis.py. */
  inductanceH: number;
  /** Magnet remanence, tesla. Assumed N42 value. */
  remanenceT: number;
  /** Winding to air, K/W. Assumed. */
  thermalKPerW: number;
  /** M1 and M2 swapped at the driver. */
  swappedPhases: boolean;
  /** Encoder strip or reader disconnected. */
  encoderDead: boolean;
}

export const AXIS_DEFAULTS: AxisSettings = {
  busV: 12,
  movingKg: 0.3,
  frictionN: 0.3,
  dragNsPerM: 0.4,
  inductanceH: 0.002,
  remanenceT: 1.3,
  thermalKPerW: 15,
  swappedPhases: false,
  encoderDead: false,
};

const PHASE_PINS = [PIN.D0, PIN.D1, PIN.D3] as const;
const PWM_FULL = 1023;
const MM_PER_COUNT = 25.4 / 600;
const STEP_S = 50e-6;
const AMBIENT_C = 25;
export const HAND_N = 3;
const HAND_NS_PER_M = 60;
const COPPER_PER_K = 0.00393;
/** Quadrature states in counting order, A in bit 1 and B in bit 0. */
const QUADRATURE = [0b00, 0b10, 0b11, 0b01] as const;

export class AxisTwin {
  readonly dimensions: Dimensions;
  readonly settings: AxisSettings;
  readonly firmware: WebAssembly.Module;
  /** Hard travel from center to the end stops. */
  readonly travelLimitMm: number;
  force: ForceTable;
  board: Board;
  onText: (text: string) => void = () => {};

  motorPower = false;
  /** External push on the carriage, newtons. */
  pushN = 0;
  /** Speed a hand moves the carriage at while its force stays below HAND_N, mm/s. Zero lets go. */
  handMmPerS = 0;
  /** Carriage center on the shaft; zero is mid-travel. */
  positionMm: number;
  velocity = 0;
  readonly current = new Float64Array(3);
  thrustN = 0;
  busA = 0;
  copperC = AMBIENT_C;

  private readonly encoderOriginMm: number;
  private counts = 0;
  private encoderLost = false;
  private forceRemanence: number;

  constructor(profile: Profile, settings: Partial<AxisSettings> = {}, positionMm = 0) {
    this.dimensions = profile.dimensions;
    this.firmware = profile.axisFirmware;
    this.settings = { ...AXIS_DEFAULTS, ...settings };
    const d = this.dimensions;
    // 7 mm half end mount, 24 mm half carriage, 5 mm compressible stop.
    this.travelLimitMm = Math.min(d.support_spacing / 2 - 7, d.rail_mm / 2) - 24 - 5;
    this.positionMm = positionMm;
    this.encoderOriginMm = positionMm;
    this.forceRemanence = this.settings.remanenceT;
    this.force = new ForceTable(d, this.forceRemanence);
    this.board = this.boot();
  }

  /** Reset the controller. The carriage stays where it is. */
  reset(): void {
    this.current.fill(0);
    this.board = this.boot();
  }

  private boot(): Board {
    const board = new Board(this.firmware);
    board.onText = (text) => this.onText(text);
    const state = this.quadrature(this.counts);
    board.wire(PIN.D4, (state & 2) !== 0);
    board.wire(PIN.D5, (state & 1) !== 0);
    board.start();
    return board;
  }

  private quadrature(counts: number): number {
    return QUADRATURE[((counts % 4) + 4) % 4]!;
  }

  get mode(): AxisMode {
    return AXIS_MODES[this.board.int("mode")] ?? "off";
  }

  get encoderCounts(): number {
    return this.board.int("count");
  }

  /** Position in the firmware's frame, or null before alignment finishes. */
  get reported(): { positionMm: number; targetMm: number } | null {
    if (this.mode !== "hold") return null;
    const counts = this.encoderCounts - this.board.int("zeroCount");
    return {
      positionMm: this.board.float("direction") * counts * MM_PER_COUNT,
      targetMm: this.board.float("target"),
    };
  }

  /** Where the held target lies on the shaft, or null before alignment finishes. */
  get targetMm(): number | null {
    const reported = this.reported;
    if (!reported) return null;
    return this.positionMm + this.board.float("direction") * (reported.targetMm - reported.positionMm);
  }

  /** Phase resistance at the present copper temperature. */
  get phaseOhm(): number {
    return 2 * this.dimensions.coil_r * (1 + COPPER_PER_K * (this.copperC - AMBIENT_C));
  }

  get copperW(): number {
    const [a = 0, b = 0, c = 0] = this.current;
    return this.phaseOhm * (a * a + b * b + c * c);
  }

  advance(seconds: number): void {
    if (this.settings.remanenceT !== this.forceRemanence) {
      this.forceRemanence = this.settings.remanenceT;
      this.force = new ForceTable(this.dimensions, this.forceRemanence);
    }
    for (let left = Math.round(seconds / STEP_S); left > 0; left--) this.step();
  }

  private step(): void {
    const { board, current, settings } = this;
    board.timeUs += STEP_S * 1e6;
    board.loop();

    // Averaged half bridges into a floating star. Disabled means open circuit.
    const live = this.motorPower && board.high(PIN.D8);
    let thrust = 0;
    if (live) {
      const v = [0, 0, 0];
      for (let i = 0; i < 3; i++) {
        const source = settings.swappedPhases && i < 2 ? 1 - i : i;
        v[i] = (settings.busV * board.duty[PHASE_PINS[source]!]!) / PWM_FULL;
      }
      const emf = [0, 0, 0];
      for (let i = 0; i < 3; i++) emf[i] = this.force.at(i, this.positionMm) * this.velocity;
      const star = (v[0]! + v[1]! + v[2]! - emf[0]! - emf[1]! - emf[2]!) / 3;
      const r = this.phaseOhm;
      const decay = Math.exp((-r * STEP_S) / settings.inductanceH);
      let power = 0;
      for (let i = 0; i < 3; i++) {
        const settled = (v[i]! - star - emf[i]!) / r;
        const amps = settled + (current[i]! - settled) * decay;
        current[i] = amps;
        thrust += amps * this.force.at(i, this.positionMm);
        power += v[i]! * amps;
      }
      this.busA = power / settings.busV;
    } else {
      current.fill(0);
      this.busA = 0;
    }
    this.thrustN = thrust;

    // Dry friction removes at most the momentum it can absorb in one step.
    let push = this.pushN;
    if (this.handMmPerS !== 0) {
      const lag = this.handMmPerS / 1000 - this.velocity;
      push += Math.max(-HAND_N, Math.min(HAND_N, HAND_NS_PER_M * lag));
    }
    const applied = thrust + push - settings.dragNsPerM * this.velocity;
    let velocity = this.velocity + (applied * STEP_S) / settings.movingKg;
    const grip = (settings.frictionN * STEP_S) / settings.movingKg;
    velocity = Math.abs(velocity) <= grip ? 0 : velocity - Math.sign(velocity) * grip;
    let position = this.positionMm + velocity * STEP_S * 1000;
    if (Math.abs(position) >= this.travelLimitMm) {
      position = Math.sign(position) * this.travelLimitMm;
      velocity = 0;
    }
    this.velocity = velocity;
    this.positionMm = position;
    this.readEncoder();

    const d = this.dimensions;
    const copperKg = 6 * d.wire_m * Math.PI * 0.000165 ** 2 * 8960;
    this.copperC += (STEP_S * (this.copperW - (this.copperC - AMBIENT_C) / settings.thermalKPerW)) / (copperKg * 385);
  }

  private readEncoder(): void {
    const now = Math.floor((this.positionMm - this.encoderOriginMm) / MM_PER_COUNT + 0.5);
    if (this.settings.encoderDead) {
      // Movement while unplugged is lost to the firmware, as on a real incremental encoder.
      this.counts = now;
      this.encoderLost = true;
      return;
    }
    if (this.encoderLost) {
      this.encoderLost = false;
      this.driveEncoder();
    }
    while (this.counts !== now) {
      this.counts += this.counts < now ? 1 : -1;
      this.driveEncoder();
    }
  }

  private driveEncoder(): void {
    const state = this.quadrature(this.counts);
    this.board.edge(PIN.D4, (state & 2) !== 0);
    this.board.edge(PIN.D5, (state & 1) !== 0);
  }
}
