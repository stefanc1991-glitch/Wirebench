import { $, h, icon } from './dom.js';
import { store, sim, live, boot, restart, edit, undo, redo, openProject, goTo, endMerge, setView } from './store.js';
import { initCanvas, renderCanvas, renderLive, fit, zoom, showNode, openPalette, actions, select } from './canvas.js';
import { closePalette } from './palette.js';
import { initSheet, renderSheet, renderSheetInspector, renderLists, showSheetTab, sheetLive, fitSheet, zoomSheet, showPart, openParts, bringParts, sheetActions, selectParts, partsText } from './sheet.js';
import { toolKey, undoCorner, stopWire } from './tools.js';
import { disk, startDisk, saveNow, keepNew } from './disk.js';
import { renderLibrary, renderTop, renderInspector, renderCode, openUpload, openProjects, changeBoard, copyText, saveFile, sketchName } from './panels.js';
import { usb, startUsb, refreshLive, disconnect, outdated } from './usb.js';
import { renderBench, benchLive, clearConsole } from './bench.js';
import { EXAMPLES } from '../core/examples.js';
import { toast } from './toast.js';

let tab = 'bench', queued = null;
function showTab(name) {
  tab = name;
  for (const t of ['bench', 'code']) { $('tab-' + t).setAttribute('aria-selected', String(t === tab)); $('pane-' + t).hidden = t !== tab; }
  if (tab === 'code') renderCode();
}
/** Drawing waits for the end of the event, so pressing Tab in a field still lands on the next one. */
function refresh(what) {
  queued = { ...queued, ...what };
  setTimeout(() => {
    if (!queued) return;
    const w = queued; queued = null;
    if (w.usb && Object.keys(w).length === 1) { renderBench(); return renderPlay(); }
    if (w.view) showView();
    if (store.view === 'circuit') {
      renderSheet(); renderTop(); renderLists();
      if (!w.merge) renderSheetInspector();
      if (w.all || w.view) renderLibrary();
      if (w.fit || w.fitSheet || (w.view && !w.part)) fitSheet();
      if (w.part) showPart(w.part);
      if (w.fit) fitLater = true;
      return renderPlay();
    }
    renderCanvas(); renderTop();
    if (!w.merge || w.merge === 'nudge') renderInspector();
    if (!w.selection) { renderLibrary(); renderBench(); }
    if (tab === 'code') renderCode();
    if (w.fit || (w.view && fitLater)) { fit(); fitLater = false; }
    if (w.reveal) showNode(w.reveal);
    renderPlay();
  });
}
let fitLater = false;
function showView() {
  closePalette(); stopWire();
  const c = store.view === 'circuit';
  for (const [id, on] of [['board', !c], ['side', !c], ['sheet', c], ['sheet-side', c]]) $(id).hidden = !on;
  $('view-program').setAttribute('aria-pressed', String(!c)); $('view-circuit').setAttribute('aria-pressed', String(c));
  $('lib-search').value = '';
  const hash = c ? '#circuit' : '#program';
  if (location.hash !== hash && (c || location.hash)) location.hash = hash;
}
function renderPlay() {
  const b = $('play'), on = store.running, real = !!live.it;
  b.replaceChildren(icon(on ? 'pause' : 'play'), h('span', {}, on ? 'Pause' : 'Run'));
  b.setAttribute('aria-label', on ? 'Pause simulation' : 'Run simulation');
  $('run').classList.toggle('running', on); $('run').classList.toggle('real', real);
  b.hidden = $('restart').hidden = $('clock').hidden = real; $('real').hidden = !real;
  if (real) $('real-text').textContent = outdated() ? `Live from ${usb.port}, older program` : `Live from ${usb.port}`;
  $('bench-idle').hidden = on || real || !$('bench-parts').querySelector('li');
}
function togglePlay() { if (live.it) return; store.running = !store.running; renderPlay(); }

let last = 0;
function frame(t) {
  const dt = Math.min(100, t - last) + frame.rest; last = t;
  const steps = Math.floor(dt); frame.rest = dt - steps;
  if (store.running && sim.it.ok) try { for (let i = 0; i < steps; i++) sim.it.step(1); } catch (e) { sim.it.ok = false; store.running = false; renderPlay(); console.error(e); toast('The simulation stopped because of an error.'); }
  refreshLive();
  if (store.view === 'circuit') sheetLive(); else renderLive();
  benchLive();
  const s = Math.floor(sim.it.now / 1000), c = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  if ($('clock').textContent !== c) $('clock').textContent = c;
  requestAnimationFrame(frame);
}
frame.rest = 0;

