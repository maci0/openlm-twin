// openlm-twin: the web twin served offline, plus the same firmware without a screen.
import { parseArgs } from "node:util";
import type { Profile, ProfileName } from "../sim/design.ts";
import { loadProfile } from "../sim/profiles.ts";
import { runAlign, runWind } from "../sim/runs.ts";
import index from "../web/index.html";

const USAGE = `OpenLM digital twin

  openlm-twin serve [--port 4173]
      Open the interactive twin at http://127.0.0.1:4173 without internet access.

  openlm-twin align [--profile reference|compact] [--friction N] [--mass kg] [--jogs=++-]
      Run the axis firmware from 16 starting positions. Fails if any start is rejected.

  openlm-twin wind [--profile reference|compact] [--fault guide|switch|slip]
      Wind one coil with the winder firmware and check it against the cradle.

  Add --json to align or wind for machine-readable output.
`;

class UsageError extends Error {}

/** Options each command accepts, besides --help. */
const OPTIONS: Record<string, readonly string[]> = {
  serve: ["port"],
  align: ["profile", "friction", "mass", "jogs", "json"],
  wind: ["profile", "fault", "json"],
};

function number(text: string, name: string, min: number, max: number): number {
  const value = Number(text);
  if (text.trim() === "" || !Number.isFinite(value) || value < min || value > max) {
    throw new UsageError(`--${name} must be a number from ${min} to ${max}`);
  }
  return value;
}

function open(name: string): Promise<Profile> {
  if (name !== "reference" && name !== "compact") throw new UsageError("--profile must be reference or compact");
  return loadProfile(name satisfies ProfileName, (path) => Bun.file(path).arrayBuffer());
}

function serve(port: number): void {
  if (!Number.isInteger(port)) throw new UsageError("--port must be a whole number");
  const server = Bun.serve({ hostname: "127.0.0.1", port, routes: { "/": index } });
  console.log(`OpenLM digital twin: http://127.0.0.1:${server.port}\nPress Ctrl+C to stop.`);
}

async function align(name: string, friction: string, mass: string, jogs: string, json: boolean): Promise<number> {
  const settings = { frictionN: number(friction, "friction", 0, 20), movingKg: number(mass, "mass", 0.05, 5) };
  if (!/^[+-]{0,5}$/.test(jogs)) throw new UsageError("--jogs takes up to five + or - signs");
  const profile = await open(name);
  const period = profile.dimensions.period;
  const runs = Array.from({ length: 16 }, (_, i) => {
    const startMm = ((i + 0.5) / 16 - 0.5) * period;
    return { startMm, ...runAlign(profile, settings, startMm, jogs) };
  });
  const passed = runs.filter((run) => run.passed).length;
  if (json) {
    console.log(JSON.stringify({ profile: name, ...settings, passed, runs }, null, 2));
  } else {
    console.log(`${name}, ${settings.frictionN} N rail friction, ${settings.movingKg} kg\n`);
    console.log("start mm   result   swing mm   jog error mm");
    for (const run of runs) {
      const result = run.passed ? "holds" : "stops";
      const error = run.jogErrorMm === null ? run.reason : run.jogErrorMm.toFixed(3);
      console.log(
        `${run.startMm.toFixed(2).padStart(8)}   ${result.padEnd(6)}   ${run.excursionMm.toFixed(1).padStart(8)}   ${error}`,
      );
    }
    const supply = runs.reduce((peak, run) => Math.max(peak, run.peakSupplyA), 0);
    console.log(`\n${passed} of ${runs.length} starts hold. Peak supply current ${supply.toFixed(2)} A.`);
  }
  return passed === runs.length ? 0 : 1;
}

async function wind(name: string, fault: string | undefined, json: boolean): Promise<number> {
  if (fault !== undefined && !["guide", "switch", "slip"].includes(fault)) {
    throw new UsageError("--fault must be guide, switch or slip");
  }
  const profile = await open(name);
  const result = runWind(
    profile,
    { guideStuck: fault === "guide", switchDead: fault === "switch", spindleSlips: fault === "slip" },
    (text) => {
      if (!json) process.stdout.write(text);
    },
  );
  const good = result.finished && result.fitsCradle;
  if (json) {
    console.log(JSON.stringify({ profile: name, fault: fault ?? null, ...result }, null, 2));
  } else {
    console.log(
      `\n${result.turns} turns, ${result.outsideDiameterMm.toFixed(2)} mm outside, ${result.wireM.toFixed(2)} m of wire, ` +
        `${result.coilOhm.toFixed(2)} ohm, ${result.minutes.toFixed(1)} min\n` +
        (good
          ? "The coil fits the cradle."
          : result.finished
            ? "The coil does not fit the cradle."
            : `Stopped: ${result.reason}`),
    );
  }
  return good ? 0 : 1;
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      port: { type: "string" },
      profile: { type: "string" },
      friction: { type: "string" },
      mass: { type: "string" },
      jogs: { type: "string" },
      fault: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [name = "help", ...extra] = positionals;
  if (extra.length > 0) throw new UsageError(`Unexpected argument: ${extra[0]}`);
  if (values.help || name === "help") {
    console.log(USAGE);
    return 0;
  }
  const allowed = OPTIONS[name];
  if (!allowed) throw new UsageError(`Unknown command: ${name}`);
  for (const option of Object.keys(values)) {
    if (!allowed.includes(option)) throw new UsageError(`--${option} does not apply to ${name}`);
  }
  const { port = "4173", profile = "reference", friction = "0.3", mass = "0.3", jogs = "++", fault, json = false } = values;
  if (name === "align") return align(profile, friction, mass, jogs, json);
  if (name === "wind") return wind(profile, fault, json);
  serve(number(port, "port", 0, 65535));
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  const usage = error instanceof UsageError || (error instanceof TypeError && "code" in error);
  console.error(error instanceof Error ? error.message : String(error));
  if (usage) console.error("Run openlm-twin help for the options.");
  process.exitCode = usage ? 2 : 1;
}
