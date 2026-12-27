// The slider of a Dynamic number: on the node itself and on the Bench, always at the same value.
import { h } from './dom.js';
import { store, live } from './store.js';
import { sendHands } from './usb.js';
import { dialOf } from '../core/nodes.js';
import { toText } from '../core/types.js';

/** Gives { el, show }. show() runs every frame. On a real board the slider changes the number there. */
export function dial(key, props, id, label) {
  const { lo, hi, v, step } = dialOf(props), out = h('output', {});
  const input = h('input', { type: 'range', id, 'data-fid': id, min: lo, max: hi, step, 'aria-label': label, oninput: () => {
    // Counting in steps leaves crumbs such as 0.30000000000000004.
    (live.it ? store.hands : store.controls).set(key, Number(Number(input.value).toPrecision(9)));
    if (live.it) sendHands();
    show();
  } });
  function show() {
    const m = live.it?.memory.get(key), now = live.it ? store.hands.get(key) ?? m?.out.y ?? v : store.controls.get(key) ?? v, at = Math.min(Math.max(now, lo), hi);
    const off = !!live.it && (!m || m.absent || !live.it.hello.hands.includes(key)), text = off ? '–' : toText(at, 4);
    if (input.disabled !== off) input.disabled = off;
    if (show.at !== at) { show.at = at; input.value = at; }
    if (out.textContent !== text) out.textContent = text;
  }
  show();
  return { el: h('div', { class: 'range dial' }, input, out), show };
}
