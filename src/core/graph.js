// Projects, patches and what they mean once every custom node has been opened up ("flattened").
import { NODES, pinReads, pinUse } from './nodes.js';
import { BOARDS, pinsFor, pinCan, capName } from './boards.js';
import { TYPES, whyNot } from './types.js';
import { parseCircuit } from './circuit.js';

export const FORMAT = 'wirebench';

let counter = 0;
export const newId = (p = 'n') => p + Date.now().toString(36) + (counter++).toString(36);

export function emptyProject(name = 'Untitled') {
  return { format: FORMAT, version: 1, name, board: 'esp32s3', main: 'main', patches: { main: { id: 'main', name: 'Main', nodes: [], wires: [] } } };
}

const pick = (x, n) => (typeof x === 'function' ? x(n) : x ?? []);
export const isCustom = (type) => type.startsWith('patch:');
export const patchOf = (project, type) => project.patches[type.slice(6)];

/** What a node looks like from outside: title, ports, settings. Null if its type no longer exists. */
export function describe(project, node) {
  if (isCustom(node.type)) {
    const patch = patchOf(project, node.type);
    if (!patch) return null;
    const terms = patch.nodes.filter((n) => n.type === 'in' || n.type === 'out').sort((a, b) => a.y - b.y || a.x - b.x);
    const port = (n) => ({ id: n.id, label: n.label || (n.type === 'in' ? 'Input' : 'Output'), t: n.props.type, v: n.props.type === 'text' ? '' : n.props.def ?? 0 });
    return { title: patch.name, cat: 'Custom node', custom: true, desc: patch.desc || 'A node of your own. Double-click to look inside.', in: terms.filter((n) => n.type === 'in').map(port), out: terms.filter((n) => n.type === 'out').map(port), props: innerPins(project, patch) };
  }
  const def = NODES[node.type];
  if (!def || !Object.hasOwn(NODES, node.type)) return null;
  return { ...def, def, in: pick(def.in, node), out: pick(def.out, node), props: def.props ?? [], sub: def.sub?.(node) };
}

/** Pins used inside a custom node show up as settings on each copy, so two copies can use different pins. */
function innerPins(project, patch, path = '', seen = new Set()) {
  if (seen.has(patch.id)) return [];
  const inside = new Set(seen).add(patch.id);
  return patch.nodes.flatMap((n) => {
    const key = path + n.id;
    if (isCustom(n.type)) {
      const p = patchOf(project, n.type);
      return p ? innerPins(project, p, key + '/', inside) : [];
    }
    const def = Object.hasOwn(NODES, n.type) && NODES[n.type];
    return (def?.props ?? []).filter((p) => p.kind === 'pin').map((p) => ({ ...p, id: `${key}:${p.id}`, label: `${n.label || def.title}: ${p.label.toLowerCase()}`, v: n.props[p.id], owner: n }));
  });
}

export function createNode(project, type, x, y, extra = {}) {
  const node = { id: newId(), type, x, y, props: {}, values: {}, ...extra };
  if (!isCustom(type)) {
    NODES[type].create?.(node, BOARDS[project.board]);
    for (const p of NODES[type].props ?? []) if (node.props[p.id] === undefined) node.props[p.id] = p.kind === 'pin' ? freePin(project, type, p, node) : p.v;
  } else {
    // A second copy of a custom node can't share pins with the first, so it gets free ones.
    const used = flatten(project).nodes.flatMap((n) => (n.def.props ?? []).filter((p) => p.kind === 'pin').map((p) => n.props[p.id]));
    for (const p of describe(project, node)?.props ?? []) if (node.props[p.id] === undefined && used.includes(p.v)) node.props[p.id] = freePin(project, p.owner.type, p, { props: { ...node.props, active: p.owner.props.active } }, used);
  }
  return node;
}

export function capFor(type, prop, node, board) {
  if (NODES[type]?.pinAny && NODES[type].pinAny === BOARDS[board].family) return 'out';
  if (type === 'digitalIn' && node?.props.active === 'low') return 'pull';
  if (type === 'mcuPin' && node) { const { signal, dir, pull } = node.props; return signal === 'analog' ? (dir === 'write' ? 'pwm' : 'analog') : dir === 'write' ? 'out' : pull ? 'pull' : 'in'; }
  return prop.cap;
}

