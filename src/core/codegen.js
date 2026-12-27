// Turns a project into a readable Arduino sketch.
import { check, describe } from './graph.js';
import { BOARDS } from './boards.js';
import { handOf } from './nodes.js';
import { liveHelpers, liveId } from './live.js';
import { TYPES, convertCpp, literal, quote } from './types.js';

const HELPERS = {
  rising: `// True only at the moment something turns on.
bool rising(bool isOn, bool &wasOn) {
  const bool start = isOn && !wasOn;
  wasOn = isOn;
  return start;
}`,
  debounce: [`// Ignores contact bounce: a button counts once it has been steady for 20 ms.
bool debounce(bool raw, bool steady, bool &last, unsigned long &since) {
  if (raw != last) {
    last = raw;
    since = millis();
  }
  return millis() - since >= 20 ? last : steady;
}`, 'rising'],
  toMs: `unsigned long toMs(float seconds) {
  return seconds > 0 ? (unsigned long)(seconds * 1000.0f + 0.5f) : 0;
}`,
  every: [`// True once per interval.
bool every(float seconds, bool running, unsigned long now, unsigned long &last) {
  if (!running) last = now;
  const unsigned long wait = max(1UL, toMs(seconds));
  if (!running || now - last < wait) return false;
  last = now;
  return true;
}`, 'toMs'],
  blink: [`void blink(bool &on, float secondsOn, float secondsOff, unsigned long now, unsigned long &since, bool &started) {
  if (started && now - since < toMs(on ? secondsOn : secondsOff)) return;
  on = !started || !on;
  started = true;
  since = now;
}`, 'toMs'],
  wave: [`float wave(float seconds, float low, float high, unsigned long now) {
  const unsigned long length = max(1UL, toMs(seconds));
  return low + (high - low) * (0.5f - 0.5f * cosf((float)(now % length) / length * 6.2831853f));
}`, 'toMs'],
  glide: `void glide(float &value, float target, float perSecond, unsigned long now, unsigned long &last) {
  const float step = fabsf(perSecond) * ((now - last) / 1000.0f);
  last = now;
  if (fabsf(target - value) <= step) value = target;
  else value += target > value ? step : -step;
}`,
  smooth: `void smooth(float &value, float input, float seconds, unsigned long now, unsigned long &last, bool &started) {
  if (!started) {
    started = true;
    value = input;
    last = now;
  }
  const float dt = (now - last) / 1000.0f;
  last = now;
  if (dt > 0) value += (input - value) * (dt / (fmaxf(seconds, 0.0f) + dt));
}`,
  divide: `float divide(float a, float b) {
  return b == 0 ? 0 : a / b;
}`,
  remainder: `float modulo(float a, float b) {
  return b == 0 ? 0 : fmodf(a, b);
}`,
  mapRange: [`float mapRange(float x, float fromLow, float fromHigh, float toLow, float toHigh) {
  const float part = divide(x - fromLow, fromHigh - fromLow);
  return toLow + (toHigh - toLow) * constrain(part, 0.0f, 1.0f);
}`, 'divide'],
  fixedText: `String fixedText(float value, int decimals) {
  if (isnan(value)) return String("?");
  String s(value, (unsigned int)decimals);
  s.trim();
  return s.startsWith("-") && s.toFloat() == 0 ? s.substring(1) : s;
}`,
  toText: [`// Up to 2 decimals, without trailing zeros.
String toText(float value) {
  String s = fixedText(value, 2);
  while (s.indexOf('.') >= 0 && (s.endsWith("0") || s.endsWith("."))) s.remove(s.length() - 1);
  return s;
}`, 'fixedText'],
  readDistance: `// Leaves the last value alone when nothing echoes back.
void readDistance(uint8_t trigPin, uint8_t echoPin, float &cm) {
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);
  const unsigned long echo = pulseIn(echoPin, HIGH, 25000);
  if (echo > 0) cm = echo / 58.0f;
}`,
  hueColor: `uint32_t hueColor(float hue, float brightness) {
  const long degrees = ((long)hue % 360 + 360) % 360;
  return Adafruit_NeoPixel::ColorHSV(degrees * 182, 255, (uint8_t)(constrain(brightness, 0.0f, 1.0f) * 255 + 0.5f));
}`,
  lcdLine: `// Rewrites a line only when it changed.
void lcdLine(LiquidCrystal_I2C &lcd, uint8_t row, const String &text, String &shown) {
  if (text == shown) return;
  shown = text;
  lcd.setCursor(0, row);
  for (unsigned int i = 0; i < 16; i++) lcd.print(i < text.length() ? text[i] : ' ');
}`,
};

