// The floating toolbox on the circuit sheet, and what each tool does with the mouse, pen or finger.
import { h, $, icon } from './dom.js';
import { store, edit } from './store.js';
import { circuitOf, createPart, describePart, wireRun, eraseWires, eraseParts, wayOut } from '../core/circuit.js';
import { track } from './viewport.js';
import { toast } from './toast.js';
import { addWire, partById, pinNear, placeBlock, selectParts, snap, splitWire, turnParts } from './sheet.js';

const TOOLS = [
  { id: 'select', title: 'Select', key: 's' },
  { id: 'wire', title: 'Wire', key: 'w', hint: 'Click a pin, then a pin or wire to connect it to. Click empty paper on the way for a corner. Esc stops.' },
  { id: 'erase', title: 'Eraser', key: 'e', hint: 'Click a part or a wire, or sweep over several. Ctrl+Z brings them back.' },
  { id: 'block', title: 'Block', key: 'b', hint: 'Drag a box, or click to place one. Then put parts in it: they move along with it.' },
  // These turn what is selected. With nothing selected they are tools: every part you click turns.
  { id: 'ccw', title: 'Rotate left', key: 'shift+r', turns: true, hint: 'Click a part to turn it a quarter to the left.' },
  { id: 'cw', title: 'Rotate right', key: 'r', turns: true, hint: 'Click a part to turn it a quarter to the right.' },
  { id: 'mirror', title: 'Mirror', key: 'm', turns: true, hint: 'Click a part to swap its left and right side.' },
  { id: 'gnd', title: 'Ground', key: 'g', stamp: true, hint: 'Click a pin to connect it to ground.' },
  { id: 'v33', title: '3.3 V', key: '3', stamp: true, hint: 'Click a pin to connect it to 3.3 V.' },
  { id: 'v5', title: '5 V', key: '5', stamp: true, hint: 'Click a pin to connect it to 5 V.' },
  { id: 'vcc', title: 'VCC', key: 'v', stamp: true, hint: 'Click a pin to connect it to VCC, a supply of your own.' },
  { id: 'tag', title: 'Label', key: 'l', stamp: true, hint: 'Click a pin and type a name. Pins with the same label are connected. Choose Input or Output next to the toolbox.' },
];
let vp, surface, tool = 'select', aim = [], labelDir = 'in';
/** The wire being drawn: { start, corners }. start is { pin: [part, pin] } or { wire, x, y }. */
let draft = null, pointer = null;
const told = new Set();
const local = (e) => vp.toLocal(e.clientX, e.clientY);