/** Pins used by the running program: [{ pin, node, prop }]. Falls back to all patches when it can't be flattened. */
function usedPins(project) {
  const used = [];
  const flat = flatten(project);
  for (const n of flat.nodes) for (const p of n.def.props ?? []) if (p.kind === 'pin') used.push(n.props[p.id]);
  for (const patch of Object.values(project.patches)) for (const n of patch.nodes) for (const p of NODES[n.type]?.props ?? []) if (p.kind === 'pin') used.push(n.props[p.id]);
  if (flat.nodes.some((n) => n.def.i2c)) used.push(...BOARDS[project.board].i2c);
  return used;
}

export function freePin(project, type, prop, node, taken = []) {
  const board = BOARDS[project.board];
  const used = [...usedPins(project), ...taken, ...Object.values(node?.props ?? {})];
  const options = pinsFor(project.board, capFor(type, prop, node, project.board));
  if ((type === 'led') && board.led && !used.includes(board.led) && options.some((p) => p.id === board.led)) return board.led;
  const free = options.filter((p) => !used.includes(p.id));
  return (free.find((p) => !p.note && !(board.i2c.includes(p.id))) ?? free.find((p) => !p.note) ?? free[0] ?? options[0])?.id ?? '';
}

/** After switching boards, move every pin that doesn't exist, can't do the job or is needed for I²C. Returns how many moved. */
export function refitPins(project) {
  let moved = 0;
  const i2c = flatten(project).nodes.some((n) => n.def.i2c) ? BOARDS[project.board].i2c : [];
  const taken = [];
  const jobs = [];
  for (const patch of Object.values(project.patches)) for (const n of patch.nodes) {
    if (isCustom(n.type)) {
      const props = describe(project, n)?.props ?? [];
      for (const p of props) if (n.props[p.id] !== undefined) jobs.push([n, p, p.owner.type, p.owner]);
    } else for (const p of NODES[n.type]?.props ?? []) if (p.kind === 'pin') jobs.push([n, p, n.type, n]);
  }
  const fits = ([, p, type, owner], id) => { const pin = BOARDS[project.board].pins.find((q) => q.id === id); return pin && !(i2c.includes(id)) && pinCan(pin, capFor(type, p, owner, project.board)); };
  // An MCU pin node that looks at another node's pin keeps looking at that pin.
  const looks = (j) => pinReads({ type: j[2], props: { ...j[3].props } }), old = new Map(jobs.map((j) => [j, j[0].props[j[1].id]])), went = new Map();
  const others = new Set(jobs.filter((j) => !looks(j)).map((j) => old.get(j))), follows = (j) => looks(j) && others.has(old.get(j));
  const bad = jobs.filter((j) => { if (follows(j)) return false; const ok = fits(j, j[0].props[j[1].id]); if (ok) taken.push(j[0].props[j[1].id]); return !ok; });
  for (const [n] of bad) for (const j of bad) if (j[0] === n) n.props[j[1].id] = '';
  bad.sort((a, b) => looks(a) - looks(b));
  for (const j of bad) {
    const [n, p, type, owner] = j;
    if (looks(j) && went.has(old.get(j))) { n.props[p.id] = went.get(old.get(j)); continue; }
    n.props[p.id] = freePin(project, type, p, owner, taken); taken.push(n.props[p.id]); went.set(old.get(j), n.props[p.id]); moved++;
  }
  for (const j of jobs) if (looks(j) && !bad.includes(j) && went.has(old.get(j))) j[0].props[j[1].id] = went.get(old.get(j));
  return moved;
}

/** Remove wires whose ends no longer exist or no longer fit, and doubled wires into one input. */
export function tidy(project) {
  for (const patch of Object.values(project.patches)) {
    const info = new Map(patch.nodes.map((n) => [n.id, describe(project, n)]));
    const taken = new Set();
    patch.wires = patch.wires.filter((w) => {
      const a = info.get(w.from[0])?.out.find((p) => p.id === w.from[1]), b = info.get(w.to[0])?.in.find((p) => p.id === w.to[1]);
      const key = w.to.join('.');
      if (!a || !b || whyNot(a.t, b.t, b) || taken.has(key)) return false;
      return taken.add(key);
    });
  }
}

export function uses(project, patchId, target, seen = new Set()) {
  if (patchId === target) return true;
  if (seen.has(patchId)) return false;
  seen.add(patchId);
  return (project.patches[patchId]?.nodes ?? []).some((n) => isCustom(n.type) && uses(project, n.type.slice(6), target, seen));
}

