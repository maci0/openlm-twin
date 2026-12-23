import compactParts from "../../design/compact/parts.bin" with { type: "file" };
import referenceParts from "../../design/reference/parts.bin" with { type: "file" };
import licenses from "../../THIRD_PARTY.txt" with { type: "file" };
import { AXIS_DEFAULTS, AXIS_MODES, type AxisMode, type AxisSettings, AxisTwin, HAND_N } from "../sim/axis.ts";
import type { Profile, ProfileName } from "../sim/design.ts";
import { loadProfile } from "../sim/profiles.ts";
import { WINDER_DEFAULTS, type WinderSettings, WinderTwin } from "../sim/winder.ts";
import { AxisScene } from "./axis-scene.ts";
import { type AxisStatus, browserSerial, LiveLink } from "./live.ts";
import { readParts } from "./parts.ts";
import { drawLay, FieldPlot, Trace } from "./plots.ts";
import { release, Stage } from "./stage.ts";
import { COPPER, INK, PHASE_COLORS, PHASE_NAMES } from "./theme.ts";
import { WinderScene } from "./winder-scene.ts";

type Machine = "axis" | "winder";

function el<K extends keyof HTMLElementTagNameMap>(id: string, tag: K): HTMLElementTagNameMap[K] {
  const found = document.getElementById(id);
  if (!found || found.localName !== tag) throw new Error(`Missing <${tag} id="${id}">`);
  return found as HTMLElementTagNameMap[K];
}

const ui = {
  state: el("state", "h1"),
  note: el("note", "p"),
  profile: el("profile", "select"),
  speed: el("speed", "select"),
  pause: el("pause", "button"),
  supply: el("supply", "input"),
  supplyRow: el("supply-row", "label"),
  supplyLabel: el("supply-label", "span"),
  commands: el("commands", "div"),
  hand: el("hand", "div"),
  pushLeft: el("push-left", "button"),
  pushRight: el("push-right", "button"),
  cassette: el("cassette", "button"),
  restart: el("restart", "button"),
  auto: el("auto", "input"),
  autoRow: el("auto-row", "label"),
  log: el("log", "div"),
  status: el("status", "button"),
  send: el("send", "form"),
  line: el("line", "input"),
  currentFigure: el("current-figure", "figure"),
  readings: el("readings", "tbody"),
  csv: el("csv", "button"),
  settings: el("settings", "div"),
  benchIntro: el("bench-intro", "p"),
  live: el("live", "section"),
  liveText: el("live-text", "p"),
  connect: el("connect", "button"),
  licenses: el("licenses", "a"),
};
const canvas = {
  field: el("field", "canvas"),
  lay: el("lay", "canvas"),
  a: el("trace-a", "canvas"),
  b: el("trace-b", "canvas"),
};

/** Firmware `+` moves toward slot 1, which is model −x and the right side of the view. */
const shown = (modelMm: number): number => -modelMm;
const TRACE_SECONDS = 15;
const SAMPLE_SECONDS = 0.02;
const HAND_MM_PER_S = 60;
const SPEEDS: Record<Machine, readonly (readonly [number, string])[]> = {
  axis: [
    [0.1, "0.1×"],
    [0.25, "0.25×"],
    [1, "1×"],
  ],
  winder: [
    [1, "1×"],
    [10, "10×"],
    [60, "60×"],
    [240, "240×"],
  ],
};
const COMMANDS: Record<Machine, readonly { key: string; label: string; style?: string; title: string }[]> = {
  axis: [
    { key: "a", label: "Align and hold", style: "main", title: "Send a" },
    { key: "-", label: "−1 mm", title: "Send -" },
    { key: "+", label: "+1 mm", title: "Send +" },
    { key: "!", label: "Motor off", style: "off", title: "Send !" },
  ],
  winder: [
    { key: "g", label: "Wind coil", style: "main", title: "Send g" },
    { key: "t", label: "Test two layers", title: "Send t" },
    { key: "n", label: "Next layer", title: "Send n" },
    { key: "!", label: "Release", style: "off", title: "Send !" },
  ],
};

