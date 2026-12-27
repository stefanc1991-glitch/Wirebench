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
/** Replaces what is in an element, leaving out what isn't there (false, null). */
export const fill = (el, ...kids) => el.replaceChildren(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false));
export const $ = (id) => document.getElementById(id);

const ICONS = {
  circuit: 'M3 12h4M17 12h4M7 8h10v8H7zM12 8V4M12 20v-4', nodes: 'M4 5h7v5H4zM13 14h7v5h-7zM11 7.5h3a2 2 0 0 1 2 2V14',
  play: 'M7 4.5v15l12-7.5z', pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z', restart: 'M12 5a7 7 0 1 1-6.6 4.7M5 4v6h6',
  undo: 'M9 6 4.5 10.5 9 15M5 10.5h9a5 5 0 0 1 0 10h-3', redo: 'M15 6l4.500 4.500L15 15M19 10.500h-9a5 5 0 0 0 0 10h3', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6 6 18',
  'tool-select': 'M6 3.500v15l4-3.800 2.700 5.800 2.600-1.200-2.700-5.600H18z', 'tool-wire': 'M5 18h7V6h7M3 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0M17 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0', 'tool-erase': 'M9.500 19.500 4 14l9.500-9.500L20 11l-8.500 8.500zM8.500 9.500l6.500 6.500M9.500 19.500H20', 'tool-cw': 'M19 13a7 7 0 1 1-2.300-5.200L19 10M19 4.500V10h-5.500', 'tool-ccw': 'M5 13a7 7 0 1 0 2.300-5.200L5 10M5 4.500V10h5.500', 'tool-mirror': 'M12 3v2.500M12 8v2.500M12 13v2.500M12 18v3M9 7v10H3zM15 7v10h6z', 'tool-block': 'M5 5h14v14H5zM2 10h3M2 14h3M19 12h3', 'tool-gnd': 'M12 4v8M4 12h16M7.500 16h9M10.500 20h3', 'tool-v33': 'M12 20V9M7 13l5-6 5 6', 'tool-v5': 'M12 20V7M5 7h14', 'tool-vcc': 'M12 20V7M5 7h14M9 3h6', 'tool-tag': 'M3 12l5-6h13v12H8zM10.500 12h6',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', sound: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11', trash: 'M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13', open: 'M8 5h11v11M19 5 6 18', copy: 'M9 9h10v11H9zM15 9V4H5v11h4', upload: 'M12 16V4M7.500 8.500 12 4l4.500 4.500M5 15v5h14v-5', menu: 'M5 7h14M5 12h14M5 17h14',
};
export const icon = (name) => h('svg', { viewBox: '0 0 24 24', class: 'icon' + (['play', 'pause'].includes(name) ? ' solid' : ''), 'aria-hidden': 'true' }, h('path', { d: ICONS[name] }));
