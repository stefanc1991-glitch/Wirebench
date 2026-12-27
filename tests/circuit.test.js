import test from 'node:test';
import assert from 'node:assert/strict';
import { PARTS, PART_CATEGORIES } from '../src/core/parts.js';
import { circuitOf, createPart, describePart, nets, checkCircuit, addFromProgram, addToProgram, missing, followPins, setNodePin, partsList, tidyCircuit, linkProgram, setRef, LINKS } from '../src/core/circuit.js';
import { emptyProject, flatten, parseProject, refitPins, groupNodes, check, createNode } from '../src/core/graph.js';
import { BOARDS } from '../src/core/boards.js';
import { NODES } from '../src/core/nodes.js';
import { EXAMPLES } from '../src/core/examples.js';
import { settleBlocks, withContents, groupIntoBlock, ungroupBlock, addBlockPin, removeBlockPin, fitBlock } from '../src/core/blocks.js';
import { routeAll } from '../src/core/route.js';

const sheet = (parts, wires, board = 'esp32s3') => {
  const p = emptyProject('C'); p.board = board;
  for (const [id, type, extra = {}] of parts) circuitOf(p).parts.push(createPart(p, type, 0, 0, { id, ...extra }));
  circuitOf(p).wires = wires.map(([a, b], i) => ({ id: 'v' + i, from: a.split('.'), to: b.split('.') }));
  const n = wires.length; tidyCircuit(p); assert.equal(circuitOf(p).wires.length, n, 'a wire end is misspelt');
  return p;
};
const says = (p, re) => checkCircuit(p).problems.some((x) => re.test(x.msg));