let profile: Profile;
let axis: AxisTwin;
let winder: WinderTwin;
let axisScene: AxisScene;
let winderScene: WinderScene;
let fieldPlot: FieldPlot;
let machine: Machine = location.hash === "#winder" ? "winder" : "axis";
let started = false;
let loading = 0;
let connecting = false;
let paused = false;
let clock = 0;
let sampleDue = 0;
let hover: number | null = null;
let link: LiveLink | null = null;
let liveStatus: AxisStatus | null = null;
const axisSettings: AxisSettings = { ...AXIS_DEFAULTS };
const winderSettings: WinderSettings = { ...WINDER_DEFAULTS };
const speeds: Record<Machine, number> = { axis: 1, winder: 60 };
const lastStop: Record<Machine, string> = { axis: "", winder: "" };
/** Shown instead of the machine state until the next command. */
const notice: Record<Machine, [string, string] | null> = { axis: null, winder: null };
const logs: Record<Machine, { text: string; sent: boolean }[]> = { axis: [], winder: [] };

const currents = new Trace(
  PHASE_NAMES.map((name, i) => ({ name: `Phase ${name}`, color: PHASE_COLORS[i]! })),
  "A",
  2,
  0.2,
);
const travel = new Trace(
  [
    { name: "Carriage", color: COPPER },
    { name: "Target", color: INK, dash: [5, 4] },
  ],
  "mm",
  2,
  4,
);

// Demonstration: runs once per machine until someone touches a control.
const demoPending: Record<Machine, boolean> = { axis: true, winder: true };
const DEMO_JOGS = "++-+--";
let demo: { step: number; due: number } | null = null;

