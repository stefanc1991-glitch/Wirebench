// The circuit sheet: parts, wires between pins, what is connected to what, and whether it matches the program.
import { PARTS, boardPart, otherBoard, namedShape, blockShape } from './parts.js';
import { BOARDS, pinCan } from './boards.js';
import { flatten, newId, createNode, capFor, refitPins } from './graph.js';
import { settleBlocks, withContents } from './blocks.js';

export const emptyCircuit = () => ({ parts: [], wires: [] });
export const circuitOf = (project) => (project.circuit ??= emptyCircuit());

const TURN = { l: 'u', u: 'r', r: 'd', d: 'l', '': '' }, FLIP = { l: 'r', r: 'l', u: 'u', d: 'd', '': '' };
/** Mirror first, then turn in steps of 90° clockwise. */
export function place(part, x, y) {
  if (part.flip) x = -x;
  for (let i = 0; i < (part.rot ?? 0); i++) [x, y] = [-y, x];
  return [part.x + x, part.y + y];
}
const turn = (part, d) => { if (part.flip) d = FLIP[d]; for (let i = 0; i < (part.rot ?? 0); i++) d = TURN[d]; return d; };

/** Everything needed to draw a part and wire it. Pins and bounds are in sheet coordinates. */
export function describePart(project, part) {
  const base = Object.hasOwn(PARTS, part.type) && PARTS[part.type];
  if (!base) return null;
  const def = base.board ? boardPart(project.board) : base.mcu ? otherBoard(part.props.model) : base.block ? { ...base, ...blockShape(part) } : base.named ? { ...base, ...namedShape(base, part.props) } : base;
  const pins = def.pins.map((p) => { const [x, y] = place(part, p.x, p.y); return { ...p, x, y, d: turn(part, p.d) }; });
  const [a, b] = [place(part, def.bounds[0], def.bounds[1]), place(part, def.bounds[2], def.bounds[3])];
  return { ...def, type: part.type, props: def.props ?? [], pins, bounds: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] };
}

const refsInUse = (project, except) => new Set(circuitOf(project).parts.filter((p) => p.id !== except && p.ref).map((p) => p.ref.toUpperCase()));
/** The designator a part of this type gets by itself, such as IC1: the lowest number that isn't in use. */
export function freeRef(project, type, except) {
  const letters = (type === 'board' || type === 'mcu' ? boardPart(project.board) : PARTS[type]).ref;
  if (!letters) return undefined;
  const used = refsInUse(project, except);
  let n = 1; while (used.has(letters + n)) n++;
  return letters + n;
}
/** Gives a part another designator, or its usual one when the text is empty. Returns false when another part has it already. */
export function setRef(project, id, text) {
  const part = circuitOf(project).parts.find((p) => p.id === id), ref = text.replace(/\s+/g, '').slice(0, 12) || freeRef(project, part.type, id);
  if (refsInUse(project, id).has(ref.toUpperCase())) return false;
  part.ref = ref;
  return true;
}

export function createPart(project, type, x, y, extra = {}) {
  const def = type === 'board' ? boardPart(project.board) : PARTS[type];
  const props = Object.fromEntries((def.props ?? []).map((p) => [p.id, p.v]));
  const part = { id: newId('c'), type, x, y, rot: 0, flip: false, ...(type === 'block' && { w: 320, h: 220, pins: [] }), ...extra, props: { ...props, ...extra.props } };
  const ref = part.ref || freeRef(project, type);
  if (ref) part.ref = ref;
  return part;
}

// ------------------------------------------------------------------ which board runs the program
function toOther(project, part) { part.type = 'mcu'; part.props = { model: project.board }; }
export const programBoard = (project) => circuitOf(project).parts.find((p) => p.type === 'board');
/** Runs the program on this board from now on. Wires stay where they are. Returns how many program pins had to move. */
export function linkProgram(project, id) {
  const part = circuitOf(project).parts.find((p) => p.id === id), old = programBoard(project);
  if (part?.type !== 'mcu') return 0;
  if (old) toOther(project, old);
  const { model } = part.props;
  part.type = 'board'; part.props = {};
  if (model === project.board) return 0;
  project.board = model;
  return refitPins(project);
}
export function unlinkProgram(project) { const b = programBoard(project); if (b) toOther(project, b); }

