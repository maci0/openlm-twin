import { describe, expect, test } from "bun:test";
import { Board, PIN } from "../src/sim/board.ts";
import { runWind } from "../src/sim/runs.ts";
import { WinderTwin } from "../src/sim/winder.ts";
import { profiles, reference } from "./helpers.ts";

describe.each(profiles)("$name coil", (profile) => {
  const d = profile.dimensions;
  test("reaches its turn count, diameter and resistance", () => {
    const run = runWind(profile, {});
    expect(run).toMatchObject({ finished: true, turns: d.turns, fitsCradle: true });
    expect(run.outsideDiameterMm).toBeCloseTo(d.bore_mm + 2 * d.radial, 6);
    expect(run.coilOhm / d.coil_r).toBeCloseTo(1, 1);
  });

  test("a stuck guide finishes the count but not the coil", () => {
    expect(runWind(profile, { guideStuck: true })).toMatchObject({ finished: true, turns: d.turns, fitsCradle: false });
  });

  test.each([{ switchDead: true }, { spindleSlips: true }])("%p stops on the index check", (fault) => {
    const run = runWind(profile, fault);
    expect(run).toMatchObject({ finished: false, reason: "Index count mismatch" });
    expect(run.turns).toBeLessThan(16);
  });
});

test("the guide lays sixteen turns across 5.625 mm and returns", () => {
  const winder = new WinderTwin(reference);
  winder.advance(0.1);
  const start = winder.guideMm;
  winder.board.send("t");
  winder.advance(81);
  expect(winder.mode).toBe("layer pause");
  expect(winder.guideMm - start).toBeCloseTo(5.625, 2);
  winder.board.send("n");
  winder.advance(81);
  expect(winder.mode).toBe("finished");
  expect(winder.guideMm).toBeCloseTo(start, 6);
  expect(new Set(winder.turns.map((turn) => turn.axialMm.toFixed(1))).size).toBe(16);
});

test("opening the stop loop ends the run and needs a new command", () => {
  const winder = new WinderTwin(reference);
  winder.advance(0.1);
  winder.board.send("g");
  winder.advance(20);
  winder.stopOpen = true;
  winder.advance(0.1);
  const steps = winder.spindleSteps;
  winder.stopOpen = false;
  winder.advance(5);
  expect(winder.mode).toBe("idle");
  expect(winder.spindleSteps).toBe(steps);
});

test("the driver enable never dips low during reset", () => {
  const board = new Board(reference.winderFirmware);
  const levels: boolean[] = [];
  board.onOutput = (pin, high) => {
    if (pin === PIN.D8) levels.push(high);
  };
  board.start();
  expect(levels).toEqual([true]);
  for (let i = 0; i < 100; i++) {
    board.timeUs += 1000;
    board.loop();
  }
  expect(levels).toEqual([true]);
});

test("a run needs the cam at its start mark", () => {
  const winder = new WinderTwin(reference);
  let text = "";
  winder.onText = (line) => {
    text += line;
  };
  winder.spindleSteps = 100;
  winder.advance(0.1);
  expect(winder.readyToWind).toBe(false);
  winder.board.send("g");
  winder.advance(1);
  expect(text).toContain("Set index open at start mark");
  expect(winder.mode).toBe("idle");
  winder.clearCassette();
  expect(winder.readyToWind).toBe(true);
});

test("turning the spindle by hand at a layer pause ends the run", () => {
  const winder = new WinderTwin(reference);
  let text = "";
  winder.onText = (line) => {
    text += line;
  };
  winder.advance(0.1);
  winder.board.send("g");
  winder.advance(81);
  expect(winder.mode).toBe("layer pause");
  winder.spindleSteps += 100;
  winder.advance(0.1);
  expect(winder.mode).toBe("idle");
  expect(text).toContain("Spindle moved while paused");
});
