// Runs the desktop app's Python with a temporary folder and drives its window. Run "npm run build" and desktop/build.py first.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { generate } from '../src/core/codegen.js';
import { BOARDS } from '../src/core/boards.js';

const built = fileURLToPath(new URL('../dist/Wirebench/app', import.meta.url));
let browser, home, app, info, ctx, page, errors, outside;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(f, what, ms = 5000) { for (const end = Date.now() + ms; Date.now() < end; await wait(25)) { const r = await f(); if (r) return r; } assert.fail(`Never happened: ${what}`); }
const files = (d = 'projects') => (existsSync(join(home, d)) ? readdirSync(join(home, d)).filter((f) => !['deleted', 'unsaved'].includes(f)).sort() : []);
const read = (name) => JSON.parse(readFileSync(join(home, 'projects', name + '.wirebench.json'), 'utf8'));
const put = (name, p) => writeFileSync(join(home, 'projects', name + '.wirebench.json'), JSON.stringify(p));
const url = () => `http://127.0.0.1:${info.port}/?key=${info.key}`;
async function launch(how = '--no-window', env = {}) {
  app = spawn('python3', ['-I', '-B', join(home, 'app/wirebench.py'), how], { stdio: 'inherit', env: { ...process.env, WIREBENCH_PORT: 'COM5', ...env }, cwd: home });
  app.done = new Promise((r) => app.on('exit', r));
  info = await until(() => { try { return JSON.parse(readFileSync(join(home, 'app/running.json'), 'utf8')); } catch { return null; } }, 'start');
}
async function openWindow() { const p = await ctx.newPage(); p.setDefaultTimeout(4000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(url()); await p.waitForFunction(() => window.wirebench?.store.keeper); return p; }
const status = (text, p = page) => until(async () => await p.locator('#saved').innerText().catch(() => '') === text, `status “${text}”`);
const rename = async (name, p = page) => { await p.fill('#project-name', name); await p.press('#project-name', 'Enter'); };
const save = async (name, p = page) => { await p.click('#save'); await p.waitForSelector('#naming[open]'); await p.fill('#naming-name', name); await p.press('#naming-name', 'Enter'); await status('Saved', p); };
const edit = (id = 'esp32c3', p = page) => p.selectOption('#board-select', id);
const menu = async () => { await page.click('#projects-open'); await page.waitForSelector('#projects[open]'); };
const toast = () => page.locator('#toast').innerText();
const saved = () => JSON.parse(readFileSync(join(home, 'app/settings.json'), 'utf8'));
const api = (path, { key = info.key, host = `127.0.0.1:${info.port}`, body } = {}) => new Promise((ok, no) => { const r = request({ host: '127.0.0.1', port: info.port, path, method: body ? 'POST' : 'GET', headers: { Host: host, 'X-Wirebench-Key': key } }, (a) => { let t = ''; a.on('data', (d) => { t += d; }).on('end', () => ok({ status: a.statusCode, text: t })); }); r.on('error', no); r.end(body && JSON.stringify(body)); });

before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] }); });
after(() => browser.close());
beforeEach(async (t) => {
  home = mkdtempSync(join(tmpdir(), 'Wirebench é ')); mkdirSync(join(home, 'app')); errors = []; outside = [];
  for (const f of ['wirebench.py', 'board.py', 'serial', 'wirebench.ico', 'web']) cpSync(join(built, f), join(home, 'app', f), { recursive: true });
  await launch();
  ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] });
  ctx.on('request', (r) => { if (!r.url().startsWith('http://127.0.0.1') && !/^(blob|data):/.test(r.url())) outside.push(r.url()); });
  page = await openWindow();
  t.after(async () => { await ctx.close(); app.kill(); await app.done; rmSync(home, { recursive: true }); assert.deepEqual(errors, []); assert.deepEqual(outside, []); });
});

