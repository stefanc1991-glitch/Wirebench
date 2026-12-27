// Circuit blocks: a box on the sheet that holds parts, moves as one, and has pins of its own.
// A part knows its box by part.in. A pin of a box has two ends, one outside (p1) and one inside (p1i), that are always connected.
import { circuitOf, createPart, describePart, eraseWires, nets, tidyCircuit, wireRun } from './circuit.js';
import { newId } from './graph.js';

const byId = (project, id) => circuitOf(project).parts.find((p) => p.id === id);
const holds = (b, [x, y]) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
const middle = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], area = (b) => (b[2] - b[0]) * (b[3] - b[1]);

/** All blocks, the largest first, with their place on the sheet. */
export const blocksOf = (project) => circuitOf(project).parts.filter((p) => p.type === 'block').map((part) => ({ part, box: describePart(project, part).bounds })).sort((a, b) => area(b.box) - area(a.box));
/** The block a part lies in: the smallest around its middle. Where blocks overlap, a part stays with the one it was in. */
export function blockAround(project, part, blocks = blocksOf(project)) {
  const box = describePart(project, part).bounds, at = middle(box);
  let fit = blocks.filter((b) => b.part !== part && holds(b.box, at) && (part.type !== 'block' || area(b.box) > area(box)));
  if (fit.some((b) => b.part.id === part.in)) {
    const within = new Set([part.in]);
    for (const b of blocks) if (within.has(b.part.in)) within.add(b.part.id); // the largest come first, so one round will do
    fit = fit.filter((b) => within.has(b.part.id));
  }
  return fit.at(-1)?.part;
}
/** What you see inside a box is in it. Runs after every change. */
export function settleBlocks(project) {
  const blocks = blocksOf(project), all = circuitOf(project).parts;
  for (const p of [...blocks.map((b) => b.part), ...all.filter((x) => x.type !== 'block')]) {
    const home = blocks.length ? blockAround(project, p, blocks) : null;
    if (home) p.in = home.id; else delete p.in;
  }
}
/** These parts, and everything inside the blocks among them. */
export function withContents(project, ids) {
  const out = new Set(ids), { parts } = circuitOf(project);
  for (let n = -1; n !== out.size;) { n = out.size; for (const p of parts) if (out.has(p.in)) out.add(p.id); }
  return out;
}

/** A box with room for these parts and for pins at both sides: { x, y, w, h }. */
function boxAround(project, ids) {
  const all = circuitOf(project).parts.filter((p) => ids.has(p.id)).map((p) => { const d = describePart(project, p), b = d.bounds; return [Math.min(b[0], ...d.pins.map((q) => q.x)), Math.min(b[1], ...d.pins.map((q) => q.y)), Math.max(b[2], ...d.pins.map((q) => q.x)), Math.max(b[3], ...d.pins.map((q) => q.y))]; });
  const [x0, y0, x1, y1] = [0, 1, 2, 3].map((i) => (i < 2 ? Math.min : Math.max)(...all.map((b) => b[i])));
  const x = Math.floor((x0 - 60) / 10) * 10, y = Math.floor((y0 - 40) / 10) * 10;
  return { x, y, w: Math.ceil((x1 + 60) / 10) * 10 - x, h: Math.ceil((y1 + 40) / 10) * 10 - y };
}
/** Makes the box as large as what's in it. */
export function fitBlock(project, id) {
  const inside = withContents(project, [id]); inside.delete(id);
  if (!inside.size) return;
  const block = byId(project, id), top = block.y;
  Object.assign(block, boxAround(project, inside));
  for (const p of block.pins) if (p.at !== undefined) p.at += top - block.y; // pins stay level with their parts
}

// ------------------------------------------------------------------ pins
const freeName = (part, name) => { const used = new Set(part.pins.map((p) => p.name)); if (!/\d$/.test(name) && !used.has(name)) return name; const stem = name.replace(/\d+$/, ''); let n = Number(name.slice(stem.length)) || 1; while (used.has(stem + n)) n++; return stem + n; };
/** dir is 'in' (on the left) or 'out' (on the right). Returns the new pin. */
export function addBlockPin(project, id, dir, name = dir === 'in' ? 'IN1' : 'OUT1') {
  const part = byId(project, id);
  let n = 1; while (part.pins.some((p) => p.id === 'p' + n)) n++;
  const pin = { id: 'p' + n, name: freeName(part, name.slice(0, 12)), dir };
  part.pins.push(pin);
  return pin;
}
export function removeBlockPin(project, id, pin) { const part = byId(project, id); part.pins = part.pins.filter((p) => p.id !== pin); tidyCircuit(project); }

