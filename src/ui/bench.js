// The Bench: a virtual version of the parts on your desk. Press, slide and watch.
import { h, $, icon } from './dom.js';
import { store, sim, live, shown, reveal } from './store.js';
import { usb, sendHands } from './usb.js';
import { BOARDS } from '../core/boards.js';
import { dial } from './dial.js';
import { handOf } from '../core/nodes.js';
import { toText } from '../core/types.js';

let parts = [], signature = '', audio = null, sound = false, printed = 0, consoleLog = null;

const pinName = (id) => { const p = BOARDS[store.project.board].pins.find((x) => x.id === id); return p ? (/^\d/.test(p.name) ? 'pin ' : '') + p.name : 'no pin'; };
const set = (key, v) => store.controls.set(key, v);
const range = (id, label, v, c, on) => {
  const out = h('output', {}, `${v} ${c.unit}`.trim());
  const input = h('input', { type: 'range', id, min: c.min, max: c.max, step: c.step, 'aria-label': label, oninput: (e) => { on(Number(e.target.value)); out.textContent = `${e.target.value} ${c.unit}`.trim(); } });
  input.value = v; // after min and max, or the browser clips it to 0–100
  return h('div', { class: 'range' }, input, out);
};

const WIDGETS = {
  button: (n) => {
    const on = (v) => (e) => { if (e.type === 'keydown' && (e.repeat || ![' ', 'Enter'].includes(e.key))) return; if (e.type.startsWith('key')) e.preventDefault(); set(n.key, v); b.classList.toggle('down', v); };
    const b = h('button', { class: 'push', type: 'button', 'aria-label': `Hold ${name(n)}`, onpointerdown: (e) => { b.setPointerCapture(e.pointerId); on(true)(e); }, onpointerup: on(false), onpointercancel: on(false), onkeydown: on(true), onkeyup: on(false), onblur: on(false) }, h('i'));
    return { el: b };
  },
  switch: (n) => ({ el: h('input', { type: 'checkbox', class: 'switch big', 'aria-label': name(n), checked: !!store.controls.get(n.key), onchange: (e) => set(n.key, e.target.checked) }) }),
  slider: (n) => { const c = n.def.control; return { wide: true, el: range('bench-' + n.key.replace(/\W/g, '-'), name(n), store.controls.get(n.key) ?? c.v, c, (v) => set(n.key, v)) }; },
  climate: (n) => {
    const v = { temp: 21, hum: 45, ...store.controls.get(n.key) }, id = 'bench-' + n.key.replace(/\W/g, '-'), put = (k) => (x) => { v[k] = x; set(n.key, { ...v }); };
    return { wide: true, el: h('div', {}, range(id + 't', 'Temperature', v.temp, { min: -10, max: 50, step: 0.5, unit: '°C' }, put('temp')), range(id + 'h', 'Humidity', v.hum, { min: 0, max: 100, step: 1, unit: '%' }, put('hum'))) };
  },
  dial: (n) => ({ wide: true, ...dial(n.key, n.props, 'bench-' + n.key.replace(/\W/g, '-'), name(n)) }),
  led: () => {
    const el = h('div', { class: 'led' }, h('i'));
    return { el, show: (s) => el.style.setProperty('--on', s ? String(s.level === undefined ? +s.on : Math.sqrt(s.level)) : '0') };
  },
  relay: () => { const el = h('div', { class: 'state' }); return { el, show: (s) => { el.textContent = s?.on ? 'On' : 'Off'; el.classList.toggle('on', !!s?.on); } }; },
  servo: () => {
    const horn = h('g', {}, h('rect', { x: -5, y: -30, width: 10, height: 36, rx: 5, class: 'horn' }), h('circle', { cx: 0, cy: 0, r: 3.5, class: 'screw' }));
    const t = h('span', { class: 'read' });
    return { el: h('div', { class: 'servo' }, h('svg', { viewBox: '0 0 84 62', 'aria-hidden': 'true' }, h('rect', { x: 2, y: 30, width: 80, height: 8, rx: 2, class: 'ear' }), h('rect', { x: 14, y: 20, width: 56, height: 40, rx: 3, class: 'case' }), h('g', { transform: 'translate(42 38)' }, horn)), t), show: (s) => { const a = s?.angle ?? 90; horn.setAttribute('transform', `rotate(${a - 90})`); t.textContent = `${a}°`; } };
  },
  buzzer: () => {
    const el = h('div', { class: 'buzz' }), t = h('span', { class: 'read' });
    return { el: h('div', { class: 'servo' }, t, el), show: (s) => { el.classList.toggle('on', !!s?.on); t.textContent = s?.on ? `${s.freq} Hz` : 'Silent'; tone(s); } };
  },
  strip: (n) => {
    const count = Math.min(n.props.count, 60), dots = Array.from({ length: count }, () => h('i'));
    return { wide: true, el: h('div', { class: 'strip' }, dots), show: (s) => dots.forEach((d, i) => { const on = s && i < s.lit && s.level > 0; d.style.background = on ? `hsl(${s.hue} 100% ${45 + 15 * s.level}%)` : ''; d.style.boxShadow = on ? `0 0 ${6 + 10 * s.level}px hsl(${s.hue} 100% 55%)` : ''; }) };
  },
  pin: (n) => {
    const t = h('span', { class: 'read' }), show = (s) => { t.textContent = s?.text ?? '–'; };
    if (live.it || !yours(n)) return { el: t, show };
    const { adc, family } = BOARDS[store.project.board], volts = family === 'avr' ? 5 : 3.3, now = store.controls.get(n.key);
    if (n.props.signal === 'analog') return { wide: true, el: range('bench-' + n.key.replace(/\W/g, '-'), name(n), Math.round((now ?? adc / 2) / adc * volts * 100) / 100, { min: 0, max: volts, step: 0.01, unit: 'V' }, (v) => set(n.key, Math.round((v / volts) * adc))) };
    return { el: h('div', { class: 'servo' }, t, h('input', { type: 'checkbox', class: 'switch big', 'aria-label': `${name(n)}: high`, checked: (now ?? +!!n.props.pull) > 0, onchange: (e) => set(n.key, +e.target.checked) })), show };
  },
  lcd: () => { const el = h('pre', { class: 'lcd', 'aria-label': 'LCD' }); return { wide: true, el, show: (s) => { const t = [0, 1].map((i) => (s?.lines?.[i] ?? '').slice(0, 16).padEnd(16)).join('\n'); if (el.textContent !== t) el.textContent = t; } }; },
};
/** On a real board you press the real button. This only shows what it says. */
function reading(n) {
  const outs = n.out.filter((p) => p.t !== 'pulse'), el = h('span', { class: 'read' });
  const say = (p, v) => (p.t === 'bool' ? (v ? 'On' : 'Off') : `${toText(v)} ${/\(([^ )]{1,3})\)/.exec(p.label)?.[1] ?? ''}`.trim());
  return { el, all: (m) => { const t = !m || m.absent ? '–' : outs.map((p) => say(p, m.out[p.id])).join(', '); if (el.textContent !== t) el.textContent = t; } };
}
/** An output can take its value from you instead of from the program. */
function byHand(n) {
  const c = handOf(n, BOARDS[store.project.board]), id = 'hand-' + n.key.replace(/\W/g, '-');
  if (!c || (live.it && !live.it.hello.hands.includes(n.key))) return null;
  const on = store.hands.has(n.key), put = (v) => { store.hands.set(n.key, v); sendHands(); };
  const toggle = (e) => {
    if (e.target.checked) { const v = shown().memory.get(n.key)?.in?.[c.port]; put(c.max === undefined ? !!v : Math.min(Math.max(Number(v) || 0, c.min), c.max)); } else { store.hands.delete(n.key); sendHands(); }
    renderBench(); $(id)?.focus();
  };
  const v = store.hands.get(n.key);
  return h('div', { class: 'hand' }, h('label', {}, h('input', { type: 'checkbox', id, checked: on, onchange: toggle }), 'Set by hand'),
    on && (c.max === undefined ? h('input', { type: 'checkbox', class: 'switch big', id: id + '-value', 'aria-label': `${name(n)}: on`, checked: v, onchange: (e) => put(e.target.checked) }) : range(id + '-value', `${name(n)}, by hand`, Math.round(v * 100) / 100, c, put)));
}
const pinOf = (n) => store.result.pins.get(n.props.pin);
/** A pin that nothing else in the program uses gets its value from you. */
const yours = (n) => n.type === 'mcuPin' && n.props.dir === 'read' && !pinOf(n)?.owner && pinOf(n)?.first.key === n.key;
const name = (n) => [...n.trail, n.label || n.def.title].join(' › ');

