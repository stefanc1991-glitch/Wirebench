// The board on the USB cable. The Python engine opens the port; this shows what it hears.
import { h, $, fill } from './dom.js';
import { store, live, changed } from './store.js';
import { ask, disk } from './disk.js';
import { generate } from '../core/codegen.js';
import { LiveView, readHello } from '../core/live.js';
import { BOARDS } from '../core/boards.js';
import { toast } from './toast.js';

/** state: off, opening, open (no answer), live, busy, gone or paused. serial: lines the program on the board printed. */
export const usb = { state: 'off', port: null, ports: [], serial: [] };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let listening = false, since = 0, openUpload = () => {};

/** What the project would be on the board, with the live link in it. */
export const liveProgram = () => generate(store.project, { live: true });
let checked = {};
/** True when the program on the board isn't what is on screen. */
export function outdated() {
  if (!live.it) return false;
  if (checked.output !== store.output) checked = { output: store.output, id: liveProgram().id };
  return checked.id !== live.it.hello.id;
}

export async function connect(port) {
  Object.assign(usb, { state: 'opening', port, serial: [] }); draw();
  try { await ask('connect', { port }); } catch (e) { usb.state = 'off'; draw(); return toast(e.message); }
  listen();
  // The program should answer within a moment. If not, say what to do.
  await wait(5000);
  if (usb.port === port && usb.state === 'open') openUsb();
}
export async function disconnect() {
  usb.state = 'off'; end(); draw();
  await ask('disconnect', {}).catch(() => {});
}
function end() { if (!live.it) return; live.it = null; store.hands.clear(); }

async function listen() {
  if (listening) return;
  listening = true;
  let seen = 0, lines = 0;
  while (usb.state !== 'off') {
    let r;
    try { r = await ask('board', { seen, lines }); } catch { end(); draw(); await wait(1000); continue; }
    if (usb.state === 'off') break; // disconnected in the meantime
    ({ seen, lines } = r);
    hear(r);
    await wait(30); // quick enough for the eye
  }
  listening = false;
}
function hear(r) {
  const hello = r.state === 'live' ? readHello(r.hello) : null, state = r.state === 'live' && !hello ? 'open' : r.state;
  if (r.text.length) usb.serial.push(...r.text.map((text) => ({ text }))), usb.serial.splice(0, usb.serial.length - 500);
  const fresh = hello && live.it?.told !== r.hello, other = state !== usb.state || r.port !== usb.port;
  Object.assign(usb, { state, port: r.port });
  if (!hello) end();
  if (fresh) {
    end(); store.hands.clear(); store.running = false; since = performance.now();
    live.it = new LiveView(hello, store.controls, store.hands);
    Object.assign(live.it, { told: r.hello, serial: usb.serial });
    live.it.load(store.project);
  }
  live.it?.take(r.values);
  if (fresh || other) draw();
}
export const refreshLive = () => live.it?.refresh(performance.now() - since);

let sending = false, again = false;
/** Passes on what you set by hand. While one message is under way, only the newest state waits. */
export async function sendHands() {
  if (sending) { again = true; return; }
  sending = true;
  do {
    again = false;
    const list = live.it?.hello.hands ?? [], hands = {};
    for (const [k, v] of store.hands) if (list.includes(k)) hands[list.indexOf(k)] = Number(v);
    if (live.it) await ask('hands', { hands }).catch(() => {});
  } while (again);
  sending = false;
}

const likely = () => usb.ports.filter((p) => p.likely);
const LABEL = { opening: 'opening', open: 'no answer', live: 'live', busy: 'in use', gone: 'unplugged', paused: 'paused' };
function draw() {
  const b = $('usb'), n = likely().length;
  b.className = usb.state === 'off' ? '' : usb.state;
  fill(b, h('i', { 'aria-hidden': 'true' }), h('span', {}, usb.state !== 'off' ? `${usb.port} ${LABEL[usb.state]}` : n === 1 ? `Connect ${likely()[0].port}` : n ? 'Connect a board' : 'No board'));
  b.title = usb.state !== 'off' ? 'The board on your USB cable' : n ? likely().map((p) => `${p.name} on ${p.port}`).join('\n') : 'No board found on USB';
  if ($('usb-box').open) body();
  changed({ usb: true });
}

