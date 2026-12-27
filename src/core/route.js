// Finds a tidy square path for each wire: few corners, around parts, and not on top of other wires.
const DIR = { l: [-1, 0], r: [1, 0], u: [0, -1], d: [0, 1], '': [0, 0] };
const STUB = 10;

const GAP = 5; // keep this far from a part's body
/** leads: [{ p, q, net }], the short lines from pins to their part, which other wires shouldn't cover.
 *  ends: [{ a: { x, y, d }, b: { x, y, d }, net, walls }], with walls the boxes only this wire goes around. boxes: [[x0, y0, x1, y1]]. Returns a list of points for each. */
export function routeAll(ends, boxes, leads = []) {
  const lanes = [...leads];
  const wide = (l) => l.map((r) => [r[0] - GAP, r[1] - GAP, r[2] + GAP, r[3] + GAP]);
  boxes = wide(boxes);
  return ends.map(({ a, b, net, walls }) => {
    const pts = best(a, b, net, walls?.length ? [...boxes, ...wide(walls)] : boxes, lanes);
    for (let i = 1; i < pts.length; i++) lanes.push({ p: pts[i - 1], q: pts[i], net });
    return pts;
  });
}

function best(a, b, net, boxes, lanes) {
  // Pins that look straight at each other need no detour.
  if ((a.x === b.x && Math.abs(a.y - b.y) <= 2 * STUB && (DIR[a.d][1] || DIR[b.d][1])) || (a.y === b.y && Math.abs(a.x - b.x) <= 2 * STUB && (DIR[a.d][0] || DIR[b.d][0]))) return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
  const da = DIR[a.d], db = DIR[b.d], p = { x: a.x + da[0] * STUB, y: a.y + da[1] * STUB }, q = { x: b.x + db[0] * STUB, y: b.y + db[1] * STUB };
  const near = boxes.filter((r) => r[2] > Math.min(p.x, q.x) - 60 && r[0] < Math.max(p.x, q.x) + 60 && r[3] > Math.min(p.y, q.y) - 60 && r[1] < Math.max(p.y, q.y) + 60);
  const mx = Math.round((p.x + q.x) / 20) * 10, my = Math.round((p.y + q.y) / 20) * 10;
  const xs = new Set([p.x, q.x]), ys = new Set([p.y, q.y]);
  for (let k = -6; k <= 6; k++) { xs.add(mx + k * 10); ys.add(my + k * 10); }
  for (const r of near) { xs.add(Math.floor(r[0] / 10) * 10 - 10); xs.add(Math.ceil(r[2] / 10) * 10 + 10); ys.add(Math.floor(r[1] / 10) * 10); ys.add(Math.ceil(r[3] / 10) * 10); }
  let win = null, low = Infinity;
  const consider = (mid) => {
    const pts = clean([{ x: a.x, y: a.y }, p, ...mid, q, { x: b.x, y: b.y }]);
    let c = pts.length * 25;
    for (let i = 1; i < pts.length && c < low; i++) c += cost(pts[i - 1], pts[i], pts[i + 1], net, near, lanes);
    if (c < low) { low = c; win = pts; }
  };
  if (p.x === q.x || p.y === q.y) consider([]);
  for (const x of xs) consider([{ x, y: p.y }, { x, y: q.y }]);
  for (const y of ys) consider([{ x: p.x, y }, { x: q.x, y }]);
  return win;
}

function cost(s, e, next, net, boxes, lanes) {
  const x0 = Math.min(s.x, e.x), x1 = Math.max(s.x, e.x), y0 = Math.min(s.y, e.y), y1 = Math.max(s.y, e.y), flat = y0 === y1;
  let c = x1 - x0 + y1 - y0;
  if (next && ((e.x - s.x) * (next.x - e.x) < 0 || (e.y - s.y) * (next.y - e.y) < 0)) c += 600; // doubling back
  for (const r of boxes) if (x1 > r[0] && x0 < r[2] && y1 > r[1] && y0 < r[3]) c += 400;
  for (const { p, q, net: other } of lanes) {
    const lf = p.y === q.y;
    if (lf !== flat) { if (other !== net && between(flat ? p.x : p.y, flat ? x0 : y0, flat ? x1 : y1) && between(flat ? s.y : s.x, flat ? p.y : p.x, flat ? q.y : q.x)) c += 12; continue; }
    const same = flat ? p.y === s.y : p.x === s.x;
    if (same) { const lo = Math.max(flat ? x0 : y0, Math.min(flat ? p.x : p.y, flat ? q.x : q.y)), hi = Math.min(flat ? x1 : y1, Math.max(flat ? p.x : p.y, flat ? q.x : q.y)); if (hi > lo || (hi === lo && other !== net)) c += other === net ? -Math.min(20, (hi - lo) * 0.2) : 200 + hi - lo; }
  }
  return c;
}
const between = (v, a, b) => v > Math.min(a, b) && v < Math.max(a, b);
/** Drop repeated points and corners that go straight on. */
function clean(pts) {
  const out = [];
  for (const p of pts) {
    const l = out.at(-1), k = out.at(-2);
    if (l && l.x === p.x && l.y === p.y) continue;
    if (k && ((k.x === l.x && l.x === p.x && (l.y - k.y) * (p.y - l.y) > 0) || (k.y === l.y && l.y === p.y && (l.x - k.x) * (p.x - l.x) > 0))) out.pop();
    out.push(p);
  }
  return out;
}