/** Drop wires whose pins are gone, and doubles. Parts get the block they lie in. */
export function tidyCircuit(project) {
  if (!project.circuit) return;
  settleBlocks(project);
  const c = project.circuit, pins = new Map(c.parts.map((p) => [p.id, new Map(describePart(project, p).pins.map((q) => [q.id, q.inner ?? q.id]))])), seen = new Set();
  c.wires = c.wires.filter((w) => {
    const key = [w.from.join('|'), w.to.join('|')].sort().join('>');
    if (!pins.get(w.from[0])?.has(w.from[1]) || !pins.get(w.to[0])?.has(w.to[1]) || (w.from[0] === w.to[0] && pins.get(w.from[0]).get(w.from[1]) === pins.get(w.to[0]).get(w.to[1])) || seen.has(key)) return false;
    return seen.add(key);
  });
}

/** A wire with the pieces it continues in: corners are junctions where just two wires meet. */
export function wireRun(project, id) {
  const c = circuitOf(project), wires = new Set([id]), corners = new Set(), dots = new Set(c.parts.filter((p) => p.type === 'junction').map((p) => p.id));
  const at = (part) => c.wires.filter((w) => w.from[0] === part || w.to[0] === part);
  for (const wid of wires) {
    const w = c.wires.find((x) => x.id === wid);
    for (const [part] of w ? [w.from, w.to] : []) if (dots.has(part) && !corners.has(part) && at(part).length === 2) { corners.add(part); at(part).forEach((x) => wires.add(x.id)); }
  }
  return { wires, corners };
}
/** Removes wires, and the corners and dots that nothing is connected to any more. */
export function eraseWires(project, ids) {
  const c = circuitOf(project), had = new Set(c.wires.flatMap((w) => (ids.has(w.id) ? [w.from[0], w.to[0]] : [])));
  c.wires = c.wires.filter((w) => !ids.has(w.id));
  const used = new Set(c.wires.flatMap((w) => [w.from[0], w.to[0]]));
  c.parts = c.parts.filter((p) => p.type !== 'junction' || used.has(p.id) || !had.has(p.id));
}
/** Removes parts with their wires, and a block with everything in it. Removing a corner makes its two wires one again. */
export function eraseParts(project, ids) {
  ids = withContents(project, ids);
  const c = circuitOf(project), touches = (w, id) => w.from[0] === id || w.to[0] === id;
  for (const p of c.parts) {
    if (!ids.has(p.id) || p.type !== 'junction') continue;
    const mine = c.wires.filter((w) => touches(w, p.id)), [a, b] = mine.map((w) => (w.from[0] === p.id ? w.to : w.from));
    if (mine.length === 2 && !ids.has(a[0]) && !ids.has(b[0])) c.wires = [...c.wires.filter((w) => !mine.includes(w)), { id: newId('v'), from: a, to: b }];
  }
  eraseWires(project, new Set(c.wires.filter((w) => ids.has(w.from[0]) || ids.has(w.to[0])).flatMap((w) => [...wireRun(project, w.id).wires])));
  c.parts = c.parts.filter((p) => !ids.has(p.id));
}
/** Puts a supply symbol or label next to a pin, on the free side of it. */
export function wayOut(project, part, [id, pin]) {
  const others = circuitOf(project).parts, q = describePart(project, others.find((p) => p.id === id)).pins.find((x) => x.id === pin);
  const [dx, dy] = { l: [-1, 0], r: [1, 0], u: [0, -1], d: [0, 1], '': [0, 0] }[q.d], tag = part.type === 'tag', up = part.type === 'gnd' ? 1 : -1;
  if (tag) part.flip = q.d === 'l';
  for (let k = 1; k <= 6; k++) {
    const far = 20 * k;
    // Symbols stay upright: ground points down, a supply up.
    if (tag) [part.x, part.y] = [q.x + (dx || (dy ? 0 : 1)) * far, q.y + dy * far];
    else [part.x, part.y] = dy === up || !dx ? [q.x + (dy === -up ? 20 : 0), q.y + up * (dy === -up ? 20 : far)] : [q.x + dx * far, q.y + up * 20];
    const b = describePart(project, part).bounds;
    if (!others.some((p) => { const a = describePart(project, p).bounds; return p.type !== 'junction' && p.type !== 'block' && a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]; })) return;
  }
}