const about = () => ({
  opening: ['Opening the port…'],
  open: ['The port is open, but the program on the board doesn’t answer.', 'Put this project on your board once, with the live link on. After that it answers by itself.', ...(BOARDS[store.project.board].usb ? ['Still nothing on an S3 or C3? In Arduino IDE, set Tools › USB CDC On Boot › Enabled and upload again.'] : [])],
  live: ['The values you see come from the program on your board. On the Bench you can set its outputs by hand.'],
  busy: ['Another program is using this port. Close the Serial Monitor in Arduino IDE, or the other program. Wirebench keeps trying.'],
  gone: ['The board is no longer there. Plug it in again and Wirebench connects by itself.'],
  paused: ['Arduino IDE is using the board to upload. Wirebench connects again when it’s done.'],
}[usb.state]);
function body() {
  const box = $('usb-box'), on = usb.state !== 'off', old = outdated(), upload = () => { box.close(); openUpload(); };
  const item = (p) => h('li', {}, h('span', {}, h('b', {}, p.name), h('small', {}, p.port)), h('button', { type: 'button', class: p.likely ? 'main' : '', onclick: () => { box.close(); connect(p.port); } }, 'Connect'));
  const sig = JSON.stringify([usb.state, usb.port, old, on || usb.ports]);
  if (box.dataset.sig === sig && box.querySelector('.body').childElementCount) return;
  box.dataset.sig = sig;
  fill(box.querySelector('.body'), on ? [
    h('p', {}, h('b', {}, usb.port)), about().map((t) => h('p', {}, t)),
    old && h('p', { class: 'bad' }, 'The program on the board is different from the one on your screen. Put it on the board again to see your changes there.'),
    h('div', { class: 'acts' }, (usb.state === 'open' || old) && h('button', { type: 'button', class: 'main', id: 'usb-upload', onclick: upload }, 'Put on board'), h('button', { type: 'button', id: 'usb-off', onclick: () => { box.close(); disconnect(); } }, 'Disconnect')),
  ] : [
    usb.ports.length > 0 ? h('ul', { class: 'ports' }, usb.ports.map(item)) : h('p', {}, h('b', {}, 'No board found.'), ' Connect it with a USB cable. Some cables only charge; those don’t work. It shows up here by itself.'),
    h('p', { class: 'hint' }, 'Connecting opens the port, just like the Serial Monitor in Arduino IDE. The first time, put your project on the board with “Put on board”.'),
  ]);
}
export function openUsb() { $('usb-box').dataset.sig = ''; body(); if (!$('usb-box').open) $('usb-box').showModal(); }

async function look() {
  if (usb.state !== 'off' || document.hidden) return;
  const was = JSON.stringify(usb.ports), known = new Set(usb.ports.map((p) => p.port)), first = !look.done;
  try { usb.ports = (await ask('ports')).ports; } catch { return; }
  look.done = true;
  if (JSON.stringify(usb.ports) === was) return;
  const added = usb.ports.find((p) => p.likely && !known.has(p.port));
  if (added && !first) toast(`${added.name} found on ${added.port}.`);
  draw();
}

export async function startUsb(upload) {
  if (!disk.on) return;
  openUpload = upload;
  $('usb').hidden = false;
  $('usb').addEventListener('click', () => { if (usb.state === 'off' && likely().length === 1) connect(likely()[0].port); else openUsb(); });
  draw();
  // A reloaded window finds the connection as it left it.
  try { const r = await ask('board', { seen: -1, lines: 0 }); if (r.state !== 'off') { usb.state = r.state; usb.port = r.port; await ask('hands', { hands: {} }); draw(); listen(); } } catch { /* the next look tries again */ }
  look(); setInterval(look, 2000);
}
