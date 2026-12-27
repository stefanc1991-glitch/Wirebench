// Panning, zooming and pinching, shared by the program board and the circuit sheet.

/** Follow one pointer until it lets go. */
export function track(e, move, done) {
  const id = e.pointerId;
  const mv = (m) => m.pointerId === id && move(m);
  const up = (m) => { if (m.pointerId !== id) return; removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); done(m); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}

export function makeViewport(surface, layer) {
  const view = { x: 40, y: 40, z: 1 }, pointers = new Map();
  const vp = {
    view,
    fingers: () => pointers.size,
    apply() {
      layer.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.z})`;
      const s = 20 * view.z * (view.z < 0.5 ? 2 : 1);
      surface.style.backgroundSize = `${s}px ${s}px`;
      surface.style.backgroundPosition = `${view.x}px ${view.y}px`;
    },
    toLocal(cx, cy) { const r = surface.getBoundingClientRect(); return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z }; },
    zoom(k, cx, cy) {
      const r = surface.getBoundingClientRect(), x = cx === undefined ? r.width / 2 : cx - r.left, y = cy === undefined ? r.height / 2 : cy - r.top;
      const z = Math.max(0.25, Math.min(2.5, view.z * k));
      view.x = x - (x - view.x) * (z / view.z); view.y = y - (y - view.y) * (z / view.z); view.z = z;
      vp.apply();
    },
    /** left is room to keep free there. */
    fitBox(box, most = 1, left = 0) {
      const r = surface.getBoundingClientRect();
      if (!box) { Object.assign(view, { x: 60, y: 60, z: 1 }); return vp.apply(); }
      const [x0, y0, x1, y1] = box, z = Math.max(0.25, Math.min(most, (r.width - 60 - left) / (x1 - x0), (r.height - 130) / (y1 - y0)));
      Object.assign(view, { z, x: Math.max(30 + left, (r.width + left - (x1 - x0) * z) / 2) - x0 * z, y: Math.max(56, (r.height - 10 - (y1 - y0) * z) / 2) - y0 * z });
      vp.apply();
    },
    center(x, y) { const r = surface.getBoundingClientRect(); view.x = r.width / 2 - x * view.z; view.y = r.height / 2 - y * view.z; vp.apply(); },
    /** Call first on pointerdown. True means a second finger turned this into a pinch, or a third one is ignored. */
    press(e) {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const forget = (m) => { if (m.pointerId !== e.pointerId) return; pointers.delete(e.pointerId); removeEventListener('pointerup', forget); removeEventListener('pointercancel', forget); };
      addEventListener('pointerup', forget); addEventListener('pointercancel', forget);
      if (pointers.size === 2) pinch();
      return pointers.size > 1;
    },
    /** Drag the background. click() runs when it turned out to be just a click. */
    pan(e, click) {
      const start = { x: e.clientX - view.x, y: e.clientY - view.y };
      let moved = false;
      e.preventDefault();
      track(e, (m) => { if (pointers.size > 1) return; if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) > 3) moved = true; view.x = m.clientX - start.x; view.y = m.clientY - start.y; vp.apply(); surface.classList.add('panning'); },
        () => { surface.classList.remove('panning'); if (!moved) click(); });
    },
    /** Draw a selection box; done gets its corners in local coordinates. */
    marquee(e, done) {
      const box = document.createElement('div'), r = surface.getBoundingClientRect();
      box.className = 'marquee'; surface.append(box); e.preventDefault();
      const lo = (m) => [Math.min(e.clientX, m.clientX), Math.min(e.clientY, m.clientY)], hi = (m) => [Math.max(e.clientX, m.clientX), Math.max(e.clientY, m.clientY)];
      track(e, (m) => { const [x, y] = lo(m), [u, v] = hi(m); Object.assign(box.style, { left: x - r.left + 'px', top: y - r.top + 'px', width: u - x + 'px', height: v - y + 'px' }); },
        (m) => { box.remove(); done(vp.toLocal(...lo(m)), vp.toLocal(...hi(m))); });
    },
  };
  function pinch() {
    let last = null;
    const mv = (m) => {
      if (!pointers.has(m.pointerId)) return;
      pointers.set(m.pointerId, { x: m.clientX, y: m.clientY });
      if (pointers.size !== 2) return;
      const [a, b] = [...pointers.values()], now = { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (last) { view.x += now.x - last.x; view.y += now.y - last.y; vp.zoom(now.d / last.d, now.x, now.y); }
      last = now;
    };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  }
  surface.addEventListener('wheel', (e) => {
    if (e.target.closest('.palette')) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) return vp.zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.004)), e.clientX, e.clientY);
    const k = e.deltaMode ? 30 : 1; view.x -= (e.shiftKey ? e.deltaY : e.deltaX) * k; view.y -= (e.shiftKey ? 0 : e.deltaY) * k; vp.apply();
  }, { passive: false });
  new ResizeObserver(vp.apply).observe(surface);
  return vp;
}