export function parseCircuit(project) {
  const c = project.circuit;
  if (c === undefined) return;
  if (!c || !Array.isArray(c.parts) || !Array.isArray(c.wires)) throw new Error('This project file is damaged.');
  const okId = (s) => typeof s === 'string' && /^[\w-]+$/.test(s), seen = new Set();
  const parts = c.parts.filter((p) => p && okId(p.id) && !seen.has(p.id) && seen.add(p.id) && Object.hasOwn(PARTS, p.type)).map((p) => {
    const q = { id: p.id, type: p.type, x: Number(p.x) || 0, y: Number(p.y) || 0, rot: ((Math.trunc(Number(p.rot)) || 0) % 4 + 4) % 4, flip: !!p.flip, props: {} };
    for (const d of PARTS[p.type].props ?? []) { const v = p.props?.[d.id]; q.props[d.id] = v === undefined || (d.options && !d.options.some(([o]) => o === v)) ? d.v : String(v); }
    for (const k of ['ref', 'label', 'node', 'in']) if (p[k] !== undefined) q[k] = String(p[k]);
    if (p.type === 'block') {
      const ids = new Set(), size = (v, d) => Math.min(20000, Math.max(80, Math.round((Number(v) || d) / 10) * 10));
      Object.assign(q, { rot: 0, flip: false, w: size(p.w, 320), h: size(p.h, 220) });
      q.pins = (Array.isArray(p.pins) ? p.pins : []).filter((x) => x && /^p\d+$/.test(x.id) && !ids.has(x.id) && ids.add(x.id)).map((x) => ({ id: x.id, name: String(x.name ?? '').slice(0, 14) || x.id, dir: x.dir === 'out' ? 'out' : 'in', ...(Number.isFinite(x.at) && { at: Math.round(x.at / 10) * 10 }) }));
    }
    return q;
  });
  for (const extra of parts.filter((p) => p.type === 'board').slice(1)) toOther(project, extra);
  const end = (e) => Array.isArray(e) && e.length === 2 && e.every((s) => typeof s === 'string');
  project.circuit = { parts, wires: c.wires.filter((w) => w && end(w.from) && end(w.to)).map((w) => ({ id: okId(w.id) ? w.id : newId('v'), from: w.from, to: w.to })) };
  tidyCircuit(project);
}

// ------------------------------------------------------------------ what is connected to what
/** Groups pins that are electrically the same. netOf(partId, pinId) gives { name, pins, rail }. */
export function nets(project) {
  const { parts, wires } = circuitOf(project), up = new Map();
  const find = (k) => { let r = k; while (up.get(r) !== r) r = up.get(r); while (up.get(k) !== r) { const n = up.get(k); up.set(k, r); k = n; } return r; };
  const add = (k) => { if (!up.has(k)) up.set(k, k); return k; }, join = (a, b) => up.set(find(add(a)), find(add(b)));
  const info = new Map(parts.map((p) => [p.id, describePart(project, p)])), byId = new Map(parts.map((p) => [p.id, p]));
  for (const p of parts) for (const q of info.get(p.id).pins) {
    const k = add(`${p.id}|${q.id}`), d = info.get(p.id);
    if (q.inner) join(k, `${p.id}|${q.inner}`); // both ends of a block's pin
    if (d.rail) join(k, 'rail:' + d.rail);
    if (d.tag) join(k, 'tag:' + p.props.value.trim());
    if (p.type === 'board' && q.k === 'rail') join(k, 'rail:' + q.name);
  }
  for (const w of wires) join(w.from.join('|'), w.to.join('|'));
  const groups = new Map();
  for (const k of up.keys()) {
    const r = find(k);
    if (!groups.has(r)) groups.set(r, { id: r, pins: [], rails: [], tags: [] });
    const g = groups.get(r);
    if (k.startsWith('rail:')) g.rails.push(k.slice(5));
    else if (k.startsWith('tag:')) g.tags.push(k.slice(4));
    else { const i = k.indexOf('|'), part = byId.get(k.slice(0, i)); g.pins.push({ part, pin: info.get(part.id).pins.find((q) => q.id === k.slice(i + 1)), info: info.get(part.id) }); }
  }
  let n = 0;
  const list = [...groups.values()];
  for (const g of list) {
    g.rails.sort((a, b) => (a === 'VCC') - (b === 'VCC')); // VCC tied to 5 V is called 5 V
    const gpio = g.pins.find((p) => p.pin.gpio);
    g.wired = g.pins.filter((p) => !p.info.plain && !p.pin.inner).length > 1 || (g.rails.length > 0 && g.pins.some((p) => !p.info.plain && p.part.type !== 'board'));
    g.name = g.rails[0] ?? g.tags[0] ?? (gpio ? `Pin ${gpio.pin.name}` : null) ?? (g.wired ? `Wire ${++n}` : '');
  }
  return { list, info, netOf: (part, pin) => (up.has(`${part}|${pin}`) ? groups.get(find(`${part}|${pin}`)) : null) };
}

