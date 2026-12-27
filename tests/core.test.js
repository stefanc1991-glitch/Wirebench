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
test('MCU pin: digital and analog, read and write, each only on pins that can', () => {
  const ask = (props, board) => { const p = project([['a', 'mcuPin', props]], [], board), r = check(p); return r.problems.map((x) => x.msg).join(); }, ports = (props) => { const d = describe(emptyProject(), { type: 'mcuPin', props }); return [d.in, d.out].map((l) => l.map((x) => x.id).join()); };
  assert.deepEqual(ports({ signal: 'digital', dir: 'read' }), ['', 'raw,isHigh']); assert.deepEqual(ports({ signal: 'digital', dir: 'write' }), ['high', 'raw,isHigh']);
  assert.deepEqual(ports({ signal: 'analog', dir: 'read' }), ['', 'raw,v,part']); assert.deepEqual(ports({ signal: 'analog', dir: 'write' }), ['volts', 'raw,v']);
  assert.match(ask({ signal: 'analog', dir: 'read', pin: '21' }), /can’t read analog/); assert.equal(ask({ signal: 'analog', dir: 'read', pin: '7' }), ''); assert.equal(ask({ signal: 'analog', dir: 'write', pin: '21' }), '');
  assert.match(ask({ signal: 'digital', dir: 'write', pin: '34' }, 'esp32'), /can’t be an output/); assert.equal(ask({ signal: 'digital', dir: 'read', pin: '34' }, 'esp32'), ''); assert.match(ask({ signal: 'digital', dir: 'read', pull: true, pin: '34' }, 'esp32'), /resistor/);
  assert.match(ask({ signal: 'analog', dir: 'write', pin: '7' }, 'uno'), /analog output/);
  assert.match(ask({ signal: 'analog', dir: 'read', pin: '7', hi: 5 }), /between 0 and 3.3 V/); assert.match(ask({ signal: 'analog', dir: 'read', pin: '7', lo: 2, hi: 1 }), /below the highest/); assert.equal(createNode(project([], [], 'uno'), 'mcuPin', 0, 0).props.hi, 5);
});
test('MCU pin: looks at a pin that another node uses, and keeps doing so on another board', () => {
  const both = (type, more, signal) => project([['a', type, { pin: '7', ...more }], ['m', 'mcuPin', { pin: '7', signal, dir: 'read' }]], []);
  assert.ok(check(both('led', {}, 'digital')).ok); assert.match(check(both('led', {}, 'analog')).problems[0].msg, /digital pin. Set Signal to Digital/); assert.match(check(both('dimmer', {}, 'digital')).problems[0].msg, /Set Signal to Analog/); assert.match(check(both('servo', {}, 'digital')).problems[0].msg, /fast pulses/);
  assert.match(check(both('mcuPin', { signal: 'digital', dir: 'write' }, 'digital')).problems.map((x) => x.msg).join(), /^$/); assert.match(check(project([['a', 'led', { pin: '7' }], ['m', 'mcuPin', { pin: '7', dir: 'write' }]], [])).problems[0].msg, /also used by/);
  const p = both('dimmer', {}, 'analog'); assert.ok(check(p).ok); p.patches.main.nodes[0].values.level = 0.5; assert.deepEqual(run(p, 3).memory.get('m').out.raw, 128);
  for (const [type, signal] of [['led', 'digital'], ['dimmer', 'analog'], ['analogIn', 'analog']]) for (const board of Object.keys(BOARDS)) { const q = both(type, {}, signal); q.board = board; refitPins(q); const [a, m] = q.patches.main.nodes; assert.equal(a.props.pin, m.props.pin, `${type} ${board}`); assert.ok(check(q).ok, `${type} ${board}`); }
  const w = project([['m', 'mcuPin', { pin: '7', signal: 'analog', dir: 'write', lo: 1, hi: 2 }, { volts: 3 }]], []); assert.ok(Math.abs(run(w, 2).memory.get('m').out.v - 2) < 0.01); assert.match(generate(w).code, /analogWrite\(/);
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
test('an output set by hand ignores its wire until you let go', () => {
  const p = emptyProject(), hands = new Map(), sim = new Simulator(new Map(), Math.random, hands);
  p.patches.main.nodes = [{ id: 'on', type: 'onoff', x: 0, y: 0, props: { v: true }, values: {} }, { id: 'led', type: 'led', x: 0, y: 0, props: { pin: '4', active: 'high' }, values: {} }, { id: 'arm', type: 'servo', x: 0, y: 0, props: { pin: '5' }, values: { angle: 20 } }];
  p.patches.main.wires = [{ id: 'w', from: ['on', 'y'], to: ['led', 'on'] }];
  sim.load(p); const look = () => { sim.step(); return [sim.memory.get('led').show.on, sim.memory.get('arm').show.angle]; };
  assert.deepEqual(look(), [true, 20]);
  hands.set('led', false).set('arm', 150); assert.deepEqual(look(), [false, 150]);
  hands.clear(); assert.deepEqual(look(), [true, 20]);
});
