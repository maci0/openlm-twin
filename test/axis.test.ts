import { describe, expect, test } from "bun:test";
import { AxisTwin } from "../src/sim/axis.ts";
import { runAlign } from "../src/sim/runs.ts";
import { profiles, reference } from "./helpers.ts";

function armed(settings = {}, startMm = 8, profile = reference): { axis: AxisTwin; log: () => string } {
  const axis = new AxisTwin(profile, settings, startMm);
  let text = "";
  axis.onText = (line) => {
    text += line;
  };
  axis.motorPower = true;
  axis.advance(0.05);
  axis.board.send("a");
  axis.advance(6.8);
  return { axis, log: () => text };
}

describe.each(profiles)("$name alignment", (profile) => {
  test.each([0, 0.1, 0.3, 0.5])("holds from every start with %p N of friction", (frictionN) => {
    for (let i = 0; i < 8; i++) {
      const start = ((i + 0.5) / 8 - 0.5) * profile.dimensions.period;
      const run = runAlign(profile, { frictionN, movingKg: i % 2 ? 0.5 : 0.2 }, start);
      expect(run).toMatchObject({ passed: true, reason: "" });
      expect(run.jogErrorMm).toBeLessThan(0.1);
      expect(run.excursionMm).toBeLessThan(30);
      expect(run.peakSupplyA).toBeLessThan(0.3);
    }
  });
});

test("too much friction is refused with a reason", () => {
  const run = runAlign(reference, { frictionN: 2.5 });
  expect(run.passed).toBe(false);
  expect(run.reason).toBe("return error over 0.6 mm");
});

test("a dead encoder never reaches hold", () => {
  const { axis, log } = armed({ encoderDead: true });
  expect(axis.mode).toBe("off");
  expect(log()).toContain("off: sweep outside 3 to 5 mm");
});

test("swapped motor wires only reverse the jog direction", () => {
  const move = (swappedPhases: boolean): number => {
    const { axis } = armed({ swappedPhases });
    const before = axis.positionMm;
    axis.board.send("+");
    axis.advance(1);
    return axis.positionMm - before;
  };
  expect(move(false)).toBeCloseTo(-1, 0);
  expect(move(true)).toBeCloseTo(1, 0);
});

test.each([false, true])("the target stays where the jog put it, swapped wires: %p", (swappedPhases) => {
  const { axis } = armed({ swappedPhases });
  axis.board.send("+");
  axis.advance(0.002);
  const target = axis.targetMm ?? Number.NaN;
  expect(Math.abs(target - axis.positionMm)).toBeWithin(0.9, 1.1);
  axis.advance(1);
  expect(axis.targetMm).toBeCloseTo(target, 1);
  expect(axis.positionMm).toBeCloseTo(target, 0);
});

test("rapid jogs never trip the following-error limit", () => {
  const { axis } = armed({ frictionN: 0.5 });
  axis.board.send("++++++++");
  axis.advance(3);
  expect(axis.mode).toBe("hold");
  // Only the jogs that keep the target within 2.5 mm of the carriage count.
  expect(axis.reported?.targetMm).toBe(2);
});

test("the bridge stays off until the drive is armed", () => {
  const axis = new AxisTwin(reference, {}, 5);
  axis.motorPower = true;
  expect(axis.board.high(7)).toBe(false);
  axis.advance(1);
  expect(axis.board.high(7)).toBe(false);
  expect(axis.positionMm).toBe(5);
});

test("jogs stop at 5 mm and the carriage may not pass 7 mm", () => {
  const { axis, log } = armed();
  for (let i = 0; i < 7; i++) {
    axis.board.send("+");
    axis.advance(0.8);
  }
  expect(axis.reported?.targetMm).toBe(5);
  const zero = axis.positionMm + 5;
  while (axis.mode === "hold" && axis.pushN > -8) {
    axis.pushN -= 0.05;
    axis.advance(0.005);
  }
  expect(log()).toContain("off: carriage off target");
  expect(Math.abs(axis.positionMm - zero)).toBeWithin(6.9, 7.3);
});

test.each([
  ["short", 3],
  ["long", -3],
])("a sweep that travels too %s is refused", (_, pushN) => {
  const axis = new AxisTwin(reference, {}, 8);
  let text = "";
  axis.onText = (line) => {
    text += line;
  };
  axis.motorPower = true;
  axis.board.send("a");
  while (axis.mode !== "sweep") axis.advance(0.01);
  const before = axis.positionMm;
  axis.pushN = pushN;
  let moved = 0;
  while (axis.mode === "sweep") {
    moved = Math.abs(axis.positionMm - before);
    axis.advance(0.001);
  }
  expect(text).toContain("off: sweep outside 3 to 5 mm");
  if (pushN > 0) expect(moved).toBeLessThan(3);
  else expect(moved).toBeGreaterThan(5);
});

