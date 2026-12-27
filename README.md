# Wirebench

Visual programming for Arduino-style boards. Wire nodes together, try the program in the browser with simulated parts, then upload the generated sketch with Arduino IDE 2.

Open `dist/wirebench.html` in a browser. It needs no server or account, and works offline (without a connection it falls back to system fonts).

## How it works

- **A program is a graph.** Each pass of `loop()` runs every node once, in wiring order. Wires carry numbers, on/off, pulses (on for one pass) or text.
- **Every node is written twice**, in `src/core/nodes.js`: `step()` for the simulator and `cpp()` for the board.
- **Feedback loops** are allowed when a node with memory is part of them. The others then see its previous value.
- **Custom nodes** are opened up before running or generating code. Pins used inside become settings on each copy.
- Nothing in the generated sketch blocks, apart from sensor reads (an HC-SR04 with no echo takes up to 25 ms).

## The circuit sheet

The **Circuit** view shows how the real parts are connected. `src/core/parts.js` holds the parts, `src/core/circuit.js` works out what is connected, checks it and links it to the program, and `src/core/route.js` draws the wires. It is stored in the same project file, under `circuit`.

- Ground, 3.3 V and 5 V symbols are joined by name, and so are name tags.
- `LINKS` says which part stands for which program node. `recipe()` holds the standard wiring drawn for each.
- The checks look for well-known mistakes (shorts, 5 V on a 3.3 V pin, an LED without a resistor). They don't simulate voltages or currents.

| Path | What's there |
|---|---|
| `src/core/` | Node library, boards, type rules, formula parser, code generator, simulator. No browser code. |
| `src/ui/` | The editor |
| `tests/` | See below |

## Working on it

    npm install
    npm run build        # writes dist/wirebench.html
    npm test             # needs g++ and Chrome (set CHROME to its path)

- `tests/host.test.js` compiles random projects with a fake clock and compares every output with the simulator, each millisecond. Set `RANDOM_PROJECTS` for more.
- `tests/compile-cores.mjs <board> [count]` compiles sketches against the real Arduino cores and libraries.
- `tests/avr-emulator.mjs` runs a real Uno build on an emulated chip.

The last two need toolchains, given as JSON in `CORES`: `avr` (Arduino AVR core), `libs` (folder of library checkouts), `esp32core`, `sdk` (`esp32s3`, `esp32c3`, `esp32` library folders), `xtensa` and `riscv` (compilers).

To add a node, add an entry to `NODES`. The random tests pick it up by themselves.
