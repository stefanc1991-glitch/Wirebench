// Projects as files, for the desktop app (desktop/wirebench.py). In a normal browser disk.on is false and nothing here runs.
import { parseProject } from '../core/graph.js';
import { store, openProject, followName } from './store.js';
import { $ } from './dom.js';
import { toast } from './toast.js';

const key = window.WIREBENCH_DESKTOP?.key;
/** name and version are those of the open project's file; name is null until its first save. */
export const disk = { on: !!key, name: null, version: null, text: null };
const me = key && crypto.randomUUID();
let timer, saving = null, trouble = false;

const now = () => JSON.stringify(store.project);
const dirty = () => now() !== disk.text;
const send = (path, body, extra) => fetch('/api/' + path, { method: body ? 'POST' : 'GET', headers: { 'X-Wirebench-Key': key, 'X-Wirebench-Window': me }, body: body && JSON.stringify(body), ...extra });
async function ask(path, body) {
  let r, answer;
  try { r = await send(path, body); answer = await r.json(); } catch { throw Object.assign(new Error('Wirebench lost contact with its folder. Start Wirebench again and leave this window open: it then saves by itself.'), { gone: true }); }
  if (!r.ok) throw Object.assign(new Error(answer.error), { status: r.status });
  return answer;
}
/** Does something with the folder. Says what went wrong and returns null if it fails. */
const attempt = async (f) => { try { return await f(); } catch (e) { toast(e.message); return null; } };

function show() {
  const s = $('saved'), text = trouble ? 'Not saved' : disk.name === null && !dirty() ? '' : dirty() ? 'Saving…' : 'Saved';
  s.hidden = !text; s.className = trouble ? 'bad' : '';
  if (s.textContent !== text) s.textContent = text;
  const title = `${store.project.name} - Wirebench`;
  if (document.title !== title) document.title = title;
}
const order = () => ({ name: disk.name, version: disk.version, title: store.project.name, rename: store.project.name !== disk.name, text: JSON.stringify(store.project, null, 2) });

async function saveAll() {
  while (dirty()) {
    const text = now(), body = order();
    let r;
    try { r = await ask('save', body); } catch (e) {
      if (e.status !== 409) throw e;
      // Someone else changed the file. Both versions are worth keeping.
      r = await ask('save', { ...body, name: null });
      toast(`“${body.name}” was also changed somewhere else. Your version is now “${r.name}”.`);
    }
    Object.assign(disk, { name: r.name, version: r.version, text });
    // The file may have had to take another name, because this one was taken or Windows doesn't allow it.
    if (r.name !== body.title && store.project.name === body.title) followName(r.name);
  }
}
/** Saves until the file is up to date. True when that worked. */
export async function flush() {
  clearTimeout(timer);
  saving ??= saveAll().then(() => { if (trouble) toast('Saving works again.'); trouble = false; return true; }, (e) => {
    if (!trouble) toast(e.gone ? e.message : `Your project isn’t saved: ${e.message}`);
    trouble = true; timer = setTimeout(flush, 3000);
    return false;
  }).finally(() => { saving = null; show(); });
  return saving;
}
function keep() { show(); if (dirty()) { clearTimeout(timer); timer = setTimeout(flush, 300); } }

export const saveNow = async () => { if (await flush()) toast(disk.name === null ? 'It’s saved once you change something.' : `Saved as “${disk.name}” in your projects folder.`); };

/** Runs prepare(), then switches project, with the current one safely in its file. */
const leave = (prepare) => attempt(async () => {
  for (;;) {
    if (!await flush()) throw new Error('The current project isn’t saved yet, so it stays open.');
    const go = await prepare();
    if (!dirty()) { go(); show(); return true; }
  }
});
function open(p, file) {
  // Set before opening, so that nothing can be saved under the wrong name.
  Object.assign(disk, { name: null, version: null, text: null }, file);
  openProject(p);
  disk.text = now();
}
export const openFile = (name) => leave(async () => {
  const f = await ask('load', { name }), p = { ...parseProject(f.text), name: f.name };
  return () => open(p, { name: f.name, version: f.version });
});
/** Opens a project that has no file yet. It gets one now, or at the first change. */
export async function keepNew(project, atOnce = false) {
  const p = parseProject(project), ok = await leave(async () => () => open(p));
  if (ok && atOnce) { disk.text = null; await flush(); }
  return ok;
}
export const duplicateFile = (name) => attempt(async () => {
  if (name === disk.name && !await flush()) return null;
  const p = parseProject((await ask('load', { name })).text), title = `${name} copy`;
  p.name = title;
  const r = await ask('save', { name: null, title, text: JSON.stringify(p, null, 2) });
  // Loading and saving a file marks it as the last one open, which it isn't.
  if (disk.name !== null) await ask('load', { name: disk.name });
  toast(`Made “${r.name}”.`);
  return r;
});
export const deleteFile = (name, blank) => attempt(async () => {
  if (name === disk.name && !await keepNew(blank)) return null;
  await ask('delete', { name });
  toast(`Moved “${name}” to the “deleted” folder in your projects folder.`);
  return true;
});
export const listFiles = () => attempt(async () => { await flush(); return ask('projects'); });
export const showFolder = () => attempt(async () => { const r = await ask('folder', {}); if (!r.opened) toast(r.path); });
export const makeShortcut = () => attempt(async () => { await ask('shortcut', {}); toast('There’s now a Wirebench shortcut on your desktop.'); });
export const openInIde = (name, code) => attempt(async () => {
  const r = await ask('sketch', { name, code });
  toast((r.opened ? 'Opening Arduino IDE.' : `Windows has no program for .ino files. Open this file from Arduino IDE: ${r.path}`) + (r.kept ? ` You had changed the old sketch by hand; that version is kept as “${r.kept}”.` : ''));
});

/** Opens the last project, then starts the editor. */
export async function startDisk(start) {
  let first = null, failed = null;
  try {
    const { projects, last } = await ask('projects'), name = projects.find((p) => p.name === last)?.name ?? projects[0]?.name;
    if (name) { const f = await ask('load', { name }); first = { project: { ...parseProject(f.text), name: f.name } }; Object.assign(disk, { name: f.name, version: f.version }); }
  } catch (e) { failed = e; first = null; }
  store.keeper = () => {};
  start(first ?? {});
  disk.text = now();
  store.keeper = keep;
  show();
  if (failed) toast(`The last project didn’t open: ${failed.message}`);
  // Tells the app that this window is still open.
  const here = () => send('here', {}).catch(() => {});
  here(); setInterval(here, 4000);
  addEventListener('pageshow', (e) => { if (e.persisted) here(); });
  const report = (text) => send('log', { text }).catch(() => {});
  addEventListener('error', (e) => report(`${e.message} ${e.error?.stack ?? ''}`)); addEventListener('unhandledrejection', (e) => report(`${e.reason?.stack ?? e.reason}`));
  addEventListener('beforeunload', (e) => {
    document.activeElement?.blur?.();
    if (!dirty()) return;
    const body = order();
    // The browser finishes a small request after the window is gone. Otherwise ask to wait a moment.
    if (!saving && !trouble && JSON.stringify(body).length < 20000) { send('save', body, { keepalive: true }); disk.text = now(); } else { flush(); e.preventDefault(); }
  });
  addEventListener('pagehide', () => { send('goodbye', {}, { keepalive: true }); });
}