test('every part is complete, with pins on the grid', () => {
  const p = emptyProject();
  for (const [type, d] of Object.entries(PARTS)) {
    assert.ok(d.title && d.desc && PART_CATEGORIES.includes(d.cat), type);
    const info = describePart(p, createPart(p, type, 0, 0));
    assert.ok(info.pins.length || type === 'block', type);
    assert.equal(new Set(info.pins.map((q) => q.id)).size, info.pins.length, type);
    for (const q of info.pins) assert.ok(q.x % 10 === 0 && q.y % 10 === 0, `${type}.${q.id} ${q.x},${q.y}`);
  }
});
test('chip pin numbers match the datasheets', () => {
  const at = (type, no) => PARTS[type].pins.find((p) => p.no === no).name;
  assert.deepEqual([8, 14, 15, 16].map((n) => at('shift', n)), ['GND', 'SER', 'QA', 'VCC']);
  assert.deepEqual([1, 3, 4, 8].map((n) => at('timer', n)), ['GND', 'OUT', 'RESET', 'VCC']);
  assert.deepEqual([1, 8, 9, 16].map((n) => at('hbridge', n)), ['EN1', 'VCC2', 'EN2', 'VCC1']);
  assert.deepEqual([7, 8, 13, 14].map((n) => at('quad', n)), ['GND', '3Y', '4B', 'VCC']);
  assert.deepEqual([8, 9, 10, 16].map((n) => at('darlington', n)), ['GND', 'COM', 'OUT7', 'OUT1']);
});
test('turning and mirroring', () => {
  const p = emptyProject(), pins = (e) => describePart(p, createPart(p, 'diode', 100, 100, e)).pins.map((q) => [q.x, q.y, q.d]);
  assert.deepEqual(pins({}), [[60, 100, 'l'], [140, 100, 'r']]);
  assert.deepEqual(pins({ rot: 1 }), [[100, 60, 'u'], [100, 140, 'd']]);
  assert.deepEqual(pins({ flip: true }), [[140, 100, 'r'], [60, 100, 'l']]);
});
test('ground symbols and equal name tags are one connection', () => {
  const p = sheet([['g1', 'gnd'], ['g2', 'gnd'], ['r', 'resistor'], ['b', 'board'], ['t1', 'tag'], ['t2', 'tag'], ['c', 'capacitor']], [['r.A', 'g1.1'], ['r.B', 't1.1'], ['c.A', 't2.1'], ['c.B', 'g2.1']]), n = nets(p);
  assert.equal(n.netOf('r', 'A'), n.netOf('c', 'B')); assert.equal(n.netOf('r', 'A'), n.netOf('b', 'GND')); assert.equal(n.netOf('b', 'GND'), n.netOf('b', 'GND#2'));
  assert.equal(n.netOf('r', 'B'), n.netOf('c', 'A')); assert.notEqual(n.netOf('r', 'A'), n.netOf('r', 'B'));
});
test('VCC is one supply, apart from the board until you connect it', () => {
  const p = sheet([['v1', 'vcc'], ['v2', 'vcc'], ['b', 'board'], ['m', 'servo'], ['bt', 'battery']], [['v1.1', 'm.5V']]), n = nets(p);
  assert.equal(n.netOf('v1', '1'), n.netOf('v2', '1')); assert.equal(n.netOf('m', '5V').name, 'VCC'); assert.notEqual(n.netOf('v1', '1'), n.netOf('b', '5V'));
  assert.ok(says(p, /Nothing gives power to VCC/));
  p.circuit.wires.push({ id: 'x', from: ['bt', '+'], to: ['v2', '1'] }); assert.ok(!says(p, /Nothing gives power/));
  const q = sheet([['v', 'vcc'], ['s', 'v5'], ['m', 'servo']], [['v.1', 's.1'], ['v.1', 'm.5V']]); assert.ok(!says(q, /Nothing gives power|connected to each other/)); assert.equal(nets(q).netOf('m', '5V').name, '5V');
  assert.ok(says(sheet([['v', 'vcc'], ['g', 'gnd']], [['v.1', 'g.1']]), /Short circuit: VCC/));
});
test('mistakes that break things are caught', () => {
  assert.ok(says(sheet([['v', 'v33'], ['g', 'gnd']], [['v.1', 'g.1']]), /Short circuit/));
  assert.ok(says(sheet([['v', 'v5'], ['b', 'board']], [['v.1', 'b.4']]), /3.3 V at most/));
  assert.ok(!says(sheet([['v', 'v5'], ['b', 'board']], [['v.1', 'b.4']], 'uno'), /3.3 V at most/));
  assert.ok(says(sheet([['l', 'led'], ['b', 'board'], ['g', 'gnd']], [['b.4', 'l.A'], ['l.K', 'g.1']]), /no resistor/));
  assert.ok(!says(sheet([['l', 'led'], ['r', 'resistor'], ['b', 'board'], ['g', 'gnd']], [['b.4', 'r.A'], ['r.B', 'l.A'], ['l.K', 'g.1']]), /no resistor|reversed/));
  // a resistor that merely also hangs on ground doesn't count
  assert.ok(says(sheet([['l', 'led'], ['r', 'resistor'], ['b', 'board'], ['g', 'gnd']], [['b.4', 'l.A'], ['l.K', 'g.1'], ['r.A', 'g.1']]), /no resistor/));
  assert.ok(says(sheet([['a', 'and'], ['o', 'or']], [['a.Y', 'o.Y']]), /Two outputs/));
  assert.ok(says(sheet([['u', 'ultrasonic'], ['b', 'board']], [['u.ECHO', 'b.5']]), /gives 5 V/));
  assert.ok(says(sheet([['m', 'motor'], ['b', 'board']], [['m.1', 'b.5']]), /too much current/));
  assert.ok(says(sheet([['t', 'timer'], ['g', 'gnd']], [['t.GND', 'g.1']]), /VCC isn’t connected/));
});
test('designators: the lowest free number, IC for chips and boards, and changed by hand', () => {
  const p = sheet([['a', 'timer'], ['b', 'shift'], ['c', 'resistor'], ['d', 'mcu'], ['e', 'board'], ['f', 'rtc']], []), refs = () => circuitOf(p).parts.map((x) => x.ref).join(' ');
  assert.equal(refs(), 'IC1 IC2 R1 IC3 IC4 M1');
  assert.equal(setRef(p, 'b', 'IC 7'), true); assert.equal(setRef(p, 'a', 'ic7'), false); assert.equal(refs(), 'IC1 IC7 R1 IC3 IC4 M1');
  assert.equal(createPart(p, 'timer', 0, 0).ref, 'IC2'); assert.equal(setRef(p, 'b', ''), true); assert.equal(refs(), 'IC1 IC2 R1 IC3 IC4 M1');
  assert.equal(createPart(p, 'gnd', 0, 0).ref, undefined);
});
test('circuit blocks: what lies in the box belongs to it', () => {
  const p = sheet([['a', 'block', { w: 400, h: 300 }], ['r', 'resistor', { x: 100, y: 100 }], ['l', 'led', { x: 900, y: 100 }], ['s', 'block', { x: 200, y: 150, w: 160, h: 100 }], ['c', 'capacitor', { x: 280, y: 200 }]], []), part = (id) => circuitOf(p).parts.find((x) => x.id === id);
  const homes = () => { settleBlocks(p); return ['r', 'l', 's', 'c'].map((x) => part(x).in); };
  assert.deepEqual(homes(), ['a', undefined, 'a', 's']); assert.deepEqual([...withContents(p, ['a'])].sort(), ['a', 'c', 'r', 's']); assert.deepEqual([...withContents(p, ['s'])].sort(), ['c', 's']);
  // another block dragged over it doesn't steal parts, but does take loose ones
  const b = createPart(p, 'block', 250, 100, { id: 'b' }); circuitOf(p).parts.push(b); assert.equal(b.ref, 'CB3'); assert.deepEqual(homes(), ['a', undefined, 'a', 's']);
  Object.assign(b, { x: 800, y: 0 }); assert.deepEqual(homes(), ['a', 'b', 'a', 's']);
  Object.assign(b, { x: 250, y: 100 }); Object.assign(part('l'), { x: 350, y: 200 }); homes(); assert.equal(part('l').in, 'b'); assert.equal(part('s').in, 'a');
  fitBlock(p, 's'); assert.ok(part('s').x <= 240 && part('s').x + part('s').w >= 320);
  const back = parseProject(JSON.stringify(p)); assert.deepEqual(back.circuit, JSON.parse(JSON.stringify(p.circuit)));
});
test('circuit blocks: a pin connects inside and outside, and the checks look through it', () => {
  const p = sheet([['k', 'block'], ['b', 'board'], ['l', 'led'], ['g', 'gnd'], ['s', 'servo']], []), k = circuitOf(p).parts[0], wire = (a, b) => circuitOf(p).wires.push({ id: 'w' + circuitOf(p).wires.length, from: a.split('.'), to: b.split('.') });
  const i = addBlockPin(p, 'k', 'in'), o = addBlockPin(p, 'k', 'out'), i2 = addBlockPin(p, 'k', 'in'); assert.deepEqual([i, o, i2].map((x) => x.name), ['IN1', 'OUT1', 'IN2']);
  const d = describePart(p, k); assert.ok(d.pins.every((q) => q.x % 10 === 0 && q.y % 10 === 0)); assert.equal(d.pins.length, 6); assert.ok(d.pins.find((q) => q.id === 'p1').x < d.bounds[0]); assert.ok(d.pins.find((q) => q.id === 'p2').x > d.bounds[2]);
  const high = () => describePart(p, k).pins.filter((q) => q.dir === 'in').map((q) => q.y); i.at = 100; i2.at = 100; assert.deepEqual(high(), [100, 80]); i.at = 5000; delete i2.at; assert.deepEqual(high(), [210, 150]); delete i.at; assert.deepEqual(high(), [70, 150]);
  for (let n = 0; n < 15; n++) addBlockPin(p, 'k', 'in').at = 90; const ys = high().sort((a, b) => a - b); assert.ok(ys.every((y, n) => !n || y - ys[n - 1] >= 20), ys.join()); k.pins.length = 3;
  wire('b.4', 'k.p1'); wire('k.p1i', 'l.A'); wire('l.K', 'g.1');
  const n = nets(p); assert.equal(n.netOf('l', 'A'), n.netOf('b', '4')); assert.ok(says(p, /no resistor/));
  wire('k.p2i', 's.5V'); assert.ok(says(p, /5V/), 'a pin with nothing outside gives no power');
  wire('k.p1', 'k.p1i'); tidyCircuit(p); assert.equal(circuitOf(p).wires.length, 4, 'a pin isn’t wired to itself');
  removeBlockPin(p, 'k', 'p1'); assert.equal(circuitOf(p).wires.length, 2); assert.ok(!partsList(p).some((r) => /block/.test(r.title)));
});
test('circuit blocks: grouping and ungrouping never changes what is connected', () => {
  const same = (p, ids) => { const n = nets(p), pins = ids.flatMap((id) => n.info.get(id).pins.map((q) => [id, q.id])), k = new Map(); return pins.map((e) => { const g = n.netOf(...e); if (!k.has(g)) k.set(g, k.size); return k.get(g); }).join(' '); };
  for (const e of EXAMPLES) {
    const p = structuredClone(e.project); addFromProgram(p); tidyCircuit(p);
    const c = () => circuitOf(p), ids = c().parts.map((x) => x.id), rest = c().parts.filter((x) => x.type !== 'board'), before = same(p, ids), problems = checkCircuit(p).problems;
    for (const pick of [rest, rest.slice(0, 3), rest.filter((_, i) => i % 3 === 0), rest.slice(-1), [...c().parts]]) {
      const k = groupIntoBlock(p, new Set(pick.map((x) => x.id)));
      assert.ok(pick.every((x) => x.in === k.id), e.name); assert.equal(same(p, ids), before, e.name); assert.deepEqual(checkCircuit(p).problems, problems, e.name);
      const inside = withContents(p, [k.id]); assert.ok(c().wires.every((w) => inside.has(w.from[0]) === inside.has(w.to[0]) || [w.from, w.to].some(([a, b]) => a === k.id && !b.endsWith('i'))), 'wires leave through pins');
      const inner = groupIntoBlock(p, new Set([pick[0].id])); assert.equal(inner.in, k.id); assert.equal(same(p, ids), before); ungroupBlock(p, inner.id);
      ungroupBlock(p, k.id); assert.equal(same(p, ids), before, e.name); assert.ok(c().parts.every((x) => !x.in && x.type !== 'block'));
    }
  }
});
test('display and clock modules: pins as on the module, and 3.3 V advice', () => {
  const names = (t) => PARTS[t].pins.map((p) => p.name).join(' ');
  assert.equal(names('ips154'), 'GND VCC SCL SDA RES DC CS BLK'); assert.equal(names('rtc'), '32K SQW SCL SDA VCC GND');
  assert.equal(names('oled91'), 'GND VCC SCL SDA'); assert.equal(names('oled96'), 'GND VCC SCL SDA');
  for (const t of ['ips154', 'oled91', 'oled96', 'rtc']) {
    const on = (rail, board) => sheet([['m', t], ['v', rail], ['g', 'gnd'], ['b', 'board']], [['m.VCC', 'v.1'], ['m.GND', 'g.1'], ['m.SDA', 'b.8'], ['m.SCL', 'b.9']], board);
    assert.deepEqual(checkCircuit(on('v33')).problems, [], t); assert.ok(says(on('v5'), /3\.3 V/), t);
  }
});
test('an output of the program is never tied to a supply or to another output', () => {
  const p = sheet([['b', 'board'], ['g', 'gnd'], ['a', 'and'], ['m', 'servo']], [['b.4', 'g.1'], ['b.5', 'a.Y'], ['b.6', 'm.SIG']]), add = (props) => { p.patches.main.nodes = [createNode(p, 'mcuPin', 0, 0, { props })]; };
  add({ pin: '4', dir: 'write' }); assert.ok(says(p, /connected straight to ground/)); add({ pin: '4', dir: 'read' }); assert.ok(!says(p, /straight to/));
  add({ pin: '5', dir: 'write' }); assert.ok(says(p, /drives it too/)); add({ pin: '6', signal: 'analog', dir: 'write' }); assert.ok(!says(p, /drives it|straight/));
});
test('every program part has a place on the sheet', () => {
  for (const [type, d] of Object.entries(NODES)) if (d.bench && !d.dial && d.bench !== 'serial' && type !== 'mcuPin') assert.ok(LINKS[type], type);
});
test('parts drawn from the program are correct on every board', () => {
  for (const e of EXAMPLES) for (const board of Object.keys(BOARDS)) {
    const p = structuredClone(e.project); p.board = board; refitPins(p);
    const added = addFromProgram(p), r = checkCircuit(p), where = `${e.name} on ${board}`;
    assert.ok(added.length > 2, where);
    assert.deepEqual(r.problems.filter((x) => !/level shifter/.test(x.msg)), [], where);
    assert.deepEqual(missing(p), [], where);
    assert.deepEqual(addFromProgram(p), [], where + ': a second time adds nothing');
    const boxes = p.circuit.parts.filter((x) => !['gnd', 'v33', 'v5', 'vcc'].includes(x.type)).map((x) => describePart(p, x).bounds);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], where + ': parts overlap')));
  }
});
test('every hardware node type gets a correct circuit, also with active-low LEDs', () => {
  for (const board of ['esp32s3', 'esp32c3', 'uno']) for (const type of Object.keys(LINKS)) for (const active of ['high', 'low']) {
    const p = emptyProject(); p.board = board;
    const n = createNode(p, type, 0, 0); if ('active' in n.props) n.props.active = active;
    p.patches.main.nodes.push(n); addFromProgram(p);
    assert.deepEqual(checkCircuit(p).problems.filter((x) => !/level shifter/.test(x.msg)), [], `${type} ${active} ${board}`);
  }
});
test('a different wire is noticed, and can be taken over by the program', () => {
  const p = structuredClone(EXAMPLES.find((e) => e.name === 'Blink').project); addFromProgram(p);
  const b = p.circuit.parts.find((x) => x.type === 'board'), w = p.circuit.wires.find((x) => [x.from[0], x.to[0]].includes(b.id));
  (w.from[0] === b.id ? w.from : w.to)[1] = '12';
  const x = checkCircuit(p).problems[0];
  assert.match(x.msg, /wired to pin 12, but the program uses pin 4/);
  setNodePin(p, x.fix.key, x.fix.prop, x.fix.pin);
  assert.deepEqual(checkCircuit(p).problems, []); assert.equal(p.patches.main.nodes.find((n) => n.type === 'led').props.pin, '12');
});
test('links survive grouping nodes, and pins inside custom nodes can be set', () => {
  const p = structuredClone(EXAMPLES.find((e) => e.name === 'Touch lamp').project); addFromProgram(p);
  groupNodes(p, 'main', ['btn', 'tog'], 'Switch');
  assert.deepEqual(checkCircuit(p).problems, []); assert.deepEqual(missing(p), []);
  const key = flatten(p).nodes.find((n) => n.type === 'button').key; setNodePin(p, key, 'pin', '15');
  assert.equal(flatten(p).byKey.get(key).props.pin, '15');
});
test('wires follow pins to another board', () => {
  const p = structuredClone(EXAMPLES.find((e) => e.name === 'Thermostat').project); addFromProgram(p);
  const pins = () => new Map(flatten(p).nodes.flatMap((n) => (n.def.props ?? []).filter((q) => q.kind === 'pin').map((q) => [n.key + q.id, n.props[q.id]])));
  const wires = p.circuit.wires.length;
  for (const to of ['esp32', 'uno', 'pico', 'esp32c3']) {
    const before = p.board, a = pins(), i2c = BOARDS[before].i2c; p.board = to; refitPins(p);
    const b = pins(), moves = new Map([...a].map(([k, v]) => [v, b.get(k)])); BOARDS[to].i2c.forEach((x, i) => moves.set(i2c[i], x));
    followPins(p, moves, before);
    assert.equal(p.circuit.wires.length, wires, to);
    assert.deepEqual(checkCircuit(p).problems.filter((x) => x.level === 'error'), [], to);
  }
});
test('a part can be added to the program with the pin it is wired to', () => {
  const p = sheet([['s', 'servo'], ['b', 'board']], [['s.SIG', 'b.7']]), n = addToProgram(p, 's', 'servo');
  assert.equal(n.props.pin, '7'); assert.ok(check(p).ok); assert.deepEqual(missing(p), []);
});
test('files with a circuit: round trip, old files, bad files', () => {
  const p = structuredClone(EXAMPLES[0].project); assert.equal(parseProject(p).circuit, undefined);
  addFromProgram(p); assert.deepEqual(parseProject(JSON.stringify(p)), JSON.parse(JSON.stringify(p)));
  assert.throws(() => parseProject({ ...p, circuit: { parts: 1 } }), /damaged/);
  const odd = parseProject({ ...p, circuit: { parts: [null, { id: 'a', type: 'constructor' }, { id: 'b', type: 'led', rot: -1 }], wires: [null, { from: ['b', 'A'], to: ['x', 'y'] }] } });
  assert.equal(odd.circuit.parts.length, 1); assert.equal(odd.circuit.parts[0].rot, 3); assert.equal(odd.circuit.wires.length, 0);
});
test('the parts list counts equal parts together', () => {
  const rows = partsList(sheet([['a', 'resistor'], ['b', 'resistor'], ['c', 'resistor', { props: { value: '1 kΩ' } }], ['g', 'gnd']], []));
  assert.deepEqual(rows.map((r) => [r.title, r.value, r.refs]), [['Resistor', '10 kΩ', ['R1', 'R2']], ['Resistor', '1 kΩ', ['R3']]]);
});
test('wires are square, start and end on their pins, and go around parts', () => {
  const [a, b] = routeAll([{ a: { x: 0, y: 0, d: 'r' }, b: { x: 200, y: 0, d: 'l' }, net: 1 }, { a: { x: 0, y: 40, d: 'r' }, b: { x: 200, y: -40, d: 'l' }, net: 2 }], [[60, -30, 120, 30]]);
  for (const w of [a, b]) for (let i = 1; i < w.length; i++) assert.ok(w[i].x === w[i - 1].x || w[i].y === w[i - 1].y);
  assert.deepEqual([a[0], a.at(-1)], [{ x: 0, y: 0 }, { x: 200, y: 0 }]);
  assert.ok(a.some((p) => Math.abs(p.y) >= 30));
});

