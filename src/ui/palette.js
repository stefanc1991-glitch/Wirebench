// The quick "add something here" list.
import { h } from './dom.js';

let palette = null;
export function closePalette() { palette?.remove(); palette = null; }
export function search(items, q) {
  q = q.trim().toLowerCase();
  if (!q) return items;
  const rank = (n) => { const t = n.title.toLowerCase(), k = (n.keywords ?? '').toLowerCase(); return t === q ? 0 : t.startsWith(q) ? 1 : t.includes(q) ? 2 : k.split(' ').some((w) => w.startsWith(q)) ? 3 : k.includes(q) || n.desc.toLowerCase().includes(q) ? 4 : 9; };
  return items.map((n) => [rank(n), n]).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0]).map(([, n]) => n);
}
/** Without a position it opens near the top middle. pick(item, at) gets the client position it was opened at. */
export function openList(surface, { x: cx, y: cy, items, prompt, none, pick }) {
  closePalette();
  const r = surface.getBoundingClientRect();
  if (cx === undefined) { cx = r.left + r.width / 2 - 150; cy = r.top + 60; }
  let shown = items, cur = 0;
  const list = h('ul', { role: 'listbox', id: 'palette-list' }), input = h('input', { type: 'text', id: 'palette-search', placeholder: prompt, 'aria-label': prompt, autocomplete: 'off', role: 'combobox', 'aria-controls': 'palette-list', 'aria-expanded': 'true' });
  const add = (i) => { closePalette(); if (i) pick(i, { x: cx, y: cy }); };
  const draw = () => {
    list.replaceChildren(...shown.map((i, k) => h('li', { role: 'option', id: 'pal-' + k, 'aria-selected': String(k === cur), title: i.desc, onpointerenter: () => { if (cur !== k) { cur = k; [...list.children].forEach((c, j) => c.setAttribute('aria-selected', String(j === cur))); } }, onclick: () => add(i) }, h('span', {}, i.title), h('small', {}, i.cat))));
    if (!shown.length) list.append(h('li', { class: 'none' }, none));
    input.setAttribute('aria-activedescendant', 'pal-' + cur);
    list.children[cur]?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { shown = search(items, input.value); cur = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cur = (cur + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % (shown.length || 1); draw(); }
    if (e.key === 'Enter') { e.stopPropagation(); add(shown[cur]); }
    if (e.key === 'Escape') { e.stopPropagation(); closePalette(); }
  });
  palette = h('div', { class: 'palette', style: { left: Math.max(8, Math.min(cx - r.left, r.width - 308)) + 'px', top: Math.max(8, Math.min(cy - r.top, r.height - 330)) + 'px' } }, input, list);
  surface.append(palette); draw(); input.focus();
}
