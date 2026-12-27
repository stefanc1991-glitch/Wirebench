// The circuit sheet: place parts, connect their pins, see what belongs to the program.
import { h, $, icon, fill } from './dom.js';
import { store, shown, edit, changed, reveal, revealPart, setView } from './store.js';
import { newId, createNode } from '../core/graph.js';
import { PART_LIST, PARTS } from '../core/parts.js';
import { circuitOf, createPart, describePart, addFromProgram, addToProgram, nodeTypesFor, linkedNode, hardware, setNodePin, programBoard, partsList, LINKS, wireRun, eraseWires, eraseParts, linkProgram, unlinkProgram, setRef } from '../core/circuit.js';
import { blocksOf, blockAround, withContents, fitBlock, addBlockPin, removeBlockPin, groupIntoBlock, ungroupBlock } from '../core/blocks.js';
import { BOARDS, voltsOf } from '../core/boards.js';
import { toText } from '../core/types.js';
import { NODES } from '../core/nodes.js';
import { routeAll } from '../core/route.js';
import { makeViewport, track } from './viewport.js';
import { initTools, toolDown, toolsRedrawn, stopWire } from './tools.js';
import { openList, closePalette } from './palette.js';
import { toast } from './toast.js';

const GRID = 10;
export const snap = (v) => Math.round(v / GRID) * GRID;
const NET_COLORS = ['var(--n1)', 'var(--n2)', 'var(--n3)', 'var(--n4)', 'var(--n5)', 'var(--n6)'];
const RAIL_COLORS = { GND: 'var(--ink)', '3V3': 'var(--v33)', '5V': 'var(--v5)', VCC: 'var(--vcc)' };
let vp, surface, svg, dragWire = null, lights = [], meters = [], tab = 'parts', target = null;

const circuit = () => circuitOf(store.project);
export const partById = (id) => circuit().parts.find((p) => p.id === id);
const info = (part) => describePart(store.project, part);
export const selectParts = (ids, wire = null) => { store.sheet.selected = new Set(ids); store.sheet.wire = wire; changed({ selection: true }); };
export const nameOf = (p) => p.label || (p.type === 'custom' || p.type === 'sensor' ? p.props.value : '') || info(p).title;

export function initSheet() {
  surface = $('sheet'); svg = $('sheet-svg');
  vp = makeViewport(surface, svg);
  initTools(vp);
  surface.addEventListener('pointerdown', down);
  surface.addEventListener('dblclick', (e) => {
    if (e.target.closest('.hud, .palette, .pin') || surface.dataset.tool !== 'select') return;
    const wire = e.target.closest('.net'), part = e.target.closest('.part');
    if (part && !e.target.closest('.frame')) { $('sheet-inspector').querySelector('input')?.focus(); return; }
    if (wire) { const at = vp.toLocal(e.clientX, e.clientY); edit(() => splitWire(wire.dataset.wire, at)); return; }
    openParts(e.clientX, e.clientY);
  });
  surface.addEventListener('pointerover', (e) => glow(e.target.closest?.('.net')?.dataset.net ?? e.target.closest?.('.pin')?.dataset.net));
  surface.addEventListener('pointerleave', () => glow(null));
}
let glowing = null;
function glow(net) { if (net === glowing) return; glowing = net; for (const g of svg.querySelectorAll('[data-net]')) g.classList.toggle('glow', !!net && g.dataset.net === net); }

export function fitSheet() {
  const all = circuit().parts.map((p) => { const d = info(p); return [Math.min(d.bounds[0], ...d.pins.map((q) => q.x)), d.bounds[1] - 24, Math.max(d.bounds[2], ...d.pins.map((q) => q.x)), d.bounds[3] + 24]; });
  vp.fitBox(all.length ? [0, 1, 2, 3].map((i) => (i < 2 ? Math.min : Math.max)(...all.map((b) => b[i]))) : null, 1.3, 70);
}
export const zoomSheet = (k) => vp.zoom(k);
export function showPart(id) { const p = partById(id); if (!p) return; const b = info(p).bounds; vp.center((b[0] + b[2]) / 2, (b[1] + b[3]) / 2); }

