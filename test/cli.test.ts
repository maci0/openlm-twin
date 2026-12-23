import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

async function run(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const child = Bun.spawn([process.execPath, "src/cli/main.ts", ...args], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30_000,
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, out, err };
}

test.concurrent.each([
  [["wind", "--friction", "1"], "--friction does not apply to wind"],
  [["align", "--fault", "guide"], "--fault does not apply to align"],
  [["align", "--profile", "huge"], "--profile must be reference or compact"],
  [["align", "--friction", "banana"], "--friction must be a number"],
  [["align", "--jogs=++++++"], "--jogs takes up to five"],
  [["serve", "--port", "4173.5"], "--port must be a whole number"],
  [["launch"], "Unknown command: launch"],
  [["align", "now"], "Unexpected argument: now"],
  [["--loud"], "loud"],
])("%p exits 2", async (args, message) => {
  const { code, out, err } = await run(...args);
  expect(err).toContain(message);
  expect(code).toBe(2);
  expect(out).toBe("");
});

test.concurrent("exit codes separate passing and failing runs", async () => {
  const [good, bad, coil, fault, help] = await Promise.all([
    run("align", "--jogs=-+", "--json"),
    run("align", "--friction", "2.5"),
    run("wind", "--json"),
    run("wind", "--fault", "switch"),
    run("help"),
  ]);
  expect(good.code).toBe(0);
  expect(JSON.parse(good.out)).toMatchObject({ profile: "reference", passed: 16 });
  expect(bad.code).toBe(1);
  expect(bad.out).toContain("0 of 16 starts hold");
  expect(coil.code).toBe(0);
  expect(JSON.parse(coil.out)).toMatchObject({ turns: 249, fitsCradle: true });
  expect(fault.code).toBe(1);
  expect(fault.out).toContain("Stopped: Index count mismatch");
  expect(help.code).toBe(0);
});