const SUPPLY = ['3V3', '5V', 'VCC'];
/** Board pins that can be reached from a net, going through resistors but never through a supply. */
function boardPins(net, all) {
  const seen = new Set(), found = new Set(), todo = [net];
  while (todo.length) {
    const g = todo.pop();
    if (!g || seen.has(g) || g.rails.length) continue;
    seen.add(g);
    for (const { part, pin } of g.pins) {
      if (pin.gpio) found.add(pin.gpio);
      if (part.type === 'resistor') todo.push(all.netOf(part.id, pin.id === 'A' ? 'B' : 'A'));
    }
  }
  return found;
}

// ------------------------------------------------------------------ the link with the program
/** Program node type -> the part that stands for it, and which part pins may carry each of the node's pins. */
export const LINKS = {
  button: { parts: ['pushbutton'], pins: { pin: ['A', 'B'] } },
  digitalIn: { parts: ['sensor', 'switch'], pins: { pin: ['OUT', 'A', 'B'] } },
  analogIn: { parts: ['pot', 'ldr', 'thermistor', 'sensor'], pins: { pin: ['W', 'OUT', 'A', 'B'] } },
  distance: { parts: ['ultrasonic'], pins: { trig: ['TRIG'], echo: ['ECHO'] } },
  dht: { parts: ['dht'], pins: { pin: ['DATA'] } },
  led: { parts: ['led'], pins: { pin: ['A', 'K'] } }, dimmer: { parts: ['led'], pins: { pin: ['A', 'K'] } },
  relay: { parts: ['relay'], pins: { pin: ['IN'] } }, servo: { parts: ['servo'], pins: { pin: ['SIG'] } },
  buzzer: { parts: ['buzzer'], pins: { pin: ['+', '−'] } }, strip: { parts: ['strip'], pins: { pin: ['DIN'] } },
  lcd: { parts: ['lcd'], pins: {}, i2c: { SDA: 0, SCL: 1 } },
};
const nameOf = (n) => [...n.trail, n.label || n.def.title].join(' › ');
export const hardware = (flat) => flat.nodes.filter((n) => Object.hasOwn(LINKS, n.type));

/** Which program node a part stands for. Follows nodes that were moved into a node of their own. */
export function linkedNode(flat, part) {
  if (!part.node) return null;
  const fits = (n) => LINKS[n?.type]?.parts.includes(part.type);
  const exact = flat.byKey.get(part.node);
  if (exact) return fits(exact) ? exact : null;
  const same = flat.nodes.filter((n) => n.id === part.node.split('/').at(-1) && fits(n));
  return same.length === 1 ? same[0] : null;
}
export function missing(project, flat = flatten(project)) {
  const have = new Set(circuitOf(project).parts.map((p) => linkedNode(flat, p)?.key));
  return hardware(flat).filter((n) => !have.has(n.key));
}

/** Set the pin of a program node, also when it sits inside a custom node (then on that copy only). */
export function setNodePin(project, key, prop, pin) {
  const ids = key.split('/'), node = project.patches[project.main].nodes.find((n) => n.id === ids[0]);
  if (!node) return;
  node.props[ids.length === 1 ? prop : `${ids.slice(1).join('/')}:${prop}`] = pin;
}