// ------------------------------------------------------------------ drawing
export function renderSheet() {
  const { parts, wires } = circuit(), { result, missing } = store.sheet, all = result.nets, level = new Map(), focus = document.activeElement?.dataset?.id;
  for (const x of result.problems) if (level.get(x.part) !== 'error') level.set(x.part, x.level);
  const live = new Map(parts.map((p) => [p.id, info(p)]));
  const ends = new Map();
  for (const w of wires) for (const e of [w.from, w.to]) ends.set(e.join('|'), (ends.get(e.join('|')) ?? 0) + 1);
  let k = 0;
  const colors = new Map(all.list.filter((g) => g.wired || g.pins.length > 1).map((g) => [g.id, g.rails.length ? RAIL_COLORS[g.rails[0]] : NET_COLORS[k++ % NET_COLORS.length]]));
  const at = (e) => live.get(e[0]).pins.find((p) => p.id === e[1]);
  // A wire goes around a block unless one of its ends is inside.
  const blocks = parts.filter((p) => p.type === 'block'), inBox = (q, r) => q.x > r[0] && q.x < r[2] && q.y > r[1] && q.y < r[3];
  const drawn = wires.map((w) => ({ w, a: at(w.from), b: at(w.to), net: all.netOf(...w.from)?.id })).filter((x) => x.a && x.b);
  for (const x of drawn) x.walls = blocks.map((p) => live.get(p.id).bounds).filter((r) => !inBox(x.a, r) && !inBox(x.b, r));
  // Short, straight wires first: they have the least room to move.
  const order = [...drawn].sort((x, y) => Math.abs(x.a.x - x.b.x) + Math.abs(x.a.y - x.b.y) - Math.abs(y.a.x - y.b.x) - Math.abs(y.a.y - y.b.y));
  const boxes = parts.filter((p) => p.type !== 'junction' && p.type !== 'block').flatMap((p) => { // parts, and the text beside upright ones
    const d = live.get(p.id), b = d.bounds;
    if (d.plain || !isUpright(d)) return [b];
    const y = (b[1] + b[3]) / 2, right = !d.pins.some((q) => q.d === 'r');
    return [b, right ? [b[2], y - 14, b[2] + 55, y + 16] : [b[0] - 55, y - 14, b[0], y + 16]];
  });
  const inward = { l: [18, 0], r: [-18, 0], u: [0, 18], d: [0, -18], '': [0, 0] };
  const leads = parts.flatMap((p) => live.get(p.id).pins.map((q) => ({ p: { x: q.x, y: q.y }, q: { x: q.x + inward[q.d][0], y: q.y + inward[q.d][1] }, net: all.netOf(p.id, q.id)?.id })));
  const paths = routeAll(order, boxes, leads), marked = store.sheet.wire && all.netOf(...(wires.find((w) => w.id === store.sheet.wire)?.from ?? []))?.id;
  const nets = order.map(({ w, net }, i) => {
    const d = 'M' + paths[i].map((p) => `${p.x} ${p.y}`).join('L');
    return h('g', { class: `net${store.sheet.wire === w.id ? ' sel' : net === marked ? ' same' : ''}`, 'data-wire': w.id, 'data-net': net, style: { '--c': colors.get(net) ?? NET_COLORS[0] } }, h('path', { d, class: 'hit' }), h('path', { d, class: 'line' }));
  });
  lights = []; meters = [];
  const corner = (id, n) => n === 2 && partById(id).type === 'junction';
  const dots = [...ends].filter(([e, n]) => n > 1 && !corner(e.split('|')[0], n)).map(([e]) => { const i = e.indexOf('|'), p = at([e.slice(0, i), e.slice(i + 1)]); return p && h('circle', { cx: p.x, cy: p.y, r: 4, class: 'joint', style: { '--c': colors.get(all.netOf(e.slice(0, i), e.slice(i + 1))?.id) ?? 'var(--ink)' } }); }).filter(Boolean);
  const frames = blocksOf(store.project).map(({ part }) => frameEl(part, live.get(part.id)));
  svg.replaceChildren(h('g', {}, frames), h('g', {}, nets), h('g', {}, blocks.map((p) => portsEl(p, live.get(p.id), ends, all)), parts.filter((p) => p.type !== 'block').map((p) => partEl(p, live.get(p.id), ends, all, level.get(p.id)))), h('g', { class: 'joints' }, dots), h('g', { id: 'wire-drag' }));
  toolsRedrawn();
  if (focus) svg.querySelector(`[data-id="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  $('sheet-empty').hidden = parts.length > 0;
  $('sheet-empty-bring').hidden = !missing.length;
  const bring = $('bring'); bring.hidden = !missing.length || !parts.length;
  bring.querySelector('span').textContent = `Add ${missing.length} part${missing.length === 1 ? '' : 's'} from the program`;
  drawProblems(result.problems);
}

const has = (d, way) => d.pins.some((q) => q.d === way);
const isUpright = (d) => !d.box && (has(d, 'u') || has(d, 'd')) && !(has(d, 'l') && has(d, 'r'));
const shape = ([kind, ...a]) => ({
  path: () => h('path', { d: a[0] }), fill: () => h('path', { d: a[0], class: 'lamp' }), solid: () => h('path', { d: a[0], class: 'solid' }),
  circle: () => h('circle', { cx: a[0], cy: a[1], r: a[2] }), dot: () => h('circle', { cx: a[0], cy: a[1], r: a[2], class: 'solid' }), rect: () => h('rect', { x: a[0], y: a[1], width: a[2], height: a[3], rx: 3, class: 'body' }),
})[kind]();
const label = (x, y, s, anchor = 'middle', cls = '') => h('text', { x, y, 'text-anchor': anchor, class: cls }, s);

/** One end of a wire to be. */
function pinEl(p, q, ends, all) {
  const net = all.netOf(p.id, q.id), name = q.inner ? `${q.name}, inside` : q.name;
  return h('g', { class: `pin${ends.get(`${p.id}|${q.id}`) ? ' on' : ''}`, 'data-part': p.id, 'data-pin': q.id, 'data-net': net?.id }, h('title', {}, `${name}${q.no ? `, leg ${q.no}` : ''}${net?.name ? `: ${net.name}` : ''}`), h('circle', { cx: q.x, cy: q.y, r: 9.5, class: 'hit' }), h('circle', { cx: q.x, cy: q.y, r: 3.5, class: 'end' }));
}
const partProps = (p, cls) => ({ class: cls, 'data-id': p.id, tabindex: 0, role: 'group', 'aria-label': `${p.ref ?? ''} ${nameOf(p)}`.trim(), onfocus: (e) => { if (e.currentTarget.matches(':focus-visible') && !store.sheet.selected.has(p.id)) selectParts([p.id]); } });
/** The box of a circuit block. It lies under everything else, and its pins and handles on top: see portsEl. */
function frameEl(p, d) {
  const [x0, y0, x1, y1] = d.bounds;
  return h('g', partProps(p, `part block${store.sheet.selected.has(p.id) ? ' sel' : ''}${target === p.id ? ' over' : ''}`),
    h('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, rx: 6, class: 'frame' }), label(x0 + 2, y0 - 9, [p.ref, nameOf(p)].join('  '), 'start', 'head'));
}
function portsEl(p, d, ends, all) {
  const [x0, y0, x1, y1] = d.bounds, el = h('g', { class: 'part ports', 'data-id': p.id });
  for (const q of d.pins.filter((x) => !x.inner)) {
    const edge = q.dir === 'in' ? x0 : x1; // the arrow shows which way the signal goes: to the right, on both sides
    el.append(h('path', { d: `M${edge - 20} ${q.y}h40` }), h('rect', { x: edge - 10, y: q.y - 10, width: 20, height: 20, class: 'slide', 'data-slide': q.id }, h('title', {}, 'Drag to move this pin')), h('path', { d: `M${edge - 5} ${q.y - 6}l11 6l-11 6z`, class: 'solid arrow' }), label(q.dir === 'in' ? edge + 8 : edge - 8, q.y - 7, q.name, q.dir === 'in' ? 'start' : 'end', 'pinname'));
  }
  el.append(...d.pins.map((q) => pinEl(p, q, ends, all)));
  if (store.sheet.selected.size === 1 && store.sheet.selected.has(p.id)) for (const [x, y, way] of [[x0, y0, 'nw'], [x1, y0, 'ne'], [x0, y1, 'sw'], [x1, y1, 'se']]) el.append(h('rect', { x: x - 6, y: y - 6, width: 12, height: 12, rx: 2, class: 'size ' + way, 'data-size': way }));
  return el;
}

function partEl(p, d, ends, all, problem) {
  const [x0, y0, x1, y1] = d.bounds, sel = store.sheet.selected.has(p.id);
  const turned = h('g', { transform: `translate(${p.x} ${p.y}) rotate(${(p.rot ?? 0) * 90}) scale(${p.flip ? -1 : 1} 1)` }, d.draw.map(shape));
  const el = h('g', partProps(p, `part${sel ? ' sel' : ''}${problem ? ' ' + problem : ''}${p.type === 'board' ? ' mcu' : ''}${d.box ? ' boxed' : ''}${p.type === 'junction' ? ' dot' : ''}${p.type === 'junction' && ends.get(`${p.id}|1`) === 2 ? ' corner' : ''}`));
  const lines = Math.min(...d.pins.map((q) => q.x), x0), linee = Math.max(...d.pins.map((q) => q.x), x1);
  el.append(h('rect', { x: Math.min(lines, x0 - 4), y: y0 - 4, width: Math.max(linee, x1 + 4) - Math.min(lines, x0 - 4), height: y1 - y0 + 8, class: 'grab', rx: 4 }), turned);
  if (d.rail && d.rail !== 'GND') { const q = d.pins[0].d; el.append(q === 'd' ? label(p.x, p.y - 17, d.title) : q === 'u' ? label(p.x, p.y + 27, d.title) : label(p.x + (q === 'l' ? 17 : -17), p.y + 5, d.title, q === 'l' ? 'start' : 'end')); }
  if (d.tag) {
    // An input points at its pin, an output away from it.
    const left = d.pins[0].d !== 'r', s = left ? 1 : -1, w = 20 + p.props.value.length * 8.4, out = p.props.dir === 'out';
    turned.replaceChildren();
    el.append(h('path', { class: 'body', d: out ? `M${p.x} ${p.y}v-11h${w * s}l${10 * s} 11l${-10 * s} 11h${-w * s}z` : `M${p.x} ${p.y}l${10 * s}-11h${w * s}v22h${-w * s}z` }), label(p.x + (out ? 10 : 17) * s, p.y + 5, p.props.value, left ? 'start' : 'end'));
  }
  if (!d.plain) {
    const value = PARTS[p.type].props?.find((q) => q.id === 'value') && p.type !== 'custom' && p.type !== 'sensor' ? p.props.value : p.type === 'board' ? 'Runs the program' : '', head = [p.ref, nameOfShort(p, d)].filter(Boolean).join('  ');
    const upright = isUpright(d);
    if (upright) { const right = !d.pins.some((q) => q.d === 'r'), x = right ? x1 + 8 : x0 - 8, a = right ? 'start' : 'end'; el.append(label(x, (y0 + y1) / 2 - 2, head, a, 'head'), label(x, (y0 + y1) / 2 + 15, value, a)); }
    else if (!d.box && (has(d, 'u') || has(d, 'd'))) el.append(label((x0 + x1) / 2, has(d, 'u') ? y1 + 18 : y0 - 9, [p.ref, p.label, value].filter(Boolean).join('  '), 'middle', 'head')); // a potentiometer lying down
    else { el.append(label((x0 + x1) / 2, y0 - 9, d.box ? head : [p.ref, p.label].filter(Boolean).join('  '), 'middle', 'head')); if (value) el.append(label((x0 + x1) / 2, y1 + 18, value)); }
  }
  for (const q of d.pins) {
    const dir = q.d === 'l' ? 1 : -1;
    if (q.inside) {
      const flat = q.d === 'l' || q.d === 'r';
      el.append(flat ? label(q.x + 26 * dir, q.y + 5, q.name, q.d === 'l' ? 'start' : 'end', 'pinname') : h('text', { transform: `translate(${q.x + 5} ${q.y + (q.d === 'u' ? 26 : -26)}) rotate(-90)`, 'text-anchor': q.d === 'u' ? 'end' : 'start', class: 'pinname' }, q.name));
      if (q.no && flat) el.append(label(q.x + 10 * dir, q.y - 3, q.no, 'middle', 'no'));
    }
    if (p.type === 'board' && !['signal', undefined].includes(store.result.pins.get(q.gpio)?.use)) { // what the pin does right now
      const t = label(q.x - 6 * dir, q.y - 6, '', q.d === 'l' ? 'end' : 'start', 'live'); el.append(t); meters.push({ t, gpio: q.gpio });
    }
    el.append(pinEl(p, q, ends, all));
  }
  if (p.type === 'led' && p.node) lights.push({ el: turned.querySelector('.lamp'), key: linkedNode(store.result.flat, p)?.key, last: null });
  if (problem) el.append(h('g', { class: 'flag', transform: `translate(${x1 + 4} ${y1 + 4})` }, h('circle', { r: 9 }), label(0, 5, '!')));
  return el;
}
const nameOfShort = (p, d) => p.label || (p.type === 'custom' || p.type === 'sensor' ? p.props.value : d.box ? d.title.replace(/ \((?!HC|DHT|I²C|WS).*\)$/, '') : '');

export function sheetLive() {
  const it = shown(), volts = voltsOf(BOARDS[store.project.board]);
  for (const m of meters) { const r = it.now && it.ok && it.pins.has(m.gpio) ? it.read(m.gpio) : null, s = !r ? '' : r.max > 1 ? `${toText((r.raw / r.max) * volts)} V` : r.raw ? 'HIGH' : 'LOW'; if (m.t.textContent !== s) m.t.textContent = s; }
  for (const l of lights) { const s = it.memory.get(l.key)?.show, v = !s ? 0 : s.level === undefined ? +s.on : Math.sqrt(s.level); if (v !== l.last) l.el.style.fillOpacity = l.last = v; }
}

function drawProblems(list) {
  const box = $('sheet-problems'), errors = list.filter((p) => p.level === 'error'), sorted = [...errors, ...list.filter((p) => p.level !== 'error')];
  box.hidden = !list.length; box.className = 'hud problems ' + (errors.length ? 'error' : 'warn');
  const open = box.querySelector('details')?.open ?? false;
  box.replaceChildren(h('details', { open }, h('summary', {}, errors.length ? `${errors.length} thing${errors.length > 1 ? 's' : ''} to fix` : `${list.length} tip${list.length > 1 ? 's' : ''}`), h('ul', {}, sorted.map((p) => { const part = partById(p.part); return h('li', {}, h('button', { type: 'button', onclick: () => revealPart(p.part) }, h('b', {}, `${part.ref ?? ''} ${nameOf(part)}`.trim()), ' ', p.msg)); }))));
}

// ------------------------------------------------------------------ mouse, pen and touch
function down(e) {
  if (e.target.closest('.hud, .palette')) return;
  closePalette();
  if (vp.press(e)) return void stopWire();
  if (toolDown(e)) return;
  const pin = e.target.closest('.pin'), part = e.target.closest('.part'), wire = e.target.closest('.net'), { size, slide } = e.target.dataset;
  if (e.button === 0) {
    if (size) return resizeBlock(e, part.dataset.id, size);
    if (slide) return slidePin(e, part.dataset.id, slide);
    if (pin) return startWire(e, [pin.dataset.part, pin.dataset.pin]);
    if (part && !(e.shiftKey && e.target.closest('.frame'))) return dragParts(e, part.dataset.id);
    if (wire) { document.activeElement?.blur?.(); return selectParts([], wire.dataset.wire); }
    if (e.shiftKey) {
      const base = new Set(store.sheet.selected);
      return vp.marquee(e, (a, b) => {
        if (part && b.x - a.x < 4 && b.y - a.y < 4) { const id = part.dataset.id; if (!base.delete(id)) base.add(id); return selectParts(base); }
        for (const p of circuit().parts) { const r = info(p).bounds; if (p.type === 'block' ? r[0] > a.x && r[2] < b.x && r[1] > a.y && r[3] < b.y : r[0] < b.x && r[2] > a.x && r[1] < b.y && r[3] > a.y) base.add(p.id); }
        selectParts(base);
      });
    }
  }
  document.activeElement?.blur?.();
  vp.pan(e, () => { if (store.sheet.selected.size || store.sheet.wire) selectParts([]); });
}
function dragParts(e, id) {
  const many = e.shiftKey || e.ctrlKey || e.metaKey, had = store.sheet.selected;
  if (many) { const s = new Set(had); s.has(id) ? s.delete(id) : s.add(id); selectParts(s); if (!s.has(id)) return; } else if (!had.has(id)) selectParts([id]);
  const all = withContents(store.project, store.sheet.selected), held = partById(id), others = blocksOf(store.project).filter((b) => !all.has(b.part.id));
  const a = vp.toLocal(e.clientX, e.clientY), start = circuit().parts.filter((p) => all.has(p.id)).map((p) => ({ id: p.id, x: p.x, y: p.y })), before = JSON.stringify(store.project);
  let moved = false, waiting = false, done = false;
  track(e, (m) => {
    if (vp.fingers() > 1) return;
    const b = vp.toLocal(m.clientX, m.clientY), dx = b.x - a.x, dy = b.y - a.y;
    if (!moved && Math.hypot(dx, dy) * vp.view.z < 4) return;
    moved = dragging = true;
    for (const s of start) { const p = partById(s.id); if (p) { p.x = snap(s.x + dx); p.y = snap(s.y + dy); } }
    if (!waiting) { waiting = true; requestAnimationFrame(() => { waiting = false; if (!done) { target = blockAround(store.project, held, others)?.id ?? null; renderSheet(); } }); }
  }, () => {
    done = true; target = null; dragging = false;
    if (!moved) { if (!many && store.sheet.selected.size > 1) selectParts([id]); return; }
    keepDrag(before);
  });
}
/** Turns what a drag changed into one undo step. */
function keepDrag(before) {
  const after = JSON.stringify(store.project);
  if (after === before) return renderSheet();
  store.project = JSON.parse(before);
  edit(() => { store.project = JSON.parse(after); });
}
/** Drag a pin of a block along its side. */
function slidePin(e, id, pin) {
  e.preventDefault();
  if (!store.sheet.selected.has(id)) selectParts([id]);
  const before = JSON.stringify(store.project), y0 = info(partById(id)).pins.find((q) => q.id === pin).y, from = vp.toLocal(e.clientX, e.clientY).y;
  track(e, (m) => {
    if (vp.fingers() > 1 || Math.abs(m.clientY - e.clientY) < 3) return;
    const p = partById(id); p.pins.find((q) => q.id === pin).at = snap(y0 + vp.toLocal(m.clientX, m.clientY).y - from - p.y);
    renderSheet();
  }, () => keepDrag(before));
}
/** Drag a corner of a block. The opposite corner stays where it is, and so do the parts. */
function resizeBlock(e, id, way) {
  e.preventDefault();
  const before = JSON.stringify(store.project), a = vp.toLocal(e.clientX, e.clientY), [x0, y0, x1, y1] = info(partById(id)).bounds;
  const ats = partById(id).pins.map((q) => q.at);
  let waiting = false, done = false;
  track(e, (m) => {
    if (vp.fingers() > 1) return;
    const p = partById(id), b = vp.toLocal(m.clientX, m.clientY), dx = snap(b.x - a.x), dy = snap(b.y - a.y);
    p.w = Math.max(120, x1 - x0 + (way[1] === 'e' ? dx : -dx)); p.h = Math.max(80, y1 - y0 + (way[0] === 's' ? dy : -dy));
    const r = info(p).bounds; p.w = r[2] - r[0]; p.h = r[3] - r[1]; // pins need some room too
    p.x = way[1] === 'e' ? x0 : x1 - p.w; p.y = way[0] === 's' ? y0 : y1 - p.h;
    for (const [i, q] of p.pins.entries()) if (ats[i] !== undefined) q.at = ats[i] + y0 - p.y;
    if (!waiting) { waiting = true; requestAnimationFrame(() => { waiting = false; if (!done) renderSheet(); }); }
  }, () => { done = true; keepDrag(before); });
}

function startWire(e, from) {
  e.preventDefault(); e.stopPropagation();
  const p = info(partById(from[0])).pins.find((q) => q.id === from[1]);
  let moved = false;
  surface.classList.add('wiring');
  const draw = (m) => { const q = vp.toLocal(m.clientX, m.clientY); $('wire-drag').replaceChildren(h('path', { d: `M${p.x} ${p.y}L${q.x} ${q.y}` })); };
  dragWire = from;
  track(e, (m) => { if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) > 5) moved = true; draw(m); }, (m) => {
    dragWire = null; surface.classList.remove('wiring'); $('wire-drag').replaceChildren();
    if (!moved) return selectParts([from[0]]);
    const over = document.elementFromPoint(m.clientX, m.clientY);
    if (!over || !surface.contains(over) || over.closest('.hud')) return;
    const pin = over.closest('.pin') ?? nearestPin(m, from), wire = over.closest('.net'), part = over.closest('.part:not(.block,.ports)'), at = vp.toLocal(m.clientX, m.clientY);
    if (pin) return joinPins(from, [pin.dataset.part, pin.dataset.pin]);
    if (part && part.dataset.id !== from[0]) { const d = info(partById(part.dataset.id)); if (d.pins.length === 1) return joinPins(from, [part.dataset.id, d.pins[0].id]); return toast('Drop the wire on one of the pins.'); }
    if (part) return;
    if (wire) return edit(() => { const j = splitWire(wire.dataset.wire, at); addWire(from, [j.id, '1']); });
    openParts(m.clientX, m.clientY, from);
  });
}
export const pinNear = (m) => nearestPin(m, []);
function nearestPin(m, from) {
  let best = null, bd = 16;
  for (const el of svg.querySelectorAll('.pin')) { if (el.dataset.part === from[0] && el.dataset.pin === from[1]) continue; const r = el.querySelector('.end').getBoundingClientRect(), k = Math.hypot(r.x + r.width / 2 - m.clientX, r.y + r.height / 2 - m.clientY); if (k < bd) { bd = k; best = el; } }
  return best;
}
export const addWire = (from, to) => circuit().wires.push({ id: newId('v'), from, to });
export function joinPins(from, to) {
  if (from.join() === to.join()) return;
  edit(() => addWire(from, to));
}
/** Put a junction in the middle of a wire, for a branch or a corner. */
export function splitWire(id, at) {
  const c = circuit(), w = c.wires.find((x) => x.id === id), j = createPart(store.project, 'junction', snap(at.x), snap(at.y));
  c.parts.push(j); c.wires = c.wires.filter((x) => x !== w);
  addWire(w.from, [j.id, '1']); addWire([j.id, '1'], w.to);
  store.sheet.selected = new Set([j.id]); store.sheet.wire = null;
  return j;
}

// ------------------------------------------------------------------ adding parts
export const partItems = () => PART_LIST;
/** A free spot in the block you are working in, or null. */
function spotInBlock(type, extra) {
  const picked = store.sheet.selected.size === 1 && partById([...store.sheet.selected][0]), home = picked?.type === 'block' ? picked : picked && partById(picked.in);
  if (!home || type === 'block') return null;
  const reach = (p) => { const d = info(p); return [Math.min(d.bounds[0], ...d.pins.map((q) => q.x)), Math.min(d.bounds[1], ...d.pins.map((q) => q.y)), Math.max(d.bounds[2], ...d.pins.map((q) => q.x)), Math.max(d.bounds[3], ...d.pins.map((q) => q.y))]; };
  const [x0, y0, x1, y1] = info(home).bounds, r = reach({ type, x: 0, y: 0, rot: 0, props: createPart(store.project, type, 0, 0, extra).props }), taken = circuit().parts.filter((p) => p.type !== 'block').map(reach);
  const view = surface.getBoundingClientRect(), a = vp.toLocal(view.left, view.top), b = vp.toLocal(view.right, view.bottom);
  for (let y = snap(y0 + 30 - r[1]); y + r[3] <= y1 - 20; y += 20) for (let x = snap(x0 + 50 - r[0]); x + r[2] <= x1 - 40; x += 20) {
    if (x < a.x || x > b.x || y < a.y || y > b.y) continue;
    if (!taken.some((t) => t[0] < x + r[2] + 20 && t[2] > x + r[0] - 20 && t[1] < y + r[3] + 20 && t[3] > y + r[1] - 20)) return { x, y };
  }
  return null;
}
/** Draws an empty block between two corners. */
export function placeBlock(a, b) {
  edit((project) => {
    const x = snap(Math.min(a.x, b.x)), y = snap(Math.min(a.y, b.y)), p = createPart(project, 'block', x, y, { w: Math.max(120, snap(Math.abs(a.x - b.x))), h: Math.max(80, snap(Math.abs(a.y - b.y))) });
    circuit().parts.push(p); store.sheet.selected = new Set([p.id]); store.sheet.wire = null;
  });
}
export function addPart(kind, x, y, from = null) {
  // Boards are listed one by one, as 'mcu:' and the board's id.
  const [type, model] = kind.split(':'), extra = model ? { props: { model } } : {};
  const spot = x === undefined && spotInBlock(type, extra);
  if (spot) ({ x, y } = spot);
  else if (x === undefined) {
    const r = surface.getBoundingClientRect();
    ({ x, y } = vp.toLocal(r.left + r.width / 2, r.top + r.height / 2));
    const clash = () => { const b = info(type === 'block' ? createPart(store.project, type, x - 160, y - 110) : { type, x, y, rot: 0, props: createPart(store.project, type, 0, 0, extra).props }).bounds; return circuit().parts.some((p) => { const a = info(p).bounds; return a[0] < b[2] + 30 && a[2] > b[0] - 30 && a[1] < b[3] + 30 && a[3] > b[1] - 30; }); };
    for (let i = 1; clash() && i < 200; i++) { x += 60; if (i % 6 === 0) { x -= 360; y += 80; } }
  }
  // The first board on the sheet gets the program by itself.
  const first = type === 'mcu' && !circuit().parts.some((p) => p.type === 'board' || p.type === 'mcu');
  let moved = 0;
  edit((project) => {
    const p = createPart(project, type, snap(x), snap(y), extra), d = describePart(project, p);
    if (type === 'block') { p.x -= p.w / 2; p.y -= p.h / 2; }
    if (from && d.pins.length) { // land with a sensible pin on the end of the wire
      const start = info(partById(from[0])).pins.find((q) => q.id === from[1]), way = start.x <= x ? 'l' : 'r', free = d.pins.filter((q) => d.plain || !['gnd', 'power'].includes(q.k));
      const q = free.find((z) => z.d === way) ?? free[0] ?? d.pins[0];
      p.x += snap(x) - q.x; p.y += snap(y) - q.y;
      circuit().parts.push(p); addWire(from, [p.id, q.id]);
    } else circuit().parts.push(p);
    if (first) moved = linkProgram(project, p.id);
    store.sheet.selected = new Set([p.id]); store.sheet.wire = null;
  });
  if (first) toast(linkText(moved));
  else if (type === 'mcu') toast(`${circuit().parts.some((p) => p.type === 'board') ? 'Your program runs on another board.' : 'No board runs your program yet.'} To run it on this one, press “Link the program”.`);
}
const linkText = (moved) => `Your program now runs on this ${BOARDS[store.project.board].name}.${moved ? ` ${moved} pin${moved > 1 ? 's' : ''} didn’t fit and moved.` : ''}`;
export function linkBoard(id) {
  let moved = 0;
  edit((project) => { moved = linkProgram(project, id); });
  toast(linkText(moved));
}
/** Boards on the sheet that the program could be linked to. */
export const freeBoards = () => circuit().parts.filter((p) => p.type === 'mcu').map((p) => ({ id: p.id, title: [p.ref, p.label, info(p).title].filter(Boolean).join(' ') }));
export function openParts(cx, cy, from = null) {
  openList(surface, { x: cx, y: cy, items: PART_LIST, prompt: from ? 'What should this wire go to?' : 'Search parts', none: 'No part matches. “Chip of your own” can be anything.', pick: (i, c) => { if (cx === undefined) return addPart(i.type); const at = vp.toLocal(c.x, c.y); addPart(i.type, at.x, at.y, from); } });
}
export const partAt = (cx, cy) => vp.toLocal(cx, cy);
export function bringParts(only = null) {
  let ids = [];
  edit((project) => { ids = addFromProgram(project, only); });
  if (!ids.length) return;
  const linked = circuit().parts.filter((p) => ids.includes(p.id) && p.node);
  if (only) return revealPart(linked[0].id);
  changed({ fitSheet: true });
  toast(`Added ${linked.length} part${linked.length === 1 ? '' : 's'}, wired to the pins your program uses.`);
}
/** From a program node to its part, adding it when it isn't there yet. */
export function toCircuit(key) {
  if (store.result.flat.byKey.get(key)?.type === 'mcuPin') {
    if (!programBoard(store.project)) edit((project) => {
      const other = circuit().parts.find((p) => p.type === 'mcu' && p.props.model === project.board);
      if (other) return linkProgram(project, other.id);
      const right = Math.max(-300, ...circuit().parts.map((p) => info(p).bounds[2]));
      circuit().parts.push(createPart(project, 'board', circuit().parts.length ? snap(right) + 300 : 0, 0));
    });
    return revealPart(programBoard(store.project).id);
  }
  const part = circuit().parts.find((p) => linkedNode(store.result.flat, p)?.key === key);
  if (part) return revealPart(part.id);
  setView('circuit'); bringParts(key);
}
export const hasPlace = (type) => type === 'mcuPin' || Object.hasOwn(LINKS, type);
export const isDrawn = (key) => circuit().parts.some((p) => linkedNode(store.result.flat, p)?.key === key);

let clip = null;
export const sheetActions = {
  remove() {
    const s = store.sheet;
    if (s.wire) return edit((project) => eraseWires(project, wireRun(project, s.wire).wires));
    if (s.selected.size) edit((project) => eraseParts(project, s.selected));
  },
  copy() {
    const ids = store.sheet.selected; if (!ids.size) return;
    const all = withContents(store.project, ids);
    clip = structuredClone({ parts: circuit().parts.filter((p) => all.has(p.id) && (p.type !== 'board' || !ids.has(p.id))), wires: circuit().wires.filter((w) => all.has(w.from[0]) && all.has(w.to[0])), times: 0, top: [...ids] });
    // The board with the program exists only once: a copied block gets another board of the same kind.
    for (const p of clip.parts) if (p.type === 'board') Object.assign(p, { type: 'mcu', props: { model: store.project.board } });
    // A copied block goes beside the first one, not half over it.
    const wide = clip.parts.filter((p) => p.type === 'block' && ids.has(p.id)).map((p) => p.w);
    clip.step = wide.length ? [snap(Math.max(...wide)) + 80, 0] : [40, 40];
    return true;
  },
  paste() {
    if (!clip?.parts.length) return;
    clip.times++;
    edit((project) => {
      const ids = new Map(), [dx, dy] = clip.step;
      for (const { id, ref, node, ...p } of structuredClone(clip.parts)) { const n = createPart(project, p.type, 0, 0, p); n.x = p.x + dx * clip.times; n.y = p.y + dy * clip.times; ids.set(id, n.id); circuit().parts.push(n); }
      for (const w of clip.wires) if (ids.has(w.from[0]) && ids.has(w.to[0])) addWire([ids.get(w.from[0]), w.from[1]], [ids.get(w.to[0]), w.to[1]]);
      for (const id of ids.values()) { const p = partById(id); if (ids.has(p.in)) p.in = ids.get(p.in); }
      store.sheet.selected = new Set(clip.top.map((id) => ids.get(id)).filter(Boolean)); store.sheet.wire = null;
    });
  },
  duplicate() { const keep = clip; if (sheetActions.copy()) { sheetActions.paste(); clip = keep; } },
  selectAll() { selectParts(circuit().parts.map((p) => p.id)); },
  nudge(dx, dy) { if (store.sheet.selected.size) edit((project) => { const all = withContents(project, store.sheet.selected); for (const p of circuit().parts) if (all.has(p.id)) { p.x += dx; p.y += dy; } }, 'nudge'); },
  group() {
    if (!store.sheet.selected.size) return;
    edit((project) => { store.sheet.selected = new Set([groupIntoBlock(project, store.sheet.selected).id]); store.sheet.wire = null; });
  },
};

let dragging = false, pivot = null;
/** Turns parts a quarter, 'cw' or 'ccw', or mirrors them left to right. Several parts go round their middle, as one drawing. */
export function turnParts(ids, how) {
  const parts = circuit().parts.filter((p) => ids.has(p.id)), can = parts.filter((p) => p.type !== 'block');
  if (!can.length) return parts.length ? toast('A circuit block can’t be turned. The parts in it can.') : undefined;
  // In a block, or together with one, every part turns on its own spot, so that nothing ends up outside its block.
  const together = can.length > 1 && !dragging && can.length === parts.length && !can.some((p) => p.in);
  const places = () => JSON.stringify(can.map((p) => [p.id, p.x, p.y])), middle = (k) => { const all = can.map((p) => p[k]); return snap((Math.min(...all) + Math.max(...all)) / 2); };
  // Four quarters have to end where they began, so the middle stays put while you go on turning.
  if (together && pivot?.places !== places()) pivot = { x: middle('x'), y: middle('y') };
  const turn = () => {
    for (const p of can) {
      const quarter = how === 'cw' ? 1 : -1;
      if (how === 'mirror') { p.flip = !p.flip; if (p.rot % 2) p.rot = (p.rot + 2) % 4; } // left and right swap, however it is turned
      else if (p.type !== 'tag') p.rot = ((p.rot ?? 0) + quarter + 4) % 4;
      else if (!together) p.flip = !p.flip; // a label stays readable
      if (!together) continue;
      const dx = p.x - pivot.x, dy = p.y - pivot.y;
      if (how === 'mirror') p.x = pivot.x - dx; else { p.x = pivot.x - quarter * dy; p.y = pivot.y + quarter * dx; }
    }
  };
  if (dragging) { turn(); renderSheet(); } else edit(turn); // a drag becomes one undo step when it ends
  if (together) pivot.places = places();
}

// ------------------------------------------------------------------ the panel on the right
export function renderSheetInspector() {
  const box = $('sheet-inspector'), s = store.sheet, focus = document.activeElement?.dataset?.fid, all = s.result.nets;
  const wire = circuit().wires.find((w) => w.id === s.wire);
  box.hidden = !s.selected.size && !wire;
  const btn = (text, f, id) => h('button', { type: 'button', id, onclick: f }, text);
  if (wire) {
    const g = all.netOf(...wire.from);
    return box.replaceChildren(h('header', {}, h('h2', {}, g.name || 'Wire')), h('p', {}, 'This wire connects:'), h('ul', { class: 'ends' }, endsOf(g).map((x) => h('li', {}, x))), h('div', { class: 'acts' }, btn('Remove wire', sheetActions.remove)));
  }
  if (!s.selected.size) return;
  if (s.selected.size > 1) return box.replaceChildren(h('header', {}, h('h2', {}, `${s.selected.size} parts selected`)), h('div', { class: 'acts' }, btn('Make a circuit block', sheetActions.group, 'make-block'), btn('Rotate', () => turnParts(s.selected, 'cw')), btn('Mirror', () => turnParts(s.selected, 'mirror')), btn('Duplicate', sheetActions.duplicate), btn('Delete', sheetActions.remove)));

  const part = partById([...s.selected][0]), d = info(part), id = part.id, node = linkedNode(store.result.flat, part);
  const set = (f) => edit(() => f(partById(id)));
  const row = (text, input, fid) => h('label', { class: 'field', for: fid }, h('span', {}, text), input);
  const field = (text, fid, value, on, more) => row(text, h('input', { type: 'text', id: fid, 'data-fid': fid, value, onchange: (e) => on(e.target.value.trim()), ...more }), fid);
  const fields = [];
  if (part.ref) fields.push(row('Designator', h('input', { type: 'text', id: 'p-ref', 'data-fid': 'p-ref', value: part.ref, maxlength: 12, spellcheck: 'false', onchange: (e) => {
    const text = e.target.value.replace(/\s+/g, '');
    if (text === part.ref) { e.target.value = part.ref; return; }
    if (setRef(structuredClone(store.project), id, text)) return edit((project) => { setRef(project, id, text); });
    e.target.value = part.ref; toast(`${text} is already used by another part.`);
  } }), 'p-ref'));
  if (!d.plain && !['custom', 'sensor', 'board'].includes(part.type)) fields.push(field(d.block ? 'Name' : 'Label', 'p-label', part.label ?? '', (v) => set((p) => { if (v) p.label = v; else delete p.label; }), { placeholder: 'What it’s for' }));
  for (const q of PARTS[part.type].props ?? []) fields.push(q.kind === 'choice'
    ? row(q.label, h('select', { id: 'p-' + q.id, 'data-fid': 'p-' + q.id, onchange: (e) => set((p) => { p.props[q.id] = e.target.value; }) }, q.options.map(([v, l]) => h('option', { value: v, selected: v === part.props[q.id] }, l))), 'p-' + q.id)
    : field(q.label, 'p-' + q.id, part.props[q.id], (v) => set((p) => { p.props[q.id] = v; })));
  const types = nodeTypesFor(part), nodes = hardware(store.result.flat).filter((n) => types.includes(n.type)), title = (n) => [...n.trail, n.label || n.def.title].join(' › ');
  if (types.length) fields.push(row('In the program', h('select', { id: 'p-node', 'data-fid': 'p-node', onchange: (e) => {
    const v = e.target.value;
    if (v.startsWith('+')) { edit((project) => { addToProgram(project, id, v.slice(1)); }); return toast(`Added “${NODES[v.slice(1)].title}” to the program.`); }
    set((p) => { if (v) { for (const o of circuit().parts) if (o.node === v) delete o.node; p.node = v; } else delete p.node; });
  } }, h('option', { value: '' }, 'Not linked'), nodes.map((n) => h('option', { value: n.key, selected: n === node }, title(n))), types.map((t) => h('option', { value: '+' + t }, `Add new: ${NODES[t].title}`))), 'p-node'));

  const inside = d.block ? withContents(store.project, [id]).size - 1 : 0;
  if (d.block) fields.push(portsEditor(part));
  const pins = d.pins.filter((q) => !q.inner).map((q) => { const g = all.netOf(id, q.id), to = endsOf(g, id, q.id); return h('tr', {}, h('td', {}, q.name), h('td', {}, to.length ? to.slice(0, 4).join(', ') + (to.length > 4 ? ` and ${to.length - 4} more` : '') : '–'), part.type === 'board' && h('td', {}, q.gpio && pinButton(q))); });
  const others = circuit().parts.filter((p) => p.id !== id && info(p).pins.length), pinName = (q) => (q.inner ? `${q.name} (inside)` : q.name);
  const mine = h('select', { id: 'wire-from', 'aria-label': 'Pin of this part' }, d.pins.map((q) => h('option', { value: q.id }, pinName(q)))), theirs = h('select', { id: 'wire-to', 'aria-label': 'Pin to connect it to' }, others.map((p) => h('optgroup', { label: `${p.ref ?? ''} ${nameOf(p)}`.trim() }, info(p).pins.map((q) => h('option', { value: `${p.id}|${q.id}` }, `${p.ref ?? info(p).title} ${q.name === '1' && info(p).plain ? '' : pinName(q)}`)))));
  const issues = s.result.problems.filter((x) => x.part === id);
  fill(box,
    h('header', {}, h('h2', {}, `${part.ref ? part.ref + '  ' : ''}${nameOf(part)}`), h('button', { type: 'button', class: 'bare', 'aria-label': 'Close', onclick: () => selectParts([]) }, icon('close'))),
    h('p', {}, d.desc),
    ...issues.map((x) => h('div', { class: 'issue ' + x.level }, x.msg, x.fix && btn(x.fix.label, () => edit((project) => setNodePin(project, x.fix.key, x.fix.prop, x.fix.pin)), 'fix'))),
    part.type === 'mcu' && h('div', { class: 'acts' }, h('button', { type: 'button', class: 'main', id: 'link-program', onclick: () => linkBoard(id) }, 'Link the program to this board')),
    ...fields,
    h('div', { class: 'acts' }, node && btn('Show in program', () => reveal(node.key), 'to-program'), part.type === 'board' && btn('Unlink the program', () => edit(unlinkProgram), 'unlink-program'), d.block && inside > 0 && btn('Fit to its parts', () => edit((project) => fitBlock(project, id)), 'fit-block'), d.block && btn('Ungroup', () => edit((project) => ungroupBlock(project, id)), 'ungroup'), part.type !== 'junction' && !d.block && btn('Rotate', () => turnParts(new Set([id]), 'cw'), 'turn'), !d.plain && !d.block && part.type !== 'board' && btn('Mirror', () => turnParts(new Set([id]), 'mirror')), part.type !== 'board' && btn('Duplicate', sheetActions.duplicate), btn(inside > 0 ? `Delete with ${inside} part${inside > 1 ? 's' : ''}` : 'Delete', sheetActions.remove)),
    pins.length > 0 && h('details', { open: pins.length < 9 }, h('summary', {}, d.block ? 'Connections' : 'Pins'), h('table', {}, h('tbody', {}, pins)), others.length > 0 && h('div', { class: 'join' }, mine, h('span', {}, 'to'), theirs, btn('Connect', () => joinPins([id, mine.value], (([a, ...b]) => [a, b.join('|')])(theirs.value.split('|'))), 'wire-add'))),
  );
  if (focus) box.querySelector(`[data-fid="${CSS.escape(focus)}"]`)?.focus();
}
/** From a pin of the board to its node in the program. */
function pinButton(q) {
  const node = store.result.flat.nodes.find((n) => n.type === 'mcuPin' && n.props.pin === q.gpio);
  return h('button', { type: 'button', class: 'plain', 'data-gpio': q.gpio, onclick: () => {
    if (node) return reveal(node.key);
    let made;
    edit((project) => {
      const { nodes } = project.patches[project.main], use = store.result.pins.get(q.gpio)?.use;
      made = createNode(project, 'mcuPin', 60, Math.max(60, ...nodes.map((n) => n.y + 200)), { props: { pin: q.gpio, signal: use === 'pwm' || use === 'analog' ? 'analog' : 'digital' } });
      nodes.push(made);
    });
    reveal(made.id);
  } }, node ? 'Show node' : 'Add node');
}
/** The pins of a block: name them, choose input or output, add and remove. */
function portsEditor(part) {
  const id = part.id, change = (pin, f) => edit(() => f(partById(id).pins.find((p) => p.id === pin)));
  const add = (dir) => { const pin = edit((project) => addBlockPin(project, id, dir)); setTimeout(() => { const f = $('port-' + pin.id); f?.focus(); f?.select(); }); };
  return h('div', { class: 'ports-edit' }, h('h3', {}, 'Pins'), part.pins.map((p) => h('div', { class: 'pin-row' },
    h('select', { 'aria-label': `Direction of ${p.name}`, 'data-fid': 'dir-' + p.id, onchange: (e) => change(p.id, (q) => { q.dir = e.target.value; }) }, [['in', 'Input'], ['out', 'Output']].map(([v, l]) => h('option', { value: v, selected: v === p.dir }, l))),
    h('input', { type: 'text', id: 'port-' + p.id, 'data-fid': 'port-' + p.id, 'aria-label': 'Pin name', maxlength: 14, spellcheck: 'false', value: p.name, onchange: (e) => { const v = e.target.value.trim(); if (v) change(p.id, (q) => { q.name = v; }); else e.target.value = p.name; } }),
    h('button', { type: 'button', class: 'bare', 'aria-label': `Remove pin ${p.name}`, onclick: () => edit((project) => removeBlockPin(project, id, p.id)) }, icon('close')))),
  h('div', { class: 'acts' }, h('button', { type: 'button', id: 'add-in', onclick: () => add('in') }, 'Add input'), h('button', { type: 'button', id: 'add-out', onclick: () => add('out') }, 'Add output')));
}
/** Readable list of what hangs on a net. */
function endsOf(g, skipPart, skipPin) {
  if (!g) return [];
  const real = g.pins.filter((p) => !p.info.plain && !p.pin.inner && !(p.part.id === skipPart && p.pin.id === skipPin)).map((p) => (p.part.type === 'board' ? `Board ${p.pin.name}` : [p.part.ref, p.part.label, p.pin.name].filter(Boolean).join(' ')));
  const rails = g.rails.map((r) => ({ GND: 'Ground', '3V3': '3.3 V', '5V': '5 V' })[r] ?? r);
  return [...rails, ...new Set(g.rails.length ? real.filter((x) => !/^Board (GND|3V3|5V)$/.test(x)) : real)];
}

export function showSheetTab(name) { tab = name; renderLists(); }
export function renderLists() {
  for (const t of ['parts', 'nets']) $('tab-' + t).setAttribute('aria-selected', String(t === tab));
  $('pane-list').setAttribute('aria-labelledby', 'tab-' + tab);
  const pane = $('pane-list'), rows = partsList(store.project), hint = (t) => h('p', { class: 'hint' }, t);
  if (tab === 'parts') return pane.replaceChildren(...(rows.length ? [h('table', { class: 'list' }, h('thead', {}, h('tr', {}, h('th', {}, 'Part'), h('th', {}, 'How many'))), h('tbody', {}, rows.map((r) => h('tr', {}, h('td', {}, h('button', { type: 'button', class: 'name', onclick: () => (r.ids.length === 1 ? revealPart(r.ids[0]) : selectParts(r.ids)) }, h('b', {}, [r.title, r.value].filter(Boolean).join(', ')), h('small', {}, r.refs.join(', ')))), h('td', {}, r.ids.length)))))] : [hint('Every part you place is listed here, ready to use as a shopping list.')]));
  const list = store.sheet.result.nets.list.filter((g) => g.wired);
  pane.replaceChildren(...(list.length ? [h('ul', { class: 'nets' }, list.map((g) => {
    const w = circuit().wires.find((x) => store.sheet.result.nets.netOf(...x.from) === g);
    return h('li', {}, h('button', { type: 'button', class: 'name', onclick: () => w && selectParts([], w.id) }, h('b', {}, ({ GND: 'Ground', '3V3': '3.3 V', '5V': '5 V' })[g.name] ?? g.name), h('small', {}, endsOf(g).filter((x) => !['Ground', '3.3 V', '5 V', 'VCC'].includes(x)).join(', '))));
  }))] : [hint('Connect pins and you can read here what goes where, wire by wire.')]));
}
export const partsText = () => partsList(store.project).map((r) => `${r.ids.length} x ${[r.title, r.value].filter(Boolean).join(', ')} (${r.refs.join(', ')})`).join('\n');
