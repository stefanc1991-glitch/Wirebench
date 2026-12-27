// Compiles generated sketches against the real board cores and libraries. Needs the toolchains, so it isn't part of "npm test".
//   node tests/compile-cores.mjs <board> [count]     paths come from the CORES environment variable, see README
import { mkdtempSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir, availableParallelism } from 'node:os';
import { join } from 'node:path';
import { generate } from '../src/core/codegen.js';
import { refitPins, check } from '../src/core/graph.js';
import { EXAMPLES } from '../src/core/examples.js';
import { randomProject } from './random-project.js';

const [board = 'esp32s3', count = '12'] = process.argv.slice(2);
const C = JSON.parse(process.env.CORES), L = C.libs;
const esp = C.esp32core, chip = board, sdk = C.sdk?.[chip];
const riscv = chip === 'esp32c3';
const cdc = process.env.CDC ?? '1'; // “USB CDC On Boot” in Arduino IDE
const args = {
  avr: () => { const mega = board === 'mega', a = C.avr; return ['avr-g++', ['-w', '-Os', '-std=gnu++11', '-fpermissive', '-fno-exceptions', `-mmcu=${mega ? 'atmega2560' : 'atmega328p'}`, '-DF_CPU=16000000L', '-DARDUINO=10819', '-DARDUINO_ARCH_AVR', ...[`${a}/cores/arduino`, `${a}/variants/${mega ? 'mega' : 'standard'}`, `${a}/libraries/Wire/src`, `${L}/Servo/src`].flatMap((x) => ['-I', x])]]; },
  esp: () => [riscv ? `${C.riscv}/bin/riscv32-esp-elf-g++` : `${C.xtensa}/bin/xtensa-${chip}-elf-g++`, [`@${sdk}/flags/cpp_flags`, '-w', '-Os', '-DF_CPU=160000000L', '-DARDUINO=10607', '-DARDUINO_ARCH_ESP32', `-DARDUINO_${chip.toUpperCase()}_DEV`, `-DARDUINO_BOARD="${chip}"`, `-DARDUINO_VARIANT="${chip}"`, ...(chip === 'esp32' ? [] : ['-DARDUINO_USB_MODE=1', `-DARDUINO_USB_CDC_ON_BOOT=${cdc}`]), `@${sdk}/flags/defines`, '-iprefix', `${sdk}/include/`, `@${sdk}/flags/includes`, `-I${sdk}/qio_qspi/include`, '-I', `${esp}/cores/esp32`, '-I', `${esp}/variants/${chip}`, '-I', `${esp}/libraries/Wire/src`, '-I', `${L}/ESP32Servo/src`]],
};
const [cc, flags] = args[board.startsWith('esp') ? 'esp' : 'avr']();
flags.push(...['LiquidCrystal_I2C', 'DHT-sensor-library', 'Adafruit_Sensor', 'Adafruit_NeoPixel'].flatMap((x) => ['-I', `${L}/${x}`]));

const jobs = EXAMPLES.map((e) => { const p = structuredClone(e.project); p.board = board; refitPins(p); return p; });
for (let s = 1; s <= Number(count); s++) { const p = randomProject(1000 + s, board === 'uno' ? 10 : 24, board); if (check(p).ok) jobs.push(p); }
const types = new Set();
let bad = 0, done = 0;
await Promise.all(Array.from({ length: availableParallelism() }, async () => {
  while (jobs.length) {
    const p = jobs.pop(), g = generate(p, { live: jobs.length % 2 === 0 });
    if (!g.ok) { bad++; console.log('NOT GENERATED', p.name, g.problems.filter((x) => x.level === 'error')); continue; }
    Object.values(p.patches).forEach((x) => x.nodes.forEach((n) => types.add(n.type)));
    const dir = mkdtempSync(join(tmpdir(), 'wbc-')), f = join(dir, 'sketch.cpp');
    writeFileSync(f, '#include <Arduino.h>\n' + g.code);
    try { await promisify(execFile)(cc, [...flags, '-c', f, '-o', f + '.o']); done++; } catch (e) { bad++; console.log('FAILED', p.name, e.stderr.split('\n').filter((l) => /error/.test(l)).slice(0, 4).join('\n')); }
  }
}));
console.log(`${board}: ${done} compiled, ${bad} failed, ${types.size} node types covered`);
process.exit(bad ? 1 : 0);