function tone(s) {
  const want = sound && (store.running || live.it) && s?.on ? s.freq : 0;
  if (!audio) return;
  if (want === audio.now) return;
  audio.now = want;
  if (want) audio.osc.frequency.value = want;
  audio.gain.gain.value = want ? 0.04 : 0;
}

export function renderBench() {
  const nodes = store.result.flat.nodes.filter((n) => n.def.bench && n.def.bench !== 'serial');
  const sig = JSON.stringify([store.project.board, nodes.map((n) => [n.key, n.type, name(n), n.props]), !!live.it && live.it.hello.id, nodes.filter((n) => !n.def.dial && store.hands.has(n.key)).map((n) => n.key)]);
  if (sig !== signature) {
    signature = sig;
    const moves = (n) => n.def.cat === 'Inputs' || n.def.dial || yours(n);
    parts = nodes.map((n) => ({ n, w: live.it && moves(n) && n.type !== 'mcuPin' && !n.def.dial ? reading(n) : WIDGETS[n.def.bench](n) }));
    const card = ({ n, w }) => {
      const pins = n.def.i2c ? BOARDS[store.project.board].i2c.map(pinName).join(' and ') : (n.def.props ?? []).filter((p) => p.kind === 'pin').map((p) => pinName(n.props[p.id])).join(' and ');
      return h('li', { class: w.wide ? 'wide' : '' }, h('button', { class: 'name', type: 'button', title: 'Show on the board', onclick: () => reveal(n.key) }, h('b', {}, name(n)), h('small', {}, pins)), w.el, byHand(n));
    };
    const inputs = parts.filter((p) => moves(p.n)), outputs = parts.filter((p) => !moves(p.n));
    const hasBuzzer = nodes.some((n) => n.type === 'buzzer');
    $('bench-parts').replaceChildren(...[
      inputs.length && h('section', {}, h('h3', {}, live.it ? 'What your board reads' : 'Things to move'), h('ul', {}, inputs.map(card))),
      outputs.length && h('section', {}, h('h3', {}, 'What happens', hasBuzzer && h('button', { class: 'plain', type: 'button', id: 'sound', 'aria-pressed': String(sound), onclick: toggleSound }, icon('sound'), h('span', {}, sound ? 'Sound on' : 'Sound off'))), h('ul', {}, outputs.map(card))),
      !parts.length && h('p', { class: 'hint' }, 'Add a button, a sensor or an LED and it shows up here, ready to try without a real board.'),
    ].filter(Boolean));
  }
  $('console').hidden = !usb.serial.length && !store.result.flat.nodes.some((n) => n.type === 'serial');
}
function toggleSound(e) {
  sound = !sound;
  if (sound && !audio) try { const c = new AudioContext(), osc = c.createOscillator(), gain = c.createGain(); osc.type = 'square'; gain.gain.value = 0; osc.connect(gain).connect(c.destination); osc.start(); audio = { osc, gain, now: 0 }; } catch { sound = false; }
  if (!sound && audio) { audio.gain.gain.value = 0; audio.now = 0; }
  e.currentTarget.setAttribute('aria-pressed', String(sound));
  e.currentTarget.querySelector('span').textContent = sound ? 'Sound on' : 'Sound off';
}

export function benchLive() {
  let buzzing = null;
  const it = shown();
  for (const { n, w } of parts) if (w.all) w.all(it.memory.get(n.key)); else if (w.show) { const s = it.memory.get(n.key)?.show; if (n.type === 'buzzer' && s?.on) buzzing = s; w.show(s); }
  tone(buzzing);
  const log = usb.state === 'off' ? sim.it.serial : usb.serial, last = log.at(-1);
  if (log.length && $('console').hidden) $('console').hidden = false;
  if (consoleLog !== log) { consoleLog = log; printed = null; }
  if (last !== printed) {
    printed = last;
    const el = $('console-lines'), stick = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    el.textContent = log.slice(-120).map((l) => l.text).join('\n');
    if (stick) el.scrollTop = el.scrollHeight;
  }
}
export const clearConsole = () => { sim.it.serial.length = 0; usb.serial.length = 0; printed = null; $('console-lines').textContent = ''; };
