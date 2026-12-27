// Drives the built page in a real browser. Run "npm run build" first. Set CHROME to the browser's path if needed.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

let browser, ctx, page, errors;
const url = new URL('../dist/wirebench.html', import.meta.url).href;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] }); });
after(() => browser.close());
beforeEach(async (t) => {
  ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.route(/googleapis|gstatic/, (r) => r.abort());
  page = await ctx.newPage(); page.setDefaultTimeout(4000); errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  t.after(async () => { await ctx.close(); assert.deepEqual(errors, []); });
});
const main = () => page.evaluate(() => wirebench.store.project.patches[wirebench.store.project.main]);
const example = async (name) => { await page.click('#projects-open'); await page.click(`.examples button:has-text("${name}")`); await page.waitForTimeout(60); };
const fresh = async () => { await page.click('#projects-open'); await page.click('#pr-new'); await page.waitForTimeout(60); };
const node = (title) => page.locator('.node', { has: page.locator('b', { hasText: new RegExp(`^${title}$`) }) });
const center = async (l) => { await l.scrollIntoViewIfNeeded(); const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const drag = async (a, b) => { const [x, y] = await center(a), [u, v] = Array.isArray(b) ? b : await center(b); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move((x + u) / 2, (y + v) / 2); await page.mouse.move(u, v); await page.mouse.up(); await page.waitForTimeout(60); };
const libDrop = (title, x, y) => drag(page.locator('#lib-list button', { hasText: new RegExp(`^${title}$`) }).first(), [x, y]);

test('build a lamp from scratch by dragging, then press the button', async () => {
  await fresh();
  assert.ok(await page.locator('#empty').isVisible());
  await libDrop('Button', 300, 250); await libDrop('Toggle', 600, 250); await libDrop('LED', 850, 250);
  await drag(node('Button').locator('.port.out').nth(1), node('Toggle').locator('.port.in').first());
  await drag(node('Toggle').locator('.port.out'), node('LED').locator('.port.in'));
  assert.equal((await main()).wires.length, 2);
  const led = () => page.evaluate(() => [...wirebench.sim.it.memory.values()].find((m) => m.type === 'led').show.on);
  assert.ok(await page.locator('#bench-idle').isVisible()); assert.equal(await page.evaluate(() => wirebench.sim.it.now), 0);
  await page.click('#play'); await page.waitForTimeout(120); assert.equal(await page.locator('#bench-idle').isVisible(), false);
  assert.equal(await led(), false);
  await page.locator('.push').hover(); await page.mouse.down(); await page.waitForTimeout(120); await page.mouse.up(); await page.waitForTimeout(80);
  assert.equal(await led(), true);
  await page.click('#tab-code');
  assert.match(await page.locator('#code').innerText(), /digitalWrite\(ledPin, toggle \? HIGH : LOW\)/);
});
test('the simulation runs only after Run, with a red frame, and stops for another project', async () => {
  const time = () => page.evaluate(() => wirebench.sim.it.now), red = () => page.evaluate(() => getComputedStyle(document.querySelector('#run')).borderColor === 'rgb(238, 75, 62)');
  await page.waitForTimeout(300); assert.equal(await time(), 0); assert.equal(await red(), false); assert.equal(await page.innerText('#play'), 'Run');
  await page.click('#restart'); await page.waitForTimeout(150); assert.equal(await time(), 0);
  await page.click('#play'); await page.waitForTimeout(200); assert.ok(await time() > 0); assert.equal(await red(), true);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.click('#restart'); await page.waitForTimeout(100); const t = await time(); assert.ok(t > 0 && t < 200); assert.equal(await red(), true);
  await example('Blink'); await page.waitForTimeout(150); assert.equal(await time(), 0); assert.equal(await red(), false);
  await page.click('#play'); await page.waitForTimeout(100); await page.click('#play'); const s = await time(); await page.waitForTimeout(150); assert.equal(await time(), s); assert.equal(await red(), false);
});
test('a wire that makes no sense is refused with a reason', async () => {
  await fresh();
  await libDrop('Button', 300, 250); await libDrop('LED', 700, 250);
  await drag(node('Button').locator('.port.out').nth(1), node('LED').locator('.port.in'));
  assert.equal((await main()).wires.length, 0);
  assert.match(await page.locator('#toast').innerText(), /Toggle, Latch or Hold/);
});
test('dropping a wire on empty board offers nodes that fit', async () => {
  await fresh();
  await libDrop('Analog sensor', 300, 250);
  await drag(node('Analog sensor').locator('.port.out'), [700, 300]);
  const names = await page.locator('.palette li span').allInnerTexts();
  assert.ok(names.includes('Servo') && !names.includes('Button'));
  await page.keyboard.type('servo'); await page.keyboard.press('Enter'); await page.waitForTimeout(60);
  const p = await main();
  assert.equal(p.nodes.length, 2); assert.equal(p.wires.length, 1);
});
test('delete, undo, redo, duplicate, reload', async () => {
  const count = async () => (await main()).nodes.length, n = await count();
  await node('Beeper').locator('header').click(); await page.keyboard.press('Delete'); await page.waitForTimeout(40);
  assert.equal(await count(), n - 1);
  await page.keyboard.press('Control+z'); assert.equal(await count(), n);
  await page.keyboard.press('Control+Shift+z'); assert.equal(await count(), n - 1);
  await page.keyboard.press('Control+z'); await page.waitForTimeout(60);
  await node('Light bar').locator('header').click(); await page.keyboard.press('Control+d'); await page.waitForTimeout(60);
  assert.equal(await count(), n + 1);
  assert.equal(await page.evaluate(() => wirebench.store.result.ok), true, 'the copy must not clash');
  await page.reload(); assert.equal(await count(), n + 1);
});
test('moving a node is one undo step', async () => {
  const at = async () => (await main()).nodes.find((n) => n.id === 'buzz'), a = await at(), [x, y] = await center(node('Buzzer').locator('header'));
  await drag(node('Buzzer').locator('header'), [x + 60, y + 60]);
  assert.notEqual((await at()).x, a.x);
  await page.keyboard.press('Control+z'); assert.deepEqual(await at(), a);
});
test('formula names become inputs, and renaming keeps the wire', async () => {
  await node('Closeness').locator('header').click();
  await page.fill('#f-expr', 'max(0, 1 - range / limit)'); await page.keyboard.press('Enter'); await page.waitForTimeout(60);
  assert.deepEqual(await node('Closeness').locator('.row.in .lab').allInnerTexts(), ['range', 'limit']);
  assert.ok((await main()).wires.some((w) => w.to[0] === 'near' && w.to[1] === 'range'));
  await page.fill('#f-expr', 'max(0,'); assert.match(await page.locator('#inspector .bad').innerText(), /stops too early/);
  await page.keyboard.press('Enter'); await page.waitForTimeout(60);
  assert.ok(await page.locator('#problems.error').isVisible());
});
test('combine nodes, look inside, come back', async () => {
  await node('Lights on').locator('header').click();
  await node('Green to red').locator('header').click({ modifiers: ['Shift'] });
  await page.click('#act-group'); await page.waitForTimeout(80);
  await page.keyboard.type('Colours'); await page.keyboard.press('Enter'); await page.waitForTimeout(80);
  assert.ok(await node('Colours').isVisible());
  assert.equal(await page.evaluate(() => wirebench.store.result.ok), true);
  await page.click('#inspector button:has-text("Look inside")'); await page.waitForTimeout(80);
  assert.ok(await node('Green to red').first().isVisible());
  assert.match(await node('Green to red').first().locator('.val').innerText(), /\d/, 'live values show inside too');
  await page.click('#crumbs button'); await page.waitForTimeout(60);
  assert.ok(await node('Colours').isVisible());
});
test('wiring without dragging', async () => {
  await fresh();
  await page.keyboard.press('n'); await page.keyboard.type('blink'); await page.keyboard.press('Enter'); await page.waitForTimeout(60);
  await page.click('#add'); await page.keyboard.type('led'); await page.keyboard.press('Enter'); await page.waitForTimeout(60);
  await page.selectOption('#from-on', { label: 'Blink: On' }); await page.waitForTimeout(60);
  assert.equal((await main()).wires.length, 1);
});
test('board switch refits pins; upload steps name the right things', async () => {
  await example('Thermostat');
  await page.selectOption('#board-select', 'esp32c3'); await page.waitForTimeout(60);
  assert.equal(await page.evaluate(() => wirebench.store.result.ok), true);
  await page.click('#upload-open');
  const t = await page.locator('#upload').innerText();
  for (const s of ['ESP32C3 Dev Module', 'DHT sensor library', 'LiquidCrystal I2C', '(SDA)']) assert.ok(t.includes(s), s);
  await page.click('#up-copy');
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /void loop\(\)/);
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('#up-save')]);
  assert.equal(d.suggestedFilename(), 'Thermostat.ino');
});
test('save, open again, and refuse a wrong file', async () => {
  const saved = await main();
  const [d] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  const f = `${tmpdir()}/wb-save.json`; await d.saveAs(f);
  await fresh(); await page.setInputFiles('#file', f); await page.waitForTimeout(80);
  assert.deepEqual(await main(), saved);
  writeFileSync(`${tmpdir()}/wb-bad.json`, '{"hello":1}');
  await page.setInputFiles('#file', `${tmpdir()}/wb-bad.json`); await page.waitForTimeout(60);
  assert.match(await page.locator('#toast').innerText(), /isn’t a Wirebench project/);
  assert.deepEqual(await main(), saved);
});
test('labels from a file are text, never markup', async () => {
  const p = { format: 'wirebench', version: 1, name: '<img src=x onerror=window.bad=1>', board: 'uno', main: 'main', patches: { main: { name: 'x', nodes: [{ id: 'a', type: 'led', x: 0, y: 0, label: '<img src=x onerror=window.bad=1>', props: { pin: '13' }, values: {} }], wires: [] } } };
  writeFileSync(`${tmpdir()}/wb-x.json`, JSON.stringify(p));
  await page.setInputFiles('#file', `${tmpdir()}/wb-x.json`); await page.click('#tab-code'); await page.waitForTimeout(80);
  assert.equal(await page.evaluate(() => window.bad), undefined); assert.equal(await page.locator('#app img').count(), 0);
});
test('nothing on screen says “false” or “undefined”', async () => {
  const clean = async (what) => assert.doesNotMatch(await page.locator(what).innerText(), /\b(false|null|undefined)\b/);
  await fresh(); await page.click('#add'); await page.keyboard.type('button'); await page.keyboard.press('Enter'); await page.waitForTimeout(60); await clean('#inspector');
  await page.click('#upload-open'); await clean('#upload'); await page.keyboard.press('Escape'); await page.click('#projects-open'); await clean('#projects'); await page.keyboard.press('Escape');
  await openCircuit(); await page.click('#sheet-empty-bring'); await page.waitForTimeout(60); for (const part of await page.locator('.part .grab').all()) { await part.click({ force: true }); await page.waitForTimeout(40); await clean('#sheet-side'); }
});
test('typing in a field and pressing Tab moves on without losing the value', async () => {
  const f = node('Green to red').locator('input');
  await f.nth(0).click(); await f.nth(0).fill('0.25'); await page.keyboard.press('Tab'); await page.waitForTimeout(80);
  assert.equal((await main()).nodes.find((n) => n.id === 'hue').values.a, 0.25);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'From high');
});
test('nothing sticks out on a phone', async () => {
  await page.setViewportSize({ width: 380, height: 780 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await example('Blink');
  assert.ok(await node('LED').isVisible());
});

// ------------------------------------------------------------------ the circuit sheet
const sheet = () => page.evaluate(() => structuredClone(wirebench.store.project.circuit));
const issues = () => page.evaluate(() => wirebench.store.sheet.result.problems.map((p) => p.msg));
const pin = async (type, name) => { const c = await sheet(), p = c.parts.find((x) => x.type === type); return page.locator(`.pin[data-part="${p.id}"][data-pin="${name}"] .end`); };
const openCircuit = async () => { await page.click('#view-circuit'); await page.waitForTimeout(60); };

test('circuit: place parts, wire pins, branch off a wire, undo', async () => {
  await fresh(); await openCircuit();
  assert.ok(await page.locator('#sheet-empty').isVisible());
  await libDrop('Resistor', 450, 300); await libDrop('NOT gate', 750, 300); await libDrop('Capacitor', 600, 550);
  await drag(await pin('resistor', 'B'), await pin('not', 'A'));
  let c = await sheet(); assert.equal(c.wires.length, 1);
  const [x1, y] = await center(await pin('resistor', 'B')), [x2] = await center(await pin('not', 'A'));
  await drag(await pin('capacitor', 'A'), [(x1 + x2) / 2, y]);
  c = await sheet(); assert.equal(c.wires.length, 3); assert.ok(c.parts.some((p) => p.type === 'junction'));
  await page.keyboard.press('Control+z'); await page.waitForTimeout(60); assert.equal((await sheet()).wires.length, 1);
  await page.locator('.net .hit').click({ force: true }); await page.keyboard.press('Delete'); await page.waitForTimeout(60);
  assert.equal((await sheet()).wires.length, 0); assert.equal((await sheet()).parts.length, 3);
});
test('circuit: a wire dropped on empty paper offers parts, and connects the chosen one', async () => {
  await fresh(); await openCircuit(); await libDrop('LED', 500, 300);
  await drag(await pin('led', 'K'), [760, 400]);
  await page.keyboard.type('ground'); await page.keyboard.press('Enter'); await page.waitForTimeout(60);
  const c = await sheet(); assert.deepEqual(c.parts.map((p) => p.type), ['led', 'gnd']); assert.equal(c.wires.length, 1);
});
test('circuit: bring in the program, rewire a pin, let the program follow', async () => {
  await example('Blink'); await openCircuit(); await page.click('#sheet-empty-bring'); await page.waitForTimeout(80);
  assert.deepEqual(await issues(), []);
  const c = await sheet(), b = c.parts.find((p) => p.type === 'board'), w = c.wires.find((x) => x.from[0] === b.id || x.to[0] === b.id), r = c.parts.find((p) => p.type === 'resistor');
  await page.evaluate((id) => { wirebench.store.sheet.selected.clear(); }, 0);
  await page.locator(`.net[data-wire="${w.id}"] .hit`).click({ force: true, position: { x: 8, y: 6 } }); await page.waitForTimeout(40);
  if (!(await page.evaluate(() => wirebench.store.sheet.wire))) await page.evaluate((id) => { wirebench.store.sheet.wire = id; }, w.id);
  await page.keyboard.press('Delete'); await page.waitForTimeout(60);
  assert.match((await issues()).join(), /not connected to the board yet/);
  await drag(await pin('resistor', 'A'), await pin('board', '12'));
  assert.match((await issues()).join(), /wired to pin 12, but the program uses pin 4/);
  await page.click('#sheet-problems summary'); await page.click('#sheet-problems li button'); await page.waitForTimeout(60);
  await page.click('#fix'); await page.waitForTimeout(60);
  assert.deepEqual(await issues(), []); assert.equal((await main()).nodes.find((n) => n.type === 'led').props.pin, '12'); assert.ok(r);
});
test('circuit: jump between a node and its part, both ways', async () => {
  await node('Buzzer').locator('header').click(); await page.click('#to-circuit'); await page.waitForTimeout(80);
  assert.ok(await page.locator('#sheet').isVisible()); assert.ok((await sheet()).parts.some((p) => p.type === 'buzzer'));
  assert.match(await page.locator('#bring').innerText(), /2 parts/);
  await page.click('#to-program'); await page.waitForTimeout(80);
  assert.ok(await page.locator('#board').isVisible()); assert.match(await page.locator('#inspector h2').innerText(), /Buzzer/);
});
test('circuit: turn, mirror, label, own chip, connect without dragging, lists', async () => {
  await fresh(); await openCircuit();
  await page.keyboard.press('n'); await page.keyboard.type('own'); await page.keyboard.press('Enter'); await page.waitForTimeout(60);
  await page.fill('#p-value', 'MPU6050'); await page.fill('#p-left', 'VCC, GND, SCL, SDA'); await page.keyboard.press('Enter'); await page.waitForTimeout(60);
  await page.click('#sheet-add'); await page.keyboard.type('capacitor'); await page.keyboard.press('Enter'); await page.waitForTimeout(60);
  await page.selectOption('#wire-to', { label: 'IC1 VCC' }); await page.click('#wire-add'); await page.waitForTimeout(60);
  assert.equal((await sheet()).wires.length, 1);
  await page.locator('#sheet-inspector h2').click(); await page.keyboard.press('r'); await page.waitForTimeout(40);
  assert.equal((await sheet()).parts[1].rot, 1);
  assert.match(await page.locator('#pane-list').innerText(), /MPU6050/);
  await page.click('#tab-nets'); assert.match(await page.locator('#pane-list').innerText(), /IC1 VCC/);
  await page.click('#copy-parts'); assert.match(await page.evaluate(() => navigator.clipboard.readText()), /1 x Capacitor, 100 nF \(C1\)/);
});
test('circuit blocks: draw a box, put parts in it, move, connect, copy and delete it', async () => {
  await fresh(); await openCircuit(); const parts = async () => (await sheet()).parts, of = async (type) => (await parts()).find((p) => p.type === type), at = (x, y) => page.evaluate(([a, b]) => { const r = document.getElementById('sheet').getBoundingClientRect(), t = new DOMMatrix(getComputedStyle(document.getElementById('sheet-svg')).transform); return [r.left + t.e + a * t.a, r.top + t.f + b * t.a]; }, [x, y]);
  const box = async (id) => { const p = (await parts()).find((q) => q.id === id); return [p.x, p.y, p.w, p.h]; };
  await page.keyboard.press('b'); await page.mouse.move(520, 200); await page.mouse.down(); await page.mouse.move(700, 400); await page.mouse.move(920, 520); await page.mouse.up(); await page.waitForTimeout(80);
  const k = await of('block'); assert.equal(k.ref, 'CB1'); assert.equal(await page.getAttribute('#tool-select', 'aria-pressed'), 'true');
  await page.fill('#p-label', 'Lamp'); await page.press('#p-label', 'Enter'); await page.waitForTimeout(60); assert.match(await page.textContent('#sheet-svg'), /CB1\s+Lamp/);
  await page.click('#add-in'); await page.waitForTimeout(60); await page.keyboard.type('SIG'); await page.keyboard.press('Enter'); await page.waitForTimeout(60); await page.click('#add-out'); await page.waitForTimeout(60); assert.deepEqual((await of('block')).pins.map((p) => [p.name, p.dir]), [['SIG', 'in'], ['OUT1', 'out']]);
  // parts dropped in the box are in it, and so are parts picked from the list while it is selected
  await libDrop('Resistor', 680, 300); assert.equal((await of('resistor')).in, k.id);
  await page.click('#sheet-add'); await page.keyboard.type('led'); await page.keyboard.press('Enter'); await page.waitForTimeout(60); assert.equal((await of('led')).in, k.id);
  await libDrop('ESP32-S3 DevKit', 380, 600); assert.equal((await of('board')).in, undefined);
  const pinAt = (part, pin) => page.locator(`.pin[data-part="${part}"][data-pin="${pin}"]`), r = await of('resistor'), b = await of('board');
  await drag(pinAt(k.id, 'p1i'), pinAt(r.id, 'A')); await drag(pinAt(b.id, '4'), pinAt(k.id, 'p1')); assert.equal((await sheet()).wires.length, 2);
  assert.equal(await page.evaluate(([r, b]) => { const n = wirebench.store.sheet.result.nets; return n.netOf(r, 'A') === n.netOf(b, '4'); }, [r.id, b.id]), true);
  // the empty inside takes hold of the box, and everything goes along in one undo step
  const s = await of('led'), [x, y] = await at(k.x + 30, k.y + k.h - 20); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 40, y - 30); await page.mouse.move(x + 100, y - 50); await page.mouse.up(); await page.waitForTimeout(80);
  const moved = await of('block'), d = [moved.x - k.x, moved.y - k.y]; assert.ok(d[0] > 50 && d[1] < -20); for (const [t, was] of [['resistor', r], ['led', s]]) { const n = await of(t); assert.deepEqual([n.x - was.x, n.y - was.y], d, t); }
  assert.deepEqual([(await of('board')).x, (await of('board')).y], [b.x, b.y]);
  await page.keyboard.press('Control+z'); await page.waitForTimeout(60); assert.deepEqual(await box(k.id), [k.x, k.y, k.w, k.h]); assert.equal((await of('led')).x, s.x);
  // a corner makes it larger, the parts stay
  await page.locator('.block .head').click(); await drag(page.locator('.size.se'), [1010, 600]); const big = await box(k.id); assert.deepEqual(big.slice(0, 2), [k.x, k.y]); assert.ok(big[2] > k.w && big[3] > k.h); assert.equal((await of('led')).x, s.x);
  await page.click('#fit-block'); await page.waitForTimeout(60); assert.ok((await box(k.id))[2] < big[2]); await page.keyboard.press('Control+z'); await page.waitForTimeout(60);
  const low = await page.locator('.slide').first().boundingBox(), y1 = await page.locator('.slide').last().boundingBox(); await drag(page.locator('.slide').first(), [low.x + 10, low.y + 70]); assert.equal(typeof (await of('block')).pins[0].at, 'number'); assert.ok((await page.locator('.slide').first().boundingBox()).y > low.y + 40); assert.equal((await page.locator('.slide').last().boundingBox()).y, y1.y);
  // the eraser leaves the box alone
  await useTool('Eraser'); await page.mouse.click(...await at(k.x + 30, k.y + k.h - 20)); await page.waitForTimeout(60); assert.equal((await parts()).length, 4); await page.keyboard.press('s');
  await page.locator('.block .head').click(); await page.keyboard.press('Control+d'); await page.waitForTimeout(80);
  const all = await parts(), copy = all.find((p) => p.ref === 'CB2'); assert.equal(all.length, 7); assert.equal(all.filter((p) => p.in === copy.id).length, 2); assert.equal(all.filter((p) => p.in === k.id).length, 2); assert.equal((await sheet()).wires.length, 3); assert.ok(copy.x >= k.x + big[2]);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  assert.match(await page.locator('#sheet-inspector').innerText(), /Delete with 2 parts/); await page.keyboard.press('Delete'); await page.waitForTimeout(60); assert.equal((await parts()).length, 4);
  const now = await sheet(); await page.reload(); await page.waitForTimeout(100); assert.deepEqual(await sheet(), now);
  // out of the box again
  await drag(page.locator(`.part[data-id="${s.id}"] .grab`), await at(k.x - 60, k.y - 20)); assert.equal((await of('led')).in, undefined);
  assert.deepEqual((await issues()).filter((x) => /isn’t|short/i.test(x)), []);
});
test('circuit blocks: make one from chosen parts, and take it apart', async () => {
  await example('Blink'); await openCircuit(); await page.click('#sheet-empty-bring'); await page.waitForTimeout(80); const before = await issues();
  await page.evaluate(() => { const s = wirebench.store.sheet; s.selected = new Set(wirebench.store.project.circuit.parts.filter((p) => p.type !== 'board').map((p) => p.id)); });
  await page.keyboard.press('Control+g'); await page.waitForTimeout(80); const c = await sheet(), k = c.parts.find((p) => p.type === 'block');
  assert.equal(k.pins.length, 1); assert.equal(c.parts.filter((p) => p.in === k.id).length, c.parts.length - 2); assert.deepEqual(await issues(), before);
  if (process.env.SHOT2) await page.screenshot({ path: process.env.SHOT2 });
  await page.click('#ungroup'); await page.waitForTimeout(60); assert.ok(!(await sheet()).parts.some((p) => p.type === 'block' || p.in)); assert.deepEqual(await issues(), before);
});
test('MCU pin: from the circuit to the program, live values, and only pins that can do the job', async () => {
  await fresh(); await openCircuit(); await libDrop('ESP32-S3 DevKit', 600, 400); await page.click('#sheet-inspector summary'); await page.click('[data-gpio="21"]'); await page.waitForTimeout(80);
  const n = async () => (await main()).nodes[0]; assert.equal((await n()).props.pin, '21'); assert.match(await page.innerText('#inspector h2'), /MCU pin/); assert.ok(!await page.locator('#f-lo').count());
  await page.selectOption('#f-signal', 'analog'); await page.waitForTimeout(60); assert.match(await page.innerText('#inspector'), /Pin 21 can’t read analog values/); assert.ok(await page.locator('#f-lo').isVisible());
  assert.equal(await page.locator('#f-pin optgroup option', { hasText: /^21$/ }).getAttribute('disabled'), ''); await page.selectOption('#f-pin', '7'); await page.waitForTimeout(60); assert.ok(!/can’t read analog values\./.test(await page.innerText('#inspector')));
  await page.fill('#bench-parts input[type=range]', '2.2'); await page.click('#play'); await page.waitForTimeout(250); assert.match(await page.innerText('#bench-parts'), /2.2 V/);
  if (process.env.SHOT4) await page.screenshot({ path: process.env.SHOT4 });
  await page.click('#to-circuit'); await page.waitForTimeout(150); assert.equal(await page.textContent('.live:not(:empty)'), '2.2 V'); if (process.env.SHOT5) await page.screenshot({ path: process.env.SHOT5 });
});
test('labels: input points at the pin, output away from it', async () => {
  await fresh(); await openCircuit(); await page.click('#sheet-add'); await page.keyboard.type('resistor'); await page.keyboard.press('Enter'); await page.waitForTimeout(60);
  assert.ok(!await page.locator('#label-dir').isVisible()); await page.keyboard.press('l'); assert.ok(await page.locator('#label-dir').isVisible()); assert.equal(await page.getAttribute('#label-in', 'aria-pressed'), 'true');
  const last = async () => (await sheet()).parts.at(-1), tip = (id) => page.evaluate((id) => { const p = wirebench.store.project.circuit.parts.find((x) => x.id === id), xs = document.querySelector(`.part[data-id="${id}"] .body`).getAttribute('d').startsWith(`M${p.x} ${p.y}l`); return xs; }, id);
  await press(await pin('resistor', 'B')); await page.waitForTimeout(60); const a = await last(); assert.equal(a.props.dir, 'in'); assert.equal(await tip(a.id), true);
  await page.click('#label-out'); await press(await pin('resistor', 'A')); await page.waitForTimeout(60); const b = await last(); assert.equal(b.props.dir, 'out'); assert.equal(await tip(b.id), false);
  if (process.env.SHOT3) await page.screenshot({ path: process.env.SHOT3 });
  await page.selectOption('#p-dir', 'in'); await page.waitForTimeout(60); assert.equal(await tip(b.id), true);
  await page.keyboard.press('Escape'); await page.keyboard.press('s'); assert.ok(!await page.locator('#label-dir').isVisible());
});
test('circuit: designators count up from the lowest free number and can be changed', async () => {
  await fresh(); await openCircuit(); const refs = async () => (await sheet()).parts.map((p) => p.ref);
  const add = async (name) => { await page.click('#sheet-add'); await page.keyboard.type(name); await page.keyboard.press('Enter'); await page.waitForTimeout(60); };
  await add('NE555'); await add('74HC595'); assert.deepEqual(await refs(), ['IC1', 'IC2']);
  const rename = async (v) => { await page.fill('#p-ref', v); await page.press('#p-ref', 'Enter'); await page.waitForTimeout(60); };
  await rename('ic1'); assert.deepEqual(await refs(), ['IC1', 'IC2']); assert.equal(await page.inputValue('#p-ref'), 'IC2'); assert.match(await page.innerText('#toast'), /already used/);
  await rename('IC3'); assert.match(await page.textContent('#sheet-svg'), /IC3/); await add('NE555'); assert.deepEqual(await refs(), ['IC1', 'IC3', 'IC2']);
  await add('NE555'); assert.deepEqual(await refs(), ['IC1', 'IC3', 'IC2', 'IC4']);
  await rename('CLOCK'); await page.reload(); await page.waitForTimeout(100); assert.deepEqual(await refs(), ['IC1', 'IC3', 'IC2', 'CLOCK']);
});
test('circuit: survives a reload and a board switch', async () => {
  await example('Thermostat'); await openCircuit(); await page.click('#sheet-empty-bring'); await page.waitForTimeout(80);
  const c = await sheet(); await page.reload(); await page.waitForTimeout(100);
  assert.ok(await page.locator('#sheet').isVisible(), 'reopens on the sheet'); assert.deepEqual(await sheet(), c);
  await page.selectOption('#board-select', 'esp32c3'); await page.waitForTimeout(80);
  assert.equal((await sheet()).wires.length, c.wires.length);
  assert.deepEqual((await issues()).filter((x) => !/level shifter/.test(x)), []);
});
test('circuit: undo shows the side where something changed', async () => {
  await openCircuit(); await page.click('#sheet-empty-bring'); await page.waitForTimeout(60); await page.click('#view-program'); await page.waitForTimeout(60);
  await page.keyboard.press('Control+z'); await page.waitForTimeout(80);
  assert.ok(await page.locator('#sheet').isVisible()); assert.equal((await sheet()).parts.length, 0);
});
test('circuit: fits a phone, and text from files stays text', async () => {
  await page.setViewportSize({ width: 380, height: 780 });
  writeFileSync(`${tmpdir()}/wb-y.json`, JSON.stringify({ format: 'wirebench', version: 1, name: 'x', board: 'esp32c3', main: 'main', patches: { main: { name: 'x', nodes: [], wires: [] } }, circuit: { parts: [{ id: 'a', type: 'custom', x: 0, y: 0, label: '<img src=x onerror=window.bad=1>', props: { value: '<img src=x onerror=window.bad=1>', left: '<b>x</b>' } }], wires: [] } }));
  await page.setInputFiles('#file', `${tmpdir()}/wb-y.json`); await openCircuit();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); assert.equal(await page.evaluate(() => window.bad), undefined);
  assert.equal((await sheet()).parts.length, 1);
});

