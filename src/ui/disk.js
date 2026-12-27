// Projects as files, for the desktop app (desktop/wirebench.py). In a normal browser disk.on is false and nothing here runs.
import { parseProject, emptyProject } from '../core/graph.js';
import { store, openProject, followName } from './store.js';
import { $ } from './dom.js';
import { toast } from './toast.js';

const key = window.WIREBENCH_DESKTOP?.key;
/** name and version are those of the open project's file. name is null for a new project, which gets a file when you save it.
 *  From then on every change is saved by itself. */
export const disk = { on: !!key, name: null, version: null, text: null };
const me = key && crypto.randomUUID();
let timer, saving = null, trouble = false, wanted = false;
const hasFile = () => disk.name !== null || wanted;

const now = () => JSON.stringify(store.project);
const dirty = () => now() !== disk.text;
const send = (path, body, extra) => fetch('/api/' + path, { method: body ? 'POST' : 'GET', headers: { 'X-Wirebench-Key': key, 'X-Wirebench-Window': me }, body: body && JSON.stringify(body), ...extra });
export async function ask(path, body) {
  let r, answer;
  try { r = await send(path, body); answer = await r.json(); } catch { throw Object.assign(new Error('Wirebench lost contact with its folder. Start Wirebench again and leave this window open: it then saves by itself.'), { gone: true }); }
  if (!r.ok) throw Object.assign(new Error(answer.error), { status: r.status });
  return answer;
}
/** Does something with the folder. Says what went wrong and returns null if it fails. */
const attempt = async (f) => { try { return await f(); } catch (e) { toast(e.message); return null; } };

function show() {
  const s = $('saved'), text = trouble ? 'Not saved' : !hasFile() ? (dirty() ? 'Not saved yet' : '') : dirty() ? 'Saving…' : 'Saved';
  s.hidden = !text; s.className = trouble ? 'bad' : '';
  if (s.textContent !== text) s.textContent = text;
  const title = `${store.project.name} - Wirebench`;
  if (document.title !== title) document.title = title;
}
const order = () => ({ name: disk.name, version: disk.version, title: store.project.name, rename: store.project.name !== disk.name, text: JSON.stringify(store.project, null, 2) });

async function saveAll() {
  while (dirty() || disk.name === null) {
    const text = now(), body = order();
    let r;
    try { r = await ask('save', body); } catch (e) {
      if (e.status !== 409) throw e;
      // Someone else changed the file. Both versions are worth keeping.
      r = await ask('save', { ...body, name: null });
      toast(`“${body.name}” was also changed somewhere else. Your version is now “${r.name}”.`);
    }
    if (disk.name === null) forget();
    Object.assign(disk, { name: r.name, version: r.version, text });
    remember();
    // The file may have had to take another name, because this one was taken or Windows doesn't allow it.
    if (r.name !== body.title && store.project.name === body.title) followName(r.name);
  }
}
/** Brings the project's file up to date, if it has one. True when that worked. */
async function flush() {
  clearTimeout(timer);
  if (!hasFile()) return true;
  saving ??= saveAll().then(() => { if (trouble) toast('Saving works again.'); trouble = false; return true; }, (e) => {
    if (!trouble) toast(e.gone ? e.message : `Your project isn’t saved: ${e.message}`);
    trouble = true; timer = setTimeout(flush, 3000);
    return false;
  }).finally(() => { saving = null; show(); });
  return saving;
}
function keep() {
  show();
  if (!dirty()) { if (!hasFile()) forget(); return; }
  clearTimeout(timer);
  timer = hasFile() ? setTimeout(flush, 300) : setTimeout(keepCopy, 1000);
}
/** A project without a file is copied aside, so that a crash doesn't cost any work. */
const keepCopy = () => { if (!hasFile() && dirty()) send('unsaved', { id: me, text: now() }).catch(() => {}); };
const forget = () => { clearTimeout(timer); send('unsaved', { id: me, drop: true }).catch(() => {}); };
/** So that reloading the window doesn't close the project. */
const remember = () => { try { disk.name === null ? sessionStorage.removeItem('open') : sessionStorage.setItem('open', disk.name); } catch { /* then it starts empty */ } };

/** Asks for a name and saves. Gives 'save', 'drop', or null when nothing should happen. */
async function askName(leaving) {
  const d = $('naming'), name = $('naming-name');
  $('naming-why').textContent = leaving ? 'You haven’t saved this project yet.' : 'The program and the circuit are saved together, in your projects folder. After this, changes are saved by themselves.';
  $('naming-drop').hidden = !leaving; name.value = store.project.name;
  d.returnValue = ''; d.showModal(); name.focus(); name.select();
  await new Promise((r) => d.addEventListener('close', r, { once: true }));
  if (d.returnValue === 'drop') return 'drop';
  if (d.returnValue !== 'save' || !name.value.trim()) return null;
  wanted = true; followName(name.value.trim());
  return await flush() ? 'save' : null;
}
const saved = () => toast(`Saved “${disk.name}”, with its program and circuit.`);
export const saveNow = async () => { if (hasFile() ? await flush() : await askName(false)) saved(); };

