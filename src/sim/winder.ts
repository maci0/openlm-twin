// The powered coil winder: firmware, two steppers, cam switch and wire lay.
import { Board, PIN } from "./board.ts";
import { type Dimensions, type Profile, WIRE_PITCH_MM } from "./design.ts";

export const WINDER_MODES = ["idle", "running", "layer pause", "finished"] as const;
export type WinderMode = (typeof WINDER_MODES)[number];

export interface WinderSettings {
  /** Guide motor unplugged: the slide stays put. */
  guideStuck: boolean;
  /** Cam switch never closes. */
  switchDead: boolean;
  /** Every tenth spindle step is lost, as with too little motor current. */
  spindleSlips: boolean;
}

export const WINDER_DEFAULTS: WinderSettings = {
  guideStuck: false,
  switchDead: false,
  spindleSlips: false,
};

export const STEPS_PER_TURN = 200;
const GUIDE_MM_PER_STEP = 0.8 / 200;
/** Outlet starts this far inboard of the cheek face. */
const GUIDE_START_MM = 0.3125;
const TICK_US = 1000;
/** Axial bins used to find the surface each turn lands on. */
const BIN_MM = 0.025;

export interface Turn {
  /** Distance from the starting cheek face to the wire center. */
  axialMm: number;
  radiusMm: number;
}

export class WinderTwin {
  readonly dimensions: Dimensions;
  readonly settings: WinderSettings;
  readonly firmware: WebAssembly.Module;
  board: Board;
  onText: (text: string) => void = () => {};

  /** Latching stop. Open cuts motor power and opens the sense loop. */
  stopOpen = false;
  spindleSteps = 0;
  guideSteps = 0;
  readonly turns: Turn[] = [];
  /** The turn being laid now. */
  laying: Turn | null = null;
  wireMm = 0;

  private commanded = 0;
  private readonly surface: Float32Array;

  constructor(profile: Profile, settings: Partial<WinderSettings> = {}) {
    this.dimensions = profile.dimensions;
    this.firmware = profile.winderFirmware;
    this.settings = { ...WINDER_DEFAULTS, ...settings };
    this.surface = new Float32Array(Math.round(this.dimensions.width / BIN_MM));
    this.board = this.boot();
    this.clearCassette();
  }

  /** Nothing wound and both start marks lined up, as the firmware assumes when a run starts. */
  get readyToWind(): boolean {
    return this.spindleSteps === 0 && this.guideSteps === 0 && this.turns.length === 0 && this.laying === null;
  }

  /** Reset the controller. Shaft, guide and wire keep their positions. */
  reset(): void {
    this.board = this.boot();
  }

  /** Fit an empty cassette and put cam and guide back on their start marks. */
  clearCassette(): void {
    this.spindleSteps = 0;
    this.guideSteps = 0;
    this.turns.length = 0;
    this.wireMm = 0;
    this.laying = null;
    this.surface.fill(this.dimensions.bore_mm / 2);
    this.updateInputs();
  }

  private boot(): Board {
    const board = new Board(this.firmware);
    board.onText = (text) => this.onText(text);
    board.onOutput = (pin, high) => {
      if (high) this.stepMotor(pin);
    };
    this.board = board;
    this.updateInputs();
    board.start();
    return board;
  }

  get mode(): WinderMode {
    return WINDER_MODES[this.board.int("mode")] ?? "idle";
  }

  get verifiedTurns(): number {
    return this.board.int("rotations");
  }

  get targetTurns(): number {
    return this.board.int("target");
  }

  get guideMm(): number {
    return GUIDE_START_MM + this.guideSteps * GUIDE_MM_PER_STEP;
  }

  get switchClosed(): boolean {
    if (this.settings.switchDead) return false;
    const turn = (((this.spindleSteps % STEPS_PER_TURN) + STEPS_PER_TURN) % STEPS_PER_TURN) / STEPS_PER_TURN;
    return turn > 0.35 && turn < 0.65;
  }

  get outsideDiameterMm(): number {
    return this.turns.reduce((max, turn) => Math.max(max, 2 * turn.radiusMm + WIRE_PITCH_MM), this.dimensions.bore_mm);
  }

  /** Estimated DC resistance of the wire laid so far. */
  get coilOhm(): number {
    return (this.wireMm / 1000) * (this.dimensions.coil_r / this.dimensions.wire_m);
  }

  advance(seconds: number): void {
    for (let left = Math.round((seconds * 1e6) / TICK_US); left > 0; left--) {
      this.board.timeUs += TICK_US;
      this.updateInputs();
      this.board.loop();
    }
  }

  private updateInputs(): void {
    this.board.wire(PIN.D5, this.stopOpen);
    this.board.wire(PIN.D10, !this.switchClosed);
  }

  private stepMotor(pin: number): void {
    const enabled = !this.board.high(PIN.D8) && !this.stopOpen;
    if (!enabled) return;
    if (pin === PIN.D3) {
      if (!this.settings.guideStuck) this.guideSteps += this.board.high(PIN.D4) ? 1 : -1;
    } else if (pin === PIN.D0) {
      this.commanded++;
      if (this.settings.spindleSlips && this.commanded % 10 === 0) return;
      this.spindleSteps += this.board.high(PIN.D1) ? -1 : 1;
      this.layWire();
    }
  }

  /** A turn takes its slot from the guide position where it starts. */
  private layWire(): void {
    const within = this.spindleSteps % STEPS_PER_TURN;
    if (within === 1) this.laying = this.land(this.guideMm);
    if (within === 0 && this.laying) {
      this.turns.push(this.laying);
      this.wireMm += 2 * Math.PI * this.laying.radiusMm;
      this.laying = null;
    }
  }

  /** Drop wire onto the surface. It slides off a neighbor that is over one wire lower. */
  private land(guideMm: number): Turn {
    const edge = WIRE_PITCH_MM / 2;
    const far = this.dimensions.width - edge;
    let axialMm = Math.min(far, Math.max(edge, guideMm));
    let base = this.surfaceAt(axialMm);
    for (;;) {
      const left = axialMm - WIRE_PITCH_MM >= edge ? this.surfaceAt(axialMm - WIRE_PITCH_MM) : Infinity;
      const right = axialMm + WIRE_PITCH_MM <= far ? this.surfaceAt(axialMm + WIRE_PITCH_MM) : Infinity;
      if (Math.min(left, right) >= base - WIRE_PITCH_MM * 1.01) break;
      axialMm += left < right ? -WIRE_PITCH_MM : WIRE_PITCH_MM;
      base = Math.min(left, right);
    }
    const [low, high] = this.bins(axialMm);
    this.surface.fill(base + WIRE_PITCH_MM, low, high + 1);
    return { axialMm, radiusMm: base + WIRE_PITCH_MM / 2 };
  }

  private surfaceAt(axialMm: number): number {
    const [low, high] = this.bins(axialMm);
    let top = 0;
    for (let i = low; i <= high; i++) top = Math.max(top, this.surface[i]!);
    return top;
  }

  /** Bins under a wire. One bin of overlap per side is ignored: the wire settles beside its neighbor. */
  private bins(axialMm: number): [number, number] {
    const center = axialMm / BIN_MM;
    const half = WIRE_PITCH_MM / 2 / BIN_MM - 1;
    return [Math.max(0, Math.ceil(center - half)), Math.min(this.surface.length - 1, Math.floor(center + half - 1))];
  }
}