/** Open up every custom node. Returns plain nodes with inputs resolved, plus problems found on the way. */
export function flatten(project) {
  const nodes = [], problems = [], links = [];
  (function open(patchId, path, labels, pins, stack) {
    const patch = project.patches[patchId];
    for (const n of patch.nodes) {
      const key = path + n.id;
      if (isCustom(n.type)) {
        const inner = patchOf(project, n.type);
        if (!inner) { problems.push({ key, msg: 'This node’s contents are missing.' }); continue; }
        if (stack.includes(inner.id)) { problems.push({ key, msg: 'A node can’t contain itself.' }); continue; }
        const mine = Object.fromEntries(Object.entries({ ...n.props, ...Object.fromEntries(Object.entries(pins).filter(([k]) => k.startsWith(n.id + '/')).map(([k, v]) => [k.slice(n.id.length + 1), v])) }));
        open(inner.id, key + '/', [...labels, n.label || inner.name], mine, [...stack, inner.id]);
        for (const t of inner.nodes) if (t.type === 'in' && n.values[t.id] !== undefined) nodes.find((x) => x.key === `${key}/${t.id}`).values.x = n.values[t.id];
        continue;
      }
      const d = describe(project, n);
      if (!d) { problems.push({ key, msg: `Unknown node type “${n.type}”.` }); continue; }
      const props = { ...n.props };
      for (const p of d.props) {
        if (p.kind === 'pin' && pins[`${n.id}:${p.id}`] !== undefined) props[p.id] = pins[`${n.id}:${p.id}`];
        if (p.kind === 'int') { const v = Math.trunc(Number(props[p.id])); props[p.id] = Math.min(p.max, Math.max(p.min, Number.isFinite(v) ? v : p.v)); }
      }
      const inside = path !== '';
      nodes.push({
        key, id: n.id, type: n.type, def: d.def, props, values: { ...n.values }, label: n.label || '', trail: labels,
        in: n.type === 'in' ? d.def.inner(n) : d.in, out: n.type === 'out' && inside ? d.def.innerOut(n) : d.out,
        from: {},
      });
    }
    for (const w of patch.wires) links.push({ from: [path + w.from[0], w.from[1]], to: [path + w.to[0], w.to[1]] });
  })(project.main, '', [], {}, [project.main]);

  const byKey = new Map(nodes.map((n) => [n.key, n]));
  for (const { from, to } of links) {
    const a = byKey.has(from[0]) ? from : [`${from[0]}/${from[1]}`, 'y'];
    const b = byKey.has(to[0]) ? to : [`${to[0]}/${to[1]}`, 'x'];
    const src = byKey.get(a[0]), dst = byKey.get(b[0]);
    const op = src?.out.find((p) => p.id === a[1]), ip = dst?.in.find((p) => p.id === b[1]);
    if (op && ip && !whyNot(op.t, ip.t, ip)) dst.from[ip.id] = { key: src.key, port: op.id, t: op.t };
  }
  return { nodes, byKey, problems };
}

/** The order to run nodes in. A loop is allowed if a node with memory is part of it: others then see its previous value. */
export function order(flat) {
  const left = new Map(flat.nodes.map((n) => [n.key, n]));
  const done = new Set(), sorted = [], problems = [];
  const waits = (n) => Object.values(n.from).filter((f) => !done.has(f.key));
  const inLoop = (n) => {
    const seen = new Set(), todo = waits(n).map((f) => f.key);
    while (todo.length) { const k = todo.pop(); if (k === n.key) return true; if (seen.has(k)) continue; seen.add(k); todo.push(...waits(left.get(k) ?? flat.byKey.get(k)).map((f) => f.key)); }
    return false;
  };
  while (left.size) {
    let progress = false;
    for (const n of left.values()) if (!waits(n).length) { done.add(n.key); sorted.push(n); left.delete(n.key); progress = true; }
    if (progress) continue;
    const loop = [...left.values()].filter(inLoop);
    const cut = loop.find((n) => n.def.breaks && !done.has(n.key));
    if (cut) { done.add(cut.key); continue; }
    // Not solvable: report only nodes that are still stuck in the loop.
    for (const n of loop.filter((x) => !done.has(x.key))) problems.push({ key: n.key, msg: 'These nodes feed back into themselves. Put a node with memory (such as Remember or Toggle) in the loop.' });
    break;
  }
  return { sorted, problems };
}

