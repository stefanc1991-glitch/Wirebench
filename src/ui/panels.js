// Everything around the board: node library, inspector, code, problems and dialogs.
import { disk, openUnsaved, dropUnsaved, listFiles, openFile, keepNew, duplicateFile, deleteFile, showFolder, makeShortcut, openInIde } from './disk.js';
import { liveProgram } from './usb.js';
import { h, $, icon, fill } from './dom.js';
import { store, patch, here, nodeById, look, edit, changed, goInto, goTo, openProject, reveal } from './store.js';
import { isCustom, flatten, capFor, refitPins, emptyProject, newId, createNode, uses, CATEGORIES } from '../core/library.js';
import { BOARDS, pinCan, capName } from '../core/boards.js';
import { parseFormula } from '../core/expr.js';
import { TYPES, whyNot } from '../core/types.js';
import { EXAMPLES } from '../core/examples.js';
import { libraryItems, addNode, valueInput, connect, actions, portShape, toBoard } from './canvas.js';
import { search } from './palette.js';
import { partItems, addPart, partAt, toCircuit, hasPlace, isDrawn, freeBoards, linkBoard } from './sheet.js';
import { PART_CATEGORIES } from '../core/parts.js';
import { followPins } from '../core/circuit.js';
import { toast } from './toast.js';

