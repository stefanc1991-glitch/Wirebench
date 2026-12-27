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
  assert.equal(await led(), false);
  await page.locator('.push').hover(); await page.mouse.down(); await page.waitForTimeout(120); await page.mouse.up(); await page.waitForTimeout(80);
  assert.equal(await led(), true);
  await page.click('#tab-code');
  assert.match(await page.locator('#code').innerText(), /digitalWrite\(ledPin, toggle \? HIGH : LOW\)/);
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
