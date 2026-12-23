# OpenLM digital twin

**[Open the twin](https://maci0.github.io/openlm-twin/)**

![The motor axis holding position, with the magnet field, phase currents and serial monitor](docs/axis.webp)

[OpenLM](https://github.com/maci0/openlm) is a linear motor you can build at home, with a printed machine that winds its coils. This page runs both machines in the browser. The controllers are the project's own C++ firmware compiled to WebAssembly, so a command behaves here as it does on the board, including the refusals.

Use it to learn the commands before wiring anything, to see what a fault looks like, and to test a firmware change against friction, mass and wiring mistakes.

Drag the model to turn it, and hold Ctrl and scroll to zoom. With the keyboard, use the arrow keys, + and −.

| Machine | What you can try |
|---|---|
| Motor axis | Align, hold and jog. Push the carriage by hand. Raise the rail friction, swap two motor wires or unplug the encoder, before arming or while it holds. |
| Coil winder | Wind a full coil at up to 240 times real speed. Open the stop switch, block the wire guide or let the spindle slip. |

## What is simulated

| Part | Source |
|---|---|
| Firmware | Unmodified `main.cpp` and `powered_winder.cpp`. `shim/Arduino.h` supplies pins, clock, interrupts, PWM and serial. |
| Force | Analytic field of ideal N42 cylinders, integrated over the winding. Within 0.2% of the project's Magpylib table over the design travel, checked by a test. |
| Currents | Three half bridges into a floating star, with resistance, inductance and back EMF, every 50 µs. |
| Winder | Every step pulse, the cam switch, and where each turn lands in the cassette. |
| Shapes | The printed STL files. Rail, motors, reader and fasteners are simplified. |
| Assumed | Rail friction, moving mass, inductance, drag and heat path. No physical axis has been measured yet. |

Not modelled: PWM ripple, driver dead time, current limits, magnetic saturation, cogging against steel parts, vibration, wire tension and encoder noise.

## Follow a real board

In Chrome or Edge on a computer, **Connect board** opens a USB serial port to a XIAO running the current axis firmware. The model then follows the encoder and the command buttons go to the board. The page hides what the board does not report: supply, currents and force. Disconnecting, opening the winder tab or closing the page sends `!`, which switches the motor off. If the board does not confirm that, the page tells you to switch off the motor supply. This path has only been tested against a simulated port. Keep the motor supply off for the first connection.

## Run it offline

You need [Bun](https://bun.com) 1.5 and Clang with `wasm-ld`.

```sh
bun install
bun run firmware   # compile the firmware to WebAssembly
bun run dev        # http://127.0.0.1:4173 with live reload
bun run build      # static site in dist/
bun run compile    # one executable in build/, compiled ahead of time
```

The executable serves the same page without internet access. It also runs the firmware without a screen, and exits with 1 if a run fails:

```sh
./build/openlm-twin serve
./build/openlm-twin align --profile compact --friction 0.8
./build/openlm-twin wind --fault guide --json
```

## Change the design or firmware

`firmware/` and `design/` are copies from [the OpenLM project](https://github.com/maci0/openlm). Refresh them with a generated compact build at hand:

```sh
bun run sync ../openlm ../openlm/builds/compact
bun run firmware && bun test
```

`bun run sync --check` with the same paths reports stale copies and changes nothing. Checks: `bun run lint`, `bun run check`, `bun test`, `bun test --aot`.

## License and credits

[CC BY-NC 4.0](LICENSE). You may use, share and change the twin for non-commercial purposes if you credit OpenLM, link to this repository and say what you changed.

Winding dimensions and phase order follow [cmore839's DIY Linear Motor](https://github.com/cmore839/DIY-Linear-Motor) (also CC BY-NC 4.0). The page uses [three.js](https://threejs.org) (MIT) and the [Archivo](https://github.com/Omnibus-Type/Archivo) typeface (OFL), which keep their own licenses. Full notices are in [THIRD_PARTY.txt](THIRD_PARTY.txt), and design decisions are in [docs/provenance.md](docs/provenance.md).