test('linking the program to another board keeps the wires and needs a shared ground', () => {
  const p = sheet([['b', 'board'], ['m', 'mcu'], ['r', 'resistor']], [['r.A', 'b.4'], ['r.B', 'm.5']]);
  p.circuit.parts[1].props.model = 'esp32c3'; p.patches.main.nodes.push(createNode(p, 'led', 0, 0)); p.patches.main.nodes[0].props.pin = '47';
  const wires = structuredClone(p.circuit.wires);
  assert.ok(says(p, /same ground/));
  assert.equal(linkProgram(p, 'm'), 1);
  assert.equal(p.board, 'esp32c3'); assert.deepEqual(p.circuit.parts.slice(0, 2).map((x) => [x.type, x.props.model]), [['mcu', 'esp32s3'], ['board', undefined]]);
  tidyCircuit(p); assert.deepEqual(p.circuit.wires, wires);
  assert.ok(checkCircuit(p).nets.netOf('m', '5').pins.some((x) => x.pin.gpio === '5')); assert.ok(!checkCircuit(p).nets.netOf('b', '4').pins.some((x) => x.pin.gpio));
  p.circuit.parts[0].type = 'board'; const q = parseProject(JSON.stringify(p)); assert.deepEqual(q.circuit.parts.slice(0, 2).map((x) => x.type), ['board', 'mcu'], 'a file never has two boards with the program');
});
