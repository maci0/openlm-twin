import { expect, test } from "bun:test";
import { AxisTwin } from "../src/sim/axis.ts";
import { type AxisStatus, LiveLink, parseStatus, type SerialPortLike } from "../src/web/live.ts";
import { reference } from "./helpers.ts";

/** A serial port wired to the simulated board. */
class FakePort implements SerialPortLike {
  readonly axis = new AxisTwin(reference, {}, 5);
  readonly writable: WritableStream<Uint8Array>;
  readonly readable: ReadableStream<Uint8Array>;
  closed = false;
  mute = false;
  /** Writes never finish, as when a board stops reading USB. */
  stuck = false;
  private out: ReadableStreamDefaultController<Uint8Array> | null = null;

  constructor() {
    this.readable = new ReadableStream({
      start: (controller) => {
        this.out = controller;
      },
    });
    this.writable = new WritableStream({
      write: (chunk) => {
        if (this.stuck) return new Promise(() => {});
        this.axis.board.send(new TextDecoder().decode(chunk));
        this.axis.advance(0.1);
        return undefined;
      },
    });
    this.axis.onText = (text) => {
      if (this.mute) return;
      // Split replies mid-line, as USB packets do.
      const bytes = new TextEncoder().encode(text);
      this.out?.enqueue(bytes.slice(0, 5));
      this.out?.enqueue(bytes.slice(5));
    };
  }

  unplug(): void {
    this.out?.close();
  }

  fail(): void {
    this.out?.error(new DOMException("Framing error", "FramingError"));
  }

  open(): Promise<void> {
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }
}

async function until(condition: () => boolean, ms = 4500): Promise<void> {
  const end = performance.now() + ms;
  while (!condition()) {
    if (performance.now() > end) throw new Error("Timed out");
    await Bun.sleep(10);
  }
}

test("parses the firmware's own status line", () => {
  const axis = new AxisTwin(reference, {}, 0);
  let line = "";
  axis.onText = (text) => {
    line = text.trim();
  };
  axis.board.send("?");
  axis.advance(0.001);
  expect(parseStatus(line)).toEqual({ mode: 0, counts: 0, targetMm: 0, positionMm: 0 });
  expect(parseStatus("mode=4 counts=-12 target_mm=-1.00 x_mm=-0.508")).toEqual({
    mode: 4,
    counts: -12,
    targetMm: -1,
    positionMm: -0.508,
  });
  expect(parseStatus("mode=4 counts=x")).toBeNull();
});

test("follows a board, passes commands and closes cleanly", async () => {
  const port = new FakePort();
  const seen: AxisStatus[] = [];
  const closed: (string | null)[] = [];
  let text = "";
  const link = await LiveLink.open(port, {
    onStatus: (status) => seen.push(status),
    onText: (line) => {
      text += line;
    },
    onClose: (reason) => closed.push(reason),
  });
  await until(() => seen.length > 2);
  link.send("!");
  await until(() => text.includes("off: requested"));
  link.send("a");
  await link.close();
  expect(port.axis.mode).toBe("off");
  expect(closed).toEqual([null]);
  expect(port.closed).toBe(true);
});

test("prints the reply to a status request but not to its own polling", async () => {
  const port = new FakePort();
  let text = "";
  let replies = 0;
  const link = await LiveLink.open(port, {
    onStatus: () => replies++,
    onText: (line) => {
      text += line;
    },
    onClose: () => {},
  });
  await until(() => replies > 2);
  expect(text).toBe("");
  link.send("?");
  await until(() => text !== "");
  expect(text).toStartWith("mode=0 ");
  await link.close();
});

test.each(["stuck", "fail"] as const)("releases the port and stops the motor after a %s stream", async (fault) => {
  const port = new FakePort();
  const reasons: (string | null)[] = [];
  let replies = 0;
  const link = await LiveLink.open(port, {
    onStatus: () => replies++,
    onText: () => {},
    onClose: (reason) => reasons.push(reason),
  });
  link.send("a");
  await until(() => replies > 0);
  expect(port.axis.mode).not.toBe("off");
  if (fault === "stuck") {
    port.stuck = true;
    await Bun.sleep(150);
    await link.close();
  } else {
    port.fail();
    await until(() => reasons.length > 0);
    expect(port.axis.mode).toBe("off");
  }
  expect(reasons).toHaveLength(1);
  expect(reasons[0]).toEndWith("Switch off the motor supply.");
  expect(port.closed).toBe(true);
  expect(port.readable.locked).toBe(false);
  expect(port.writable.locked).toBe(false);
});

test("reports an unplugged and a silent board once", async () => {
  const outcome = async (act: (port: FakePort) => void): Promise<string | null> => {
    const port = new FakePort();
    const reasons: (string | null)[] = [];
    await LiveLink.open(port, { onStatus: () => {}, onText: () => {}, onClose: (reason) => reasons.push(reason) });
    act(port);
    await until(() => reasons.length > 0);
    await Bun.sleep(150);
    expect(reasons).toHaveLength(1);
    return reasons[0] ?? null;
  };
  const [unplugged, silent] = await Promise.all([
    outcome((port) => port.unplug()),
    outcome((port) => {
      port.mute = true;
    }),
  ]);
  expect(unplugged).toBe("The board disconnected. Switch off the motor supply.");
  expect(silent).toMatch(/^No position reply .* Switch off the motor supply\.$/);
});