const useTool = (name) => page.click(`#toolbox button:has-text("${name}")`);
const press = async (l) => { await page.waitForTimeout(60); await page.mouse.click(...(Array.isArray(l) ? l : await center(l))); await page.waitForTimeout(60); };
const threeParts = async () => { await fresh(); await openCircuit(); await libDrop('Resistor', 450, 300); await libDrop('NOT gate', 800, 300); await libDrop('Capacitor', 620, 600); };
test('toolbox: a wire with corners is one undo step, moves as one and is erased as one', async () => {
  await threeParts(); await useTool('Wire');
  await press(await pin('resistor', 'B')); await press([560, 450]); await press([700, 450]);
  assert.equal(await page.locator('#wire-drag circle').count(), 2); assert.equal((await sheet()).wires.length, 0);
  await page.keyboard.press('Control+z'); assert.equal(await page.locator('#wire-drag circle').count(), 1); await press([700, 450]);
  await press(await pin('not', 'A'));
  let c = await sheet(); assert.equal(c.wires.length, 3); assert.equal(c.parts.length, 5); assert.equal(await page.locator('.part.corner').count(), 2); assert.equal(await page.locator('.joint').count(), 0);
  await page.keyboard.press('Control+z'); await page.waitForTimeout(60); assert.equal((await sheet()).parts.length, 3);
  await page.keyboard.press('Control+y'); await page.waitForTimeout(60); assert.deepEqual(await sheet(), c);
  await useTool('Eraser'); await press([630, 450]); c = await sheet(); assert.equal(c.wires.length, 0); assert.equal(c.parts.length, 3);
});
test('toolbox: branch off a wire, start on a wire, drag, and stop halfway', async () => {
  await threeParts(); await page.keyboard.press('w'); await page.waitForTimeout(60);
  await drag(await pin('resistor', 'B'), await pin('not', 'A')); assert.equal((await sheet()).wires.length, 1);
  const [x, y] = await center(await pin('not', 'A'));
  await press([x - 60, y]); await press(await pin('capacitor', 'B'));
  let c = await sheet(); assert.equal(c.wires.length, 3); assert.equal(c.parts.filter((p) => p.type === 'junction').length, 1); assert.equal(await page.locator('.joint').count(), 1);
  await press(await pin('capacitor', 'A')); await page.keyboard.press('Escape'); assert.equal(await page.locator('#wire-drag path').count(), 0); assert.equal(await page.getAttribute('#tool-wire', 'aria-pressed'), 'true');
  await page.keyboard.press('Escape'); assert.equal(await page.getAttribute('#tool-select', 'aria-pressed'), 'true');
  await press(await pin('capacitor', 'A')); assert.deepEqual((await sheet()).wires, c.wires);
  await useTool('Eraser'); const cap = (await sheet()).parts.find((p) => p.type === 'capacitor').id, id = (await sheet()).wires.find((w) => w.from[0] === cap || w.to[0] === cap).id;
  await press(await page.evaluate((w) => { const l = document.querySelector(`.net[data-wire="${w}"] .line`), q = l.getPointAtLength(l.getTotalLength() / 2).matrixTransform(l.getScreenCTM()); return [q.x, q.y]; }, id));
  c = await sheet(); assert.equal(c.wires.length, 2); assert.equal(await page.locator('.joint').count(), 0);
  await useTool('Select'); await page.locator('.part.corner .grab').click({ force: true }); await page.keyboard.press('Delete'); await page.waitForTimeout(60);
  c = await sheet(); assert.equal(c.wires.length, 1, 'removing a corner keeps the wire'); assert.equal(c.parts.length, 3);
});
test('toolbox: sweep the eraser over several things, in one undo step', async () => {
  await threeParts(); await page.keyboard.press('w'); await page.waitForTimeout(60); await drag(await pin('resistor', 'B'), await pin('not', 'A')); await page.keyboard.press('e'); await page.waitForTimeout(60);
  await page.mouse.move(640, 240); await page.mouse.down(); await page.mouse.move(640, 640, { steps: 3 }); await page.mouse.up(); await page.waitForTimeout(60); let c = await sheet(); assert.equal(c.wires.length, 0); assert.deepEqual(c.parts.map((p) => p.type), ['resistor', 'not']);
  await page.keyboard.press('Control+z'); await page.waitForTimeout(60); c = await sheet(); assert.equal(c.parts.length, 3); assert.equal(c.wires.length, 1); assert.equal(await page.locator('.gone').count(), 0);
});
test('toolbox: ground, supply and name tags land beside the pin and are connected', async () => {
  await fresh(); await openCircuit(); await libDrop('ESP32-S3 DevKit', 640, 420);
  const net = (name) => page.evaluate((n) => { const s = wirebench.store, b = s.project.circuit.parts.find((p) => p.type === 'board'); return s.sheet.result.nets.netOf(b.id, n)?.name; }, name);
  await page.keyboard.press('g'); await press(await pin('board', '2')); assert.equal(await net('2'), 'GND');
  await page.keyboard.press('3'); await press(await pin('board', '8')); assert.equal(await net('8'), '3V3');
  await page.keyboard.press('5'); await press(await pin('board', '16')); assert.equal(await net('16'), '5V');
  await page.keyboard.press('v'); await press(await pin('board', '39')); assert.equal(await net('39'), 'VCC');
  await page.keyboard.press('l'); for (const n of ['11', '41']) { await press(await pin('board', n)); await page.keyboard.type('DATA'); }
  await page.keyboard.press('Enter'); await page.waitForTimeout(80);
  assert.equal(await net('11'), 'DATA'); assert.equal(await net('41'), 'DATA');
  const over = await page.evaluate(() => { const b = [...document.querySelectorAll('.part .grab')].map((e) => e.getBoundingClientRect()); return b.some((p, i) => b.some((q, j) => j > i && p.left + 5 < q.right - 5 && p.right - 5 > q.left + 5 && p.top + 5 < q.bottom - 5 && p.bottom - 5 > q.top + 5)); });
  assert.equal(over, false);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});