/** Problems on the sheet. A fix is { label, key, prop, pin }: change the program to match the wiring. */
const I2C_PARTS = ['lcd', 'oled', 'oled91', 'oled96', 'rtc'];
export function checkCircuit(project, flat = flatten(project)) {
  const { parts } = circuitOf(project), all = nets(project), out = [], board = BOARDS[project.board], low = board.family !== 'avr';
  const say = (level, part, msg, fix) => out.push({ level, part: part.id, msg, fix });
  const called = (p) => p.label || p.ref || PARTS[p.type].title;
  const wired = new Set(circuitOf(project).wires.flatMap((w) => [w.from[0], w.to[0]]));

  for (const g of all.list) {
    const rails = new Set(g.rails), first = g.pins.find((p) => !p.info.plain && !p.info.block && p.part.type !== 'board') ?? g.pins.find((p) => p.part.type !== 'board') ?? g.pins[0];
    if (rails.has('GND') && SUPPLY.some((r) => rails.has(r))) say('error', first.part, `Short circuit: ${SUPPLY.find((r) => rails.has(r))} is connected straight to ground.`);
    else if (rails.has('3V3') && rails.has('5V')) say('error', first.part, '3.3 V and 5 V are connected to each other.');
    const gpios = g.pins.filter((p) => p.pin.gpio);
    if (low && rails.has('5V') && gpios.length) say('error', gpios[0].part, `Pin ${gpios[0].pin.name} is connected to 5 V, but this board’s pins can take 3.3 V at most.`);
    // Only things that use power hang on VCC, so nothing can be feeding it.
    if (rails.size === 1 && rails.has('VCC') && g.pins.some((p) => p.pin.k === 'power') && g.pins.every((p) => p.info.plain || p.info.block || p.pin.k === 'power' || ['resistor', 'capacitor', 'elco', 'led'].includes(p.part.type))) say('warn', g.pins.find((p) => p.part.type === 'vcc').part, 'Nothing gives power to VCC yet. Connect one VCC symbol to a battery, to 5 V or to 3.3 V.');
    const drivers = g.pins.filter((p) => p.pin.k === 'out');
    if (drivers.length > 1) say('error', drivers[1].part, `Two outputs are connected to each other: ${called(drivers[0].part)} and ${called(drivers[1].part)}.`);
    if (low && gpios.length) for (const { part, pin } of g.pins) {
      const i2c5 = pin.id === 'SDA' && I2C_PARTS.includes(part.type) && all.netOf(part.id, 'VCC')?.rails.includes('5V');
      if (pin.k === '5v' && !g.pins.some((p) => p.part.type === 'resistor')) say('error', part, `${pin.name} gives 5 V, too much for pin ${gpios[0].pin.name}. Put a 1 kΩ resistor in between, and 2 kΩ from the board pin to ground.`);
      if (i2c5) say('warn', part, part.type === 'lcd' ? 'On 5 V, most of these displays pull SDA and SCL up to 5 V. A level shifter keeps your board’s 3.3 V pins safe.' : 'On 5 V, this module may pull SDA and SCL up to 5 V, too much for this board’s pins. It works on 3.3 V too, so connect VCC to 3.3 V.');
    }
    if (gpios.length && !g.rails.length) for (const { part } of g.pins) if (part.type === 'motor') say('error', part, 'A motor draws too much current for a board pin. Use a motor driver or a MOSFET.');
  }
  // An output that is tied to a supply, or to another output, can damage the pin.
  const mcu = parts.find((p) => p.type === 'board');
  if (mcu) for (const n of flat.nodes) for (const q of n.def.props ?? []) {
    const pin = q.kind === 'pin' && all.info.get(mcu.id).pins.find((x) => x.gpio === n.props[q.id]);
    if (!pin || !['out', 'pwm'].includes(capFor(n.type, q, n, project.board))) continue;
    const g = all.netOf(mcu.id, pin.id), rival = g.pins.find((x) => x.pin.k === 'out'), name = [...n.trail, n.label || n.def.title].join(' › ');
    if (g.rails.length) say('error', mcu, `Pin ${pin.name} is an output of “${name}”, but it is connected straight to ${{ GND: 'ground', '3V3': '3.3 V', '5V': '5 V' }[g.rails[0]] ?? g.rails[0]}.`);
    else if (rival) say('error', mcu, `Pin ${pin.name} is an output of “${name}”, but ${called(rival.part)} drives it too. Set the pin to read, or change the wire.`);
  }
  // A pin of a block passes a connection on, but is nothing to be connected to by itself.
  const loose = (g) => !g.rails.length && g.pins.filter((p) => !p.info.block).length < 2;
  for (const p of parts) {
    const d = all.info.get(p.id);
    if (p.type === 'led') {
      const [a, k] = ['A', 'K'].map((x) => all.netOf(p.id, x)), feeds = (g) => g.rails.length > 0 || g.pins.some((x) => x.pin.gpio);
      if (feeds(a) && feeds(k) && ![a, k].some((g) => !g.rails.length && g.pins.some((x) => x.part.type === 'resistor'))) say('error', p, 'This LED has no resistor. Put about 220 Ω in line with it.');
      if (a.rails.includes('GND') || k.rails.some((r) => SUPPLY.includes(r))) say('warn', p, 'This LED looks reversed: current flows from A to K.');
    }
    if (p.type === 'ips154' && all.netOf(p.id, 'VCC').rails.includes('5V')) say('error', p, 'This display is made for 3.3 V. Connect VCC to 3.3 V, not to 5 V.');
    if (p.type === 'mcu' && wired.has(p.id)) {
      if (!d.pins.some((q) => q.k === 'gnd' && !loose(all.netOf(p.id, q.id)))) say('warn', p, 'Connect GND too. Boards that share signals need the same ground.');
    } else if (d.box && p.type !== 'board' && wired.has(p.id)) {
      const bare = d.pins.filter((q) => (q.k === 'power' || q.k === 'gnd') && loose(all.netOf(p.id, q.id)));
      if (bare.length) say('warn', p, `${[...new Set(bare.map((q) => q.name))].join(' and ')} ${bare.length > 1 ? 'aren’t' : 'isn’t'} connected yet.`);
    }
    if (!p.node) continue;
    const n = linkedNode(flat, p);
    if (!n) { say('warn', p, 'The program node this part belonged to is gone.'); continue; }
    const link = LINKS[n.type];
    for (const [prop, ends] of Object.entries(link.pins)) {
      const want = n.props[prop], got = new Set(ends.filter((e) => d.pins.some((q) => q.id === e)).flatMap((e) => [...boardPins(all.netOf(p.id, e), all)]));
      if (got.has(want)) continue;
      const pinName = (id) => board.pins.find((q) => q.id === id)?.name ?? id;
      const what = n.def.props.filter((q) => q.kind === 'pin').length > 1 ? `${ends[0]}: ` : '';
      if (!got.size) { say('warn', p, `${what}not connected to the board yet. The program uses pin ${pinName(want)}.`); continue; }
      const [to] = got, propDef = n.def.props.find((q) => q.id === prop), ok = pinCan(board.pins.find((q) => q.id === to), capFor(n.type, propDef, n, project.board));
      say('error', p, `${what}wired to pin ${pinName(to)}, but the program uses pin ${pinName(want)}.${ok ? '' : ` Pin ${pinName(to)} can’t do this job, so change the wire.`}`, ok ? { label: `Use pin ${pinName(to)} in the program`, key: n.key, prop, pin: to } : undefined);
    }
    for (const [end, i] of Object.entries(link.i2c ?? {})) {
      const got = boardPins(all.netOf(p.id, end), all);
      if (!got.has(board.i2c[i])) say(got.size ? 'error' : 'warn', p, `${end} goes to pin ${board.pins.find((q) => q.id === board.i2c[i])?.name} on this board.`);
    }
  }
  return { problems: out, nets: all };
}