test("a stalled control loop disarms", () => {
  const { axis, log } = armed();
  axis.board.timeUs += 60_000;
  axis.advance(0.01);
  expect(axis.mode).toBe("off");
  expect(log()).toContain("off: control loop late");
});

test.each([...profiles])("losing the encoder in hold disarms after a jog, $name", (profile) => {
  const { axis, log } = armed({}, 8, profile);
  const before = axis.positionMm;
  axis.settings.encoderDead = true;
  axis.board.send("+");
  axis.advance(1);
  expect(axis.mode).toBe("off");
  expect(log()).toContain("off: no encoder movement");
  // Without feedback the field can pull it at most a quarter period.
  expect(Math.abs(axis.positionMm - before)).toBeLessThan(profile.dimensions.period / 4 + 1);
});

test("movement with the encoder unplugged is lost", () => {
  const axis = new AxisTwin(reference, {}, 0);
  axis.settings.encoderDead = true;
  axis.handMmPerS = 60;
  axis.advance(0.5);
  axis.handMmPerS = 0;
  axis.settings.encoderDead = false;
  axis.advance(0.5);
  expect(axis.positionMm).toBeGreaterThan(20);
  expect(Math.abs(axis.encoderCounts)).toBeLessThan(80);
});

test.each([-2, 2])("a jog keeps carrying a steady %p N load", (load) => {
  const { axis } = armed();
  for (let i = 1; i <= 100; i++) {
    axis.pushN = (load * i) / 100;
    axis.advance(0.02);
  }
  axis.advance(1);
  axis.board.send("+");
  let worst = 0;
  for (let i = 0; i < 200; i++) {
    axis.advance(0.005);
    const reported = axis.reported;
    if (reported) worst = Math.max(worst, Math.abs(reported.targetMm - reported.positionMm));
  }
  expect(worst).toBeLessThan(1.2);
  expect(Math.abs(axis.reported?.positionMm ?? 0)).toBeCloseTo(1, 0);
});

test("the coils warm up a little during alignment", () => {
  const { axis } = armed();
  expect(axis.copperC).toBeWithin(25.2, 26);
});

test.each([...profiles])("the alignment point is where the carriage settles, $name", (profile) => {
  const { axis } = armed({ frictionN: 0.05 }, 2, profile);
  const periods = (axis.positionMm - axis.force.alignmentMm) / profile.dimensions.period;
  expect(Math.abs(periods - Math.round(periods))).toBeLessThan(0.01);
});

test("the drive disarms at 15 seconds and after a stop request", () => {
  const timed = armed();
  timed.axis.advance(8.5);
  expect(timed.axis.mode).toBe("off");
  expect(timed.log()).toContain("off: 15 s limit");
  const stopped = armed();
  stopped.axis.board.send("!");
  stopped.axis.advance(0.01);
  expect(stopped.axis.mode).toBe("off");
  expect(stopped.axis.thrustN).toBe(0);
});

test("a hard push beyond 3 mm of error disarms", () => {
  const { axis, log } = armed();
  axis.pushN = 12;
  axis.advance(1);
  expect(axis.mode).toBe("off");
  expect(log()).toContain("off: carriage off target");
});

test("the unpowered encoder counts 600 per inch in both directions", () => {
  const axis = new AxisTwin(reference, { frictionN: 0 }, 0);
  axis.pushN = 1;
  axis.advance(0.2);
  const forward = axis.positionMm;
  expect(forward).toBeGreaterThan(10);
  expect(Math.abs(axis.encoderCounts - forward / (25.4 / 600))).toBeLessThanOrEqual(1);
  axis.pushN = -3;
  axis.advance(0.4);
  expect(axis.positionMm).toBeLessThan(forward);
  expect(Math.abs(axis.encoderCounts - axis.positionMm / (25.4 / 600))).toBeLessThanOrEqual(1);
});

test("a hand moves the free carriage at its own speed and yields to friction above 3 N", () => {
  const axis = new AxisTwin(reference, {}, 0);
  axis.handMmPerS = 60;
  axis.advance(1);
  expect(axis.positionMm).toBeCloseTo(59, -1);
  axis.handMmPerS = 0;
  axis.advance(1);
  expect(axis.velocity).toBe(0);
  const stiff = new AxisTwin(reference, { frictionN: 3.5 }, 0);
  stiff.handMmPerS = 60;
  stiff.advance(1);
  expect(stiff.positionMm).toBe(0);
});

test("friction holds a carriage pushed below its limit and stops catch it above", () => {
  const axis = new AxisTwin(reference, { frictionN: 0.5 }, 0);
  axis.pushN = 0.4;
  axis.advance(1);
  expect(axis.positionMm).toBe(0);
  axis.pushN = 3;
  axis.advance(3);
  expect(axis.positionMm).toBe(axis.travelLimitMm);
  expect(axis.travelLimitMm).toBeGreaterThan(reference.dimensions.travel_mm / 2);
});
