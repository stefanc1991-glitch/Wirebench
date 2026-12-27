// The promise that matters most: the simulator and the generated C++ do the same thing.
// Random projects are compiled for this PC with a fake clock, and every output of every node is compared each millisecond.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { availableParallelism } from 'node:os';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generate } from '../src/core/codegen.js';
import { Simulator } from '../src/core/sim.js';
import { BOARDS } from '../src/core/boards.js';
import { EXAMPLES } from '../src/core/examples.js';
import { NODES } from '../src/core/nodes.js';
import { emptyProject, createNode, freePin } from '../src/core/graph.js';
import { randomProject, rng } from './random-project.js';

const mock = new URL('./mock', import.meta.url).pathname;
const TICKS = 2500;

const exec = promisify(execFile);

async function runOnHost(project, g) {
  const dir = mkdtempSync(join(tmpdir(), 'wb-'));
  const traces = [...g.names].flatMap(([key, outs]) => Object.entries(outs).map(([port, name]) => `trace("${key}.${port}", ${name});`)).join('\n');
  const sketch = g.code.replace(/\}\n$/, `${traces}\nprintf("\\n");\n}\n`);
  writeFileSync(join(dir, 's.cpp'), `#include "Arduino.h"\n#include "libs.h"\nunsigned long T = 0; int ADC = ${BOARDS[project.board].adc}; uint32_t seed = 5; SerialT Serial; TwoWire Wire;\n${sketch}\nint main() { setup(); for (T = 1; T <= ${TICKS}; T++) loop(); }`);
  await exec('g++', ['-std=c++17', '-ffp-contract=off', '-I', mock, join(dir, 's.cpp'), '-o', join(dir, 's')]);
  return (await exec(join(dir, 's'), { maxBuffer: 1 << 29 })).stdout.split('\n').slice(0, -1);
}

async function compare(project, how) {
  const g = generate(project, how);
  assert.ok(g.ok, JSON.stringify(g.problems));
  const board = await runOnHost(project, g);
  const controls = new Map(), sim = new Simulator(controls, rng(5));
  assert.ok(sim.load(project).ok);
  const adc = BOARDS[project.board].adc, pinNo = (p) => (p[0] === 'A' ? 14 + Number(p.slice(1)) : Number(p));
  let line = 0;
  for (let t = 1; t <= TICKS; t++) {
    for (const n of sim.nodes) { // the same made-up world as mock/Arduino.h
      const pin = pinNo(n.props.pin ?? '0'), high = Math.floor(t / (31 + pin * 17)) % 2 === 1;
      if (n.type === 'button') controls.set(n.key, !high);
      if (n.type === 'mcuPin') controls.set(n.key, n.props.signal === 'digital' ? +high : pin === 14 && adc === 1023 ? 0 : (t * (3 + pin)) % (adc + 1));
      if (n.type === 'digitalIn') controls.set(n.key, high === (n.props.active !== 'low'));
      if (n.type === 'analogIn') controls.set(n.key, (pin === 14 && adc === 1023 ? 0 : (t * (3 + pin)) % (adc + 1)) / adc);
      if (n.type === 'distance') controls.set(n.key, ((Math.floor(t / 7) + pinNo(n.props.echo)) % 199) + 2);
      if (n.type === 'dht') controls.set(n.key, { temp: (Math.floor(t / 100) + pin) % 40, hum: (Math.floor(t / 90) + pin) % 100 });
    }
    const printed = sim.serial.length;
    sim.serial.length = 0;
    sim.step();
    for (const s of sim.serial) assert.equal(board[line++], `P ${t} ${s.text}`, `serial at ${t} ms (${printed})`);
    const seen = {};
    for (const m of board[line++].matchAll(/(\S+?)=(?:'(.*?)'(?= \S+?=| $)|(\S+))/g)) seen[m[1]] = m[2] ?? Number(m[3]);
    for (const n of sim.nodes) for (const p of n.out) {
      if (!g.names.has(n.key)) continue;
      const a = n.m.out[p.id], b = seen[`${n.key}.${p.id}`], same = typeof a === 'string' ? a === b : Object.is(+a, b) || Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a)) || (Number.isNaN(+a) && Number.isNaN(b)) || +a === b;
      assert.ok(same, `${n.type} ${n.key}.${p.id} at ${t} ms: simulator ${a}, board ${b}\n${same ? '' : g.code}`);
    }
  }
}