// ------------------------------------------------------------------ drawing the program's parts
/** A ready-made bit of circuit for each program node, drawn to the right of the board. Ends named "@prop" go to the board. */
function recipe(n, board) {
  const low = board.family !== 'avr', logic = low ? 'v33' : 'v5', name = { label: [...n.trail, n.label].filter(Boolean).join(' ') || undefined, node: n.key };
  const threePin = (type, supply, props, sig) => { // supply, signal and ground on rows -20, 0, 20
    const pins = PARTS[type].pins, half = -pins[0].x, y = (id) => pins.find((p) => p.id === id).y, dy = -y(sig), power = pins.find((p) => p.k === 'power').id;
    return { parts: { m: [type, half + 60, dy, { ...name, props }], v: [supply, 20, y(power) + dy - 10], g: ['gnd', 20, y('GND') + dy + 10] }, wires: ['m.' + power + ' v.1', 'm.GND g.1', `m.${sig} @pin`], top: -70, bottom: 60 };
  };
  switch (n.type) {
    case 'button': return { parts: { m: ['pushbutton', 60, 0, name], g: ['gnd', 120, 10] }, wires: ['m.A @pin', 'm.B g.1'], top: -50, bottom: 40 };
    case 'digitalIn': return threePin('sensor', logic, { value: n.label || 'Sensor' }, 'OUT');
    case 'analogIn': return { parts: { m: ['pot', 60, 0, { ...name, rot: 1 }], v: [logic, 60, -50], g: ['gnd', 60, 50] }, wires: ['m.W @pin', 'm.A v.1', 'm.B g.1'], top: -90, bottom: 80 };
    case 'dht': return threePin('dht', logic, { value: n.props.model }, 'DATA');
    case 'relay': return threePin('relay', 'v5', {}, 'IN');
    case 'servo': return threePin('servo', 'v5', {}, 'SIG');
    case 'strip': { const h = -PARTS.strip.pins[0].x; return { parts: { r: ['resistor', 60, 0, { props: { value: '330 Ω' } }], m: ['strip', h + 150, 0, { ...name, props: { value: `${n.props.count} LEDs` } }], v: ['v5', 130, -30], g: ['gnd', 130, 30] }, wires: ['r.A @pin', 'r.B m.DIN', 'm.5V v.1', 'm.GND g.1'], top: -70, bottom: 60 }; }
    case 'buzzer': return { parts: { m: ['buzzer', 60, 0, name], g: ['gnd', 120, 10] }, wires: ['m.+ @pin', 'm.− g.1'], top: -50, bottom: 40 };
    case 'led': case 'dimmer': {
      const sink = n.props.active === 'low';
      return { parts: { r: ['resistor', 60, 0, { props: { value: '220 Ω' } }], m: ['led', 160, 0, { ...name, flip: sink }], g: sink ? [logic, 220, -10] : ['gnd', 220, 10] }, wires: ['r.A @pin', `r.B m.${sink ? 'K' : 'A'}`, `m.${sink ? 'A' : 'K'} g.1`], top: -50, bottom: 40 };
    }
    case 'distance': {
      const h = -PARTS.ultrasonic.pins[0].x, x = low ? h + 190 : h + 60;
      const both = { m: ['ultrasonic', x, 10, name], v: ['v5', x - h - 20, -30], g: ['gnd', x - h - 20, 50] }, common = ['m.VCC v.1', 'm.GND g.1', 'm.TRIG @trig'];
      return low ? { parts: { ...both, r1: ['resistor', 110, 20, { props: { value: '1 kΩ' } }], r2: ['resistor', 50, 70, { rot: 1, props: { value: '2 kΩ' } }], g2: ['gnd', 50, 120] }, wires: [...common, 'm.ECHO r1.B', 'r1.A r2.A', 'r2.A @echo', 'r2.B g2.1'], top: -70, bottom: 150 }
        : { parts: both, wires: [...common, 'm.ECHO @echo'], top: -70, bottom: 80 };
    }
    case 'lcd': { const h = -PARTS.lcd.pins[0].x; return { parts: { m: ['lcd', h + 60, 10, name], v: ['v5', 20, -30], g: ['gnd', 20, 50] }, wires: ['m.VCC v.1', 'm.GND g.1', 'm.SDA @sda', 'm.SCL @scl'], top: -70, bottom: 80 }; }
  }
}