/** Everything wrong with a project. level "error" stops it from running, "warn" doesn't. */
export function check(project) {
  const board = BOARDS[project.board];
  const flat = flatten(project), run = order(flat);
  const list = [...flat.problems, ...run.problems].map((p) => ({ level: 'error', ...p }));
  const users = new Map();
  const use = (pin, n) => users.set(pin, [...(users.get(pin) ?? []), n]);
  const nameOf = (n) => n.label || n.def.title;
  for (const n of flat.nodes) {
    const bad = n.def.check?.(n);
    if (bad) list.push({ level: 'error', key: n.key, msg: bad });
    for (const p of n.def.props ?? []) if (p.kind === 'pin') {
      const id = n.props[p.id], pin = board.pins.find((q) => q.id === id), cap = capFor(n.type, p, n, project.board);
      if (!pin) list.push({ level: 'error', key: n.key, msg: id ? `${board.name} has no usable pin ${id}.` : 'Choose a pin.' });
      else if (!pinCan(pin, cap) && !(pinReads(n) && flat.nodes.some((x) => !pinReads(x) && (x.def.props ?? []).some((q) => q.kind === 'pin' && x.props[q.id] === id)))) list.push({ level: 'error', key: n.key, msg: `Pin ${pin.name} can’t ${capName(cap)}.` });
      if (pin) use(id, n);
    }
    if (n.def.i2c) for (const id of board.i2c) if (!(users.get(id) ?? []).some((u) => u.def.i2c)) use(id, n);
    const w = n.def.warn?.(n, board);
    if (w) list.push({ level: 'warn', key: n.key, msg: w });
  }
  const pins = new Map();
  for (const [pin, who] of users) {
    const readers = who.filter(pinReads), owners = who.filter((n) => !pinReads(n)), first = owners[0] ?? readers[0];
    pins.set(pin, { owner: owners[0] ?? null, first, readers, pulled: readers.some((n) => n.props.pull), use: pinUse(first) });
    if (owners.length > 1) for (const n of owners) {
      const other = owners.find((x) => x !== n);
      list.push({ level: 'error', key: n.key, msg: `Pin ${pin} is also used by “${nameOf(other)}”${other.def.i2c ? ' (I²C)' : ''}.` });
    }
    // Any number of nodes may look at a pin, as long as they look at the same kind of signal.
    for (const n of readers) {
      const use = pinUse(first), analog = n.props.signal === 'analog';
      if (use === 'signal') list.push({ level: 'error', key: n.key, msg: `Pin ${pin} carries fast pulses for “${nameOf(first)}”. Those can’t be read this way.` });
      else if ((use !== 'digital') !== analog) list.push({ level: 'error', key: n.key, msg: `“${nameOf(first)}” uses pin ${pin} as ${analog ? 'a digital' : 'an analog'} pin. Set Signal to ${analog ? 'Digital' : 'Analog'}.` });
    }
  }
  const has = (t) => flat.nodes.some((n) => n.type === t);
  if (board.family === 'avr') {
    if (has('serial')) for (const id of ['0', '1']) for (const n of users.get(id) ?? []) list.push({ level: 'warn', key: n.key, msg: `Pin ${id} is needed for Serial on this board.` });
    for (const n of flat.nodes) if (n.type === 'dimmer') {
      if (has('servo') && board.servoKills.includes(n.props.pin)) list.push({ level: 'warn', key: n.key, msg: `Using a servo stops pin ${n.props.pin} from dimming. Pick another pin.` });
      if (has('buzzer') && board.toneKills.includes(n.props.pin)) list.push({ level: 'warn', key: n.key, msg: `The buzzer disturbs dimming on pin ${n.props.pin}. Pick another pin.` });
    }
  }
  const tones = flat.nodes.filter((n) => n.type === 'buzzer');
  if (board.family === 'avr' && tones.length > 1) list.push({ level: 'warn', key: tones[1].key, msg: 'This board can only play one buzzer at a time.' });
  return { flat, pins, sorted: run.sorted, problems: list, ok: !list.some((p) => p.level === 'error') };
}