/** Every kind of pin with one or two nodes that look at it, before and after the node that uses it. */
function watched(board) {
  const p = emptyProject('Watched'); p.board = board;
  const add = (type, props, values = {}) => { const n = createNode(p, type, 0, 0); Object.assign(n.props, props); if (props.pin === undefined) for (const q of (NODES[type].props ?? []).filter((x) => x.kind === 'pin')) { n.props[q.id] = ''; n.props[q.id] = freePin(p, type, q, n); } Object.assign(n.values, values); p.patches.main.nodes.push(n); return n; };
  const wire = (a, b) => p.patches.main.wires.push({ id: 'w' + p.patches.main.wires.length, from: a, to: b }), look = (signal, pin, more) => add('mcuPin', { signal, dir: 'read', pin, ...more });
  const wave = add('wave', {}, { t: 0.7, lo: -0.5, hi: 6 }), blink = add('blink', {}); const from = (n) => [n.id, NODES[n.type].out[0].id];
  for (const [type, props, signal, port] of [['led', { active: 'high' }, 'digital', 'on'], ['led', { active: 'low' }, 'digital', 'on'], ['relay', { active: 'high' }, 'digital', 'on'], ['button', {}, 'digital'], ['digitalIn', { active: 'low' }, 'digital'], ['digitalIn', { active: 'high' }, 'digital'], ['analogIn', {}, 'analog'], ['dimmer', {}, 'analog', 'level'], ['mcuPin', { signal: 'digital', dir: 'write' }, 'digital', 'high'], ['mcuPin', { signal: 'analog', dir: 'write', lo: 0.4, hi: 2.9 }, 'analog', 'volts']]) {
    const early = look(signal, 'x'), n = add(type, props), late = look(signal, n.props.pin, { pull: signal === 'digital', lo: 1, hi: 2 }); early.props.pin = n.props.pin;
    if (port) wire(from(port === 'on' || port === 'high' ? blink : wave), [n.id, port]);
    assert.ok(late);
  }
  for (const [signal, more] of [['digital', { pull: true }], ['digital', {}], ['analog', { lo: 0.5, hi: 2.5 }], ['analog', { lo: 9, hi: -2 }]]) { const n = add('mcuPin', { signal, dir: 'read', ...more }); look(signal, n.props.pin); }
  return p;
}

test('simulator and board agree', { concurrency: availableParallelism() }, async (t) => {
  const jobs = EXAMPLES.map((e) => t.test(`example: ${e.name}`, () => compare(e.project)));
  for (let seed = 1; seed <= Number(process.env.RANDOM_PROJECTS ?? 40); seed++) jobs.push(t.test(`random project ${seed}`, () => compare(randomProject(seed, 22, seed % 2 ? 'mega' : 'esp32s3'))));
  for (const board of ['esp32s3', 'mega']) jobs.push(t.test(`pins that are watched, on ${board}`, () => compare(watched(board))));
  await Promise.all(jobs);
});
test('the live link changes nothing while nobody asks', { concurrency: availableParallelism() }, async (t) => {
  const jobs = [];
  for (let seed = 101; seed <= 112; seed++) jobs.push(t.test(`random project ${seed}`, () => compare(randomProject(seed, 22, seed % 2 ? 'mega' : 'esp32c3'), { live: true })));
  for (const board of ['esp32s3', 'mega']) jobs.push(t.test(`pins that are watched, on ${board}`, () => compare(watched(board), { live: true })));
  await Promise.all(jobs);
});