// Names that would clash with C++, Arduino or the C library.
const RESERVED = new Set((`alignas and asm auto bitand bitor bool break case catch char class compl concept const continue default delete do double else enum explicit export extern false final float for friend goto if import inline int long module mutable namespace new noexcept not nullptr operator or override private protected public register requires return short signed sizeof static struct switch template this throw true try typedef typeid typename union unsigned using virtual void volatile wchar while xor
setup loop now millis micros delay map random tone min max abs round constrain pow sqrt sin cos tan floor ceil exp log radians degrees bit word byte boolean string yield print write read available
signal time index select pause sleep alarm link remove rename system exit abort kill stat open close send recv bind listen connect accept shutdown pipe fork wait raise clock div free malloc rand gamma beta erf hypot remainder scalb logb trunc rint wave blink every smooth glide divide modulo rising debounce main environ daemon access nice sync times truncate y0 y1 j0 j1 yn jn A0 A1 A2 A3 A4 A5 A6 A7 i t h s
${Object.keys(HELPERS).join(' ')}`).split(/\s+/));

const camel = (s) => {
  const words = String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  const name = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : /^[A-Z0-9]+$/.test(w) ? w.toLowerCase() : w[0].toLowerCase() + w.slice(1))).join('').slice(0, 32);
  return /^[a-z]/i.test(name) ? name : name ? 'n' + name : '';
};
const comment = (s) => String(s).replace(/[\r\n\\]+/g, ' ');

/** With live, the program also tells Wirebench its values over USB and lets it set outputs, see live.js.
 *  Returns { code, ok, problems, libraries, lines } where lines[i] is the key of the node that line i came from. */
