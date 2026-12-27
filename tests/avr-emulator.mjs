// End to end: builds a real Arduino Uno program from a project and runs it on an emulated chip.
// Needs avr-g++ and the Arduino AVR core (CORES, see README).
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import avr from 'avr8js';
import { generate } from '../src/core/codegen.js';
import { readHello } from '../src/core/live.js';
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
/** Builds the project for a real Uno and starts it on an emulated chip. */
function boot(how) {
  const g = generate(p, how);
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
  const portB = new avr.AVRIOPort(cpu, avr.portBConfig), portD = new avr.AVRIOPort(cpu, avr.portDConfig), uart = new avr.AVRUSART(cpu, avr.usart0Config, 16e6), it = { serial: '' };
  uart.onByteTransmit = (b) => { it.serial += String.fromCharCode(b); };
  const runTo = (t) => { while (cpu.cycles < t * 16000) { avr.avrInstruction(cpu); cpu.tick(); } };
  portD.setPin(2, true);
  return Object.assign(it, {
    size: bin.length, id: g.id, run: (ms) => runTo(cpu.cycles / 16000 + ms), led: () => portB.pinState(5) === avr.PinState.High, button: (up) => portD.setPin(2, up),
    // One letter at a time, as fast as 115200 baud would bring them.
    send(line) { for (const c of line + '\n') { uart.writeByte(c.charCodeAt(0)); this.run(0.09); } },
  });
}
const press = (uno) => {
  for (const bounce of [0, 1, 0, 1, 0]) { uno.button(!!bounce); uno.run(1); }
  uno.run(150); uno.button(true); uno.run(150);
};

const uno = boot();
uno.run(200); assert.equal(uno.led(), false);
for (let i = 0; i < 3; i++) { press(uno); assert.equal(uno.led(), i % 2 === 0, `LED after press ${i + 1}`); }
assert.deepEqual(uno.serial.trim().split('\r\n'), ['Presses x1.25: 0', 'Presses x1.25: 1.25', 'Presses x1.25: 2.5', 'Presses x1.25: 3.75']);
console.log(`Emulated Uno: OK (${uno.size} bytes)\n${uno.serial}`);

// The same program with the live link, and this test in the role of Wirebench.
const linked = boot({ live: true }), lines = () => { const l = linked.serial.split('\r\n').slice(0, -1); linked.serial = ''; return l; };
let hello;
const values = () => { const v = {}; for (const l of lines()) { const m = /^\x01(\d+):(.*)$/.exec(l); if (m) v[hello.values[m[1]]] = m[2]; } return v; };
linked.run(200); press(linked);
assert.deepEqual(lines(), ['Presses x1.25: 0', 'Presses x1.25: 1.25'], 'silent until asked');
linked.send('~?'); linked.run(60);
hello = readHello(linked.serial.split('\r\n')[0].slice(2));
assert.equal(hello.id, linked.id); assert.equal(hello.board, 'uno'); assert.deepEqual(hello.hands, ['l']);
linked.run(100);
assert.deepEqual(values(), { 'b.held:b': '0', 'c.y:n': '1.0000', 't.y:b': '1', 'f.y:n': '1.2500', 'j.y:t': 'Presses x1.25: 1.25', '#2': '1', '#13': '1' });
linked.send('~0=0'); linked.run(120); assert.equal(linked.led(), false, 'set by hand'); assert.equal(values()['#13'], '0');
linked.send('~'); press(linked); assert.equal(linked.led(), false); assert.equal(values()['c.y:n'], '2.0000');
linked.send('~0=1'); linked.run(50); assert.equal(linked.led(), true); linked.send('~0-'); linked.run(50); assert.equal(linked.led(), false, 'back to the program');
linked.send('~0=1'); linked.run(2500); assert.equal(linked.led(), true); linked.run(700); assert.equal(linked.led(), false, 'lets go when Wirebench is gone');
lines(); linked.run(300); assert.deepEqual(lines(), []);
console.log(`Emulated Uno with the live link: OK (${linked.size} bytes)`);