// ------------------------------------------------------------------ library
export function renderLibrary() {
  const inSheet = store.view === 'circuit', q = $('lib-search').value, items = search(inSheet ? partItems() : libraryItems(), q);
  const what = inSheet ? 'Search parts' : 'Search nodes';
  $('lib-search').placeholder = what; $('lib-search').setAttribute('aria-label', what); $('library').setAttribute('aria-label', inSheet ? 'Parts' : 'Nodes');
  const item = (i) => h('li', { class: i.blocked ? 'off' : '' },
    h('button', { type: 'button', title: i.desc, disabled: !!i.blocked, onpointerdown: (e) => dragIn(e, i), onclick: (e) => { if (!e.currentTarget.dragged) (inSheet ? addPart : addNode)(i.type); } }, i.title),
    i.own && !Object.values(store.project.patches).some((p) => p.nodes.some((n) => n.type === i.type)) && here().patch !== i.own.id && h('button', { type: 'button', class: 'bare', 'aria-label': `Delete ${i.title}`, onclick: () => { edit((p) => { delete p.patches[i.own.id]; }); toast(`Deleted “${i.title}”. Undo brings it back.`); } }, icon('trash')));
  const groups = q ? [['Results', items]] : (inSheet ? PART_CATEGORIES : [...CATEGORIES, 'Your nodes']).map((c) => [c === 'Custom node' ? 'Inputs and outputs of this node' : c, items.filter((i) => i.cat === c)]);
  $('lib-list').replaceChildren(...groups.filter(([c, l]) => l.length || c === 'Your nodes').map(([c, l]) => h('section', {}, h('h3', {}, c), h('ul', {}, l.map(item)), c === 'Your nodes' && h('button', { type: 'button', class: 'plain', id: 'new-own', onclick: newOwn }, icon('plus'), 'New node of your own'))));
  if (q && !items.length) $('lib-list').replaceChildren(h('p', { class: 'hint' }, inSheet ? 'No part matches. “Chip of your own” can be anything.' : 'No node matches. Try another word, or use a Formula.'));
}
function dragIn(e, item) {
  if (e.button !== 0 || e.pointerType === 'touch') return;
  const btn = e.currentTarget; btn.dragged = false;
  const ghost = h('div', { class: 'ghost' }, item.title);
  const mv = (m) => { if (!btn.dragged && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 6) return; if (!btn.dragged) document.body.append(ghost); btn.dragged = true; ghost.style.translate = `${m.clientX - 40}px ${m.clientY - 16}px`; };
  const up = (m) => {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up); ghost.remove();
    if (btn.dragged) { const over = document.elementFromPoint(m.clientX, m.clientY);
      if ($('board').contains(over)) { const p = toBoard(m.clientX - 40, m.clientY - 16); addNode(item.type, p.x, p.y); }
      if ($('sheet').contains(over)) { const p = partAt(m.clientX, m.clientY); addPart(item.type, p.x, p.y); }
      setTimeout(() => { btn.dragged = false; }); }
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
function newOwn() {
  let box;
  edit((p) => {
    const id = newId('p');
    p.patches[id] = { id, name: `My node ${Object.keys(p.patches).length}`, nodes: [], wires: [] };
    p.patches[id].nodes.push(createNode(p, 'in', 60, 80, { label: 'Input' }), createNode(p, 'out', 560, 80, { label: 'Output' }));
    box = createNode(p, 'patch:' + id, 80, Math.max(60, ...patch().nodes.map((n) => n.y + 220)));
    patch().nodes.push(box);
  });
  goInto(box);
  toast('This is the inside of your new node. Build between Input and Output.');
}

// ------------------------------------------------------------------ top bar
export function renderTop() {
  const b = $('board-select');
  const free = freeBoards(), sig = JSON.stringify(free);
  if (b.dataset.sig !== sig) {
    b.dataset.sig = sig;
    const all = Object.entries(BOARDS).map(([id, x]) => h('option', { value: id }, x.name));
    fill(b, free.length ? [h('optgroup', { label: 'Kind of board' }, all), h('optgroup', { label: 'Link to a board in the circuit' }, free.map((f) => h('option', { value: 'part:' + f.id }, f.title)))] : all);
  }
  b.value = store.project.board;
  if (document.activeElement !== $('project-name')) $('project-name').value = store.project.name;
  $('undo').disabled = !store.past.length; $('redo').disabled = !store.future.length;
  const crumbs = store.trail.map((t, i) => { const label = store.project.patches[t.patch].name; return i < store.trail.length - 1 ? [h('button', { type: 'button', onclick: () => goTo(i) }, label), ' › '] : h('b', {}, label); });
  $('crumbs').hidden = store.trail.length < 2;
  $('crumbs').replaceChildren(...crumbs.flat());
  const errors = store.result.problems.filter((p) => p.level === 'error'), warns = store.result.problems.filter((p) => p.level === 'warn');
  const box = $('problems'), list = [...errors, ...warns];
  box.hidden = !list.length;
  box.className = 'hud problems ' + (errors.length ? 'error' : 'warn');
  const open = box.querySelector('details')?.open ?? false;
  box.replaceChildren(h('details', { open }, h('summary', {}, errors.length ? `${errors.length} thing${errors.length > 1 ? 's' : ''} to fix before it can run` : `${warns.length} tip${warns.length > 1 ? 's' : ''}`),
    h('ul', {}, list.map((p) => h('li', {}, h('button', { type: 'button', onclick: () => reveal(p.key) }, h('b', {}, nameOf(p.key)), ' ', p.msg))))));
}
const nameOf = (key) => { const n = store.result.flat.byKey.get(key); return n ? n.label || n.def.title : 'Node'; };

// ------------------------------------------------------------------ inspector
export function renderInspector() {
  const box = $('inspector'), focus = document.activeElement?.dataset?.fid;
  const wire = patch().wires.find((w) => w.id === store.selectedWire);
  box.hidden = !store.selected.size && !wire;
  if (wire) return box.replaceChildren(h('header', {}, h('h2', {}, 'Wire')), h('div', { class: 'acts' }, h('button', { type: 'button', onclick: actions.remove }, 'Remove wire')));
  if (!store.selected.size) return;
  if (store.selected.size > 1) return box.replaceChildren(h('header', {}, h('h2', {}, `${store.selected.size} nodes selected`)),
    h('div', { class: 'acts' }, h('button', { type: 'button', id: 'act-group', onclick: actions.group }, 'Combine into one node'), h('button', { type: 'button', onclick: actions.duplicate }, 'Duplicate'), h('button', { type: 'button', onclick: actions.remove }, 'Delete')));

  const node = nodeById([...store.selected][0]), info = look(node);
  if (!info) return box.replaceChildren(h('header', {}, h('h2', {}, 'Unknown node')), h('div', { class: 'acts' }, h('button', { type: 'button', onclick: actions.remove }, 'Delete')));
  const id = node.id, own = isCustom(node.type) && store.project.patches[node.type.slice(6)];
  const setProp = (k, v, merge) => {
    if (info.def?.dial && k === 'v') store.controls.delete(here().key + id); // a new start value also moves the slider
    edit(() => { nodeById(id).props[k] = v; }, merge);
  };
  const row = (label, input, fid) => h('label', { class: 'field', for: fid }, h('span', {}, label), input);
  const fields = [];
  if (own) fields.push(row('Name', h('input', { type: 'text', id: 'type-name', 'data-fid': 'type-name', value: own.name, onchange: (e) => edit((p) => { p.patches[own.id].name = e.target.value.trim() || 'My node'; }) }), 'type-name'));
  if (!info.def?.note) fields.push(row(own ? 'Label of this copy' : 'Label', h('input', { type: 'text', id: 'f-label', 'data-fid': 'label', value: node.label ?? '', placeholder: info.title, onchange: (e) => edit(() => { const v = e.target.value.trim(); if (v) nodeById(id).label = v; else delete nodeById(id).label; }) }), 'f-label'));
  for (const p of info.props) {
    if (p.when && !p.when(node)) continue;
    if (node.type === 'in' && p.id === 'def' && !['number'].includes(node.props.type)) continue;
    const fid = 'f-' + p.id.replace(/\W/g, '-'), v = node.props[p.id] ?? p.v, a = { id: fid, 'data-fid': fid };
    let input;
    if (p.kind === 'pin') {
      const type = p.owner?.type ?? node.type, cap = capFor(type, p, p.owner ?? node, store.project.board), board = BOARDS[store.project.board];
      const used = new Map(store.result.flat.nodes.flatMap((n) => n.key === here().key + id || n.key.startsWith(here().key + id + '/') ? [] : [...(n.def.props ?? []).filter((q) => q.kind === 'pin').map((q) => [n.props[q.id], n.label || n.def.title]), ...(n.def.i2c ? board.i2c.map((x) => [x, n.label || n.def.title]) : [])]));
      const able = (x) => pinCan(x, cap) || (cap === 'analog' && node.type === 'mcuPin' && store.result.pins.get(x.id)?.use === 'pwm'), opts = board.pins.filter(able), cant = board.pins.filter((x) => !able(x));
      input = h('select', { ...a, onchange: (e) => setProp(p.id, e.target.value) }, !opts.some((o) => o.id === v) && h('option', { value: v ?? '', selected: true }, v ? `${board.pins.find((x) => x.id === v)?.name ?? v} (can’t ${capName(cap)})` : 'Choose a pin'), opts.map((o) => h('option', { value: o.id, selected: o.id === v }, o.name + (used.has(o.id) ? ` (used by ${used.get(o.id)})` : o.note ? ` (${o.note})` : ''))), cant.length > 0 && h('optgroup', { label: `Can’t ${capName(cap)}` }, cant.map((o) => h('option', { disabled: true }, o.name))));
    } else if (p.kind === 'choice') input = h('select', { ...a, onchange: (e) => setProp(p.id, e.target.value) }, p.options.map(([x, l]) => h('option', { value: x, selected: x === v }, l)));
    else if (p.kind === 'bool') input = h('input', { ...a, type: 'checkbox', class: 'switch', checked: !!v, onchange: (e) => setProp(p.id, e.target.checked) });
    else if (p.kind === 'long') input = h('textarea', { ...a, rows: 3, value: v, oninput: (e) => setProp(p.id, e.target.value, 'note' + id) });
    else if (p.kind === 'text') input = h('input', { ...a, type: 'text', value: v, onchange: (e) => setProp(p.id, e.target.value) });
    else if (p.kind === 'formula') {
      const err = h('small', { class: 'bad', role: 'status' });
      const test = (s) => { try { parseFormula(s); err.textContent = ''; } catch (e) { err.textContent = e.message; } };
      test(v);
      input = h('div', {}, h('input', { ...a, type: 'text', class: 'code', spellcheck: 'false', autocapitalize: 'off', value: v, oninput: (e) => test(e.target.value), onchange: (e) => setFormula(id, e.target.value) }), err);
    } else input = h('input', { ...a, type: 'text', inputmode: 'decimal', value: String(v), onchange: (e) => {
      let n = Number(e.target.value.trim().replace(',', '.'));
      if (e.target.value.trim() === '' || !Number.isFinite(n)) { e.target.value = String(v); return toast('That isn’t a number.'); }
      if (p.kind === 'int') { n = Math.min(p.max, Math.max(p.min, Math.round(n))); e.target.value = String(n); }
      setProp(p.id, n);
    } });
    fields.push(row(p.label, input, fid));
  }
  // Every input can also be wired from here, without dragging.
  const sources = patch().nodes.filter((n) => n.id !== id).flatMap((n) => (look(n)?.out ?? []).map((o) => ({ v: `${n.id}|${o.id}`, t: o.t, l: `${n.label || look(n).title}: ${o.label}` })));
  const inputs = info.in.map((p) => {
    const w = patch().wires.find((x) => x.to[0] === id && x.to[1] === p.id), fid = 'from-' + p.id;
    const sel = h('select', { id: fid, 'data-fid': fid, 'aria-label': `${p.label} comes from`, onchange: (e) => { if (e.target.value) connect(e.target.value.split('|'), [id, p.id]); else edit(() => { patch().wires = patch().wires.filter((x) => x.id !== w?.id); }); } },
      h('option', { value: '' }, p.t === 'pulse' ? 'Nothing' : 'Set here'), sources.filter((s) => !whyNot(s.t, p.t, p)).map((s) => h('option', { value: s.v, selected: !!w && s.v === w.from.join('|') }, s.l)));
    return h('div', { class: 'field input' }, h('span', {}, portShape(p.t), p.label), h('div', { class: 'pair' }, !w && valueInput(node, p, 'i'), sel));
  });
  const issues = store.result.problems.filter((p) => p.key === here().key + id || p.key.startsWith(here().key + id + '/'));
  fill(box,
    h('header', {}, h('h2', {}, node.label || info.title), h('button', { type: 'button', class: 'bare', 'aria-label': 'Close', onclick: () => { store.selected.clear(); changed({ selection: true }); } }, icon('close'))),
    h('p', {}, info.desc),
    ...issues.map((p) => h('p', { class: p.level }, p.msg)),
    ...fields, inputs.length > 0 && h('h3', {}, 'Inputs'), ...inputs,
    h('div', { class: 'acts' }, own && h('button', { type: 'button', onclick: () => goInto(node) }, 'Look inside'), hasPlace(node.type) && store.result.flat.byKey.has(here().key + id) && h('button', { type: 'button', id: 'to-circuit', onclick: () => toCircuit(here().key + id) }, node.type === 'mcuPin' ? 'Show the board in the circuit' : isDrawn(here().key + id) ? 'Show in circuit' : 'Add to circuit'), h('button', { type: 'button', onclick: actions.duplicate }, 'Duplicate'), !own && !info.def?.note && !info.def?.terminal && h('button', { type: 'button', onclick: actions.group }, 'Make into my own node'), h('button', { type: 'button', onclick: actions.remove }, 'Delete')),
  );
  if (focus) box.querySelector(`[data-fid="${CSS.escape(focus)}"]`)?.focus();
}
/** Renaming a variable in a formula keeps its wire and value. */
function setFormula(id, expr) {
  edit(() => {
    const n = nodeById(id);
    let old = [], now = [];
    try { old = parseFormula(n.props.expr).vars; } catch { /* was broken */ }
    n.props.expr = expr;
    try { now = parseFormula(expr).vars; } catch { return; }
    const gone = old.filter((v) => !now.includes(v)), fresh = now.filter((v) => !old.includes(v));
    gone.slice(0, fresh.length).forEach((g, i) => {
      for (const w of patch().wires) if (w.to[0] === id && w.to[1] === g) w.to[1] = fresh[i];
      if (g in n.values) { n.values[fresh[i]] = n.values[g]; delete n.values[g]; }
    });
  });
}

// ------------------------------------------------------------------ code
export function renderCode() {
  const g = store.output, pre = $('code');
  if (!g.ok) return pre.replaceChildren(h('p', { class: 'hint' }, 'The code appears once the problems on the board are fixed.'));
  const mark = new Set([...store.selected].map((id) => here().key + id));
  const isMarked = (k) => k && [...mark].some((m) => k === m || k.startsWith(m + '/'));
  pre.replaceChildren(...g.code.trimEnd().split('\n').map((l, i) => {
    const at = l.search(/\/\//), key = g.lines[i];
    return h('div', { class: `${isMarked(key) ? 'mark' : ''}`, 'data-key': key ?? undefined }, at >= 0 && !l.slice(0, at).includes('"') ? [l.slice(0, at), h('i', {}, l.slice(at))] : l || '\u200b');
  }));
  // Show where the selected node does its work (the last marked block), unless some of it is already in sight.
  const marks = [...pre.querySelectorAll('.mark')], box = pre.getBoundingClientRect(), seen = marks.some((m) => { const r = m.getBoundingClientRect(); return r.top >= box.top && r.bottom <= box.bottom; });
  if (marks.length && !seen) pre.scrollTop += marks.findLast((m, i) => i === 0 || m.previousElementSibling !== marks[i - 1]).getBoundingClientRect().top - box.top - 60;
}
export const sketchName = () => (store.project.name.normalize('NFKD').replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '') || 'sketch').replace(/^(\d)/, 'n$1');

export async function saveFile(filename, data) {
  if (window.claude?.use) {
    const d = await window.claude.use('downloads').catch(() => null);
    if (!d) return toast('Saving isn’t available here. Use Copy instead.'), false;
    try { await d.save({ filename, data }); return true; } catch (e) { toast('The file wasn’t saved. You can use Copy instead.'); return false; }
  }
  const a = h('a', { href: URL.createObjectURL(new Blob([data])), download: filename });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return true;
}
export async function copyText(text, what) {
  try { await navigator.clipboard.writeText(text); } catch {
    const t = h('textarea', { value: text, style: { position: 'fixed', opacity: 0 } }), top = document.querySelector('dialog[open]') ?? document.body;
    top.append(t); t.select(); const ok = document.execCommand('copy'); t.remove();
    if (!ok) return toast('Copying was blocked. Select the code and copy it by hand.');
  }
  toast(`${what} copied.`);
}

const IDE_BOARD = { uno: 'Arduino Uno', nano: 'Arduino Nano', mega: 'Arduino Mega or Mega 2560', esp32: 'ESP32 Dev Module', esp32s3: 'ESP32S3 Dev Module', esp32c3: 'ESP32C3 Dev Module', pico: 'Raspberry Pi Pico' };
export function openUpload() {
  const link = disk.on && store.project.live !== false, g = link ? liveProgram() : store.output, d = $('upload'), board = BOARDS[store.project.board], body = d.querySelector('.body');
  if (!g.ok) return toast('Fix the marked nodes first. Then the code is ready to upload.');
  const wiring = store.result.flat.nodes.flatMap((n) => {
    const name = [...n.trail, n.label || n.def.title].join(' › '), pin = (id) => board.pins.find((p) => p.id === id)?.name ?? id;
    return [...(n.def.props ?? []).filter((p) => p.kind === 'pin').map((p) => [name + (p.label === 'Pin' ? '' : ` (${p.label.replace(' pin', '').toLowerCase()})`), pin(n.props[p.id])]), ...(n.def.i2c ? [[`${name} (SDA)`, pin(board.i2c[0])], [`${name} (SCL)`, pin(board.i2c[1])]] : [])];
  });
  const usb = !link && board.usb && g.code.includes('Serial.');
  const core = board.family === 'esp32' ? ['Install “esp32” by Espressif Systems in the Boards Manager, version 3 or newer. Then choose ', h('b', {}, IDE_BOARD[store.project.board]), ' and your port.'] : board.family === 'rp2040' ? ['Install a Raspberry Pi Pico package in the Boards Manager. Then choose ', h('b', {}, IDE_BOARD.pico), ' and your port.'] : ['Choose ', h('b', {}, IDE_BOARD[store.project.board]), ' and your port.'];
  fill(body,
    h('ol', {},
      disk.on ? h('li', {}, h('p', {}, 'Open the code in Arduino IDE 2. It’s saved in the sketches folder next to your projects.'), h('div', { class: 'acts' }, h('button', { type: 'button', class: 'main', id: 'up-ide', onclick: () => openInIde(sketchName(), g.code) }, 'Open in Arduino IDE'), h('button', { type: 'button', id: 'up-copy', onclick: () => copyText(g.code, 'Code') }, 'Copy code')))
        : h('li', {}, h('p', {}, 'Take the code to Arduino IDE 2. Either paste it into a new sketch, or save the file and open it. The IDE offers to make a folder for it: say yes.'), h('div', { class: 'acts' }, h('button', { type: 'button', class: 'main', id: 'up-copy', onclick: () => copyText(g.code, 'Code') }, 'Copy code'), h('button', { type: 'button', id: 'up-save', onclick: () => saveFile(`${sketchName()}.ino`, g.code) }, `Save ${sketchName()}.ino`))),
      h('li', {}, h('p', {}, ...core)),
      g.libraries.length > 0 && h('li', {}, h('p', {}, 'Install in the Library Manager: '), h('ul', {}, g.libraries.map((l) => h('li', {}, h('b', {}, l)))), h('p', {}, 'If it asks to install other libraries they need, choose “Install all”.')),
      usb && h('li', {}, h('p', {}, 'If your USB cable goes straight to the chip (most small S3 and C3 boards), set ', h('b', {}, 'Tools › USB CDC On Boot › Enabled'), '. Otherwise the Serial Monitor stays empty.')),
      h('li', {}, h('p', {}, 'Press Upload.', store.output.code.includes('Serial.') ? ' Set the Serial Monitor to 115200 baud.' : ''), link && h('p', {}, 'Then connect the board at the top of Wirebench. If it’s connected already, Wirebench steps aside for the upload and comes back by itself.'))),
    disk.on && h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'up-live', checked: link, onchange: (e) => { edit((p) => { p.live = e.target.checked; }); openUpload(); $('up-live').focus(); } }), h('span', {}, h('b', {}, 'Live link'), ' Adds a piece of code that shows the real values in Wirebench and lets you set outputs from here. It stays quiet until you connect.')),
    wiring.length > 0 && h('div', { class: 'wiring' }, h('h3', {}, `Connect the parts to your ${board.name}`), h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Part'), h('th', {}, 'Pin'))), h('tbody', {}, wiring.map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', {}, b)))))));
  if (!d.open) d.showModal();
}

