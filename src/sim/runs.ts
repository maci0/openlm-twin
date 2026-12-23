// Unattended runs used by the command line and the tests.
import { type AxisSettings, AxisTwin } from "./axis.ts";
import type { Profile } from "./design.ts";
import { type WinderSettings, WinderTwin } from "./winder.ts";

export interface AlignResult {
  passed: boolean;
  /** The firmware's own words when it stops. */
  reason: string;
  alignSeconds: number;
  /** Largest distance from the starting point before hold. */
  excursionMm: number;
  peakSupplyA: number;
  /** Position error after the jogs settle, or null if it never held. */
  jogErrorMm: number | null;
}

/** Dead band of the hold loop, two encoder counts, plus half a count. */
const JOG_TOLERANCE_MM = 0.106;

/** Arm the drive from `startMm`, then jog in 1 mm steps and let it settle. */
export function runAlign(
  profile: Profile,
  settings: Partial<AxisSettings>,
  startMm = 8,
  jogs = "++",
  onText: (text: string) => void = () => {},
): AlignResult {
  const axis = new AxisTwin(profile, settings, startMm);
  let reason = "";
  axis.onText = (text) => {
    if (text.startsWith("off: ")) reason = text.slice(5).trim();
    onText(text);
  };
  axis.motorPower = true;
  axis.advance(0.05);
  axis.board.send("a");
  axis.advance(0.005);
  let alignSeconds = 0.005;
  let excursionMm = 0;
  let peakSupplyA = 0;
  while (axis.mode !== "hold" && axis.mode !== "off" && alignSeconds < 10) {
    axis.advance(0.005);
    alignSeconds += 0.005;
    excursionMm = Math.max(excursionMm, Math.abs(axis.positionMm - startMm));
    peakSupplyA = Math.max(peakSupplyA, axis.busA);
  }
  const held = axis.mode === "hold";
  for (const jog of held ? jogs : "") {
    axis.board.send(jog);
    axis.advance(1);
  }
  if (held) axis.advance(1.5);
  const reported = axis.reported;
  const jogErrorMm = reported ? Math.abs(reported.targetMm - reported.positionMm) : null;
  const passed = jogErrorMm !== null && jogErrorMm < JOG_TOLERANCE_MM;
  return {
    passed,
    reason: passed ? "" : jogErrorMm === null ? reason || "no answer" : "jog did not reach its target",
    alignSeconds,
    excursionMm,
    peakSupplyA,
    jogErrorMm,
  };
}

export interface WindResult {
  finished: boolean;
  reason: string;
  turns: number;
  outsideDiameterMm: number;
  fitsCradle: boolean;
  wireM: number;
  coilOhm: number;
  minutes: number;
}

/** Wind one coil, sending `n` at every layer pause. */
export function runWind(
  profile: Profile,
  settings: Partial<WinderSettings>,
  onText: (text: string) => void = () => {},
): WindResult {
  const winder = new WinderTwin(profile, settings);
  let last = "";
  winder.onText = (text) => {
    last = text.trim();
    onText(text);
  };
  winder.advance(0.1);
  winder.board.send("g");
  winder.advance(0.1);
  let seconds = 0.1;
  while ((winder.mode === "running" || winder.mode === "layer pause") && seconds < 3600) {
    if (winder.mode === "layer pause") winder.board.send("n");
    winder.advance(1);
    seconds++;
  }
  const d = profile.dimensions;
  const finished = winder.mode === "finished";
  return {
    finished,
    reason: finished ? "" : (last.split(" | ")[0] ?? last),
    turns: winder.turns.length,
    outsideDiameterMm: winder.outsideDiameterMm,
    fitsCradle: winder.outsideDiameterMm <= d.bore_mm + 2 * d.radial + 1.15,
    wireM: winder.wireMm / 1000,
    coilOhm: winder.coilOhm,
    minutes: seconds / 60,
  };
}