/** Put every program part that isn't on the sheet yet next to the board, wired to its pins. Returns the new part ids. */
export function addFromProgram(project, only = null) {
  const c = circuitOf(project), flat = flatten(project), board = BOARDS[project.board];
  let mcu = programBoard(project);
  const added = [], put = (part) => { c.parts.push(part); added.push(part.id); return part; };
  const todo = missing(project, flat).filter((n) => !only || n.key === only);
  if (!todo.length) return added;
  if (!mcu) { // a board of the right kind that is already there will do
    mcu = c.parts.find((p) => p.type === 'mcu' && p.props.model === project.board);
    if (mcu) linkProgram(project, mcu.id);
  }
  if (!mcu) {
    const right = Math.max(-300, ...c.parts.map((p) => describePart(project, p).bounds[2]));
    mcu = put(createPart(project, 'board', c.parts.length ? right + 700 : 0, 0));
  }
  const d = describePart(project, mcu), gpio = (id) => d.pins.find((p) => p.gpio === id);
  const [x0, , x1] = d.bounds, mid = (x0 + x1) / 2;
  const pinFor = (n, end) => (end === 'sda' ? board.i2c[0] : end === 'scl' ? board.i2c[1] : n.props[end]);
  const jobs = todo.map((n) => { const r = recipe(n, board), first = r.wires.map((w) => w.split('@')[1]).find(Boolean); return { n, r, at: gpio(pinFor(n, first)) }; });
  for (const side of [-1, 1]) {
    const mine = jobs.filter((j) => (j.at && j.at.x < mid ? -1 : 1) === side).sort((a, b) => (a.at?.y ?? 0) - (b.at?.y ?? 0));
    // Parts already on this side keep their place: new ones go below them.
    const near = c.parts.filter((p) => p !== mcu).map((p) => describePart(project, p).bounds).filter((b) => (side < 0 ? b[0] < x0 : b[2] > x1));
    const total = mine.reduce((s, j) => s + j.r.bottom - j.r.top + 20, 0);
    let y = near.length ? Math.max(...near.map((b) => b[3])) + 60 : Math.round((mcu.y - total / 2) / 20) * 20;
    for (const { n, r } of mine) {
      const row = Math.round((y - r.top) / 10) * 10, ids = {};
      for (const [k, [type, x, dy, extra = {}]] of Object.entries(r.parts)) {
        const rot = extra.rot ?? 0, flip = !!extra.flip;
        const clean = Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined));
        ids[k] = put(createPart(project, type, (side < 0 ? x0 : x1) + side * (150 + x), row + dy, { ...clean, rot: side < 0 ? (4 - rot) % 4 : rot, flip: side < 0 && !PARTS[type].rail ? !flip : flip })).id;
      }
      const end = (s) => { if (s[0] === '@') return [mcu.id, gpio(pinFor(n, s.slice(1)))?.id]; const i = s.indexOf('.'); return [ids[s.slice(0, i)], s.slice(i + 1)]; };
      for (const w of r.wires) { const [a, b] = w.split(' ').map(end); if (a[1] && b[1]) c.wires.push({ id: newId('v'), from: a, to: b }); }
      y = row + r.bottom + 20;
    }
  }
  tidyCircuit(project);
  return added;
}