test('a saved project follows its name, and the app starts empty again', async () => {
  await save('Lamp');
  assert.deepEqual(files(), ['Lamp.wirebench.json']); assert.equal(read('Lamp').name, 'Lamp');
  await rename('Lamp: 2/3?'); await until(() => files()[0] === 'Lamp 2 3.wirebench.json', 'rename'); await status('Saved');
  assert.equal(await page.inputValue('#project-name'), 'Lamp 2 3'); assert.equal(read('Lamp 2 3').name, 'Lamp 2 3'); assert.equal(files().length, 1);
  await rename('lamp 2 3'); await until(() => files()[0] === 'lamp 2 3.wirebench.json', 'capitals'); await status('Saved'); assert.equal(files().length, 1);
  const first = app; await page.close(); await first.done; assert.ok(!existsSync(join(home, 'app/running.json')));
  await launch(); page = await openWindow();
  assert.equal(await page.inputValue('#project-name'), 'My project'); assert.ok(await page.locator('#empty').isVisible());
  await menu(); await page.click('.files .file:has-text("lamp")'); await until(async () => await page.inputValue('#project-name') === 'lamp 2 3', 'open');
  assert.ok(await page.evaluate(() => document.fonts.check('16px Barlow') && [...document.fonts].some((f) => f.status === 'loaded')));
});
test('undo never brings one project into the file of another', async () => {
  await menu(); await page.click('.examples button:has-text("Parking")'); await page.waitForTimeout(100); await save('One');
  await menu(); await page.click('#pr-new'); await page.waitForTimeout(100);
  assert.ok(await page.locator('#undo').isDisabled());
  await page.keyboard.press('Control+z'); await save('Two');
  assert.deepEqual(files(), ['One.wirebench.json', 'Two.wirebench.json']);
  assert.equal(read('One').patches.main.nodes.length, 10); assert.equal(read('Two').patches.main.nodes.length, 0);
  await menu(); await page.click('.files .file:has-text("One")'); await until(async () => await page.inputValue('#project-name') === 'One', 'open');
  await page.click('#undo', { trial: true, timeout: 200 }).then(() => assert.fail('undo is on'), () => {});
});
test('switching right after a change saves the change first', async () => {
  await save('One'); await menu(); await page.click('#pr-new'); await save('Two');
  await page.evaluate(() => { document.querySelector('#board-select').value = 'esp32c3'; document.querySelector('#board-select').dispatchEvent(new Event('change')); document.querySelector('#projects-open').click(); });
  await page.click('.files .file:has-text("One")'); await until(async () => await page.inputValue('#project-name') === 'One', 'open');
  assert.equal(read('Two').board, 'esp32c3'); assert.notEqual(read('One').board, 'esp32c3');
});
test('a change just before closing the window is still saved', async () => {
  await save('Quick');
  await page.evaluate(() => { const s = document.querySelector('#board-select'); s.value = 'esp32c3'; s.dispatchEvent(new Event('change')); });
  await page.close({ runBeforeUnload: true });
  await until(() => read('Quick').board === 'esp32c3', 'last save');
});
test('a file changed elsewhere is kept, and so is your version', async () => {
  await save('Shared');
  put('Shared', { ...read('Shared'), board: 'uno' });
  await page.selectOption('#board-select', 'esp32c3'); await until(() => files().length === 2, 'copy'); await status('Saved');
  assert.equal(read('Shared').board, 'uno'); assert.equal(read('Shared 2').board, 'esp32c3'); assert.equal(await page.inputValue('#project-name'), 'Shared 2');
});
test('duplicate, delete, a file put in the folder by hand, and a broken file', async () => {
  await save('Fan'); await menu();
  await page.click('[aria-label="Duplicate Fan"]'); await page.waitForSelector('[aria-label="Delete Fan copy"]');
  await page.click('[aria-label="Delete Fan"]'); await until(() => files().length === 1, 'delete');
  assert.deepEqual(files(), ['Fan copy.wirebench.json']); assert.equal(readdirSync(join(home, 'projects/deleted')).length, 1);
  await wait(500); assert.deepEqual(files(), ['Fan copy.wirebench.json']);
  put('.. from a friend ', read('Fan copy')); writeFileSync(join(home, 'projects/Broken.wirebench.json'), '{oops');
  await page.keyboard.press('Escape'); await menu(); await page.click('.files .file:has-text("friend")');
  await until(async () => /friend/.test(await page.inputValue('#project-name')), 'open friend');
  await menu(); await page.click('.files .file:has-text("Broken")'); await until(async () => /isn’t a Wirebench/.test(await toast()), 'broken message');
  assert.match(await page.inputValue('#project-name'), /friend/); assert.equal(readFileSync(join(home, 'projects/Broken.wirebench.json'), 'utf8'), '{oops');
});
test('an imported file never replaces one with the same name', async () => {
  await save('Clock'); const buffer = Buffer.from(JSON.stringify({ ...read('Clock'), board: 'uno' }));
  await page.setInputFiles('#file', { name: 'x.json', mimeType: 'application/json', buffer }); await until(async () => /Opened/.test(await toast()), 'import'); await save('Clock');
  assert.equal(read('Clock 2').board, 'uno'); assert.notEqual(read('Clock').board, 'uno');
});
test('the sketch goes into its own folder, and your own edits to it are kept', async () => {
  await save('My lamp');
  const go = async () => { await page.click('#upload-open'); await page.click('#up-ide'); await until(async () => /My_lamp\.ino/.test(await toast()), 'toast'); await page.keyboard.press('Escape'); await wait(150); };
  await go(); assert.deepEqual(files('sketches/My_lamp'), ['My_lamp.ino']);
  await page.selectOption('#board-select', 'esp32c3'); await go(); assert.equal(files('sketches/My_lamp').length, 1);
  const ino = join(home, 'sketches/My_lamp/My_lamp.ino'); writeFileSync(ino, '// mine'); await go();
  const all = files('sketches/My_lamp'); assert.equal(all.length, 2); assert.equal(readFileSync(join(home, 'sketches/My_lamp', all.find((f) => f.endsWith('.txt'))), 'utf8'), '// mine'); assert.match(readFileSync(ino, 'utf8'), /void setup/);
});
test('says so when saving fails, and saves once it works again', async () => {
  await save('Safe');
  await page.route('**/api/save', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full"}' }));
  await page.selectOption('#board-select', 'esp32c3'); await status('Not saved'); assert.match(await toast(), /disk is full/);
  await menu(); await page.click('#pr-new'); await wait(300); assert.equal(await page.inputValue('#project-name'), 'Safe');
  await page.unroute('**/api/save'); await status('Saved'); assert.equal(read('Safe').board, 'esp32c3');
});
test('a reload keeps the app running', async () => {
  await save('Again'); await page.reload(); await page.waitForFunction(() => window.wirebench); await wait(7000);
  assert.equal(app.exitCode, null); assert.equal(await page.inputValue('#project-name'), 'Again');
});
test('cut off while working: the open window goes on once the app is back', async () => {
  await save('Cut'); const port = info.port;
  app.kill('SIGKILL'); await app.done;
  await page.selectOption('#board-select', 'esp32c3'); await status('Not saved'); assert.match(await toast(), /lost contact/);
  rmSync(join(home, 'app/running.json')); await launch('--resume'); assert.equal(info.port, port); assert.equal(saved().port, port);
  await until(() => read('Cut').board === 'esp32c3', 'save after return'); await status('Saved');
  const now = app; await page.close(); await now.done; assert.match(readFileSync(join(home, 'app/log.txt'), 'utf8'), /resumed\n.*stopped: window closed/);
});
test('a new project gets a file only when you save it, with program and circuit', async () => {
  assert.ok(await page.locator('#empty').isVisible()); assert.equal(await page.locator('.node').count(), 0); assert.equal(await page.locator('#saved').isVisible(), false); assert.equal(await page.evaluate(() => wirebench.sim.it.now), 0);
  await page.click('#add'); await page.keyboard.type('blink'); await page.keyboard.press('Enter'); await status('Not saved yet');
  await page.click('#view-circuit'); await page.click('#sheet-add'); await page.keyboard.type('resistor'); await page.keyboard.press('Enter'); await wait(1300);
  assert.deepEqual(files(), []); assert.equal(files('projects/unsaved').length, 1);
  await page.keyboard.press('Control+s'); await page.waitForSelector('#naming[open]'); await page.click('#naming-cancel'); await wait(100); await status('Not saved yet');
  await save('Mijn lamp'); assert.match(await toast(), /Saved “Mijn lamp”/);
  const p = read('Mijn lamp'); assert.equal(p.patches.main.nodes.length, 1); assert.equal(p.circuit.parts.length, 1); await until(() => files('projects/unsaved').length === 0, 'copy gone');
  await edit(); await status('Saved'); assert.equal(read('Mijn lamp').board, 'esp32c3');
});
test('leaving unsaved work asks first', async () => {
  const add = async () => { await page.click('#add'); await page.keyboard.type('button'); await page.keyboard.press('Enter'); await status('Not saved yet'); };
  const count = () => page.locator('.node').count(), leave = async () => { await menu(); await page.click('#pr-new'); await page.waitForSelector('#naming[open]'); };
  await add(); await leave(); await page.keyboard.press('Escape'); await wait(100); assert.equal(await count(), 1);
  await leave(); await page.fill('#naming-name', 'Kept'); await page.click('#naming button.main'); await until(async () => await count() === 0, 'new page'); assert.equal(read('Kept').patches.main.nodes.length, 1);
  await add(); await leave(); await page.click('#naming-drop'); await until(async () => await count() === 0, 'new page'); await wait(1200);
  assert.deepEqual(files(), ['Kept.wirebench.json']); assert.deepEqual(files('projects/unsaved'), []);
  await menu(); await page.click('#pr-new'); await wait(100); assert.equal(await page.locator('#naming').isVisible(), false, 'nothing to lose, so no question');
});
test('unsaved work survives a crash', async () => {
  await page.click('#add'); await page.keyboard.type('servo'); await page.keyboard.press('Enter'); await rename('Kwijt'); await until(() => files('projects/unsaved').length === 1, 'copy'); await wait(1300);
  await page.close(); page = await openWindow(); assert.match(await toast(), /wasn’t saved last time/); assert.equal(await page.locator('.node').count(), 0);
  await menu(); await page.click('.files .file:has-text("Kwijt")'); await until(async () => await page.locator('.node').count() === 1, 'back'); await status('Not saved yet');
  await save('Terug'); assert.equal(read('Terug').patches.main.nodes.length, 1); await until(() => files('projects/unsaved').length === 0, 'copy gone');
});
test('opens its own window, and stops when that is closed', async () => {
  const first = app; await page.close(); await first.done;
  await launch('--window', { WIREBENCH_BROWSER: process.env.CHROME ?? '/usr/bin/google-chrome', WIREBENCH_BROWSER_ARGS: '--headless=new --no-sandbox --remote-debugging-port=9333' });
  const own = await until(() => chromium.connectOverCDP('http://127.0.0.1:9333').catch(() => null), 'own window', 15000);
  const p = await until(() => own.contexts()[0].pages().find((x) => x.url().startsWith('http://127.0.0.1:' + info.port)), 'page');
  await save('Own', p); await wait(3000); assert.equal(app.exitCode, null);
  const now = app; await (await own.newBrowserCDPSession()).send('Browser.close').catch(() => {}); await now.done;
  assert.deepEqual(files(), ['Own.wirebench.json']); assert.match(readFileSync(join(home, 'app/log.txt'), 'utf8'), /stopped: window (closed|gone)\n$/);
});
test('only its own window gets in, and only to its own folders', async () => {
  for (const o of [{ key: 'x' }, { key: '' }, { host: 'evil.example' }]) for (const p of ['/api/projects', '/?key=' + (o.key ?? info.key)]) assert.equal((await api(p, o)).status, 403, p);
  for (const name of ['../app/settings', '..\\x', 'C:x', '', null, 5]) { assert.equal((await api('/api/load', { body: { name } })).status, 400); assert.equal((await api('/api/delete', { body: { name } })).status, 400); }
  for (const id of ['../x', 'a/b', '']) assert.equal((await api('/api/unsaved', { body: { id, text: '{}' } })).status, 400);
  for (const p of ['/../wirebench.py', '/wirebench.py', '/%2e%2e/settings.json', '/index.html']) assert.equal((await api(p)).status, 404, p);
  const r = JSON.parse((await api('/api/save', { body: { name: null, title: '..\\..\\CON', text: '{}' } })).text); assert.notEqual(r.name.toUpperCase(), 'CON'); assert.ok(files().includes(r.name + '.wirebench.json'));
  assert.equal(JSON.parse((await api('/api/save', { body: { name: null, title: 'nul', text: '{}' } })).text).name, 'Project nul');
  assert.equal((await api('/api/save', { body: { name: null, title: 'x', text: '{' } })).status, 400);
});

/** Compiles the program for this PC and plugs it in as a board. Its pins read what set() says; written() tells what it did with them. */
function plugIn(t, project) {
  const g = generate(project, { live: project.live !== false }), dir = mkdtempSync(join(tmpdir(), 'wbp-')), mock = fileURLToPath(new URL('./mock', import.meta.url)), world = join(dir, 'world'), did = join(dir, 'did');
  writeFileSync(world, ''); writeFileSync(did, '');
  writeFileSync(join(dir, 's.cpp'), `#define WIRED\n#include "Arduino.h"\n#include "libs.h"\nunsigned long T = 0; int ADC = ${BOARDS[project.board].adc}; uint32_t seed = 5; SerialT Serial; TwoWire Wire;\n${g.code}
int main() {
  setup();
  const auto start = std::chrono::steady_clock::now();
  int was[100] = {};
  for (;; usleep(1000)) {
    T = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - start).count();
    if (FILE *f = fopen("${world}", "r")) { int pin, v; while (fscanf(f, "%d=%d", &pin, &v) == 2) world[pin] = v; fclose(f); }
    loop();
    for (int i = 0; i < 100; i++) if (written[i] != was[i]) { was[i] = written[i]; fprintf(stderr, "%d=%d\\n", i, written[i] - 1); }
  }
}`);
  execFileSync('g++', ['-std=c++17', '-I', mock, join(dir, 's.cpp'), '-o', join(dir, 's')]);
  const plug = spawn('python3', ['-I', join(mock, 'plug.py'), join(dir, 's'), join(home, 'COM5')], { stdio: ['ignore', 'inherit', openSync(did, 'a')] }), gone = new Promise((r) => plug.on('exit', r));
  const unplug = async () => { plug.kill(); await gone; };
  t.after(async () => { await unplug(); rmSync(dir, { recursive: true }); });
  return { unplug, set: (s) => writeFileSync(world, s), written: (pin) => readFileSync(did, 'utf8').trim().split('\n').filter((l) => l.startsWith(pin + '=')).at(-1)?.split('=')[1] };
}
const usb = () => page.locator('#usb').innerText();
const usbSays = (text) => until(async () => await usb() === text, `board button “${text}”`, 12000);
const project = () => page.evaluate(() => structuredClone(window.wirebench.store.project));
/** A knob on 1 that switches the LED on 4 above a half, a button on 5, a dimmer on 6 and a line of text for every press. */
const LAMP = { format: 'wirebench', version: 1, name: 'Lamp', board: 'esp32c3', main: 'main', patches: { main: { id: 'main', name: 'Main', nodes: [
  { id: 'knob', type: 'analogIn', x: 40, y: 40, props: { pin: '1' }, values: {} }, { id: 'more', type: 'compare', x: 320, y: 40, props: {}, values: { b: 0.5 } }, { id: 'led', type: 'led', x: 620, y: 40, props: { pin: '4', active: 'high' }, values: {} },
  { id: 'push', type: 'button', x: 40, y: 240, props: { pin: '5' }, values: {} }, { id: 'count', type: 'counter', x: 320, y: 240, props: { wrap: 0 }, values: {} }, { id: 'say', type: 'serial', x: 620, y: 240, props: {}, values: {} },
  { id: 'dim', type: 'mcuPin', x: 620, y: 420, props: { signal: 'analog', dir: 'write', pin: '6', lo: 0, hi: 3.3 }, values: { volts: 1.1 } },
], wires: [['knob.value', 'more.a'], ['more.y', 'led.on'], ['push.press', 'count.up'], ['count.y', 'say.text']].map(([a, b], i) => ({ id: 'w' + i, from: a.split('.'), to: b.split('.') })) } } };
const openLamp = async (more) => { await page.setInputFiles('#file', { name: 'lamp.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...LAMP, ...more })) }); await until(async () => await page.inputValue('#project-name') === 'Lamp', 'open'); };
const value = (node, i = 0) => page.locator(`.node[data-id=${node}] .val`).nth(i).innerText();
const card = (name) => page.locator('#bench-parts li', { hasText: name });

test('usb: a board shows its real values and takes orders', async (t) => {
  await openLamp(); assert.equal(await usb(), 'No board');
  const board = plugIn(t, await project()); board.set('1=1024 5=1');
  await usbSays('Connect COM5');
  await page.click('#play'); await page.click('#usb'); await usbSays('COM5 live');
  await page.waitForSelector('#play', { state: 'hidden' }); assert.match(await page.locator('#run').getAttribute('class'), /real/);
  await until(async () => await value('knob') === '0.25', 'knob'); assert.equal(await card('LED').locator('.led').evaluate((e) => e.style.getPropertyValue('--on')), '0');
  assert.equal(await card('Analog sensor').locator('.read').innerText(), '0.25'); assert.equal(await card('Analog sensor').locator('input').count(), 0);
  board.set('1=3000 5=1'); await until(async () => await value('more') === 'on', 'compare'); await until(async () => await card('LED').locator('.led').evaluate((e) => e.style.getPropertyValue('--on')) === '1', 'LED on the bench');
  assert.equal(board.written(4), '1'); assert.equal(await value('dim', 1), '1.1');
  board.set('1=3000 5=0'); await until(async () => await card('Button').locator('.read').innerText() === 'On', 'button'); await until(async () => await value('count') === '1', 'counter');
  await until(async () => /1$/.test(await page.locator('#console-lines').innerText()), 'text from the board');
  // An output set from here, while the program wants something else.
  await card('LED').getByLabel('Set by hand').check(); assert.ok(await card('LED').getByLabel('LED: on').isChecked());
  await card('LED').getByLabel('LED: on').uncheck(); await until(() => board.written(4) === '0', 'LED off by hand');
  await card('MCU pin').getByLabel('Set by hand').check(); await card('MCU pin').locator('input[type=range]').fill('2.2'); await until(async () => await value('dim', 1) === '2.2', 'voltage by hand');
  await card('LED').getByLabel('Set by hand').uncheck(); await until(() => board.written(4) === '1', 'LED back to the program');
  // The circuit shows the same pins.
  await page.evaluate(() => { const b = document.querySelector('#view-circuit'); b.click(); }); await page.click('#sheet-empty-bring'); await until(async () => (await page.locator('#sheet .live').allTextContents()).filter(Boolean).sort().join() === '2.2 V,2.42 V,HIGH,LOW', 'pins in the circuit');
  await page.click('#view-program');
  await page.click('#real-off'); await usbSays('Connect COM5'); await page.waitForSelector('#play', { state: 'visible' });
  assert.equal(await page.evaluate(() => window.wirebench.store.running), false);
});
test('usb: unplugging, another program version and a reload', async (t) => {
  await openLamp(); const p = await project(), board = plugIn(t, p); board.set('1=1024 5=1');
  await usbSays('Connect COM5'); await page.click('#usb'); await usbSays('COM5 live');
  await rename('Lamp two'); await page.waitForTimeout(100); assert.equal(await page.locator('#real-text').innerText(), 'Live from COM5');
  await page.locator('.node[data-id=more] input').first().fill('0.1'); await page.keyboard.press('Enter');
  await until(async () => /older program/.test(await page.locator('#real-text').innerText()), 'older program');
  await page.click('#usb'); assert.match(await page.locator('#usb-box').innerText(), /different from the one on your screen/); await page.keyboard.press('Escape');
  // A node that the board doesn't know yet stays empty.
  await page.evaluate(() => window.wirebench.store.project.patches.main.nodes.push({ id: 'extra', type: 'analogIn', x: 40, y: 600, props: { pin: '2' }, values: {} })); await page.click('#undo'); await page.click('#redo');
  await until(async () => await value('knob') === '0.25', 'knob');
  await board.unplug(); await usbSays('COM5 unplugged'); await page.waitForSelector('#play', { state: 'visible' });
  const next = plugIn(t, p); next.set('1=2048 5=1'); await usbSays('COM5 live'); await until(async () => await value('knob') === '0.5', 'the new board');
  await page.close(); page = await openWindow(); await usbSays('COM5 live');
});
test('usb: Arduino IDE gets the port when it uploads', async (t) => {
  await openLamp(); const board = plugIn(t, await project()); board.set('1=1024 5=1');
  await usbSays('Connect COM5'); await page.click('#usb'); await usbSays('COM5 live');
  const tool = join(home, 'esptool'); cpSync('/bin/sleep', tool); execFileSync(tool, ['1.5']);
  assert.equal(await usb(), 'COM5 paused');
  await usbSays('COM5 live');
});
test('usb: a board without the live link says what to do, and its text still arrives', async (t) => {
  await openLamp({ live: false }); const board = plugIn(t, await project()); board.set('5=1');
  await usbSays('Connect COM5'); await page.click('#usb'); await usbSays('COM5 no answer');
  board.set('5=0'); await until(async () => /1$/.test(await page.locator('#console-lines').innerText()), 'text');
  await page.waitForSelector('#usb-box[open]', { timeout: 8000 }); await page.click('#usb-upload'); assert.ok(await page.locator('#upload[open]').isVisible());
  assert.ok(!await page.locator('#up-live').isChecked()); await page.click('#up-copy'); assert.doesNotMatch(await page.evaluate(() => navigator.clipboard.readText()), /liveLink/);
  await page.check('#up-live'); await page.click('#up-copy'); assert.match(await page.evaluate(() => navigator.clipboard.readText()), /liveLink\(now\);/);
});
test('usb: a Dynamic number slides on the board too', async (t) => {
  await openLamp({ patches: { main: { id: 'main', name: 'Main', nodes: [{ id: 'dyn', type: 'dynamic', x: 40, y: 40, props: { lo: 0, hi: 3.3, v: 1.1, step: 0 }, values: {} }, { ...LAMP.patches.main.nodes.at(-1), x: 400, y: 40 }], wires: [{ id: 'w', from: ['dyn', 'y'], to: ['dim', 'volts'] }] } } });
  const slider = page.locator('.node input[type=range]'); await slider.fill('3'); plugIn(t, await project());
  await usbSays('Connect COM5'); await page.click('#usb'); await usbSays('COM5 live');
  await until(async () => await value('dyn') === '1.1' && await slider.inputValue() === '1.1', 'start value'); // the board leads
  await slider.fill('2.2'); await until(async () => await value('dyn') === '2.2' && await value('dim', 1) === '2.2', 'the board follows'); assert.equal(await page.locator('#bench-parts input[type=range]').first().inputValue(), '2.2');
  await page.click('#real-off'); await usbSays('Connect COM5'); await until(async () => await slider.inputValue() === '3', 'the simulation is as you left it');
});