const save = () => (disk.on ? saveNow() : saveFile(`${sketchName()}.wirebench.json`, JSON.stringify(store.project, null, 2)));
function keys(e) {
  if (document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), typing = e.target.matches('input:not([type=checkbox]):not([type=range]), textarea, select');
  if (mod && k === 's') { e.preventDefault(); return save(); }
  if (typing) { if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); if (e.key === 'Escape') e.target.blur(); return; }
  if (e.target.closest('.push')) return;
  const run = (f) => { e.preventDefault(); f(); }, sheet = store.view === 'circuit', act = sheet ? sheetActions : actions;
  if (sheet && mod && k === 'z' && !e.shiftKey && undoCorner()) return e.preventDefault();
  if (mod && k === 'z') return run(e.shiftKey ? redo : undo);
  if (mod && k === 'y') return run(redo);
  if (mod && k === 'a') return run(act.selectAll);
  if (mod && k === 'd') return run(act.duplicate);
  if (mod && k === 'g') return run(act.group);
  if (getSelection()?.toString()) return;
  if (mod && k === 'c') return void act.copy();
  if (mod && k === 'x') { if (act.copy()) act.remove(); return; }
  if (mod && k === 'v') return act.paste();
  if (mod) return;
  if (sheet && !document.querySelector('.palette') && toolKey(k)) return e.preventDefault();
  if (e.key === 'Delete' || e.key === 'Backspace') return run(act.remove);
  if (e.key === 'Escape') { closePalette(); if (sheet) return selectParts([]); if (store.selected.size || store.selectedWire) select([]); else if (store.trail.length > 1) goTo(store.trail.length - 2); return; }
  if (k === 'n' || k === '/') return run(() => (sheet ? openParts() : openPalette()));
  if (k === 'f') return run(sheet ? fitSheet : fit);
  if (sheet && k === 'r') return run(act.rotate);
  if (sheet && k === 'm') return run(act.mirror);
  const arrow = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key];
  if (arrow && (sheet ? store.sheet.selected.size : store.selected.size) && (e.target === document.body || $(sheet ? 'sheet' : 'board').contains(e.target))) return run(() => act.nudge(...arrow));
  if (e.key === ' ' && !e.target.closest('button, input, summary')) run(togglePlay);
}

function start(saved) {
  const first = structuredClone(EXAMPLES[0].project);
  boot(saved?.project, first);
  store.listeners.push(refresh);
  initCanvas(); initSheet();
  for (const [id, name] of [['undo', 'undo'], ['redo', 'redo'], ['restart', 'restart'], ['fit', 'fit'], ['zoom-in', 'plus'], ['add', 'plus'], ['upload-open', 'upload'], ['save', 'save'], ['projects-open', 'menu'], ['view-program', 'nodes'], ['view-circuit', 'circuit'], ['sheet-add', 'plus'], ['sheet-in', 'plus'], ['sheet-fit', 'fit'], ['bring', 'plus']]) $(id).prepend(icon(name));
  const on = (id, f, ev = 'click') => $(id).addEventListener(ev, f);
  on('undo', undo); on('redo', redo); on('play', togglePlay);
  on('restart', () => { restart(); renderPlay(); });
  on('fit', fit); on('zoom-in', () => zoom(1.25)); on('zoom-out', () => zoom(0.8));
  on('add', () => openPalette()); on('empty-add', () => openPalette()); on('empty-examples', openProjects);
  on('save', save); on('upload-open', openUpload); on('projects-open', openProjects);
  on('board-select', (e) => changeBoard(e.target.value), 'change');
  on('project-name', (e) => edit((p) => { p.name = e.target.value.trim() || 'Untitled'; }), 'change');
  on('lib-search', renderLibrary, 'input');
  on('view-program', () => setView('program')); on('view-circuit', () => setView('circuit'));
  addEventListener('hashchange', () => setView(location.hash === '#circuit' ? 'circuit' : 'program'));
  on('sheet-add', () => openParts()); on('sheet-in', () => zoomSheet(1.25)); on('sheet-out', () => zoomSheet(0.8)); on('sheet-fit', fitSheet);
  on('bring', () => bringParts()); on('sheet-empty-bring', () => bringParts()); on('sheet-empty-add', () => openParts());
  on('tab-parts', () => showSheetTab('parts')); on('tab-nets', () => showSheetTab('nets'));
  for (const [t, o] of [['parts', 'nets'], ['nets', 'parts']]) on('tab-' + t, (e) => { if (/Arrow(Left|Right)/.test(e.key)) { showSheetTab(o); $('tab-' + o).focus(); } }, 'keydown');
  on('copy-parts', () => { const t = partsText(); if (t) copyText(t, 'Parts list'); else toast('There are no parts yet.'); });
  on('tab-bench', () => showTab('bench')); on('tab-code', () => showTab('code'));
  for (const t of ['bench', 'code']) on('tab-' + t, (e) => { if (/Arrow(Left|Right)/.test(e.key)) { const o = t === 'bench' ? 'code' : 'bench'; showTab(o); $('tab-' + o).focus(); } }, 'keydown');
  on('copy-code', () => (store.output.ok ? copyText(store.output.code, 'Code') : toast('Fix the marked nodes first.')));
  on('code', (e) => { const key = e.target.closest('[data-key]')?.dataset.key, pre = store.trail.at(-1).key; if (!key || getSelection().toString()) return; if (key.startsWith(pre)) select([key.slice(pre.length).split('/')[0]]); });
  on('console-clear', clearConsole);
  on('file', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { if (disk.on) { if (!await keepNew(await f.text())) return; } else openProject(await f.text()); toast(`Opened “${store.project.name}”.`); } catch (x) { toast(x.message); }
  }, 'change');
  for (const d of document.querySelectorAll('dialog')) { d.querySelector('.x').append(icon('close')); d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('.x, #naming-cancel')) d.close(); }); }
  addEventListener('keydown', keys);
  addEventListener('focusout', endMerge);
  addEventListener('beforeprint', closePalette);
  renderCanvas(); renderTop(); renderInspector(); renderLibrary(); renderBench(); renderPlay(); showTab('bench');
  fit();
  if (location.hash === '#circuit' || saved?.view === 'circuit') setView('circuit');
  document.fonts?.ready.then(renderCanvas);
  on('real-off', disconnect); startUsb(openUpload);
  requestAnimationFrame((t) => { last = t; frame(t); });
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ project: store.project, view: store.view }));
if (disk.on) startDisk(start);
else if (hot?.ready) hot.ready(start); else start(hot?.data ?? {});
// For tests and curious people: open the browser console and look around.
window.wirebench = { store, sim, live, usb };