/** Read a saved file. Throws with a message that can be shown as is. */
export function parseProject(json) {
  let p;
  try { p = typeof json === 'string' ? JSON.parse(json) : structuredClone(json); } catch { throw new Error('This isn’t a Wirebench project file.'); }
  if (p?.format !== FORMAT || typeof p.patches !== 'object' || !p.patches) throw new Error('This isn’t a Wirebench project file.');
  if (p.version > 1) throw new Error('This project was made with a newer version of Wirebench.');
  if (!Object.hasOwn(p.patches, p.main)) throw new Error('This project file is damaged: its main patch is missing.');
  if (!Object.hasOwn(BOARDS, p.board)) p.board = 'esp32s3';
  p.name = String(p.name ?? 'Untitled');
  const okId = (s) => typeof s === 'string' && /^[\w-]+$/.test(s);
  for (const [id, patch] of Object.entries(p.patches)) {
    if (!okId(id) || !Array.isArray(patch.nodes) || !Array.isArray(patch.wires)) throw new Error('This project file is damaged.');
    patch.id = id; patch.name = String(patch.name ?? 'Node');
    const seen = new Set();
    for (const n of patch.nodes) {
      if (!okId(n.id) || seen.has(n.id) || typeof n.type !== 'string') throw new Error('This project file is damaged.');
      seen.add(n.id);
      n.x = Number(n.x) || 0; n.y = Number(n.y) || 0; n.props = { ...n.props }; n.values = { ...n.values };
      if (n.label !== undefined) n.label = String(n.label);
      for (const q of (Object.hasOwn(NODES, n.type) && NODES[n.type].props) || []) {
        n.props[q.id] ??= q.kind === 'pin' ? '' : q.v;
        if (q.kind === 'choice' && !q.options.some(([v]) => v === n.props[q.id])) n.props[q.id] = q.v;
        if (q.kind === 'number' && typeof n.props[q.id] !== 'number' && n.type !== 'in') n.props[q.id] = Number(n.props[q.id]) || 0;
        if (['text', 'long', 'formula'].includes(q.kind)) n.props[q.id] = String(n.props[q.id]);
      }
    }
    patch.wires = patch.wires.filter((w) => Array.isArray(w?.from) && Array.isArray(w?.to));
    for (const w of patch.wires) w.id = okId(w.id) ? w.id : newId('w');
  }
  tidy(p);
  parseCircuit(p);
  return p;
}

/** Turn the selected nodes into a custom node. Wires that cross the edge become its inputs and outputs. */
export function groupNodes(project, patchId, ids, name) {
  const patch = project.patches[patchId], chosen = new Set(ids);
  const inside = patch.nodes.filter((n) => chosen.has(n.id) && n.type !== 'in' && n.type !== 'out');
  if (!inside.length) return null;
  const within = new Set(inside.map((n) => n.id));
  const portType = (nid, pid, side) => { const d = describe(project, patch.nodes.find((n) => n.id === nid)); return d[side].find((p) => p.id === pid); };
  const minX = Math.min(...inside.map((n) => n.x)), maxX = Math.max(...inside.map((n) => n.x)), minY = Math.min(...inside.map((n) => n.y));
  const inner = { id: newId('p'), name, nodes: inside, wires: [] };
  const box = { id: newId(), type: 'patch:' + inner.id, x: Math.round((minX + maxX) / 2), y: minY, props: {}, values: {} };
  const terms = new Map(), outer = [];
  const terminal = (kind, end, side) => {
    const k = kind + end.join('.');
    if (!terms.has(k)) {
      const p = portType(...end, side), owner = patch.nodes.find((n) => n.id === end[0]);
      const row = [...terms.values()].filter((t) => t.type === kind).length;
      const label = (['y', 'x', 'p'].includes(p.id) && (owner.label || describe(project, owner).title)) || p.label;
      const node = { id: newId(), type: kind, x: kind === 'in' ? minX - 260 : maxX + 260, y: minY + row * 100, label, props: { type: p.t, ...(kind === 'in' ? { def: 0 } : {}) }, values: {} };
      terms.set(k, node); inner.nodes.push(node);
    }
    return terms.get(k);
  };
  for (const w of patch.wires) {
    const a = within.has(w.from[0]), b = within.has(w.to[0]);
    if (a && b) inner.wires.push(w);
    else if (b) { const first = !terms.has('in' + w.from.join('.')), t = terminal('in', w.from, 'out'); inner.wires.push({ ...w, from: [t.id, 'y'] }); if (first) outer.push({ id: newId('w'), from: w.from, to: [box.id, t.id] }); }
    else if (a) { const first = !terms.has('out' + w.from.join('.')), t = terminal('out', w.from, 'out'); if (first) inner.wires.push({ id: newId('w'), from: w.from, to: [t.id, 'x'] }); outer.push({ ...w, from: [box.id, t.id] }); }
    else outer.push(w);
  }
  patch.nodes = patch.nodes.filter((n) => !within.has(n.id)).concat(box);
  patch.wires = outer;
  project.patches[inner.id] = inner;
  return box;
}

export { TYPES };
