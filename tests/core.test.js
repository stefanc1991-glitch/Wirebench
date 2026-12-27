import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFormula } from '../src/core/expr.js';
import { toText, whyNot, quote } from '../src/core/types.js';
import { NODES, CATEGORIES } from '../src/core/nodes.js';
import { BOARDS, pinCan } from '../src/core/boards.js';
import { emptyProject, createNode, check, flatten, groupNodes, parseProject, refitPins, describe, tidy } from '../src/core/graph.js';
import { generate } from '../src/core/codegen.js';
import { Simulator } from '../src/core/sim.js';
import { EXAMPLES } from '../src/core/examples.js';

const project = (nodes, wires, board = 'esp32s3') => {
  const p = emptyProject('T'); p.board = board;
  p.patches.main.nodes = nodes.map(([id, type, props = {}, values = {}]) => ({ ...createNode(p, type, 0, 0, { id, props: { ...props } }), values }));
  p.patches.main.wires = wires.map(([a, b], i) => ({ id: 'w' + i, from: a.split('.'), to: b.split('.') }));
  return p;
};
const run = (p, ms, controls = new Map()) => { const s = new Simulator(controls); s.load(p); for (let i = 0; i < ms; i++) s.step(); return s; };

test('formulas', () => {
  const f = (s, v = {}) => parseFormula(s).run(v);
  assert.equal(f('1 + 2 * 3'), 7); assert.equal(f('-2 ^ 2'), -4); assert.equal(f('10 - 4 - 3'), 3); assert.equal(f('a / 0', { a: 4 }), 0);
  assert.equal(f('a > 2 ? 5 : 6', { a: 3 }), 5); assert.equal(f('round(-2.5)'), -3); assert.deepEqual(parseFormula('b + a + pi + b').vars, ['b', 'a']);
  for (const bad of ['', '1 +', '(1', 'foo(1)', 'min(1)', '1 2', 'a $ b', 'constructor(1)']) assert.throws(() => parseFormula(bad), Error, bad);
});
test('number to text', () => {
  assert.deepEqual([4, 4.5, 4.25, -0.001, 100, NaN, 0.1 + 0.2].map((v) => toText(v)), ['4', '4.5', '4.25', '0', '100', '?', '0.3']);
  assert.equal(quote('a"b\\c\n'), '"a\\"b\\\\c\\n"');
});
test('every node is complete', () => {
  for (const [type, d] of Object.entries(NODES)) {
    assert.ok(d.title && d.desc && CATEGORIES.includes(d.cat) && d.step && d.cpp, type);
    const info = describe(emptyProject(), createNode(emptyProject(), type, 0, 0));
    for (const list of [info.in, info.out]) assert.equal(new Set(list.map((p) => p.id)).size, list.length, type);
  }
});
test('examples work on every board', () => {
  for (const e of EXAMPLES) for (const board of Object.keys(BOARDS)) {
    const p = structuredClone(e.project); p.board = board; refitPins(p);
    assert.deepEqual(check(p).problems.filter((x) => x.level === 'error'), [], `${e.name} on ${board}`);
  }
});
test('pin clashes and impossible pins are caught', () => {
  assert.match(check(project([['a', 'led', { pin: '5' }], ['b', 'relay', { pin: '5' }]], [])).problems[0].msg, /also used by/);
  assert.match(check(project([['a', 'led', { pin: '34' }]], [], 'esp32')).problems[0].msg, /can’t be an output/);
  assert.match(check(project([['a', 'led', { pin: '8' }], ['l', 'lcd']], [])).problems[0].msg, /I²C/);
  assert.match(check(project([['a', 'led', { pin: '99' }]], [])).problems[0].msg, /no usable pin/);
});
test('S3 and C3 never offer flash or USB pins', () => {
  const has = (b, ids) => BOARDS[b].pins.some((p) => ids.includes(Number(p.id)));
  assert.ok(!has('esp32s3', [19, 20, 26, 27, 28, 29, 30, 31, 32]));
  assert.ok(!has('esp32c3', [11, 12, 13, 14, 15, 16, 17, 18, 19]));
  assert.ok(!pinCan(BOARDS.esp32c3.pins.find((p) => p.id === '6'), 'analog'));
});
test('loops need memory', () => {
  assert.ok(!check(project([['a', 'add'], ['b', 'add']], [['a.y', 'b.a'], ['b.y', 'a.a']])).ok);
  const p = project([['e', 'every', {}, { t: 0.01 }], ['m', 'memory'], ['a', 'add', {}, { b: 2 }]], [['m.y', 'a.a'], ['a.y', 'm.x'], ['e.p', 'm.go']]);
  assert.ok(check(p).ok);
  assert.equal(run(p, 55).memory.get('m').out.y, 10);
});
test('a bouncing button counts once', () => {
  const c = new Map(), p = project([['b', 'button'], ['c', 'counter']], [['b.press', 'c.up']]), s = new Simulator(c);
  s.load(p);
  for (const v of [1, 0, 1, 0, 1, 1, 1]) { c.set('b', !!v); for (let i = 0; i < 5; i++) s.step(); }
  for (let i = 0; i < 50; i++) s.step();
  assert.equal(s.memory.get('c').out.y, 1);
});
test('editing while running keeps memory', () => {
  const p = project([['e', 'every', {}, { t: 0.01 }], ['c', 'counter']], [['e.p', 'c.up']]), s = run(p, 105);
  const before = s.memory.get('c').out.y;
  p.patches.main.nodes.push(createNode(p, 'led', 0, 0, { id: 'new' }));
  s.load(p); for (let i = 0; i < 10; i++) s.step();
  assert.equal(before, 10); assert.equal(s.memory.get('c').out.y, 11);
});
test('grouping nodes changes nothing about what they do', () => {
  const p = structuredClone(EXAMPLES.find((e) => e.name === 'Thermostat').project), before = run(p, 3000).memory.get('lcd').show;
  const box = groupNodes(p, 'main', ['t1', 'l1', 't2', 'l2', 'set'], 'Screen text'); tidy(p);
  const info = describe(p, box);
  assert.equal(info.in.length, 2); assert.equal(info.out.length, 3);
  assert.ok(check(p).ok);
  assert.deepEqual(run(p, 3000).memory.get('lcd').show, before);
  assert.ok(generate(p).ok);
});
test('copies of a custom node get their own pins', () => {
  const p = structuredClone(EXAMPLES.find((e) => /custom node/.test(e.name)).project);
  for (let i = 0; i < 3; i++) p.patches.main.nodes.push(createNode(p, 'patch:knob', 0, 0));
  assert.deepEqual(check(p).problems.filter((x) => x.level === 'error'), []);
});
test('a node inside itself is refused, not a crash', () => {
  const p = structuredClone(EXAMPLES.at(-1).project);
  p.patches.knob.nodes.push({ id: 'zz', type: 'patch:knob', x: 0, y: 0, props: {}, values: {} });
  assert.ok(flatten(p).problems.some((x) => /contain itself/.test(x.msg)));
  assert.ok(!generate(p).ok);
});
test('files: round trip and bad input', () => {
  for (const e of EXAMPLES) assert.deepEqual(parseProject(JSON.stringify(e.project)), e.project);
  for (const bad of ['', '{}', 'null', '[]', '{"format":"wirebench"}', '{"format":"wirebench","version":1,"main":"main","patches":{"main":{"nodes":[{}],"wires":[]}}}', '{"format":"wirebench","version":9,"main":"m","patches":{"m":{}}}']) assert.throws(() => parseProject(bad), /Wirebench|damaged/);
});
test('type rules', () => {
  assert.equal(whyNot('bool', 'pulse'), null); assert.equal(whyNot('number', 'text'), null);
  assert.ok(whyNot('pulse', 'bool')); assert.equal(whyNot('pulse', 'bool', { pulseOk: true }), null); assert.ok(whyNot('text', 'number'));
});