// ------------------------------------------------------------------ project menu
const examples = (pick) => [h('h3', {}, 'Examples'),
  h('ul', { class: 'examples' }, EXAMPLES.map((e) => h('li', {}, h('button', { type: 'button', onclick: () => { const p = structuredClone(e.project); p.board = store.project.board; refitPins(p); pick(p); } }, h('b', {}, e.name), h('span', {}, e.about)))))];
const blank = () => { const p = emptyProject('My project'); p.board = store.project.board; return p; };
export function openProjects() {
  if (disk.on) return openFolder();
  const d = $('projects'), pick = (p) => { d.close(); openProject(p); toast(`Opened “${p.name}”. Undo brings your last project back.`); };
  fill(d.querySelector('.body'),
    h('div', { class: 'acts' }, h('button', { type: 'button', id: 'pr-new', onclick: () => pick(blank()) }, 'New, empty'), h('button', { type: 'button', id: 'pr-open', onclick: () => { d.close(); $('file').click(); } }, 'Open a file'), h('button', { type: 'button', id: 'pr-save', onclick: () => saveFile(`${sketchName()}.wirebench.json`, JSON.stringify(store.project, null, 2)) }, 'Save to a file')),
    h('p', { class: 'hint' }, 'Your current project is also kept in this browser.'),
    ...examples(pick));
  d.showModal();
}
/** The same menu in the desktop app, where every project is a file. */
async function openFolder() {
  const d = $('projects'), found = await listFiles();
  if (!found) return;
  const again = async (what) => { if (await what) openFolder(); };
  const pick = async (p) => { d.close(); if (await keepNew(p)) toast(`Opened “${p.name}”.`); };
  const when = (t) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  fill(d.querySelector('.body'),
    h('div', { class: 'acts' }, h('button', { type: 'button', id: 'pr-new', onclick: () => pick(blank()) }, 'New, empty'), h('button', { type: 'button', id: 'pr-open', onclick: () => { d.close(); $('file').click(); } }, 'Import a file'), h('button', { type: 'button', id: 'pr-folder', onclick: showFolder }, 'Show in Explorer'), h('button', { type: 'button', id: 'pr-shortcut', onclick: makeShortcut }, 'Desktop shortcut')),
    found.unsaved.length > 0 && [h('h3', {}, 'Not saved last time'), h('ul', { class: 'files' }, found.unsaved.map((u) => h('li', {},
      h('button', { type: 'button', class: 'file', onclick: async () => { d.close(); if (await openUnsaved(u.id)) toast(`Opened “${u.name}”. Press “Save project” to keep it.`); } }, h('b', {}, u.name), h('span', {}, when(u.changed))),
      h('button', { type: 'button', class: 'bare', 'aria-label': `Throw away ${u.name}`, title: 'Throw away', onclick: () => again(dropUnsaved(u.id)) }, icon('trash')))))],
    h('h3', {}, 'Your projects'),
    found.projects.length ? h('ul', { class: 'files' }, found.projects.map((f) => h('li', { class: f.name === disk.name ? 'now' : undefined },
      h('button', { type: 'button', class: 'file', onclick: async () => { d.close(); if (f.name !== disk.name && await openFile(f.name)) toast(`Opened “${f.name}”.`); } }, h('b', {}, f.name), h('span', {}, f.name === disk.name ? 'Open now' : when(f.changed))),
      h('button', { type: 'button', class: 'bare', 'aria-label': `Duplicate ${f.name}`, title: 'Duplicate', onclick: () => again(duplicateFile(f.name)) }, icon('copy')),
      h('button', { type: 'button', class: 'bare', 'aria-label': `Delete ${f.name}`, title: 'Delete', onclick: () => again(deleteFile(f.name, blank())) }, icon('trash')))))
      : h('p', { class: 'hint' }, 'Nothing saved yet. Press “Save project” to keep the program and circuit you’re working on.'),
    ...examples(pick));
  if (!d.open) d.showModal();
}
export function changeBoard(id) {
  if (id.startsWith('part:')) return linkBoard(id.slice(5));
  let moved = 0;
  const pins = (p) => flatten(p).nodes.flatMap((n) => (n.def.props ?? []).filter((q) => q.kind === 'pin').map((q) => n.props[q.id]));
  edit((p) => {
    const before = p.board, old = pins(p);
    p.board = id; moved = refitPins(p);
    const now = pins(p), moves = new Map(old.map((x, i) => [x, now[i]]));
    BOARDS[before].i2c.forEach((x, i) => { if (!moves.has(x)) moves.set(x, BOARDS[id].i2c[i]); });
    followPins(p, moves, before);
  });
  toast(moved ? `Switched to ${BOARDS[id].name} and moved ${moved} pin${moved > 1 ? 's' : ''} that didn’t fit. Check your wiring.` : `Switched to ${BOARDS[id].name}.`);
}