/** Runs prepare(), then switches project. The current one is in its file by then, or you chose not to keep it. */
const leave = (prepare) => attempt(async () => {
  const drop = !hasFile() && dirty() && await askName(true);
  if (drop === null) return null;
  for (;;) {
    if (!await flush()) throw new Error('The current project isn’t saved yet, so it stays open.');
    const go = await prepare();
    if (hasFile() && dirty()) continue;
    if (!hasFile()) forget();
    go(); show(); return true;
  }
});
function open(p, file) {
  // Set before opening, so that nothing can be saved under the wrong name.
  clearTimeout(timer); wanted = false; trouble = false;
  Object.assign(disk, { name: null, version: null, text: null }, file); remember();
  openProject(p);
  disk.text = now();
}
export const openFile = (name) => leave(async () => {
  const f = await ask('load', { name }), p = { ...parseProject(f.text), name: f.name };
  return () => open(p, { name: f.name, version: f.version });
});
/** Opens a project that has no file yet. */
export async function keepNew(project) {
  const p = parseProject(project);
  return leave(async () => () => open(p));
}
export const openUnsaved = (id) => attempt(async () => {
  const p = parseProject((await ask('unsaved', { id })).text);
  if (!await keepNew(p)) return null;
  disk.text = null; show(); // it still has to be saved
  await ask('unsaved', { id: me, text: now() }); await ask('unsaved', { id, drop: true });
  return true;
});
export const dropUnsaved = (id) => attempt(async () => { await ask('unsaved', { id, drop: true }); return true; });
export const duplicateFile = (name) => attempt(async () => {
  if (name === disk.name && !await flush()) return null;
  const p = parseProject((await ask('load', { name })).text), title = `${name} copy`;
  p.name = title;
  const r = await ask('save', { name: null, title, text: JSON.stringify(p, null, 2) });
  toast(`Made “${r.name}”.`);
  return r;
});
export const deleteFile = (name, blank) => attempt(async () => {
  if (name === disk.name && !await keepNew(blank)) return null;
  await ask('delete', { name });
  toast(`Moved “${name}” to the “deleted” folder in your projects folder.`);
  return true;
});
export const listFiles = () => attempt(async () => { await flush(); const r = await ask('projects'); return { ...r, unsaved: r.unsaved.filter((u) => u.id !== me) }; });
export const showFolder = () => attempt(async () => { const r = await ask('folder', {}); if (!r.opened) toast(r.path); });
export const makeShortcut = () => attempt(async () => { await ask('shortcut', {}); toast('There’s now a Wirebench shortcut on your desktop.'); });
export const openInIde = (name, code) => attempt(async () => {
  const r = await ask('sketch', { name, code });
  toast((r.opened ? 'Opening Arduino IDE.' : `Windows has no program for .ino files. Open this file from Arduino IDE: ${r.path}`) + (r.kept ? ` You had changed the old sketch by hand; that version is kept as “${r.kept}”.` : ''));
});

/** Starts with an empty project. Only a reloaded window opens its project again. */
export async function startDisk(start) {
  let first = { project: emptyProject('My project') }, left = 0;
  try {
    const { projects, unsaved } = await ask('projects'), name = projects.find((p) => p.name === sessionStorage.getItem('open'))?.name;
    left = unsaved.length;
    if (name) { const f = await ask('load', { name }); first = { project: { ...parseProject(f.text), name: f.name } }; Object.assign(disk, { name: f.name, version: f.version }); }
  } catch (e) { toast(e.message); }
  store.keeper = () => {};
  start(first);
  disk.text = now();
  store.keeper = keep;
  show();
  if (left) toast('There’s work that wasn’t saved last time. You find it under Projects.');
  // Tells the app that this window is still open.
  const here = () => send('here', {}).catch(() => {});
  here(); setInterval(here, 4000);
  addEventListener('pageshow', (e) => { if (e.persisted) here(); });
  const report = (text) => send('log', { text }).catch(() => {});
  addEventListener('error', (e) => report(`${e.message} ${e.error?.stack ?? ''}`)); addEventListener('unhandledrejection', (e) => report(`${e.reason?.stack ?? e.reason}`));
  addEventListener('beforeunload', (e) => {
    document.activeElement?.blur?.();
    if (!dirty()) return;
    if (!hasFile()) { keepCopy(); e.preventDefault(); return; }
    const body = order();
    // The browser finishes a small request after the window is gone. Otherwise ask to wait a moment.
    if (!saving && !trouble && JSON.stringify(body).length < 20000) { send('save', body, { keepalive: true }); disk.text = now(); } else { flush(); e.preventDefault(); }
  });
  addEventListener('pagehide', () => { send('goodbye', {}, { keepalive: true }); });
}