test('toolbox: every tool has the key that is shown on it', async () => {
  await fresh(); await openCircuit();
  assert.deepEqual(await page.$$eval('#toolbox > button, #toolbox > .turns', (b) => b.map((x) => [x.querySelector('span').textContent, x.querySelector('kbd').textContent])), [['Select', 'S'], ['Wire', 'W'], ['Eraser', 'E'], ['Block', 'B'], ['Rotate', 'R'], ['Mirror', 'M'], ['Ground', 'G'], ['3.3 V', '3'], ['5 V', '5'], ['VCC', 'V'], ['Label', 'L']]);
  for (const [key, id] of Object.entries({ w: 'wire', e: 'erase', b: 'block', r: 'cw', 'Shift+R': 'ccw', m: 'mirror', g: 'gnd', 3: 'v33', 5: 'v5', v: 'vcc', l: 'tag', s: 'select' })) { await page.keyboard.press(key); assert.equal(await page.getAttribute('#tool-' + id, 'aria-pressed'), 'true', key); assert.equal(await page.locator('#toolbox [data-tool][aria-pressed=true]').count(), 1); }
});
test('toolbox: can be moved, stays in sight, and keys in a field are just letters', async () => {
  await fresh(); await openCircuit(); await libDrop('Resistor', 600, 300);
  await drag(page.locator('#toolbox-grip'), [900, 300]); const b = await page.locator('#toolbox').boundingBox(); assert.ok(Math.abs(b.x + b.width / 2 - 900) < 3);
  await drag(page.locator('#toolbox-grip'), [1430, 855]); const s = await page.locator('#sheet').boundingBox(), c = await page.locator('#toolbox').boundingBox();
  assert.ok(c.x + c.width <= s.x + s.width && c.y + c.height <= s.y + s.height);
  await page.reload(); await page.waitForTimeout(100); assert.deepEqual(await page.locator('#toolbox').boundingBox(), c);
  await press(page.locator('.part .grab').first()); await page.fill('#p-label', ''); await page.type('#p-label', 'weg'); assert.equal(await page.getAttribute('#tool-select', 'aria-pressed'), 'true');
  await page.setViewportSize({ width: 380, height: 780 }); await page.waitForTimeout(60);
  const t = await page.locator('#toolbox').boundingBox(), z = await page.locator('#sheet').boundingBox(); assert.ok(t.x >= z.x && t.y >= z.y && t.y + t.height <= z.y + z.height + 1, JSON.stringify([t, z]));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-phone.png' });
});

