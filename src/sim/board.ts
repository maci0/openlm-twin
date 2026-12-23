// Runs one OpenLM firmware image and answers its Arduino calls (shim/Arduino.h).

/** GPIO numbers of the Seeed XIAO ESP32S3 pads. */
export const PIN = { D0: 1, D1: 2, D3: 4, D4: 5, D5: 6, D8: 7, D10: 9 } as const;

const PIN_COUNT = 49;
const OUTPUT = 3;
const INPUT_PULLUP = 5;

export class Board {
  /** Microseconds since reset. */
  timeUs = 0;
  readonly duty = new Float64Array(PIN_COUNT);
  readonly external = new Uint8Array(PIN_COUNT);
  /** An output pin changed level, or a pin became an output at this level. */
  onOutput: (pin: number, high: boolean) => void = () => {};
  onText: (text: string) => void = () => {};

  private readonly rx: number[] = [];
  private readonly isr = new Int32Array(PIN_COUNT).fill(-1);
  private readonly view: DataView;
  private readonly exports: WebAssembly.Exports;
  private readonly table: WebAssembly.Table;
  private readonly setupFn: () => void;
  private readonly loopFn: () => void;
  private readonly wired = new Uint8Array(PIN_COUNT);
  private readonly latch = new Uint8Array(PIN_COUNT);
  private readonly output = new Uint8Array(PIN_COUNT);
  private started = false;

  constructor(module: WebAssembly.Module) {
    // The module calls back only after this instance exists.
    const host = {
      millis: () => Math.floor(this.timeUs / 1000),
      micros: () => Math.floor(this.timeUs),
      delay: (ms: number) => {
        this.timeUs += (ms >>> 0) * 1000;
        // Firmware spins on delay() after a fatal setup error.
        if (this.timeUs > 60_000_000 && !this.started) throw new Error("Firmware halted in setup()");
      },
      delayMicroseconds: (us: number) => {
        this.timeUs += us >>> 0;
      },
      pinMode: (pin: number, mode: number) => {
        if (mode === INPUT_PULLUP && !this.wired[pin]) this.external[pin] = 1;
        const output = mode === OUTPUT ? 1 : 0;
        if (this.output[pin] === output) return;
        this.output[pin] = output;
        if (output) this.onOutput(pin, this.latch[pin] === 1);
      },
      digitalRead: (pin: number) => this.external[pin] ?? 0,
      digitalWrite: (pin: number, level: number) => {
        const next = level === 0 ? 0 : 1;
        if (this.latch[pin] === next) return;
        this.latch[pin] = next;
        if (this.output[pin]) this.onOutput(pin, next === 1);
      },
      ledcAttach: () => 1,
      ledcWrite: (pin: number, duty: number) => {
        this.duty[pin] = duty >>> 0;
      },
      attachInterrupt: (pin: number, fn: number) => {
        this.isr[pin] = fn;
      },
      serialAvailable: () => this.rx.length,
      serialRead: () => this.rx.shift() ?? -1,
      serialPrintf: (format: number, args: number) => {
        this.onText(formatPrintf(this.view, format, args));
      },
      cosf: (x: number) => Math.cos(x),
      sinf: (x: number) => Math.sin(x),
    };
    const { exports } = new WebAssembly.Instance(module, { host });
    this.view = new DataView((exports.memory as WebAssembly.Memory).buffer);
    this.table = exports.__indirect_function_table as WebAssembly.Table;
    this.loopFn = exports.loop as () => void;
    this.setupFn = exports.setup as () => void;
    this.exports = exports;
  }

  /** Voltage on a pad: what the firmware drives, or else what the circuit applies. */
  high(pin: number): boolean {
    return (this.output[pin] ? this.latch[pin] : this.external[pin]) === 1;
  }

  /** Set an input level from outside the board. Fires no interrupt. */
  wire(pin: number, level: boolean): void {
    this.wired[pin] = 1;
    this.external[pin] = level ? 1 : 0;
  }

  /** Change an input level and run its CHANGE interrupt. */
  edge(pin: number, level: boolean): void {
    if (this.external[pin] === (level ? 1 : 0)) return;
    this.wire(pin, level);
    const index = this.isr[pin] ?? -1;
    if (index >= 0) (this.table.get(index) as () => void)();
  }

  start(): void {
    this.setupFn();
    this.started = true;
  }

  loop(): void {
    this.loopFn();
  }

  send(text: string): void {
    for (const char of text) this.rx.push(char.charCodeAt(0));
  }

  /** Read a firmware global. The build exports the names listed in build-firmware.ts. */
  int(name: string): number {
    return this.view.getInt32(this.address(name), true);
  }

  float(name: string): number {
    return this.view.getFloat32(this.address(name), true);
  }

  private address(name: string): number {
    const symbol = this.exports[name];
    if (!(symbol instanceof WebAssembly.Global)) throw new Error(`Firmware does not export ${name}`);
    return Number(symbol.value);
  }
}

function readString(view: DataView, address: number): string {
  let text = "";
  for (let i = address; ; i++) {
    const byte = view.getUint8(i);
    if (byte === 0) return text;
    text += String.fromCharCode(byte);
  }
}

/** Format a wasm32 variadic call. Supports the conversions used by the firmware. */
function formatPrintf(view: DataView, format: number, args: number): string {
  let at = args;
  return readString(view, format).replace(
    /%(?:\.(\d+))?l?([dusf%])/g,
    (_match: string, precision: string | undefined, kind: string) => {
      if (kind === "%") return "%";
      if (kind === "f") {
        at = (at + 7) & ~7;
        const value = view.getFloat64(at, true);
        at += 8;
        return value.toFixed(precision === undefined ? 6 : Number(precision));
      }
      const address = at;
      at += 4;
      if (kind === "s") return readString(view, view.getUint32(address, true));
      return String(kind === "u" ? view.getUint32(address, true) : view.getInt32(address, true));
    },
  );
}
