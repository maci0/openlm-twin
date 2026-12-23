// Follows a real axis over Web Serial by polling the firmware's `?` reply.

export interface AxisStatus {
  mode: number;
  counts: number;
  targetMm: number;
  positionMm: number;
}

/** The parts of the Web Serial API used here. */
export interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
}

export interface SerialLike {
  requestPort(): Promise<SerialPortLike>;
}

export function browserSerial(): SerialLike | null {
  return "serial" in navigator ? (navigator.serial as SerialLike) : null;
}

const NUMBER = "(-?\\d+(?:\\.\\d+)?)";
const AXIS_LINE = new RegExp(`^mode=(\\d) counts=(-?\\d+) target_mm=${NUMBER} x_mm=${NUMBER}$`);
const WINDER_LINE = /^mode=\d index=\d stopOpen=\d pulses=\d+ target=\d+$/;
/** Both firmwares answer `!` with a line that says their motors are off. */
const STOPPED = /^off: | set start positions /;
const POLL_MS = 100;
/** Unanswered polls before giving up, 3 s at the normal rate. A count survives throttled timers. */
const SILENT_POLLS = 30;
const CLOSE_MS = 500;
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Wait for a port operation, but no longer than `ms`. False if it failed or is stuck. */
async function finishes(work: Promise<unknown>, ms = CLOSE_MS): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  const done = work.then(
    () => true,
    () => false,
  );
  const result = await Promise.race([done, late]);
  clearTimeout(timer);
  return result;
}

export function parseStatus(line: string): AxisStatus | null {
  const match = AXIS_LINE.exec(line);
  if (!match) return null;
  return {
    mode: Number(match[1]),
    counts: Number(match[2]),
    targetMm: Number(match[3]),
    positionMm: Number(match[4]),
  };
}

export interface LiveEvents {
  onStatus(status: AxisStatus): void;
  onText(text: string): void;
  /** Called once. `reason` is null after an ordinary disconnect with the motor confirmed off. */
  onClose(reason: string | null): void;
}

export class LiveLink {
  private readonly port: SerialPortLike;
  private readonly events: LiveEvents;
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly writer: WritableStreamDefaultWriter<Uint8Array>;
  private readonly timer: ReturnType<typeof setInterval>;
  private unanswered = 0;
  /** Status replies to show because someone asked for them. */
  private asked = 0;
  private closed = false;
  private rest = "";
  private onStopped: () => void = () => {};

  private constructor(port: SerialPortLike, events: LiveEvents) {
    if (!port.readable || !port.writable) throw new Error("The port did not open.");
    this.port = port;
    this.events = events;
    this.reader = port.readable.getReader();
    this.writer = port.writable.getWriter();
    this.timer = setInterval(() => this.poll(), POLL_MS);
    void this.read();
  }

  static async open(port: SerialPortLike, events: LiveEvents): Promise<LiveLink> {
    await port.open({ baudRate: 115200 });
    return new LiveLink(port, events);
  }

  send(text: string): void {
    if (this.closed) return;
    this.asked += text.split("?").length - 1;
    this.write(text);
  }

  private write(text: string): void {
    this.writer.write(encode(text)).catch(() => this.close("The board stopped accepting data."));
  }

  /** Switch the motor off, then release the port. Every step runs even if an earlier one fails. */
  async close(reason: string | null = null): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    const stopped = new Promise<void>((resolve) => {
      this.onStopped = resolve;
    });
    const sent = await finishes(this.writer.write(encode("!")));
    if (!sent) await finishes(this.writer.abort());
    const off = sent && (await finishes(stopped));
    this.writer.releaseLock();
    await finishes(this.reader.cancel());
    this.reader.releaseLock();
    await finishes(this.port.close());
    this.events.onClose(off ? reason : `${reason ?? "The board did not confirm the stop."} Switch off the motor supply.`);
  }

  private poll(): void {
    if (this.unanswered >= SILENT_POLLS) {
      void this.close("No position reply from the board. Check that it runs the current axis firmware.");
      return;
    }
    this.unanswered++;
    this.write("?");
  }

  private async read(): Promise<void> {
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        this.rest += decoder.decode(value, { stream: true });
        const lines = this.rest.split("\n");
        this.rest = (lines.pop() ?? "").slice(-256);
        for (const line of lines) this.take(line.trim());
      }
      await this.close("The board disconnected.");
    } catch {
      await this.close("The board disconnected.");
    }
  }

  private take(line: string): void {
    if (STOPPED.test(line)) this.onStopped();
    const status = parseStatus(line);
    if (status) {
      this.unanswered = 0;
      this.events.onStatus(status);
      if (this.asked > 0) {
        this.asked--;
        this.events.onText(`${line}\n`);
      }
    } else if (WINDER_LINE.test(line)) {
      void this.close("This board runs the winder firmware. Flash the axis firmware to follow it here.");
    } else if (line !== "") {
      this.events.onText(`${line}\n`);
    }
  }
}