/** The other way round: a program node for a part, using the pin it is wired to. Returns the new node, or null. */
export function nodeTypesFor(part) { return Object.keys(LINKS).filter((t) => LINKS[t].parts.includes(part.type)); }
export function addToProgram(project, partId, type) {
  const part = circuitOf(project).parts.find((p) => p.id === partId), all = nets(project), main = project.patches[project.main], info = describePart(project, part);
  const node = createNode(project, type, 60, Math.max(60, ...main.nodes.map((n) => n.y + 200)));
  for (const [prop, ends] of Object.entries(LINKS[type].pins)) {
    const [pin] = ends.filter((e) => info.pins.some((q) => q.id === e)).flatMap((e) => [...boardPins(all.netOf(part.id, e), all)]);
    if (pin) node.props[prop] = pin;
  }
  if (part.label) node.label = part.label;
  main.nodes.push(node);
  part.node = node.id;
  return node;
}

/** After a board switch: wires that carried a program pin follow it to its new place. moves: Map of old pin -> new pin. */
export function followPins(project, moves, before) {
  const c = project.circuit;
  if (!c) return;
  const now = new Map(boardPart(project.board).pins.filter((p) => p.gpio).map((p) => [p.gpio, p.id]));
  const boards = new Set(c.parts.filter((p) => p.type === 'board').map((p) => p.id)), old = new Map(boardPart(before).pins.filter((p) => p.gpio).map((p) => [p.id, p.gpio]));
  for (const w of c.wires) for (const e of [w.from, w.to]) if (boards.has(e[0]) && old.has(e[1])) { const g = old.get(e[1]); e[1] = now.get(moves.get(g) ?? g) ?? 'gone'; }
  tidyCircuit(project);
}

// ------------------------------------------------------------------ lists
export function partsList(project) {
  const rows = new Map();
  for (const p of circuitOf(project).parts) {
    const d = describePart(project, p);
    if (d.plain || d.block) continue;
    const value = p.type === 'led' ? p.props.value : p.props.value ?? '', key = p.type + '|' + value;
    if (!rows.has(key)) rows.set(key, { title: d.title, value, refs: [], ids: [] });
    rows.get(key).refs.push(p.ref ?? ''); rows.get(key).ids.push(p.id);
  }
  return [...rows.values()];
}