function startDemo(): void {
  demo = null;
  if (!demoPending[machine] || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  demoPending[machine] = false;
  demo = { step: 0, due: 0.8 };
}

function runDemo(seconds: number): void {
  if (!demo) return;
  demo.due -= seconds;
  if (demo.due > 0) return;
  if (machine === "winder") {
    if (demo.step === 0) command("g");
    demo = null;
    return;
  }
  if (demo.step === 0) {
    setSupply(true);
    demo.due = 0.6;
  } else if (demo.step === 1) {
    command("a");
    demo.due = 0.5;
  } else {
    if (axis.mode === "off") {
      demo = null;
      return;
    }
    if (axis.mode !== "hold") return;
    const jog = DEMO_JOGS[demo.step - 2];
    if (jog) command(jog);
    demo.due = 1.1;
    if (!jog) return;
  }
  demo.step++;
}

function takeOver(): void {
  demo = null;
  demoPending[machine] = false;
  notice[machine] = null;
}

// Serial monitor

function print(target: Machine, text: string, sent = false): void {
  const log = logs[target];
  log.push({ text, sent });
  if (log.length > 200) log.shift();
  if (target === machine) appendLog(text, sent);
}

function appendLog(text: string, sent: boolean): void {
  const atEnd = ui.log.scrollHeight - ui.log.scrollTop - ui.log.clientHeight < 40;
  const span = document.createElement("span");
  span.textContent = sent ? `> ${text}\n` : text;
  if (sent) span.className = "sent";
  ui.log.append(span);
  while (ui.log.childElementCount > 200) ui.log.firstElementChild?.remove();
  if (atEnd) ui.log.scrollTop = ui.log.scrollHeight;
}

function command(text: string): void {
  print(machine, text, true);
  if (link && machine === "axis") link.send(text);
  else (machine === "axis" ? axis.board : winder.board).send(text);
}

function setSupply(on: boolean): void {
  if (machine === "axis") axis.motorPower = on;
  else winder.stopOpen = !on;
  ui.supply.checked = on;
}

// Machines

function clearTraces(): void {
  currents.clear();
  travel.clear();
}

function buildTwins(): void {
  axis = new AxisTwin(profile, axisSettings, profile.dimensions.period * 0.2);
  axis.onText = (text) => {
    if (text.startsWith("off: ")) lastStop.axis = text.slice(5).trim();
    print("axis", text);
  };
  winder = new WinderTwin(profile, winderSettings);
  winder.onText = (text) => {
    if (/set start positions/.test(text)) lastStop.winder = text.split(" | ")[0]!;
    print("winder", text);
  };
  lastStop.axis = lastStop.winder = "";
  notice.axis = notice.winder = null;
  if (link) showLiveText();
  clearTraces();
  fieldPlot = new FieldPlot(profile.dimensions, axisSettings.remanenceT);
}

async function readAsset(path: string): Promise<ArrayBuffer> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Could not load ${path} (${response.status}).`);
  return response.arrayBuffer();
}

const chosenProfile = (): ProfileName => (ui.profile.value === "compact" ? "compact" : "reference");

/** Load the chosen build. A later choice or a failure leaves the running one in place. */
async function openProfile(): Promise<void> {
  const turn = ++loading;
  try {
    await loadBuild(chosenProfile(), () => turn === loading);
  } catch (error) {
    if (turn !== loading) return;
    if (!started) {
      fail(error);
      return;
    }
    console.error(error);
    ui.profile.value = profile.name;
    const problem = "That build did not load";
    const advice = "Check your connection, or reload the page to get its current version.";
    // The headline belongs to the board while one is connected.
    if (link) ui.liveText.textContent = `${problem}. ${advice}`;
    else notice[machine] = [problem, advice];
  }
}

async function loadBuild(name: ProfileName, current: () => boolean): Promise<void> {
  const [next, parts] = await Promise.all([
    // Bundled asset paths are relative to the page.
    loadProfile(name, readAsset),
    readAsset(name === "reference" ? referenceParts : compactParts),
  ]);
  if (!current()) return;
  // A damaged file throws here, before anything on the page changes.
  const geometry = readParts(parts);
  const nextAxis = new AxisScene(next.dimensions, geometry);
  const nextWinder = new WinderScene(next.dimensions, geometry);
  const replaced = started ? [axisScene.root, winderScene.root] : [];
  profile = next;
  axisScene = nextAxis;
  winderScene = nextWinder;
  buildTwins();
  const first = !started;
  openMachine();
  started = true;
  for (const id of ["controls", "bench", "live"] as const) el(id, "section").inert = false;
  for (const root of replaced) release(root);
  if (first) requestAnimationFrame(frame);
}

function openMachine(): void {
  const isAxis = machine === "axis";
  for (const name of ["axis", "winder"] as const) {
    const tab = el(`tab-${name}`, "a");
    if (name === machine) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  document.title = `${isAxis ? "Motor axis" : "Coil winder"} | OpenLM digital twin`;
  for (const id of ["field-figure", "lay-figure"] as const) el(id, "figure").hidden = (id === "field-figure") !== isAxis;
  const traces = canvas.a.closest<HTMLElement>(".traces");
  if (traces) traces.hidden = !isAxis;
  for (const node of [ui.csv, ui.pushLeft, ui.pushRight, ui.live]) node.hidden = !isAxis;
  for (const node of [ui.cassette, ui.autoRow]) node.hidden = isAxis;
  ui.supplyLabel.textContent = isAxis ? "12 V motor supply" : "12 V through the stop switch";
  ui.supply.checked = isAxis ? axis.motorPower : !winder.stopOpen;

  ui.commands.replaceChildren(
    ...COMMANDS[machine].map(({ key, label, style, title }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.title = title;
      button.dataset.key = key;
      if (style) button.className = style;
      button.addEventListener("click", () => {
        if (button.ariaDisabled !== "true") command(key);
      });
      return button;
    }),
  );
  ui.speed.replaceChildren(...SPEEDS[machine].map(([value, label]) => new Option(label, String(value))));
  ui.speed.value = String(speeds[machine]);
  // Refilling the log is not news for a screen reader.
  ui.log.ariaLive = "off";
  ui.log.replaceChildren();
  for (const { text, sent } of logs[machine]) appendLog(text, sent);
  setTimeout(() => {
    ui.log.ariaLive = "polite";
  }, 200);
  buildSettings();
  const scene = isAxis ? axisScene : winderScene;
  stage.show(scene.root, scene.matZ, scene.view);
  shownState = "";
  startDemo();
}

// Settings

function range(
  key: "frictionN" | "movingKg" | "remanenceT",
  label: string,
  min: number,
  max: number,
  step: number,
  unit: string,
): HTMLElement {
  const row = document.createElement("div");
  row.className = "range";
  const input = document.createElement("input");
  Object.assign(input, { type: "range", id: key, min: String(min), max: String(max), step: String(step) });
  input.value = String(axisSettings[key]);
  const name = document.createElement("label");
  name.htmlFor = key;
  name.textContent = label;
  const output = document.createElement("output");
  output.htmlFor.add(key);
  const showValue = (): void => {
    output.textContent = `${axis.settings[key].toFixed(2)} ${unit}`;
    input.setAttribute("aria-valuetext", output.textContent);
  };
  input.addEventListener("input", () => {
    axisSettings[key] = axis.settings[key] = Number(input.value);
    if (key === "remanenceT") fieldPlot = new FieldPlot(profile.dimensions, axisSettings.remanenceT);
    showValue();
  });
  showValue();
  row.append(name, output, input);
  return row;
}

function toggle(label: string, checked: boolean, change: (on: boolean) => void): HTMLElement {
  const row = document.createElement("label");
  row.className = "switch";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => change(input.checked));
  row.append(input, label);
  return row;
}

function buildSettings(): void {
  if (machine === "axis") {
    ui.benchIntro.textContent =
      "Rail friction decides whether alignment works. The simulated axis aligns dependably up to about 0.5\u00a0N. The first failures appear near 0.75\u00a0N.";
    const faults = document.createElement("div");
    faults.className = "faults";
    faults.append(
      toggle("Swap wires M1 and M2", axisSettings.swappedPhases, (on) => {
        axisSettings.swappedPhases = axis.settings.swappedPhases = on;
      }),
      toggle("Unplug the encoder", axisSettings.encoderDead, (on) => {
        axisSettings.encoderDead = axis.settings.encoderDead = on;
      }),
    );
    ui.settings.replaceChildren(
      range("frictionN", "Rail friction", 0, 2, 0.05, "N"),
      range("movingKg", "Moving mass", 0.15, 1, 0.05, "kg"),
      range("remanenceT", "Magnet remanence", 1, 1.45, 0.01, "T"),
      faults,
    );
    return;
  }
  ui.benchIntro.textContent =
    "The cam switch proves shaft turns, so the firmware catches a slipping spindle. Nothing measures the wire guide: unplug it and watch the wire pile up.";
  const fault = (key: keyof WinderSettings, label: string): HTMLElement =>
    toggle(label, winderSettings[key], (on) => {
      winderSettings[key] = winder.settings[key] = on;
    });
  ui.settings.replaceChildren(
    fault("guideStuck", "Unplug the guide motor"),
    fault("switchDead", "Switch misses the cam"),
    fault("spindleSlips", "Spindle motor loses steps"),
  );
}

// State in words

let shownState = "";

const END_ADVICE = "Push the carriage at least 30 mm away from the rail end before aligning.";

/** Alignment can swing the carriage 30 mm. A real board does not report where the rail ends. */
function nearEnd(): boolean {
  return !link && axis.travelLimitMm - Math.abs(axis.positionMm) < 30;
}

function stopAdvice(power: boolean): string {
  if (!power) return "The 12 V supply is off, so the coils cannot pull.";
  return nearEnd() ? END_ADVICE : "The firmware switched the bridge off.";
}

function axisState(mode: AxisMode, power: boolean): [string, string] {
  if (!power && mode !== "off") {
    return ["No 12 V, so nothing moves", "The firmware runs its sequence, but the coils have no supply."];
  }
  switch (mode) {
    case "align":
      return ["Pulling the carriage onto the field", "The field ramps up, then shakes the carriage through rail friction."];
    case "sweep":
      return ["Sweeping 4 mm", "The firmware checks that the encoder sees 3 to 5 mm, and in which direction."];
    case "return":
      return ["Returning to the start", "It accepts at most 0.6 mm of error."];
    case "hold":
      return ["Holding position", "Jog in 1 mm steps. The drive switches itself off 15 seconds after arming."];
    default:
      if (lastStop.axis && lastStop.axis !== "requested") {
        const limit = lastStop.axis === "15 s limit";
        return [
          limit ? "Off after 15 seconds" : `Stopped: ${lastStop.axis}`,
          limit ? "This is the firmware’s time limit. Align again to continue." : stopAdvice(power),
        ];
      }
      if (!power) return ["Motor supply is off", "Switch on 12 V, then align."];
      return ["Ready to align", nearEnd() ? END_ADVICE : "The bridge is off. The carriage moves freely."];
  }
}

const NEXT_RUN = "Fit an empty cassette before the next run. That also resets both start marks.";

function winderState(): [string, string] {
  const { bore_mm, radial, turns: coilTurns } = winder.dimensions;
  const turns = winder.turns.length;
  const target = winder.targetTurns;
  const test = target > 0 && target !== coilTurns;
  const mode = winder.mode;
  if (mode === "running" || (mode === "layer pause" && ui.auto.checked)) {
    return test
      ? ["Testing two layers", "The guide should travel 5.625 mm in the first layer and return in the second."]
      : [`Winding to ${target} turns`, "The guide moves one wire width per turn and reverses at each cheek."];
  }
  if (mode === "layer pause") {
    return [`Layer ${winder.verifiedTurns / 16} done`, "Inspect the wire and bond the layer, then send the next one."];
  }
  if (mode === "finished") {
    if (test)
      return [`Test done: ${turns} turns`, "The guide should be back at its start mark. Fit an empty cassette, then wind."];
    return winder.outsideDiameterMm > bore_mm + 2 * radial + 1.15
      ? [`${turns} turns, too fat for the cradle`, "The count is right but the wire piled up. The firmware cannot see this."]
      : [`Coil done: ${turns} turns`, "Secure the tail, release, then fit an empty cassette."];
  }
  if (winder.stopOpen) return ["Stop switch is open", "Both motors have no power."];
  if (winder.readyToWind) return ["Ready to wind", `This build needs ${coilTurns} turns per coil.`];
  if (turns > 0 && turns === target) return [test ? "Test cassette released" : "Coil released", NEXT_RUN];
  return [lastStop.winder ? `Stopped: ${lastStop.winder.toLowerCase()}` : "Cassette has wire on it", NEXT_RUN];
}

function showState(): void {
  const live = link !== null && machine === "axis";
  let [headline, note] =
    notice[machine] ??
    (machine === "winder"
      ? winderState()
      : live
        ? axisState(AXIS_MODES[liveStatus?.mode ?? 0] ?? "off", true)
        : axisState(axis.mode, axis.motorPower));
  if (live && !notice.axis) note = "Live from the board. Commands move the real carriage.";
  else if (demo && !notice[machine]) note = "Demonstration. Use any machine control to take over.";
  if (paused && !live) headline = `Paused. ${headline}`;
  const key = headline + note;
  if (key === shownState) return;
  shownState = key;
  ui.state.textContent = headline;
  ui.note.textContent = note;
}

let readingsKey = "";
const cells: HTMLTableCellElement[] = [];

function showReadings(): void {
  const d = profile.dimensions;
  const rows: [string, string][] =
    machine === "winder"
      ? [
          ["Turns on the coil", String(winder.turns.length)],
          ["Turns counted by the switch", String(winder.verifiedTurns)],
          ["Wire guide", `${(winder.guideMm - 0.3125).toFixed(2)} mm`],
          ["Outside diameter", `${winder.outsideDiameterMm.toFixed(2)} mm`],
          ["Wire used", `${(winder.wireMm / 1000).toFixed(2)} m`],
          ["Resistance", `${winder.coilOhm.toFixed(2)} of ${d.coil_r.toFixed(2)} Ω`],
        ]
      : link
        ? [
            ["From board zero", `${(liveStatus?.positionMm ?? 0).toFixed(2)} mm`],
            ["Target", `${(liveStatus?.targetMm ?? 0).toFixed(2)} mm`],
            ["Encoder", `${liveStatus?.counts ?? 0} counts`],
          ]
        : [
            ["Carriage from center", `${shown(axis.positionMm).toFixed(2)} mm`],
            ["Encoder", `${axis.encoderCounts} counts`],
            ["Thrust", `${shown(axis.thrustN).toFixed(2)} N`],
            ["Supply current", `${axis.busA.toFixed(3)} A`],
            ["Heat in the coils", `${axis.copperW.toFixed(2)} W`],
            ["Copper", `${axis.copperC.toFixed(1)} °C`],
          ];
  const key = rows.map(([name]) => name).join();
  if (key !== readingsKey) {
    readingsKey = key;
    cells.length = 0;
    ui.readings.replaceChildren(
      ...rows.map(([name]) => {
        const row = document.createElement("tr");
        const head = document.createElement("th");
        head.scope = "row";
        head.textContent = name;
        const cell = document.createElement("td");
        cells.push(cell);
        row.append(head, cell);
        return row;
      }),
    );
  }
  rows.forEach(([, value], i) => {
    const text = value.replaceAll("-", "−");
    if (cells[i]!.textContent !== text) cells[i]!.textContent = text;
  });
}

function showCommands(): void {
  const mode = machine === "winder" ? winder.mode : link ? AXIS_MODES[liveStatus?.mode ?? 0] : axis.mode;
  const target = (link ? liveStatus?.targetMm : axis.reported?.targetMm) ?? 0;
  for (const button of ui.commands.querySelectorAll("button")) {
    const key = button.dataset.key ?? "";
    let usable = true;
    if (key === "a") usable = mode === "off";
    else if (key === "+") usable = mode === "hold" && target < 5;
    else if (key === "-") usable = mode === "hold" && target > -5;
    else if (key === "g" || key === "t") usable = mode === "idle" && !winder.stopOpen && winder.readyToWind;
    else if (key === "n") usable = mode === "layer pause";
    // Unlike `disabled`, this keeps keyboard focus on the button that was just used.
    const off = String(!usable);
    if (button.ariaDisabled !== off) button.ariaDisabled = off;
  }
  ui.cassette.disabled = winder.mode === "running" || winder.mode === "layer pause";
  const live = link !== null && machine === "axis";
  for (const node of [ui.pause, ui.speed]) node.disabled = live;
  // The board does not report its supply or its currents.
  for (const node of [ui.supplyRow, ui.hand, ui.currentFigure]) node.hidden = live;
  ui.settings.inert = live;
}

// Clock

function advance(seconds: number): void {
  runDemo(seconds);
  if (machine === "winder") {
    winder.advance(seconds);
    if (ui.auto.checked && winder.mode === "layer pause") winder.board.send("n");
    return;
  }
  for (let left = seconds; left > 1e-9; ) {
    const slice = Math.min(left, SAMPLE_SECONDS - sampleDue);
    axis.advance(slice);
    clock += slice;
    left -= slice;
    sampleDue += slice;
    if (sampleDue >= SAMPLE_SECONDS - 1e-9) {
      sampleDue = 0;
      const target = axis.targetMm;
      sample([...axis.current], shown(axis.positionMm), target === null ? null : shown(target));
    }
  }
}

function sample(amps: (number | null)[], positionMm: number, targetMm: number | null): void {
  currents.push(clock, amps);
  travel.push(clock, [positionMm, targetMm]);
  currents.trim(clock - TRACE_SECONDS);
  travel.trim(clock - TRACE_SECONDS);
}

function draw(): void {
  if (machine === "axis") {
    const amps = link ? [0, 0, 0] : axis.current;
    // The board counts from the alignment point. Assume the one nearest to mid-travel.
    const position = link ? axis.force.alignmentMm + shown(liveStatus?.positionMm ?? 0) : axis.positionMm;
    axisScene.update(position, amps);
    fieldPlot.draw(canvas.field, position, amps);
    currents.draw(canvas.a, clock, TRACE_SECONDS, hover);
    travel.draw(canvas.b, clock, TRACE_SECONDS, hover);
  } else {
    winderScene.update(winder);
    drawLay(canvas.lay, winder);
  }
  stage.render();
}

let previous = performance.now();
let slowDue = 0;

function frame(now: number): void {
  const elapsed = Math.min(0.05, (now - previous) / 1000);
  previous = now;
  if (link && machine === "axis") clock = now / 1000;
  else if (!paused) advance(elapsed * speeds[machine]);
  draw();
  showState();
  if (now >= slowDue) {
    slowDue = now + 100;
    showReadings();
    showCommands();
  }
  requestAnimationFrame(frame);
}

// Live board

const LIVE_INTRO = ui.liveText.textContent;

function showLiveText(): void {
  ui.liveText.textContent = link
    ? `Following the board ten times a second. It reports the distance from its alignment point, so the model can sit a whole magnet period (${profile.dimensions.period} mm) off. Current and force are not reported. Disconnecting, opening the winder tab or closing the page switches the motor off.`
    : LIVE_INTRO;
}

async function toggleLive(): Promise<void> {
  if (link) {
    await link.close();
    return;
  }
  const serial = browserSerial();
  if (!serial || connecting) return;
  connecting = true;
  try {
    const port = await serial.requestPort();
    liveStatus = null;
    const opened = await LiveLink.open(port, {
      onStatus: (status) => {
        liveStatus = status;
        clock = performance.now() / 1000;
        sample([null, null, null], status.positionMm, status.mode === 4 ? status.targetMm : null);
      },
      onText: (text) => {
        if (text.startsWith("off: ")) lastStop.axis = text.slice(5).trim();
        print("axis", text);
      },
      onClose: (reason) => {
        link = null;
        lastStop.axis = "";
        notice.axis = ["Board disconnected", `${reason ?? "Its motor is off."} The buttons now move the simulation.`];
        ui.connect.textContent = "Connect board";
        showLiveText();
        clearTraces();
      },
    });
    demo = null;
    notice.axis = null;
    lastStop.axis = "";
    link = opened;
    clearTraces();
    ui.connect.textContent = "Disconnect";
    showLiveText();
    // The machine may have been changed while the port was opening.
    if (machine !== "axis") await opened.close();
  } catch (error) {
    // Closing the port picker is not a failure.
    if (!(error instanceof DOMException && error.name === "NotFoundError")) {
      ui.liveText.textContent = "Could not open that port. Close any other serial monitor and try again.";
    }
  } finally {
    connecting = false;
  }
}

function downloadTrace(): void {
  const currentSamples = currents.samples;
  const travelSamples = travel.samples;
  const start = travelSamples[0]?.time ?? 0;
  const rows = travelSamples.map(({ time, values }, i) => {
    const amps = currentSamples[i]?.values ?? [];
    return [(time - start).toFixed(3), ...[...amps, ...values].map((v) => v?.toFixed(4) ?? "")].join();
  });
  const text = `time_s,phase_a_A,phase_b_A,phase_c_A,carriage_mm,target_mm\n${rows.join("\n")}\n`;
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "openlm-axis-trace.csv";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Wiring

function holdToPush(button: HTMLButtonElement, mmPerS: number): void {
  let held = false;
  const push = (): void => {
    held = true;
    axis.handMmPerS = mmPerS;
  };
  const letGo = (): void => {
    axis.handMmPerS = 0;
  };
  button.title = `Hold to push with up to ${HAND_N} N`;
  button.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    button.setPointerCapture(event.pointerId);
    push();
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture", "blur", "keyup"]) button.addEventListener(type, letGo);
  // A long press must keep pushing instead of opening a menu.
  button.addEventListener("contextmenu", (event) => event.preventDefault());
  button.addEventListener("keydown", (event) => {
    if (event.key === " " || event.key === "Enter") push();
  });
  button.addEventListener("click", () => {
    // Assistive technology may send only a click: push briefly.
    if (!held) {
      push();
      setTimeout(letGo, 300);
    }
    held = false;
  });
}

function legend(id: string, title: string, trace: Trace): void {
  const caption = el(id, "figcaption");
  caption.replaceChildren(title);
  for (const { name, color, dash } of trace.series) {
    const mark = document.createElement("i");
    mark.style.borderTopColor = color;
    if (dash) mark.className = "dash";
    const item = document.createElement("span");
    item.className = "key";
    item.append(mark, name);
    caption.append(item);
  }
}

function fail(error: unknown): void {
  console.error(error);
  ui.state.textContent = "The twin could not start";
  ui.note.textContent = error instanceof Error ? error.message : "Reload the page to try again.";
}

legend("trace-a-caption", "Phase current, amps", currents);
legend("trace-b-caption", "Position, mm", travel);
for (const plot of [canvas.a, canvas.b]) {
  plot.addEventListener("pointermove", (event) => {
    hover = event.offsetX / plot.clientWidth;
  });
  plot.addEventListener("pointerleave", () => {
    hover = null;
  });
}
holdToPush(ui.pushLeft, HAND_MM_PER_S);
holdToPush(ui.pushRight, -HAND_MM_PER_S);
// Any machine control ends the demonstration. Capture, so it happens before the control acts.
for (const area of [el("controls", "section"), el("bench", "section")]) {
  for (const type of ["pointerdown", "keydown", "click", "input", "submit"]) {
    area.addEventListener(
      type,
      (event) => {
        if (event instanceof KeyboardEvent && event.key !== " " && event.key !== "Enter") return;
        if (event.target instanceof Element && event.target.closest("button, input, label, form")) takeOver();
      },
      { capture: true },
    );
  }
}
ui.supply.addEventListener("change", () => setSupply(ui.supply.checked));
ui.cassette.addEventListener("click", () => {
  if (winder.mode === "finished") winder.board.send("!");
  winder.clearCassette();
  lastStop.winder = "";
});
ui.restart.addEventListener("click", () => {
  lastStop[machine] = "";
  print(machine, "Board restarted\n");
  if (machine === "axis") axis.reset();
  else winder.reset();
});
ui.pause.addEventListener("click", () => {
  paused = !paused;
  ui.pause.textContent = paused ? "Resume" : "Pause";
});
ui.speed.addEventListener("change", () => {
  speeds[machine] = Number(ui.speed.value);
});
ui.status.title = "Send ?";
ui.status.addEventListener("click", () => command("?"));
ui.send.addEventListener("submit", (event) => {
  event.preventDefault();
  if (ui.line.value === "") return;
  command(ui.line.value);
  ui.line.value = "";
});
ui.csv.addEventListener("click", downloadTrace);
ui.connect.addEventListener("click", () => void toggleLive());
ui.profile.addEventListener("change", () => void openProfile());
window.addEventListener("hashchange", () => {
  machine = location.hash === "#winder" ? "winder" : "axis";
  // The stop button for the real motor is on the axis tab.
  if (machine === "winder") void link?.close();
  if (started) openMachine();
});
window.addEventListener("pagehide", () => link?.send("!"));
ui.licenses.href = licenses;
if (!browserSerial()) {
  ui.connect.disabled = true;
  ui.liveText.textContent =
    "This browser cannot open a USB serial port. Use Chrome or Edge on a computer to follow a real board.";
}

let stage: Stage;
try {
  stage = new Stage(el("scene", "canvas"), el("view", "div"));
  el("reset-view", "button").addEventListener("click", () => stage.resetView());
  // The mat numbers are drawn once, so wait for the page font.
  await document.fonts.load("600 16px 'Archivo Variable'").catch(() => []);
  // Reads the menu because a reload can restore an earlier choice.
  await openProfile();
} catch (error) {
  // Without WebGL there is no model to load a build into.
  ui.profile.disabled = true;
  fail(error);
}
