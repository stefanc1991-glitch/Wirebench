# Wirebench

**[Download de app voor Windows 10/11](https://github.com/stefanc1991-glitch/Wirebench/raw/download/Wirebench-windows.zip)**. Pak de hele zip uit en start `Wirebench.exe`. Installeren is niet nodig. (De groene knop “Code” geeft de broncode, niet de app.)

Visual programming for Arduino-style boards. Wire nodes together, try the program in the browser with simulated parts, then upload the generated sketch with Arduino IDE 2.

There are two ways to use it:

- **Windows app.** Download [`Wirebench-windows.zip`](https://github.com/stefanc1991-glitch/Wirebench/raw/download/Wirebench-windows.zip), extract it and start `Wirebench.exe`. It needs no installation, and projects are saved in the same folder. `LEES MIJ.txt` in the zip has the details, in Dutch.
- **In a browser.** Open `dist/wirebench.html`. It needs no server or account, and works offline (without a connection it falls back to system fonts).

## How it works

- **A program is a graph.** Each pass of `loop()` runs every node once, in wiring order. Wires carry numbers, on/off, pulses (on for one pass) or text.
- **Every node is written twice**, in `src/core/nodes.js`: `step()` for the simulator and `cpp()` for the board.
- **Feedback loops** are allowed when a node with memory is part of them. The others then see its previous value.
- **Custom nodes** are opened up before running or generating code. Pins used inside become settings on each copy.
- Nothing in the generated sketch blocks, apart from sensor reads (an HC-SR04 with no echo takes up to 25 ms).

## The circuit sheet

The **Circuit** view shows how the real parts are connected. `src/core/parts.js` holds the parts, `src/core/circuit.js` works out what is connected, checks it and links it to the program, and `src/core/route.js` draws the wires. It is stored in the same project file, under `circuit`.

- Ground, 3.3 V, 5 V and VCC symbols are joined by name, and so are labels. The first three also reach the board's own pins; VCC is a supply of your own.
- Boards are modules like any other. One of them at most runs the program (type `board`); others are type `mcu`. `linkProgram()` swaps them, and the program's board setting goes along.
- `src/core/blocks.js` holds circuit blocks: a part of type `block` with `w`, `h` and `pins`. A part knows its block by `in`, which `settleBlocks()` keeps equal to what lies in the box. A pin has an outer end (`p1`) and an inner end (`p1i`) that `nets()` joins, so the checks look straight through a block.
- The MCU pin node (`mcuPin`) reads or writes one pin, digital or analog. Any number of them may read a pin that another node uses; `check()` returns who uses which pin in `pins`.
- `LINKS` says which part stands for which program node. `recipe()` holds the standard wiring drawn for each.
- Designators (IC1, R1) get the lowest free number from `freeRef()`; `setRef()` changes one and refuses doubles. Chips and boards use IC. Projects from before keep the U they were saved with.
- `src/ui/tools.js` is the floating toolbox: select, wire, eraser, block, rotate, mirror, ground, supplies and labels (input or output). A corner in a wire is a junction with two wires, drawn without a dot.
- The checks look for well-known mistakes (shorts, 5 V on a 3.3 V pin, an LED without a resistor). They don't simulate voltages or currents.

## The Windows app

`Wirebench.exe` (`desktop/launcher.c`) starts the Python in `app/python` with `desktop/wirebench.py`. That runs a small web server, reachable from the same computer only, and opens the editor in a Microsoft Edge window without tabs. Besides Python's standard library it uses pySerial, for the board.

- It starts with an empty project. “Save project” gives it a file in `projects/`, with the program and the circuit in it. From then on `src/ui/disk.js` saves shortly after each change. The browser version doesn't use it.
- Work that has no file yet is copied to `projects/unsaved/`, and offered under Projects after a crash.
- A file that was changed elsewhere is never overwritten: your version gets a new name. Deleted projects move to `projects/deleted/`.
- The app stops a few seconds after its last window closes. If something cuts it off earlier, such as a virus scanner, `Wirebench.exe` starts it again at the same address and the open window goes on. `app/log.txt` says what happened.
- To update, replace `app` and `Wirebench.exe`. Projects stay where they are.

## The board on USB

The app lists the COM ports, and one click connects to a board, like the Serial Monitor of Arduino IDE. From then on every value on screen comes from the program on the board instead of the simulation: in the nodes, on the Bench and beside the board's pins in the circuit. On the Bench you can set an output by hand.

- This needs the **live link**, a piece of code that “Put on board” adds to the sketch (a switch there leaves it out). `src/core/live.js` has that code, what the two sides say to each other, and `LiveView`, which looks like a simulation to the editor but gets its values from the board.
- The board is silent until Wirebench asks, and never waits for it. Without word from Wirebench for 3 seconds it takes its outputs back.
- On an S3 or C3 the link listens on both the serial port and the chip's own USB socket, whatever “USB CDC On Boot” says.
- `desktop/board.py` opens the port. Only one program at a time can do that, so it lets go as soon as it sees the tools that Arduino IDE uses to finish a build and upload, and comes back 6 seconds after the last of them.
- The sketch carries a number made from its code, so Wirebench can tell that the board runs an older program.

| Path | What's there |
|---|---|
| `src/core/` | Node library, boards, type rules, formula parser, code generator, simulator. No browser code. |
| `src/ui/` | The editor |
| `desktop/` | The Windows app and the script that builds its zip |
| `tests/` | See below |

## Working on it

    npm install
    npm run build        # writes dist/wirebench.html
    npm run desktop      # writes dist/Wirebench-windows.zip; needs Python 3 and MinGW-w64
    npm test             # needs the two builds above, g++ and Chrome (set CHROME to its path)

- `tests/host.test.js` compiles random projects with a fake clock and compares every output with the simulator, each millisecond. Set `RANDOM_PROJECTS` for more.
- `tests/compile-cores.mjs <board> [count]` compiles sketches against the real Arduino cores and libraries. `CDC=0` turns “USB CDC On Boot” off.
- `tests/avr-emulator.mjs` runs a real Uno build on an emulated chip, with and without the live link.
- `tests/desktop.test.js` runs the app's Python with a temporary folder and drives its window in Chrome. Its board on USB is a sketch compiled for this PC behind a pseudo terminal (`tests/mock/plug.py`).

The core and emulator tests need toolchains, given as JSON in `CORES`: `avr` (Arduino AVR core), `libs` (folder of library checkouts), `esp32core`, `sdk` (`esp32s3`, `esp32c3`, `esp32` library folders), `xtensa` and `riscv` (compilers).

The finished zip is on the `download` branch, so that the source stays small. After a new build, commit `dist/Wirebench-windows.zip` there.

To add a node, add an entry to `NODES`. The random tests pick it up by themselves.