export function generate(project, { live = false } = {}) {
  const result = check(project);
  if (!result.ok) return { code: '', ok: false, problems: result.problems, libraries: [], lines: [], id: null };
  const board = BOARDS[project.board];
  const taken = new Set(RESERVED), includes = new Map(), helpers = [];
  const globals = [], setup = [], loop = [];
  const hands = [], values = []; // for the live link: keys of the nodes you can set by hand, and [what, C++] of every value
  let serial = live;

  const unique = (base) => {
    if (live && base.startsWith('live')) base = 'my' + base[0].toUpperCase() + base.slice(1); // those names belong to the live link
    let name = base;
    for (let i = 2; taken.has(name); i++) name = base + i;
    taken.add(name);
    return name;
  };
  const helper = (name) => {
    if (helpers.includes(name)) return;
    if (Array.isArray(HELPERS[name])) helper(HELPERS[name][1]);
    helpers.push(name);
  };

  // An analog output that is also read: the program remembers what it wrote, because the pin itself only shows pulses.
  const duties = new Map();
  for (const [pin, u] of result.pins) if (u.use === 'pwm' && (live || u.readers.length || u.owner?.type === 'mcuPin')) duties.set(pin, unique(`pin${pin}Duty`));

  // Name every output first, so a loop can refer to a node that comes later.
  const names = new Map();
  for (const n of result.sorted) {
    if (n.def.simOnly) continue;
    n.base = unique(camel(n.label) || camel(n.def.codeName ?? n.def.title) || 'node');
    n.stays = n.def.breaks || n.def.global;
    const outs = {};
    for (const p of n.out) outs[p.id] = n.out.length === 1 ? n.base : unique(n.base + camel(p.label.replace(/\(.*?\)/g, '')).replace(/^./, (x) => x.toUpperCase()));
    names.set(n.key, outs);
  }

  for (const n of result.sorted) {
    if (n.def.simOnly) continue;
    const mine = { g: [], s: [], l: [] }, outs = names.get(n.key);
    const cap = (s) => s[0].toUpperCase() + s.slice(1);
    const input = {}, hand = handOf(n, board);
    for (const p of n.in) {
      const f = n.from[p.id];
      if (!f) input[p.id] = literal(valueOf(n, p), p.t);
      else if (f.t === 'bool' && p.t === 'pulse') {
        helper('rising');
        const was = unique(`${n.base}${cap(camel(p.label) || 'in')}Was`), now = unique(`${n.base}${cap(camel(p.label) || 'in')}`);
        mine.g.push(`bool ${was} = false;`);
        mine.l.push(`const bool ${now} = rising(${names.get(f.key)[f.port]}, ${was});`);
        input[p.id] = now;
      } else input[p.id] = convertCpp(names.get(f.key)[f.port], f.t, p.t, helper);
      if (live && p.id === hand?.port) input[p.id] = `${p.t === 'bool' ? 'liveSwitch' : 'liveLevel'}(${hands.push(n.key) - 1}, ${input[p.id]})`;
    }
    if (n.stays) for (const p of n.out) mine.g.push(`${TYPES[p.t].cpp} ${outs[p.id]} = ${p.t === 'text' ? '""' : p.t === 'number' ? '0' : 'false'};`);
    for (const p of n.def.props ?? []) if (p.kind === 'pin' && duties.has(n.props[p.id]) && result.pins.get(n.props[p.id]).owner === n) mine.g.push(`int ${duties.get(n.props[p.id])} = 0;`);
    n.def.cpp({
      i: input, p: n.props, board, helper, q: quote,
      lit: literal,
      wired: (id) => !!n.from[id],
      o: (id) => outs[id],
      out: (id, e) => outs[id] && mine.l.push(n.stays ? `${outs[id]} = ${e};` : `const ${TYPES[n.out.find((p) => p.id === id).t].cpp} ${outs[id]} = ${e};`),
      byHand: (e) => (live ? `liveLevel(${hands.push(n.key) - 1}, ${e})` : e),
      global: (type, suffix, init) => { const v = unique(n.base + suffix); mine.g.push(`${type} ${v} = ${init};`); return v; },
      object: (suffix, make) => { const v = unique(n.base + suffix); mine.g.push(make(v)); return v; },
      temp: (suffix) => unique(n.base + suffix),
      pin: (id) => { const v = unique(n.base + (id === 'pin' ? 'Pin' : cap(id) + 'Pin')); mine.g.unshift(`const uint8_t ${v} = ${n.props[id]};`); return v; },
      duty: (id) => duties.get(n.props[id]), pulled: (id) => result.pins.get(n.props[id]).pulled, shared: (id) => { const { owner } = result.pins.get(n.props[id]); return !!owner && owner !== n; },
      include: (h, lib) => includes.set(h, lib),
      setup: (...x) => mine.s.push(...x), loop: (...x) => mine.l.push(...x),
      serial: () => { serial = true; }, println: (e) => (live ? `livePrint(${e});` : `Serial.println(${e});`),
    });
    for (const p of n.out) if (p.t !== 'pulse') values.push([`${n.key}.${p.id}:${p.t[0]}`, p.t === 'text' ? `liveText(${outs[p.id]})` : outs[p.id], p.t]);
    const title = comment([...n.trail, n.label ? `${n.label} (${n.def.title})` : n.def.title].join(' › '));
    for (const [list, lines] of [[globals, mine.g], [setup, mine.s], [loop, mine.l]]) if (lines.length) list.push({ key: n.key, title, lines });
  }

  if (live) for (const [pin, u] of result.pins) {
    // Pins that an MCU pin node looks at are among the values already.
    if (u.owner?.type === 'mcuPin' || u.readers.length || u.use === 'signal') continue;
    values.push([`#${pin}`, u.use === 'pwm' ? duties.get(pin) : `${u.use === 'analog' ? 'analogRead' : 'digitalRead'}(${pin})`]);
  }

  const code = [], lines = [];
  const put = (s, key = null, indent = '') => { for (const l of s.split('\n')) { code.push(l ? indent + l : ''); lines.push(key); } };
  const libraries = [...new Set([...includes.values()].filter(Boolean))];
  put(`// ${comment(project.name)}`);
  put(`// Made with Wirebench for ${board.name}.`);
  if (libraries.length) put(`// Libraries to install first: ${libraries.join(', ')}`);
  put('');
  if (includes.size) { for (const h of includes.keys()) put(`#include <${h}>`); put(''); }
  for (const b of globals) { put(`// ${b.title}`, b.key); for (const l of b.lines) put(l, b.key); put(''); }
  for (const h of helpers) { put([].concat(HELPERS[h])[0]); put(''); }
  const at = code.length;
  put('void setup() {');
  if (serial) put('Serial.begin(115200);', null, '  ');
  if (live && board.usb) { put('#ifdef LIVE_USB'); put('LIVE_USB.begin();', null, '  '); put('#endif'); }
  for (const b of setup) for (const l of new Set(b.lines)) put(l, b.key, '  ');
  put('}'); put(''); put('void loop() {');
  put('const unsigned long now = millis();', null, '  ');
  if (live) put('liveLink(now);', null, '  ');
  for (const b of loop) { put(''); put(`// ${b.title}`, b.key, '  '); for (const l of b.lines) put(l, b.key, '  '); }
  if (live && values.length) { put(''); put('// Tells Wirebench the values', null, '  '); values.forEach(([, e, t], i) => put(`if (liveTurn(${i})) livePort->println(${e}${t === 'number' ? ', 4' : ''});`, null, '  ')); }
  if (board.family === 'esp32') { put(''); put('delay(1);  // lets the ESP32 do its background work', null, '  '); }
  put('}');
  let id = null;
  if (live) {
    id = liveId(code);
    const more = liveHelpers({ id, board: project.board, hands, values: values.map(([what]) => what) }).split('\n');
    code.splice(at, 0, ...more); lines.splice(at, 0, ...more.map(() => null));
  }
  return { code: code.join('\n') + '\n', ok: true, problems: result.problems, libraries, lines, names, id };
}

export function valueOf(n, p) {
  const v = n.values[p.id] ?? p.v;
  if (p.t === 'number') return Number(v) || 0;
  if (p.t === 'text') return String(v === 0 ? '' : v ?? '');
  return p.t === 'pulse' ? false : v === true || v === 1;
}

export { describe };
