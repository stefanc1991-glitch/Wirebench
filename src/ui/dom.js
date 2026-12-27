/** Tiny element builder. Text children are always set as text, never as HTML. */
export function h(tag, attrs = {}, ...kids) {
  const el = SVG.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
const SVG = new Set(['svg', 'path', 'circle', 'rect', 'g', 'line', 'polyline', 'ellipse', 'polygon', 'text', 'title']);
export const $ = (id) => document.getElementById(id);

const ICONS = {
  circuit: 'M3 12h4M17 12h4M7 8h10v8H7zM12 8V4M12 20v-4', nodes: 'M4 5h7v5H4zM13 14h7v5h-7zM11 7.5h3a2 2 0 0 1 2 2V14',
  play: 'M7 4.5v15l12-7.5z', pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z', restart: 'M12 5a7 7 0 1 1-6.6 4.7M5 4v6h6',
  undo: 'M9 6 4.5 10.5 9 15M5 10.5h9a5 5 0 0 1 0 10h-3', redo: 'M15 6l4.500 4.500L15 15M19 10.500h-9a5 5 0 0 0 0 10h3', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6 6 18',
  fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', sound: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11', trash: 'M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13', open: 'M8 5h11v11M19 5 6 18', copy: 'M9 9h10v11H9zM15 9V4H5v11h4', upload: 'M12 16V4M7.500 8.500 12 4l4.500 4.500M5 15v5h14v-5', menu: 'M5 7h14M5 12h14M5 17h14',
};
export const icon = (name) => h('svg', { viewBox: '0 0 24 24', class: 'icon' + (['play', 'pause'].includes(name) ? ' solid' : ''), 'aria-hidden': 'true' }, h('path', { d: ICONS[name] }));
