// Runs the desktop app's Python with a temporary folder and drives its window. Run "npm run build" and desktop/build.py first.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const built = fileURLToPath(new URL('../dist/Wirebench/app', import.meta.url));
let browser, home, app, info, ctx, page, errors, outside;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(f, what, ms = 5000) { for (const end = Date.now() + ms; Date.now() < end; await wait(25)) { const r = await f(); if (r) return r; } assert.fail(`Never happened: ${what}`); }
const files = (d = 'projects') => (existsSync(join(home, d)) ? readdirSync(join(home, d)).filter((f) => !['deleted', 'unsaved'].includes(f)).sort() : []);
const read = (name) => JSON.parse(readFileSync(join(home, 'projects', name + '.wirebench.json'), 'utf8'));
const put = (name, p) => writeFileSync(join(home, 'projects', name + '.wirebench.json'), JSON.stringify(p));
const url = () => `http://127.0.0.1:${info.port}/?key=${info.key}`;
async function launch(how = '--no-window', env = {}) {
  app = spawn('python3', ['-I', '-B', join(home, 'app/wirebench.py'), how], { stdio: 'inherit', env: { ...process.env, ...env } });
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
  for (const f of ['wirebench.py', 'wirebench.ico', 'web']) cpSync(join(built, f), join(home, 'app', f), { recursive: true });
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
