// The board you wire things up on.
import { h, $, icon } from './dom.js';
import { store, sim, patch, here, nodeById, look, edit, changed, goInto } from './store.js';
import { createNode, newId, isCustom, uses, groupNodes, NODES_BY_CAT } from '../core/library.js';
import { TYPES, whyNot, toText } from '../core/types.js';
import { BOARDS } from '../core/boards.js';
import { toast } from './toast.js';

const W = 210, HEAD = 34, SUB = 24, ROW = 28, GRID = 10;
export const view = { x: 40, y: 40, z: 1 };
let board, layer, wiresEl, dragWire = null;
let live = [], liveWires = [];
const geo = new Map(); // node id -> { node, info, top, height }

export const COLORS = { number: 'var(--number)', bool: 'var(--bool)', pulse: 'var(--pulse)', text: 'var(--text)' };
const SHAPES = { // each type has its own shape too, so colour isn't the only cue
  number: () => h('circle', { cx: 8, cy: 8, r: 5.5 }), bool: () => h('rect', { x: 3, y: 3, width: 10, height: 10, rx: 1.5 }),
  pulse: () => h('polygon', { points: '4,2 13.500,8 4,14' }), text: () => h('polygon', { points: '8,1.500 14.500,8 8,14.500 1.500,8' }),
};
export const portShape = (t) => h('svg', { viewBox: '0 0 16 16', class: 'shape', style: { '--c': COLORS[t] }, 'aria-hidden': 'true' }, SHAPES[t]());

export function initCanvas() {
  board = $('board'); layer = $('layer'); wiresEl = $('wires');
  board.addEventListener('pointerdown', down);
  board.addEventListener('wheel', wheel, { passive: false });
  board.addEventListener('dblclick', (e) => {
    const el = e.target.closest('.node');
    if (el) { const n = nodeById(el.dataset.id); if (isCustom(n.type)) goInto(n); else if (n.type === 'note') $('inspector').querySelector('textarea')?.focus(); return; }
    if (!e.target.closest('button, .hud')) openPalette(e.clientX, e.clientY);
  });
  new ResizeObserver(() => applyView()).observe(board);
}

const measure = (node, info) => {
  const top = HEAD + (info.sub ? SUB : 0) + (info.def?.extra ?? 0);
  return { node, info, top, height: node.type === 'note' ? 0 : top + (info.out.length + info.in.length) * ROW + 8 };
};
const portPos = (id, port, side) => {
  const g = geo.get(id);
  if (!g) return null;
  const i = side === 'out' ? g.info.out.findIndex((p) => p.id === port) : g.info.out.length + g.info.in.findIndex((p) => p.id === port);
  return { x: g.node.x + (side === 'out' ? W : 0), y: g.node.y + g.top + i * ROW + ROW / 2 };
};
const curve = (a, b) => { const d = Math.max(40, Math.min(160, Math.abs(b.x - a.x) * 0.5 + Math.abs(b.y - a.y) * 0.15)); return `M${a.x} ${a.y}C${a.x + d} ${a.y} ${b.x - d} ${b.y} ${b.x} ${b.y}`; };

export function toBoard(cx, cy) { const r = board.getBoundingClientRect(); return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z }; }
const snap = (v) => Math.round(v / GRID) * GRID;