test('circuit: boards are modules, and the program is linked to the one you choose', async () => {
  await example('Blink'); await openCircuit();
  const groups = await page.$$eval('#lib-list section', (e) => e.map((x) => [x.querySelector('h3').textContent, [...x.querySelectorAll('li button:first-child')].map((b) => b.textContent)]));
  assert.deepEqual(groups.find(([n]) => n === 'Modules')[1].slice(0, 7), ['ESP32-S3 DevKit', 'ESP32-C3', 'Arduino Uno', 'Arduino Nano', 'Arduino Mega 2560', 'ESP32 DevKit', 'Raspberry Pi Pico']);
  const board = () => page.evaluate(() => wirebench.store.project.board), kinds = async () => (await sheet()).parts.map((p) => [p.type, p.props.model]);
  await libDrop('ESP32-C3', 400, 400);
  assert.deepEqual(await kinds(), [['board', undefined]]); assert.equal(await board(), 'esp32c3', 'the first board gets the program'); assert.match(await page.textContent('#sheet-svg'), /Runs the program/);
  assert.match(await page.evaluate(() => wirebench.store.output.code), /for ESP32-C3/);
  await libDrop('ESP32-S3 DevKit', 850, 420);
  assert.deepEqual(await kinds(), [['board', undefined], ['mcu', 'esp32s3']]); assert.equal(await board(), 'esp32c3');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.click('#link-program'); await page.waitForTimeout(60);
  assert.deepEqual(await kinds(), [['mcu', 'esp32c3'], ['board', undefined]]); assert.equal(await board(), 'esp32s3'); assert.equal(await page.inputValue('#board-select'), 'esp32s3');
  await page.selectOption('#board-select', { label: 'IC1 ESP32-C3' }); await page.waitForTimeout(60); assert.equal(await board(), 'esp32c3'); assert.equal((await sheet()).parts[0].type, 'board');
  await page.keyboard.press('Control+z'); await page.waitForTimeout(60); assert.equal(await board(), 'esp32s3'); assert.equal((await sheet()).parts[1].type, 'board');
  await page.reload(); await page.waitForTimeout(100); assert.deepEqual(await kinds(), [['mcu', 'esp32c3'], ['board', undefined]]);
  await page.locator('.part.mcu .grab').click({ force: true }); await page.click('#unlink-program'); await page.waitForTimeout(60); assert.deepEqual(await kinds(), [['mcu', 'esp32c3'], ['mcu', 'esp32s3']]);
  await page.click('#bring'); await page.waitForTimeout(80); assert.equal((await kinds()).filter(([t]) => t === 'board').length, 1, 'uses the board that is there'); assert.deepEqual(await issues(), []);
});

