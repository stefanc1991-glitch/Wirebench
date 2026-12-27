// End to end: builds a real Arduino Uno program from a project and runs it on an emulated chip.
// Needs avr-g++ and the Arduino AVR core (CORES, see README).
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import avr from 'avr8js';
import { generate } from '../src/core/codegen.js';
import { emptyProject } from '../src/core/graph.js';

const core = JSON.parse(process.env.CORES).avr;
const p = emptyProject('Emulated'); p.board = 'uno';
p.patches.main.nodes = [
  { id: 'b', type: 'button', x: 0, y: 0, props: { pin: '2' }, values: {} },
  { id: 'c', type: 'counter', x: 0, y: 0, props: { wrap: 0 }, values: {} },
  { id: 't', type: 'toggle', x: 0, y: 0, props: {}, values: {} },
  { id: 'l', type: 'led', x: 0, y: 0, props: { pin: '13', active: 'high' }, values: {} },
  { id: 'f', type: 'formula', x: 0, y: 0, props: { expr: 'n * 1.25' }, values: {} },
  { id: 'j', type: 'join', x: 0, y: 0, props: {}, values: { a: 'Presses x1.25: ' } },
  { id: 's', type: 'serial', x: 0, y: 0, props: {}, values: {} },
];
p.patches.main.wires = [['b.press', 'c.up'], ['b.press', 't.flip'], ['t.y', 'l.on'], ['c.y', 'f.n'], ['f.y', 'j.b'], ['j.y', 's.text']].map(([a, b], i) => ({ id: 'w' + i, from: a.split('.'), to: b.split('.') }));
const g = generate(p);
assert.ok(g.ok);
const dir = mkdtempSync(join(tmpdir(), 'wbe-')), src = join(core, 'cores/arduino');
writeFileSync(join(dir, 'sketch.cpp'), '#include <Arduino.h>\n' + g.code);
const flags = ['-w', '-Os', '-ffunction-sections', '-fdata-sections', '-mmcu=atmega328p', '-DF_CPU=16000000L', '-DARDUINO=10819', '-DARDUINO_ARCH_AVR', '-I', src, '-I', join(core, 'variants/standard')];
const files = readdirSync(src).filter((f) => /\.(c|cpp|S)$/.test(f)).map((f) => join(src, f));
const objs = [join(dir, 'sketch.cpp'), ...files].map((f, i) => { const o = join(dir, i + '.o'); execFileSync(f.endsWith('.cpp') ? 'avr-g++' : 'avr-gcc', [...flags, ...(f.endsWith('.cpp') ? ['-std=gnu++11', '-fpermissive', '-fno-exceptions', '-fno-threadsafe-statics'] : []), '-c', f, '-o', o]); return o; });
execFileSync('avr-gcc', ['-Os', '-Wl,--gc-sections', '-mmcu=atmega328p', ...objs, '-lm', '-o', join(dir, 'a.elf')]);
execFileSync('avr-objcopy', ['-O', 'binary', '-R', '.eeprom', join(dir, 'a.elf'), join(dir, 'a.bin')]);
const bin = readFileSync(join(dir, 'a.bin')), flash = new Uint8Array(32768);
flash.set(bin);
const cpu = new avr.CPU(new Uint16Array(flash.buffer));
new avr.AVRTimer(cpu, avr.timer0Config);
const portB = new avr.AVRIOPort(cpu, avr.portBConfig), portD = new avr.AVRIOPort(cpu, avr.portDConfig), uart = new avr.AVRUSART(cpu, avr.usart0Config, 16e6);
let serial = '';
uart.onByteTransmit = (b) => { serial += String.fromCharCode(b); };
const runTo = (t) => { while (cpu.cycles < t * 16000) { avr.avrInstruction(cpu); cpu.tick(); } };
const led = () => portB.pinState(5) === avr.PinState.High;
portD.setPin(2, true); runTo(200); assert.equal(led(), false);
for (let i = 0; i < 3; i++) {
  for (const bounce of [0, 1, 0, 1, 0]) { portD.setPin(2, !!bounce); runTo(cpu.cycles / 16000 + 1); }
  runTo(cpu.cycles / 16000 + 150); portD.setPin(2, true); runTo(cpu.cycles / 16000 + 150);
  assert.equal(led(), i % 2 === 0, `LED after press ${i + 1}`);
}
assert.deepEqual(serial.trim().split('\r\n'), ['Presses x1.25: 0', 'Presses x1.25: 1.25', 'Presses x1.25: 2.5', 'Presses x1.25: 3.75']);
console.log(`Emulated Uno: OK (${bin.length} bytes)\n${serial}`);