export function applyView() {
  layer.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.z})`;
  const s = 20 * view.z * (view.z < 0.5 ? 2 : 1);
  board.style.backgroundSize = `${s}px ${s}px`;
  board.style.backgroundPosition = `${view.x}px ${view.y}px`;
}
export function fit() {
  const all = [...geo.values()];
  const r = board.getBoundingClientRect();
  if (!all.length) { Object.assign(view, { x: 60, y: 60, z: 1 }); return applyView(); }
  const x0 = Math.min(...all.map((g) => g.node.x)), y0 = Math.min(...all.map((g) => g.node.y));
  const x1 = Math.max(...all.map((g) => g.node.x + W)), y1 = Math.max(...all.map((g) => g.node.y + (g.height || 90)));
  const z = Math.max(0.3, Math.min(1, (r.width - 60) / (x1 - x0), (r.height - 110) / (y1 - y0)));
  Object.assign(view, { z, x: Math.max(30, (r.width - (x1 - x0) * z) / 2) - x0 * z, y: Math.max(56, (r.height - (y1 - y0) * z) / 2) - y0 * z });
  applyView();
}
export function zoom(k, cx, cy) {
  const r = board.getBoundingClientRect(), x = cx === undefined ? r.width / 2 : cx - r.left, y = cy === undefined ? r.height / 2 : cy - r.top;
  const z = Math.max(0.25, Math.min(2, view.z * k));
  view.x = x - (x - view.x) * (z / view.z); view.y = y - (y - view.y) * (z / view.z); view.z = z;
  applyView();
}
function wheel(e) {
  if (e.target.closest('.palette')) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.004)), e.clientX, e.clientY);
  else { const k = e.deltaMode ? 30 : 1; view.x -= (e.shiftKey ? e.deltaY : e.deltaX) * k; view.y -= (e.shiftKey ? 0 : e.deltaY) * k; applyView(); }
}
export function showNode(id) {
  const g = geo.get(id); if (!g) return;
  const r = board.getBoundingClientRect();
  view.x = r.width / 2 - (g.node.x + W / 2) * view.z; view.y = r.height / 2 - (g.node.y + g.height / 2) * view.z;
  applyView();
}

// ------------------------------------------------------------------ drawing
export function renderCanvas() {
  const p = patch(), prefix = here().key, focus = document.activeElement?.dataset?.fid;
  const problems = new Map();
  for (const x of store.result.problems) if (x.key.startsWith(prefix)) { const id = x.key.slice(prefix.length).split('/')[0]; if (problems.get(id)?.level !== 'error') problems.set(id, x); }
  geo.clear(); live = []; liveWires = [];
  const wired = new Set(p.wires.map((w) => w.to.join('.')));
  const els = p.nodes.map((node) => {
    const info = look(node) ?? { title: 'Unknown node', in: [], out: [], props: [] };
    const g = measure(node, info);
    geo.set(node.id, g);
    return nodeEl(node, info, g, wired, problems.get(node.id));
  });
  $('nodes').replaceChildren(...els);
  drawWires();
  if (focus) board.querySelector(`[data-fid="${CSS.escape(focus)}"]`)?.focus();
  $('empty').hidden = p.nodes.length > 0;
}

function nodeEl(node, info, g, wired, problem) {
  const key = here().key + node.id, isNote = node.type === 'note';
  const sel = store.selected.has(node.id);
  const pins = info.custom ? [] : info.props.filter((q) => q.kind === 'pin').map((q) => BOARDS[store.project.board].pins.find((x) => x.id === node.props[q.id])?.name ?? '?');
  const title = node.label || info.title;
  const el = h('div', {
    class: `node${sel ? ' sel' : ''}${isNote ? ' note' : ''}${info.custom ? ' custom' : ''}${problem ? ' ' + problem.level : ''}`, 'data-id': node.id, tabindex: 0, role: 'group', 'aria-label': title,
    style: { left: node.x + 'px', top: node.y + 'px' }, onfocus: (e) => { if (e.target === el && !store.selected.has(node.id) && el.matches(':focus-visible')) select([node.id]); },
  });
  if (isNote) { el.append(h('p', {}, node.props.v)); return el; }
  el.append(h('header', {}, h('b', { title: node.label ? `${node.label} (${info.title})` : info.title }, title), problem?.level === 'warn' && h('span', { class: 'tip', title: problem.msg }, '!'), pins.length > 0 && h('span', { class: 'pins', title: 'Pin' }, pins.join(' · ')), info.custom && icon('open')));
  if (info.sub) el.append(h('div', { class: 'sub', title: info.sub }, info.sub));
  if (info.def?.extra) { const c = h('canvas', { width: (W - 16) * 2, height: 104 }); el.append(h('div', { class: 'extra' }, c)); live.push({ plot: c, key, data: [], from: node.id }); }
  for (const p of info.out) {
    const val = h('span', { class: 'val' });
    el.append(h('div', { class: 'row out' }, val, h('span', { class: 'lab' }, p.label), portEl(node.id, p, 'out')));
    live.push(info.custom ? { el: val, key: `${key}/${p.id}`, port: 'y', t: p.t } : { el: val, key, port: p.id, t: p.t });
  }
  for (const p of info.in) {
    const isWired = wired.has(`${node.id}.${p.id}`);
    el.append(h('div', { class: 'row in' }, portEl(node.id, p, 'in', isWired), h('span', { class: 'lab', title: p.label }, p.label), !isWired && valueInput(node, p, 'c')));
  }
  if (problem?.level === 'error') el.append(h('div', { class: 'problem' }, problem.msg));
  return el;
}
const portEl = (id, p, side, wired) => h('span', { class: `port ${side}${wired ? ' wired' : ''}`, 'data-node': id, 'data-port': p.id, 'data-side': side, 'data-t': p.t, title: `${p.label || TYPES[p.t].name}: ${TYPES[p.t].name.toLowerCase()}` }, portShape(p.t));

/** The little field for an input nothing is wired to. Also used by the inspector. */
export function valueInput(node, p, where) {
  const v = node.values[p.id] ?? p.v, fid = `${where}:${node.id}:${p.id}`, set = (x) => edit(() => { nodeById(node.id).values[p.id] = x; });
  const common = { 'data-fid': fid, id: fid.replace(/\W/g, '-'), 'aria-label': p.label };
  if (p.t === 'bool') return h('input', { ...common, type: 'checkbox', class: 'switch', checked: v === true || v === 1, onchange: (e) => set(e.target.checked) });
  if (p.t === 'text') return h('input', { ...common, type: 'text', value: v === 0 ? '' : v ?? '', onchange: (e) => set(e.target.value) });
  if (p.t === 'number') return h('input', { ...common, type: 'text', inputmode: 'decimal', class: 'num', value: String(v ?? 0), onchange: (e) => {
    const n = Number(e.target.value.trim().replace(',', '.'));
    if (e.target.value.trim() === '' || !Number.isFinite(n)) { e.target.value = String(v ?? 0); toast('That isn’t a number.'); } else set(n);
  } });
  return null;
}

function drawWires() {
  const out = [], prefix = here().key;
  for (const w of patch().wires) {
    const a = portPos(w.from[0], w.from[1], 'out'), b = portPos(w.to[0], w.to[1], 'in');
    if (!a || !b) continue;
    const src = geo.get(w.from[0]), t = src.info.out.find((p) => p.id === w.from[1]).t, d = curve(a, b);
    const hidden = dragWire?.lifted === w.id;
    const g = h('g', { class: `wire${store.selectedWire === w.id ? ' sel' : ''}${hidden ? ' lifted' : ''}`, 'data-wire': w.id, style: { '--c': COLORS[t] } }, h('path', { d, class: 'hit' }), h('path', { d, class: 'edge' }), h('path', { d, class: 'core' }));
    out.push(g);
    if (t === 'bool' || t === 'pulse') liveWires.push({ g, key: src.info.custom ? `${prefix}${w.from[0]}/${w.from[1]}` : prefix + w.from[0], port: src.info.custom ? 'y' : w.from[1], t });
  }
  if (dragWire) {
    const fixed = portPos(dragWire.id, dragWire.port, dragWire.side), p = dragWire.at;
    const d = dragWire.side === 'out' ? curve(fixed, p) : curve(p, fixed);
    out.push(h('g', { class: 'wire drag', style: { '--c': COLORS[dragWire.t] } }, h('path', { d, class: 'edge' }), h('path', { d, class: 'core' })));
  }
  wiresEl.replaceChildren(...out);
}

export const show = (v, t) => (t === 'number' ? toText(v, Math.abs(v) >= 100 ? 0 : 2) : t === 'text' ? `“${v}”` : v ? 'on' : 'off');

/** Called every frame while the simulation runs. */
export function renderLive() {
  const now = sim.it.now;
  for (const l of live) {
    const m = sim.it.memory.get(l.key);
    if (l.plot) { plot(l, m); continue; }
    if (!m || !sim.it.ok) { if (l.last !== '') l.el.textContent = l.last = ''; continue; }
    const s = l.t === 'pulse' ? (now - (m.pulsed?.[l.port] ?? -1e9) < 180 ? '●' : '') : show(m.out[l.port], l.t);
    if (s !== l.last) l.el.textContent = l.last = s;
  }
  for (const w of liveWires) {
    const m = sim.it.memory.get(w.key), on = !!m && sim.it.ok && (w.t === 'pulse' ? now - (m.pulsed?.[w.port] ?? -1e9) < 180 : m.out[w.port] === true);
    if (on !== w.on) { w.on = on; w.g.classList.toggle('hot', on); }
  }
}
const history = new Map();
function plot(l, m) {
  if (!m?.in) return;
  let d = history.get(l.key);
  if (!d) history.set(l.key, (d = []));
  if (store.running && d.at !== sim.it.now) { d.push(m.in.x); d.at = sim.it.now; if (d.length > 240) d.shift(); }
  const c = l.plot, x = c.getContext('2d'), lo = Math.min(...d), hi = Math.max(...d), span = hi - lo || 1;
  x.clearRect(0, 0, c.width, c.height);
  x.strokeStyle = getComputedStyle(c).color; x.lineWidth = 3; x.beginPath();
  d.forEach((v, i) => x.lineTo((i / 239) * c.width, c.height - 8 - ((v - lo) / span) * (c.height - 40)));
  x.stroke();
  x.fillStyle = '#fff'; x.font = '600 26px Barlow, sans-serif'; x.fillText(show(m.in.x, 'number'), 6, 26);
}

// ------------------------------------------------------------------ mouse, pen and touch
export function select(ids, wire = null) { store.selected = new Set(ids); store.selectedWire = wire; changed({ selection: true }); }

const pointers = new Map();
function down(e) {
  if (e.target.closest('.hud, .palette')) return;
  closePalette();
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const forget = () => { pointers.delete(e.pointerId); removeEventListener('pointerup', forget); removeEventListener('pointercancel', forget); };
  addEventListener('pointerup', forget); addEventListener('pointercancel', forget);
  if (pointers.size === 2) return pinch();
  if (pointers.size > 2) return;
  const port = e.target.closest('.port');
  if (port && e.button === 0) return startWire(e, port.dataset);
  if (e.target.closest('input, select, textarea, button')) return;
  const nodeDom = e.target.closest('.node'), wire = e.target.closest('.wire');
  if (nodeDom && e.button === 0) return dragNodes(e, nodeDom.dataset.id);
  if (wire && e.button === 0) { document.activeElement?.blur?.(); return select([], wire.dataset.wire); }
  if (e.shiftKey && e.button === 0) return marquee(e);
  document.activeElement?.blur?.();
  const start = { x: e.clientX - view.x, y: e.clientY - view.y };
  let moved = false;
  e.preventDefault();
  track(e, (m) => { if (pointers.size > 1) return; if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) > 3) moved = true; view.x = m.clientX - start.x; view.y = m.clientY - start.y; applyView(); board.classList.add('panning'); },
    () => { board.classList.remove('panning'); if (!moved && (store.selected.size || store.selectedWire)) select([]); });
}
function track(e, move, done) {
  const id = e.pointerId;
  const mv = (m) => m.pointerId === id && move(m);
  const up = (m) => { if (m.pointerId !== id) return; removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); done(m); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}
function pinch() {
  let last = null;
  const mv = (m) => {
    if (!pointers.has(m.pointerId)) return;
    pointers.set(m.pointerId, { x: m.clientX, y: m.clientY });
    if (pointers.size !== 2) return;
    const [a, b] = [...pointers.values()], now = { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (last) { view.x += now.x - last.x; view.y += now.y - last.y; zoom(now.d / last.d, now.x, now.y); }
    last = now;
  };
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
function dragNodes(e, id) {
  const many = e.shiftKey || e.ctrlKey || e.metaKey;
  if (many) { const s = new Set(store.selected); s.has(id) ? s.delete(id) : s.add(id); select(s); if (!s.has(id)) return; } else if (!store.selected.has(id)) select([id]);
  const a = toBoard(e.clientX, e.clientY), start = patch().nodes.filter((n) => store.selected.has(n.id)).map((n) => ({ id: n.id, x: n.x, y: n.y }));
  let moved = false;
  const before = JSON.stringify(store.project);
  track(e, (m) => {
    if (pointers.size > 1) return;
    const b = toBoard(m.clientX, m.clientY), dx = b.x - a.x, dy = b.y - a.y;
    if (!moved && Math.hypot(dx, dy) * view.z < 4) return;
    moved = true;
    for (const s of start) {
      const n = nodeById(s.id); if (!n) continue;
      n.x = snap(s.x + dx); n.y = snap(s.y + dy);
      const el = board.querySelector(`.node[data-id="${s.id}"]`);
      el.style.left = n.x + 'px'; el.style.top = n.y + 'px';
    }
    drawWiresKeepLive();
  }, () => {
    if (!moved) { if (!many && store.selected.size > 1) select([id]); return; }
    const after = JSON.stringify(store.project);
    if (after === before) return;
    store.project = JSON.parse(before);
    edit(() => { store.project = JSON.parse(after); });
  });
}
function drawWiresKeepLive() { liveWires = []; drawWires(); }
function marquee(e) {
  const box = h('div', { class: 'marquee' }), r = board.getBoundingClientRect(), base = new Set(store.selected);
  board.append(box); e.preventDefault();
  track(e, (m) => {
    const x = Math.min(e.clientX, m.clientX), y = Math.min(e.clientY, m.clientY), w = Math.abs(m.clientX - e.clientX), hh = Math.abs(m.clientY - e.clientY);
    Object.assign(box.style, { left: x - r.left + 'px', top: y - r.top + 'px', width: w + 'px', height: hh + 'px' });
  }, (m) => {
    box.remove();
    const a = toBoard(Math.min(e.clientX, m.clientX), Math.min(e.clientY, m.clientY)), b = toBoard(Math.max(e.clientX, m.clientX), Math.max(e.clientY, m.clientY));
    for (const g of geo.values()) if (g.node.x < b.x && g.node.x + W > a.x && g.node.y < b.y && g.node.y + (g.height || 60) > a.y) base.add(g.node.id);
    select(base);
  });
}

// ------------------------------------------------------------------ wiring
const fits = (d, id, p, side) => side !== d.side && id !== d.id && !(d.side === 'out' ? whyNot(d.t, p.t, p) : whyNot(p.t, d.t, d.p));
function startWire(e, { node, port, side, t }) {
  e.preventDefault(); e.stopPropagation();
  const g = geo.get(node), p = g.info[side].find((q) => q.id === port);
  const old = side === 'in' && patch().wires.find((w) => w.to[0] === node && w.to[1] === port);
  dragWire = old // pulling on a connected input picks the wire up again
    ? { id: old.from[0], port: old.from[1], side: 'out', lifted: old.id, t: geo.get(old.from[0]).info.out.find((q) => q.id === old.from[1]).t }
    : { id: node, port, side, t, p };
  dragWire.at = toBoard(e.clientX, e.clientY);
  let moved = false;
  board.classList.add('wiring');
  for (const el of board.querySelectorAll('.port')) { const q = geo.get(el.dataset.node).info[el.dataset.side].find((x) => x.id === el.dataset.port); el.classList.toggle('no', !fits(dragWire, el.dataset.node, q, el.dataset.side)); }
  drawWiresKeepLive();
  track(e, (m) => { if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) > 5) moved = true; dragWire.at = toBoard(m.clientX, m.clientY); drawWiresKeepLive(); }, (m) => {
    const d = dragWire; dragWire = null; board.classList.remove('wiring');
    const over = document.elementFromPoint(m.clientX, m.clientY), nodeDom = over?.closest?.('.node'), portDom = over?.closest?.('.port') ?? nearestPort(over, m);
    if (!moved) { renderCanvas(); return; }
    let target = null;
    if (portDom && portDom.dataset.node !== d.id && portDom.dataset.side !== d.side) target = [portDom.dataset.node, portDom.dataset.port];
    else if (nodeDom && nodeDom.dataset.id !== d.id) {
      const tg = geo.get(nodeDom.dataset.id), taken = new Set(patch().wires.map((w) => w.to.join('.')));
      const list = d.side === 'out' ? [...tg.info.in].sort((a, b) => taken.has(`${tg.node.id}.${a.id}`) - taken.has(`${tg.node.id}.${b.id}`) || (b.t === d.t) - (a.t === d.t)) : [...tg.info.out].sort((a, b) => (b.t === d.t) - (a.t === d.t));
      const q = list.find((x) => fits(d, tg.node.id, x, d.side === 'out' ? 'in' : 'out'));
      if (q) target = [tg.node.id, q.id]; else if (list[0]) target = [tg.node.id, list[0].id];
    }
    if (target) return connect(d.side === 'out' ? [d.id, d.port] : target, d.side === 'out' ? target : [d.id, d.port], d.lifted);
    if (d.lifted) return edit(() => { patch().wires = patch().wires.filter((w) => w.id !== d.lifted); });
    renderCanvas();
    if (over && board.contains(over) && !nodeDom) openPalette(m.clientX, m.clientY, d);
  });
}
function nearestPort(over, m) {
  if (!over || !board.contains(over)) return null;
  let best = null, bd = 18;
  for (const el of board.querySelectorAll('.port:not(.no)')) { const r = el.getBoundingClientRect(), k = Math.hypot(r.x + r.width / 2 - m.clientX, r.y + r.height / 2 - m.clientY); if (k < bd) { bd = k; best = el; } }
  return best;
}
export function connect(from, to, replacing = null) {
  const a = look(nodeById(from[0])).out.find((p) => p.id === from[1]), b = look(nodeById(to[0])).in.find((p) => p.id === to[1]);
  const no = whyNot(a.t, b.t, b);
  if (no) { toast(no); renderCanvas(); return false; }
  edit(() => {
    const p = patch();
    p.wires = p.wires.filter((w) => w.id !== replacing && !(w.to[0] === to[0] && w.to[1] === to[1]));
    p.wires.push({ id: newId('w'), from, to });
  });
  return true;
}

// ------------------------------------------------------------------ adding nodes
export function libraryItems() {
  const own = Object.values(store.project.patches).filter((p) => p.id !== store.project.main).map((p) => ({ type: 'patch:' + p.id, title: p.name, desc: p.desc || 'A node of your own.', cat: 'Your nodes', keywords: '', blocked: uses(store.project, p.id, here().patch), own: p }));
  const inside = here().patch !== store.project.main;
  return [...NODES_BY_CAT.filter((n) => n.cat !== 'Custom node' || inside), ...own];
}
export function search(items, q) {
  q = q.trim().toLowerCase();
  if (!q) return items;
  const rank = (n) => { const t = n.title.toLowerCase(), k = (n.keywords ?? '').toLowerCase(); return t === q ? 0 : t.startsWith(q) ? 1 : t.includes(q) ? 2 : k.split(' ').some((w) => w.startsWith(q)) ? 3 : k.includes(q) || n.desc.toLowerCase().includes(q) ? 4 : 9; };
  return items.map((n) => [rank(n), n]).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0]).map(([, n]) => n);
}
export function addNode(type, x, y, wireFrom = null) {
  const item = libraryItems().find((i) => i.type === type);
  if (item?.blocked) return toast('A node can’t contain itself.');
  if (x === undefined) { // no position given: middle of the view, stepping aside if something is there
    const r = board.getBoundingClientRect();
    ({ x, y } = toBoard(r.left + r.width / 2 - (W / 2) * view.z, r.top + r.height / 3));
    while ([...geo.values()].some((g) => Math.abs(g.node.x - x) < 40 && Math.abs(g.node.y - y) < 40)) { x += 40; y += 40; }
  }
  let id;
  edit((project) => {
    const node = createNode(project, type, snap(x), snap(y));
    id = node.id;
    const info = look(node);
    if (wireFrom) {
      const list = wireFrom.side === 'out' ? info.in : info.out;
      const q = [...list].sort((a, b) => (b.t === wireFrom.t) - (a.t === wireFrom.t)).find((p) => fits(wireFrom, id, p, wireFrom.side === 'out' ? 'in' : 'out'));
      if (wireFrom.side === 'in') node.x -= W;
      patch().nodes.push(node);
      if (q) {
        const mine = [wireFrom.id, wireFrom.port], theirs = [id, q.id], [from, to] = wireFrom.side === 'out' ? [mine, theirs] : [theirs, mine];
        patch().wires = patch().wires.filter((w) => w.to.join('.') !== to.join('.'));
        patch().wires.push({ id: newId('w'), from, to });
      }
    } else patch().nodes.push(node);
    store.selected = new Set([id]); store.selectedWire = null;
  });
  return id;
}

let palette = null;
export function closePalette() { palette?.remove(); palette = null; }
export function openPalette(cx, cy, wire = null) {
  closePalette();
  const r = board.getBoundingClientRect();
  if (cx === undefined) { cx = r.left + r.width / 2 - 150; cy = r.top + 60; }
  const at = toBoard(cx, cy);
  const items = libraryItems().filter((i) => {
    if (i.blocked) return false;
    if (!wire) return true;
    const info = look(createNode(store.project, i.type, 0, 0));
    return (wire.side === 'out' ? info.in : info.out).some((p) => fits(wire, '', p, wire.side === 'out' ? 'in' : 'out'));
  });
  let shown = items, cur = 0;
  const list = h('ul', { role: 'listbox', id: 'palette-list' }), input = h('input', { type: 'text', id: 'palette-search', placeholder: wire ? 'What should this wire go to?' : 'Search nodes', 'aria-label': 'Search nodes', autocomplete: 'off', role: 'combobox', 'aria-controls': 'palette-list', 'aria-expanded': 'true' });
  const add = (i) => { closePalette(); if (i) { addNode(i.type, at.x, at.y - (wire ? 48 : 0), wire); setTimeout(() => board.querySelector('.node.sel')?.focus({ preventScroll: true })); } };
  const draw = () => {
    list.replaceChildren(...shown.map((i, k) => h('li', { role: 'option', id: 'pal-' + k, 'aria-selected': String(k === cur), title: i.desc, onpointerenter: () => { if (cur !== k) { cur = k; [...list.children].forEach((c, j) => c.setAttribute('aria-selected', String(j === cur))); } }, onclick: () => add(i) }, h('span', {}, i.title), h('small', {}, i.cat))));
    if (!shown.length) list.append(h('li', { class: 'none' }, 'No node matches. Try another word, or use a Formula.'));
    input.setAttribute('aria-activedescendant', 'pal-' + cur);
    list.children[cur]?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { shown = search(items, input.value); cur = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cur = (cur + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % (shown.length || 1); draw(); }
    if (e.key === 'Enter') add(shown[cur]);
    if (e.key === 'Escape') { e.stopPropagation(); closePalette(); }
  });
  palette = h('div', { class: 'palette', style: { left: Math.max(8, Math.min(cx - r.left, r.width - 308)) + 'px', top: Math.max(8, Math.min(cy - r.top, r.height - 330)) + 'px' } }, input, list);
  board.append(palette); draw(); input.focus();
}

// ------------------------------------------------------------------ actions on the selection
let clip = null;
export const actions = {
  remove() {
    if (store.selectedWire) return edit(() => { patch().wires = patch().wires.filter((w) => w.id !== store.selectedWire); });
    if (!store.selected.size) return;
    edit(() => { const p = patch(); p.nodes = p.nodes.filter((n) => !store.selected.has(n.id)); p.wires = p.wires.filter((w) => !store.selected.has(w.from[0]) && !store.selected.has(w.to[0])); });
  },
  copy() {
    if (!store.selected.size) return;
    const p = patch(), ids = store.selected;
    clip = structuredClone({ nodes: p.nodes.filter((n) => ids.has(n.id)), wires: p.wires.filter((w) => ids.has(w.from[0]) && ids.has(w.to[0])), times: 0 });
    return true;
  },
  paste() {
    if (!clip) return;
    const nodes = clip.nodes.filter((n) => !isCustom(n.type) || (store.project.patches[n.type.slice(6)] && !uses(store.project, n.type.slice(6), here().patch)));
    if (!nodes.length) return toast('That can’t be pasted here.');
    clip.times++;
    edit((project) => {
      const ids = new Map();
      for (const n of structuredClone(nodes)) {
        const id = newId(); ids.set(n.id, id);
        // copies get pins of their own, so pasting never causes a pin clash
        const pins = new Set((look(n)?.props ?? []).filter((q) => q.kind === 'pin').map((q) => q.id));
        const props = Object.fromEntries(Object.entries(n.props).filter(([k]) => !pins.has(k)));
        patch().nodes.push(createNode(project, n.type, n.x + 40 * clip.times, n.y + 40 * clip.times, { ...n, id, x: n.x + 40 * clip.times, y: n.y + 40 * clip.times, props }));
      }
      for (const w of clip.wires) if (ids.has(w.from[0]) && ids.has(w.to[0])) patch().wires.push({ id: newId('w'), from: [ids.get(w.from[0]), w.from[1]], to: [ids.get(w.to[0]), w.to[1]] });
      store.selected = new Set(ids.values());
    });
  },
  duplicate() { const keep = clip; if (actions.copy()) { actions.paste(); clip = keep; } },
  selectAll() { select(patch().nodes.map((n) => n.id)); },
  nudge(dx, dy) { if (store.selected.size) edit(() => { for (const n of patch().nodes) if (store.selected.has(n.id)) { n.x += dx; n.y += dy; } }, 'nudge'); },
  group() {
    if (!store.selected.size) return;
    let box;
    edit((project) => { box = groupNodes(project, here().patch, store.selected, `My node ${Object.keys(project.patches).length}`); if (box) store.selected = new Set([box.id]); });
    if (!box) return toast('Select some nodes first.');
    toast('Made a node of your own. Give it a name on the right.');
    setTimeout(() => { const name = $('type-name'); name?.focus(); name?.select(); });
  },
};

