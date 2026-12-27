// The project being edited, its history, and the running simulation.
import { emptyProject, tidy, check, describe, parseProject, isCustom } from '../core/graph.js';
import { checkCircuit, circuitOf, tidyCircuit, missing } from '../core/circuit.js';
import { generate } from '../core/codegen.js';
import { Simulator } from '../core/sim.js';

const KEY = 'wirebench.project.v1';
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window: the file menu still works */ } };

export const store = {
  project: emptyProject(),
  /** Which patch is on screen: [{ patch, key }], key being the prefix of its nodes in the simulation. */
  trail: [{ patch: 'main', key: '' }],
  selected: new Set(), selectedWire: null,
  /** 'program' or 'circuit'. The circuit sheet has its own selection. */
  view: 'program',
  sheet: { selected: new Set(), wire: null, result: null, missing: [] },
  /** Only Run starts the simulation. Opening a project stops it. */
  running: false,
  controls: new Map(),
  /** Outputs you set by hand instead of the program: node key -> value. */
  hands: new Map(),
  result: null, output: null,
  past: [], future: [], lastMerge: null,
  listeners: [],
  /** Set in the desktop app, where projects are files. Otherwise the project is kept in the browser. */
  keeper: null,
};
export const sim = { it: new Simulator(store.controls, Math.random, store.hands) };
/** The real board, while a program with the live link answers. It takes the place of the simulation. */
export const live = { it: null };
/** Where the values on screen come from. */
export const shown = () => live.it ?? sim.it;

export const patch = () => store.project.patches[here().patch];
export const here = () => store.trail[store.trail.length - 1];
export const nodeById = (id) => patch().nodes.find((n) => n.id === id);
export const look = (node) => describe(store.project, node);
export const changed = (what = {}) => store.listeners.forEach((f) => f(what));

function settle() {
  tidy(store.project);
  while (store.trail.length > 1 && !trailValid()) store.trail.pop();
  const ids = new Set(patch().nodes.map((n) => n.id));
  for (const id of store.selected) if (!ids.has(id)) store.selected.delete(id);
  if (!patch().wires.some((w) => w.id === store.selectedWire)) store.selectedWire = null;
  store.result = check(store.project);
  store.output = generate(store.project);
  tidyCircuit(store.project);
  const c = circuitOf(store.project), parts = new Set(c.parts.map((p) => p.id)), sheet = store.sheet;
  for (const id of sheet.selected) if (!parts.has(id)) sheet.selected.delete(id);
  if (!c.wires.some((w) => w.id === sheet.wire)) sheet.wire = null;
  sheet.result = checkCircuit(store.project, store.result.flat);
  sheet.missing = missing(store.project, store.result.flat);
  sim.it.load(store.project);
  live.it?.load(store.project);
  for (const k of store.hands.keys()) if (!store.result.flat.byKey.has(k)) store.hands.delete(k);
  if (store.keeper) store.keeper(); else write(KEY, JSON.stringify(store.project));
}
function trailValid() {
  const t = store.trail, last = t[t.length - 1], up = store.project.patches[t[t.length - 2].patch];
  if (!store.project.patches[last.patch]) return false;
  const inst = last.key.split('/').at(-2);
  return last.key === '' || !!up?.nodes.some((n) => n.id === inst && n.type === 'patch:' + last.patch);
}

/** Change the project. Edits with the same merge key in a row become one undo step. */
export function edit(fn, merge = null) {
  const before = JSON.stringify(store.project);
  const r = fn(store.project);
  if (JSON.stringify(store.project) !== before) {
    if (!merge || merge !== store.lastMerge) { store.past.push(before); if (store.past.length > 200) store.past.shift(); }
    store.future = [];
  }
  store.lastMerge = merge;
  settle();
  changed({ merge });
  return r;
}
/** Follow the name of the project's file, without an undo step. */
export function followName(name) { store.project.name = name; settle(); changed(); }
export const endMerge = () => { store.lastMerge = null; };
function travel(from, to) {
  if (!from.length) return;
  const now = JSON.stringify(store.project), was = from.pop();
  to.push(now);
  const [a, b] = [JSON.parse(now), JSON.parse(was)], same = (k) => JSON.stringify(a[k]) === JSON.stringify(b[k]);
  // Show the side where something changes, so an undo is never invisible.
  if (same('patches') !== same('circuit')) setView(same('patches') ? 'circuit' : 'program');
  store.project = b;
  if (!store.project.patches[store.trail[0].patch]) store.trail = [{ patch: store.project.main, key: '' }];
  store.lastMerge = null;
  settle();
  changed({ all: true });
}
export const undo = () => travel(store.past, store.future);
export const redo = () => travel(store.future, store.past);

export function openProject(json) {
  const p = parseProject(json);
  store.running = false;
  if (store.keeper) {
    // Each file has its own history: undo must never put one project into another one's file.
    store.project = p; store.past = []; store.future = []; store.lastMerge = null;
    store.trail = [{ patch: p.main, key: '' }];
    settle();
  } else edit((_) => { store.project = p; });
  store.trail = [{ patch: p.main, key: '' }];
  store.selected.clear(); store.sheet.selected.clear(); store.sheet.wire = null;
  store.controls.clear(); store.hands.clear();
  restart();
  changed({ all: true, fit: true });
}
export function boot(json, fallback) {
  try { store.project = parseProject(json ?? read(KEY) ?? fallback); } catch { store.project = parseProject(fallback); }
  store.trail = [{ patch: store.project.main, key: '' }];
  settle();
}
export function restart() { sim.it = new Simulator(store.controls, Math.random, store.hands); sim.it.load(store.project); }

export function goInto(node) {
  if (!isCustom(node.type)) return;
  const at = here();
  store.trail.push({ patch: node.type.slice(6), key: `${at.key}${node.id}/` });
  store.selected.clear(); store.selectedWire = null;
  changed({ all: true, fit: true });
}
export function goTo(depth) { store.trail.length = depth + 1; store.selected.clear(); store.selectedWire = null; changed({ all: true, fit: true }); }

export function setView(view) {
  if (store.view === view) return;
  store.view = view;
  changed({ all: true, view: true });
}

/** Show the node behind a simulation key, opening custom nodes on the way. */
export function reveal(key) {
  const ids = key.split('/');
  store.view = 'program';
  store.trail = [{ patch: store.project.main, key: '' }];
  for (const id of ids.slice(0, -1)) {
    const n = nodeById(id);
    if (!n) return;
    store.trail.push({ patch: n.type.slice(6), key: `${here().key}${id}/` });
  }
  store.selected = new Set([ids.at(-1)]); store.selectedWire = null;
  changed({ all: true, view: true, reveal: ids.at(-1) });
}
export function revealPart(id) {
  store.view = 'circuit';
  store.sheet.selected = new Set([id]); store.sheet.wire = null;
  changed({ all: true, view: true, part: id });
}