export function initTools(viewport) {
  vp = viewport; surface = $('sheet');
  const button = (t, bare) => h('button', { type: 'button', id: 'tool-' + t.id, 'data-tool': t.id, 'aria-label': bare && t.title, 'aria-pressed': 'false', 'aria-keyshortcuts': t.key, title: `${t.title} (${t.key === 'shift+r' ? 'Shift+R' : t.key.toUpperCase()})`, onclick: () => pick(t) }, icon('tool-' + t.id), !bare && [h('span', {}, t.title), h('kbd', { 'aria-hidden': 'true' }, t.key.toUpperCase())]);
  const [left, right] = TOOLS.filter((t) => ['ccw', 'cw'].includes(t.id));
  $('toolbox').append(...TOOLS.flatMap((t) => (t === right ? [] : [t === left ? h('div', { class: 'turns', role: 'group', 'aria-label': 'Rotate' }, button(left, true), button(right, true), h('span', { 'aria-hidden': 'true' }, 'Rotate'), h('kbd', { 'aria-hidden': 'true' }, 'R')) : button(t)])));
  // Next to the box while the Label tool is on: what kind of label comes next.
  $('toolbox').append(h('div', { id: 'label-dir', role: 'group', 'aria-label': 'Kind of label', hidden: true }, [['in', 'Input', 'M3 12l6-6h12v12H9z'], ['out', 'Output', 'M21 12l-6-6H3v12h12z']].map(([dir, title, d]) => h('button', { type: 'button', id: 'label-' + dir, 'aria-pressed': String(dir === labelDir), onclick: () => { labelDir = dir; for (const b of $('label-dir').children) b.setAttribute('aria-pressed', String(b.id === 'label-' + dir)); } }, h('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, h('path', { d })), h('span', {}, title)))));
  $('toolbox-grip').addEventListener('pointerdown', moveBox);
  try { const at = JSON.parse(localStorage.getItem(PLACE)); if (at) putBox(at); } catch { /* it starts in its usual place */ }
  surface.addEventListener('pointermove', (e) => { pointer = e; hover(e); });
  surface.addEventListener('pointerleave', () => { if (!draft) light([]); });
  surface.addEventListener('contextmenu', (e) => { if (tool !== 'select' && !e.target.closest('.hud, .palette')) { e.preventDefault(); if (!stopWire()) useTool('select'); } });
  useTool('select');
}
const pick = (t) => (t.turns && store.sheet.selected.size ? turnParts(store.sheet.selected, t.id) : useTool(t.id));
export function useTool(id) {
  stopWire(); light([]);
  tool = id; surface.dataset.tool = id;
  for (const b of $('toolbox').querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === id));
  $('label-dir').hidden = id !== 'tag'; placeChoice();
  if (id !== 'select' && (store.sheet.selected.size || store.sheet.wire)) selectParts([]);
  const { hint } = TOOLS.find((t) => t.id === id);
  if (hint && !told.has(id)) { told.add(id); toast(hint); }
}
/** Tool keys, Esc and Backspace. True when the key did something here. */
export function toolKey(key, shift) {
  if (key === 'escape') { if (stopWire()) return true; if (tool === 'select') return false; useTool('select'); return true; }
  if (key === 'backspace' && draft) { if (draft.corners.length) draft.corners.pop(); else stopWire(); drawDraft(); return true; }
  const t = TOOLS.find((x) => x.key === (shift && key === 'r' ? 'shift+r' : key));
  if (t) pick(t);
  return !!t;
}
/** Ctrl+Z while drawing takes back the last corner. */
export const undoCorner = () => !!draft && toolKey('backspace');

/** Handles a press for every tool but Select. False leaves it to the sheet. */
export function toolDown(e) {
  if (tool === 'select' || e.button !== 0) return false;
  document.activeElement?.blur?.();
  if (tool === 'wire') pressWire(e);
  else if (tool === 'erase') sweep(e);
  else if (tool === 'block') drawBlock(e);
  else if (turning()) {
    const id = turnable(e);
    if (!id) return vp.pan(e, () => toast('Click a part to turn it.')), true;
    e.preventDefault(); turnParts(new Set([id]), tool);
  } else { const at = target(e); if (at) { e.preventDefault(); stamp(at); } else vp.pan(e, () => stamp({ ...local(e), empty: true })); }
  return true;
}
/** After a redraw the marks and the half-drawn wire have to come back. */
export function toolsRedrawn() {
  if (draft?.start.pin && !partById(draft.start.pin[0]) || draft?.start.wire && !circuitOf(store.project).wires.some((w) => w.id === draft.start.wire)) draft = null;
  if (pointer && tool !== 'select') hover(pointer);
}

// ------------------------------------------------------------------ what is under the pointer
function target(e) {
  const over = document.elementFromPoint(e.clientX, e.clientY);
  if (!over || !surface.contains(over) || over.closest('.hud, .palette')) return null;
  const pin = over.closest('.pin') ?? pinNear(e);
  if (pin) return { pin: [pin.dataset.part, pin.dataset.pin], el: pin };
  const part = over.closest('.part:not(.block,.ports)'); // the inside of a block is empty paper
  if (part) {
    const pins = part.querySelectorAll('.pin');
    return pins.length === 1 ? { pin: [part.dataset.id, pins[0].dataset.pin], el: pins[0] } : { part: part.dataset.id };
  }
  const wire = over.closest('.net'), at = local(e);
  return wire && { wire: wire.dataset.wire, x: at.x, y: at.y, el: wire };
}
const turning = () => TOOLS.find((t) => t.id === tool).turns;
/** The part under the pointer, also when you point at one of its pins. */
function turnable(e) {
  const over = document.elementFromPoint(e.clientX, e.clientY), part = surface.contains(over) && !over.closest('.hud, .palette') && over.closest('.part:not(.block,.ports,.dot)');
  return part ? part.dataset.id : null;
}
/** What the eraser would take away. Dots where wires meet go by themselves once their wires are gone. */
function victim(x, y) {
  for (const el of document.elementsFromPoint(x, y)) {
    if (el.closest('.hud, .palette')) return null;
    const part = el.closest('.part'), wire = el.closest('.net');
    if (part?.matches('.block, .ports')) continue; // too much to lose in one sweep: a block is deleted from its panel
    if (part && !part.classList.contains('dot')) return { part: part.dataset.id };
    if (part && !part.querySelector('.pin.on')) return { part: part.dataset.id };
    if (wire) return { wire: wire.dataset.wire };
  }
  return null;
}
const elementsOf = (v) => (!v?.part && !v?.wire ? [] : v.part ? [$('sheet-svg').querySelector(`.part[data-id="${v.part}"]`)] : [...wireRun(store.project, v.wire).wires].map((id) => $('sheet-svg').querySelector(`.net[data-wire="${id}"]`))).filter(Boolean);
function light(els) {
  for (const el of aim) el.classList.remove('aim');
  aim = els; for (const el of aim) el.classList.add('aim');
}
function hover(e) {
  if (tool === 'select' || tool === 'block' || sweeping) return;
  if (tool === 'erase') return light(elementsOf(victim(e.clientX, e.clientY)));
  if (turning()) return light(elementsOf({ part: turnable(e) }));
  const t = target(e); light(t?.el ? [t.el] : []);
  drawDraft();
}

// ------------------------------------------------------------------ wire
const pinPlace = ([part, pin]) => describePart(store.project, partById(part)).pins.find((q) => q.id === pin);
const startPlace = () => (draft.start.pin ? pinPlace(draft.start.pin) : { x: snap(draft.start.x), y: snap(draft.start.y), d: '' });
export function stopWire() { const was = !!draft; draft = null; $('wire-drag')?.replaceChildren(); return was; }
function drawDraft() {
  const layer = $('wire-drag');
  if (!draft || !pointer) return layer?.replaceChildren();
  const a = startPlace(), at = target(pointer), end = at?.pin ? pinPlace(at.pin) : local(pointer), pts = [a];
  let flat = a.d === 'l' || a.d === 'r' || (a.d === '' && Math.abs(end.x - a.x) >= Math.abs(end.y - a.y));
  for (const p of [...draft.corners, end]) {
    const q = pts.at(-1);
    if (q.x !== p.x && q.y !== p.y) { pts.push(flat ? { x: p.x, y: q.y } : { x: q.x, y: p.y }); flat = !flat; }
    if (q.x !== p.x || q.y !== p.y) flat = pts.at(-1).y === p.y;
    pts.push(p);
  }
  layer.replaceChildren(h('path', { d: 'M' + pts.map((p) => `${p.x} ${p.y}`).join('L') }), ...draft.corners.map((p) => h('circle', { cx: p.x, cy: p.y, r: 4 })));
}
function corner(e) {
  const p = local(e), q = { x: snap(p.x), y: snap(p.y) }, last = draft.corners.at(-1) ?? startPlace();
  if (last.x !== q.x || last.y !== q.y) draft.corners.push(q);
  drawDraft();
}
function pressWire(e) {
  const at = target(e);
  if (at?.part) { e.preventDefault(); return toast('Click one of the pins of this part.'); }
  if (!at) return vp.pan(e, () => (draft ? corner(e) : toast('Start on a pin, or on a wire to branch off.')));
  e.preventDefault();
  if (draft) return finish(at);
  draft = { start: at, corners: [] }; pointer = e; drawDraft();
  // Dragging works too: let go on a pin or wire to connect, or on empty paper for a corner.
  let moved = false, pinched = false;
  track(e, (m) => { pointer = m; if (vp.fingers() > 1) pinched = true; if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) > 5) moved = true; }, (m) => {
    if (pinched) return void stopWire();
    if (!moved || !draft || m.type === 'pointercancel') return;
    const end = target(m);
    if (end?.pin || end?.wire) finish(end); else if (!end && surface.contains(document.elementFromPoint(m.clientX, m.clientY))) corner(m);
  });
}
function finish(at) {
  const { start, corners } = draft, same = (start.pin && start.pin.join('|') === at.pin?.join('|')) || (start.wire && start.wire === at.wire);
  if (same) { if (!corners.length) stopWire(); return; }
  stopWire();
  edit((project) => {
    const c = circuitOf(project), end = (t) => t.pin ?? [splitWire(t.wire, t).id, '1'];
    const stops = [end(start), ...corners.map((p) => { const j = createPart(project, 'junction', p.x, p.y); c.parts.push(j); return [j.id, '1']; }), end(at)];
    for (let i = 1; i < stops.length; i++) addWire(stops[i - 1], stops[i]);
    store.sheet.selected.clear(); store.sheet.wire = null;
  });
}

// ------------------------------------------------------------------ eraser
let sweeping = false;
function sweep(e) {
  e.preventDefault();
  const parts = new Set(), wires = new Set();
  let last = e, pinched = false;
  const hit = (x, y) => {
    const v = victim(x, y);
    if (!v || (v.part ? parts : wires).has(v.part ?? v.wire)) return;
    if (v.part) parts.add(v.part); else for (const id of wireRun(store.project, v.wire).wires) wires.add(id);
    for (const el of elementsOf(v)) el.classList.add('gone');
  };
  sweeping = true; light([]); hit(e.clientX, e.clientY);
  track(e, (m) => {
    if (vp.fingers() > 1) pinched = true;
    // Fast sweeps skip pixels, so look along the way.
    const n = Math.ceil(Math.hypot(m.clientX - last.clientX, m.clientY - last.clientY) / 5);
    for (let i = 1; i <= n; i++) hit(last.clientX + ((m.clientX - last.clientX) * i) / n, last.clientY + ((m.clientY - last.clientY) * i) / n);
    last = m;
  }, (m) => {
    sweeping = false;
    for (const el of surface.querySelectorAll('.gone')) el.classList.remove('gone');
    if (pinched || m.type === 'pointercancel' || (!parts.size && !wires.size)) return;
    edit((project) => { eraseWires(project, wires); eraseParts(project, parts); });
  });
}

// ------------------------------------------------------------------ circuit block
function drawBlock(e) {
  e.preventDefault();
  const a = local(e);
  let b = null, pinched = false;
  track(e, (m) => {
    if (vp.fingers() > 1) pinched = true;
    if (!b && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 5) return;
    b = local(m);
    $('wire-drag').replaceChildren(h('rect', { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y), rx: 6 }));
  }, (m) => {
    $('wire-drag').replaceChildren();
    if (pinched || m.type === 'pointercancel') return;
    useTool('select');
    if (b) placeBlock(a, b); else placeBlock({ x: a.x - 160, y: a.y - 110 }, { x: a.x + 160, y: a.y + 110 });
  });
}

// ------------------------------------------------------------------ ground, supplies and labels
function stamp(at) {
  if (at.part) return toast('Click one of the pins of this part.');
  let made;
  edit((project) => {
    const c = circuitOf(project), from = at.pin ?? (at.wire && [splitWire(at.wire, at).id, '1']);
    made = createPart(project, tool, snap(at.x ?? 0), snap(at.y ?? 0), tool === 'tag' ? { props: { dir: labelDir } } : {});
    if (from) wayOut(project, made, from);
    c.parts.push(made);
    if (from) addWire(from, [made.id, '1']);
    store.sheet.selected = new Set(tool === 'tag' ? [made.id] : []); store.sheet.wire = null;
  });
  // A name has to be typed, so go straight to its field.
  if (tool === 'tag') setTimeout(() => { const f = $('p-value'); f?.focus(); f?.select(); });
}

// ------------------------------------------------------------------ moving the box
const PLACE = 'wirebench.toolbox';
/** The label choice opens on the side of the box that has room. */
function placeChoice() { const b = $('toolbox').getBoundingClientRect(), s = surface.getBoundingClientRect(); $('label-dir').classList.toggle('left', b.right + 110 > s.right); }
function putBox(at) { ['--x', '--y'].forEach((k, i) => $('toolbox').style.setProperty(k, Math.max(8, Number(at[i]) || 8) + 'px')); }
function moveBox(e) {
  e.preventDefault();
  const box = $('toolbox');
  let at = null;
  const r = box.getBoundingClientRect(), s = surface.getBoundingClientRect();
  track(e, (m) => {
    putBox(at = [r.left - s.left + m.clientX - e.clientX, r.top - s.top + m.clientY - e.clientY]); placeChoice();
  }, () => { try { if (at) localStorage.setItem(PLACE, JSON.stringify(at)); } catch { /* then it isn't remembered */ } });
}