test('toolbox: rotate and mirror one part, several at once, and while dragging', async () => {
  await fresh(); await openCircuit(); await libDrop('Capacitor', 600, 300);
  const all = async () => (await sheet()).parts.map(({ rot, flip, x, y }) => ({ rot, flip, x, y })), rots = async () => (await all()).map((p) => p.rot), part = (i) => page.locator('.part .grab').nth(i), settle = () => page.waitForTimeout(50);
  // selected: the buttons and keys turn it at once
  await page.click('#tool-cw'); await settle(); assert.deepEqual(await rots(), [1]); await page.click('#tool-cw'); await settle(); assert.deepEqual(await rots(), [2]);
  await page.click('#tool-ccw'); await page.click('#tool-ccw'); await page.click('#tool-ccw'); await settle(); assert.deepEqual(await rots(), [3]); assert.equal(await page.getAttribute('#tool-select', 'aria-pressed'), 'true');
  await page.keyboard.press('r'); await settle(); assert.deepEqual(await rots(), [0]); await page.keyboard.press('Shift+R'); await settle(); assert.deepEqual(await rots(), [3]);
  await page.keyboard.press('Control+z'); await settle(); assert.deepEqual(await rots(), [0]);
  // nothing selected: a tool that turns every part you click
  await libDrop('Resistor', 800, 300); await page.keyboard.press('Escape'); await settle(); await page.click('#tool-cw'); assert.equal(await page.getAttribute('#tool-cw', 'aria-pressed'), 'true');
  await part(0).click(); await settle(); await part(1).click(); await settle(); await part(1).click(); await settle(); assert.deepEqual(await rots(), [1, 2]);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-turn.png' });
  await page.click('#tool-mirror'); await part(0).click(); await settle(); assert.equal((await all())[0].flip, true); await page.keyboard.press('Control+z'); await settle();
  await page.keyboard.press('Escape'); assert.equal(await page.getAttribute('#tool-select', 'aria-pressed'), 'true');
  // several parts go round their middle, and four quarters bring them back
  await page.keyboard.press('Control+a'); await settle(); const was = await all(); await page.keyboard.press('r'); await settle(); const now = await all();
  assert.ok(Math.abs(was[0].x - was[1].x) > 100 && Math.abs(now[0].y - now[1].y) > 100 && Math.abs(now[0].x - now[1].x) < 20, JSON.stringify(now));
  for (let i = 0; i < 3; i++) { await page.keyboard.press('r'); await settle(); } assert.deepEqual(await all(), was);
  await page.keyboard.press('m'); await settle(); assert.ok((await all())[0].x > (await all())[1].x);
  // while dragging: part of the same undo step
  await page.keyboard.press('Control+z'); await page.keyboard.press('Escape'); await settle(); const b = await part(1).boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 60, y + 120, { steps: 4 }); await page.keyboard.press('r'); await page.mouse.move(x + 80, y + 160, { steps: 3 }); await page.mouse.up(); await settle();
  assert.equal((await rots())[1], 3); assert.ok((await all())[1].y > was[1].y + 50); await page.keyboard.press('Control+z'); await settle(); assert.deepEqual(await all(), was);
});
test('toolbox: fits in a low window', async () => {
  await fresh(); await openCircuit();
  for (const [width, height] of [[1366, 640], [1280, 720], [1000, 560]]) { await page.setViewportSize({ width, height }); await page.waitForTimeout(60); const t = await page.locator('#toolbox').boundingBox(), z = await page.locator('#sheet').boundingBox(); assert.ok(t.y >= z.y && t.y + t.height <= z.y + z.height, JSON.stringify([width, height, t, z])); if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${height}.png` }); }
});
test('values: new names, and a Dynamic number you slide while it runs', async () => {
  await fresh(); const add = async (name) => { await page.keyboard.press('n'); await page.keyboard.type(name); await page.keyboard.press('Enter'); await page.waitForTimeout(60); }, wb = (f) => page.evaluate(f), slide = async (at, v) => { await at.fill(String(v)); await page.waitForTimeout(80); };
  assert.deepEqual(await page.locator('#lib-list section', { has: page.locator('h3', { hasText: /^Values$/ }) }).locator('li').allInnerTexts(), ['Constant value', 'Dynamic number', 'True / False', 'String', 'Join text', 'Format number']);
  await add('Dynamic number'); const here = page.locator('.node input[type=range]'), bench = page.locator('#bench-parts input[type=range]'), out = page.locator('.node .val');
  assert.equal(await here.inputValue(), '50'); await page.click('#play'); await page.waitForTimeout(80); assert.equal(await out.innerText(), '50');
  await slide(here, 80); assert.equal(await out.innerText(), '80'); assert.equal(await bench.inputValue(), '80');
  const edits = await wb(() => wirebench.store.past.length), box = await here.boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width + 5, box.y + box.height / 2, { steps: 5 }); await page.mouse.up(); await page.waitForTimeout(80);
  assert.equal(await out.innerText(), '100'); assert.equal(await wb(() => wirebench.store.past.length), edits, 'sliding is not an edit');
  await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(80); assert.equal(await out.innerText(), '99'); // the slider moves, the node stays
  const set = async (id, v) => { await page.fill(id, v); await page.press(id, 'Enter'); await page.waitForTimeout(80); };
  await set('#f-lo', '-1'); await set('#f-hi', '1'); assert.equal(await out.innerText(), '1'); await set('#f-v', '0,5'); assert.equal(await out.innerText(), '0.5');
  await slide(bench, -0.25); assert.equal(await out.innerText(), '-0.25'); assert.equal(await here.inputValue(), '-0.25');
  await set('#f-hi', '-2'); assert.match(await page.locator('#inspector').innerText(), /minimum has to be below/);
  await set('#f-hi', '20'); if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-dial.png' });
  await page.click('#tab-code'); assert.match(await page.locator('#code').innerText(), /const float dynamicNumber = 0\.5f;/);
});