// ------------------------------------------------------------------ grouping and ungrouping
/** Draws a block around parts that are already there. Every connection that leaves the box gets a pin. Returns the block. */
export function groupIntoBlock(project, chosen) {
  const c = circuitOf(project), ids = withContents(project, chosen), dots = new Set(c.parts.filter((p) => p.type === 'junction').map((p) => p.id));
  if (!ids.size) return null;
  // Corners and dots that only connect chosen parts come along.
  const seen = new Set();
  for (const dot of dots) {
    if (seen.has(dot) || ids.has(dot)) continue;
    const group = new Set([dot]), ends = [];
    for (const d of group) for (const w of c.wires) for (const [me, you] of [[w.from, w.to], [w.to, w.from]]) if (me[0] === d) { if (dots.has(you[0]) && !ids.has(you[0])) group.add(you[0]); else ends.push(you[0]); }
    for (const d of group) seen.add(d);
    if (ends.length && ends.every((e) => ids.has(e))) for (const d of group) ids.add(d);
  }
  const homes = new Set(c.parts.filter((p) => ids.has(p.id) && !ids.has(p.in)).map((p) => p.in));
  const block = createPart(project, 'block', 0, 0, boxAround(project, ids));
  if (homes.size === 1 && [...homes][0]) {
    block.in = [...homes][0];
    for (let child = block, home; (home = byId(project, child.in)); child = home) { // the blocks around it stay larger
      const [x0, y0, x1, y1] = describePart(project, home).bounds, x = Math.min(x0, child.x - 40), y = Math.min(y0, child.y - 40);
      Object.assign(home, { x, y, w: Math.max(x1, child.x + child.w + 40) - x, h: Math.max(y1, child.y + child.h + 40) - y });
    }
  }
  for (const p of c.parts) if (ids.has(p.id) && !ids.has(p.in)) p.in = block.id;
  c.parts.push(block); settleBlocks(project);

  const inside = withContents(project, [block.id]), all = nets(project), center = block.x + block.w / 2, crossing = new Map();
  for (const w of c.wires) {
    if (inside.has(w.from[0]) === inside.has(w.to[0])) continue;
    const net = all.netOf(...w.from);
    crossing.set(net, [...(crossing.get(net) ?? []), w]);
  }
  for (const [net, wires] of crossing) { // one pin for everything that is electrically the same
    const [far, near] = [false, true].map((k) => [...new Map(wires.map((w) => (inside.has(w.from[0]) === k ? w.from : w.to)).map((e) => [e.join('|'), e])).values()]);
    const place = ([p, q]) => all.info.get(p).pins.find((x) => x.id === q), dir = place(far[0]).x < center ? 'in' : 'out';
    const named = (k) => net.pins.find((p) => p.info.box && p.part.type !== 'board' && inside.has(p.part.id) === k)?.pin.name;
    const pin = addBlockPin(project, block.id, dir, named(true) ?? net.rails[0] ?? net.tags[0] ?? named(false));
    pin.at = Math.round((place(near[0]).y - block.y) / 10) * 10; // level with what it goes to
    c.wires = c.wires.filter((w) => !wires.includes(w));
    for (const e of far) c.wires.push({ id: newId('v'), from: e, to: [block.id, pin.id] });
    for (const e of near) c.wires.push({ id: newId('v'), from: [block.id, pin.id + 'i'], to: e });
  }
  tidyCircuit(project);
  return block;
}
/** Takes the box away and leaves its parts, connected as they were. */
export function ungroupBlock(project, id) {
  const c = circuitOf(project), block = byId(project, id), info = describePart(project, block);
  for (const pin of block.pins) {
    const mine = (e) => e[0] === id && (e[1] === pin.id || e[1] === pin.id + 'i');
    const wires = c.wires.filter((w) => mine(w.from) || mine(w.to)), ends = wires.map((w) => (mine(w.from) ? w.to : w.from));
    if (ends.length < 2) { for (const w of wires) eraseWires(project, wireRun(project, w.id).wires); continue; }
    c.wires = c.wires.filter((w) => !wires.includes(w));
    if (ends.length === 2) { c.wires.push({ id: newId('v'), from: ends[0], to: ends[1] }); continue; }
    const at = info.pins.find((q) => q.id === pin.id), dot = createPart(project, 'junction', at.x, at.y);
    c.parts.push(dot);
    for (const e of ends) c.wires.push({ id: newId('v'), from: [dot.id, '1'], to: e });
  }
  for (const p of c.parts) if (p.in === id) { if (block.in) p.in = block.in; else delete p.in; }
  c.parts = c.parts.filter((p) => p !== block);
  tidyCircuit(project);
}
