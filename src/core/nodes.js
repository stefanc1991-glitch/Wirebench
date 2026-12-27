// The node library. Every node says the same thing twice: step() for the simulator, cpp() for the board.
// tests/host.test.js compiles the generated C++ and checks that the two agree.
//
// step(i, s, p, env) -> outputs    i: inputs, s: this node's memory, p: settings, env: { now, control, show, random, adc }
// cpp(c)                           c: see codegen.js
import { f32, toText } from './types.js';
import { voltsOf } from './boards.js';
import { parseFormula, functionNames, safeDiv } from './expr.js';

const num = (id, label, v = 0) => ({ id, label, t: 'number', v });
const bool = (id, label, v = false, more) => ({ id, label, t: 'bool', v, ...more });
const pulse = (id, label) => ({ id, label, t: 'pulse', v: false });
const text = (id, label, v = '') => ({ id, label, t: 'text', v });
const pin = (cap, label = 'Pin', id = 'pin') => ({ id, label, kind: 'pin', cap });
const choice = (id, label, v, options) => ({ id, label, kind: 'choice', v, options });

export const ms = (s) => (s <= 0 || Number.isNaN(s) ? 0 : Math.trunc(f32(f32(s * 1000) + 0.5)));
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const TYPE_OPTIONS = [['number', 'Number'], ['bool', 'On/off'], ['pulse', 'Pulse'], ['text', 'Text']];

const maths = (title, desc, sym, run, cpp, keywords) => ({
  title, cat: 'Math', desc, keywords, symbol: sym,
  in: [num('a', 'A'), num('b', 'B')], out: [num('y', 'Result')],
  step: (i) => ({ y: run(i.a, i.b) }), cpp: (c) => c.out('y', cpp(c.i.a, c.i.b, c)),
});

const out = (title, desc, keywords) => ({
  title, cat: 'Outputs', desc, keywords,
  in: [bool('on', 'On')], out: [], props: [pin('out'), choice('active', 'Turns on when the pin is', 'high', [['high', 'High'], ['low', 'Low (many C3 boards)']])],
  bench: 'led', hand: { port: 'on' },
  step(i, s, p, env) { env.show({ on: i.on }); env.drive(p.pin, i.on === (p.active !== 'low') ? 1 : 0); return {}; },
  cpp(c) {
    const P = c.pin('pin'), low = c.p.active === 'low';
    c.setup(`pinMode(${P}, OUTPUT);`);
    if (low) c.setup(`digitalWrite(${P}, HIGH);`);
    c.loop(`digitalWrite(${P}, ${c.i.on} ? ${low ? 'LOW : HIGH' : 'HIGH : LOW'});`);
  },
});

/** The two voltages of an MCU pin's analog range, in order and within what the board can do. */
export const pinRange = (p, volts) => [Math.min(p.lo, p.hi), Math.max(p.lo, p.hi)].map((v) => clamp(v, 0, volts));
export const pinReads = (n) => n.type === 'mcuPin' && n.props.dir === 'read';
/** What a node does with its pin: 'digital', 'analog' (reads), 'pwm' (writes) or 'signal' (pulses that mean nothing one by one). */
export const pinUse = (n) => (n.type === 'mcuPin' ? (n.props.signal === 'digital' ? 'digital' : n.props.dir === 'read' ? 'analog' : 'pwm') : { button: 'digital', digitalIn: 'digital', led: 'digital', relay: 'digital', analogIn: 'analog', dimmer: 'pwm' }[n.type] ?? 'signal');
/** The slider of a Dynamic number, usable whatever was filled in. */
export function dialOf(p) {
  const lo = Math.min(p.lo, p.hi), hi = Math.max(p.lo, p.hi), span = hi - lo, auto = 10 ** Math.min(0, Math.floor(Math.log10(span || 1) + 1e-9) - 2);
  return { lo, hi, v: clamp(p.v, lo, hi), step: Math.abs(p.step) || Number(auto.toPrecision(1)) };
}
const analogPin = (n) => n.props.signal === 'analog';
/** The input of an output node that you can set by hand: { port } for on/off, with a range for a number. Null for other nodes. */
export function handOf(n, board) {
  if (n.type !== 'mcuPin') return n.def.hand ?? null;
  if (n.props.dir !== 'write') return null;
  const [min, max] = pinRange(n.props, voltsOf(board));
  return analogPin(n) ? { port: 'volts', min, max, step: 0.01, unit: 'V' } : { port: 'high' };
}

export const NODES = {
  // ---------------------------------------------------------------- Microcontroller
  mcuPin: {
    title: 'MCU pin', cat: 'Microcontroller', keywords: 'microcontroller gpio raw read write input output digital analog pwm adc high low voltage hardware esp32 arduino monitor',
    desc: 'One pin of your microcontroller, live. Digital is high or low. Analog is a voltage between two limits. Read a pin that another node uses and you see what it does.',
    in: (n) => (n.props.dir !== 'write' ? [] : analogPin(n) ? [num('volts', 'Voltage (V)')] : [bool('high', 'High')]),
    out: (n) => (analogPin(n) ? [num('raw', 'Raw value'), num('v', 'Voltage (V)'), ...(n.props.dir === 'read' ? [num('part', 'Within range (0 to 1)')] : [])] : [num('raw', 'Raw value (0 or 1)'), bool('isHigh', 'High')]),
    props: [
      choice('signal', 'Signal', 'digital', [['digital', 'Digital (high or low)'], ['analog', 'Analog (a voltage)']]), choice('dir', 'Direction', 'read', [['read', 'Read (input)'], ['write', 'Write (output)']]), pin('in'),
      { id: 'pull', label: 'Pull-up resistor', kind: 'bool', v: false, when: (n) => !analogPin(n) && n.props.dir === 'read' },
      { id: 'lo', label: 'Lowest voltage', kind: 'number', v: 0, when: analogPin }, { id: 'hi', label: 'Highest voltage', kind: 'number', v: 3.3, when: analogPin },
    ],
    create: (n, board) => { n.props.hi ??= voltsOf(board); }, bench: 'pin',
    sub: (n) => `${analogPin(n) ? 'Analog' : 'Digital'}, ${n.props.dir === 'read' ? 'read' : 'write'}`,
    warn: (n, board) => { const v = voltsOf(board), { lo, hi } = n.props; return !analogPin(n) || (lo >= 0 && hi <= v && lo < hi) ? null : lo >= hi ? 'The lowest voltage has to be below the highest.' : `The pins of this board work between 0 and ${v} V.`; },
    step(i, s, p, env) {
      const V = f32(env.volts), [lo, hi] = pinRange(p, env.volts).map(f32), digital = p.signal === 'digital';
      if (p.dir === 'write') env.drive(p.pin, digital ? +i.high : Math.trunc(f32(f32(f32((Number.isNaN(i.volts) ? lo : clamp(i.volts, lo, hi)) / V) * 255) + 0.5)));
      const { raw, max } = env.read(p.pin);
      if (digital) { env.show({ raw, text: raw ? 'HIGH' : 'LOW' }); return { raw, isHigh: raw > 0 }; }
      const v = f32(raw * f32(V / max)), span = f32(hi - lo);
      env.show({ raw, text: `${toText(v)} V` });
      return { raw, v, part: span > 0 ? clamp(f32(f32(v - lo) / span), 0, 1) : 0 };
    },
    cpp(c) {
      const V = voltsOf(c.board), [lo, hi] = pinRange(c.p, V), num = (v) => c.lit(v, 'number'), digital = c.p.signal === 'digital', P = c.pin('pin'), duty = c.duty('pin');
      const mine = !c.shared('pin'); // another node has set this pin up already, and this one only looks
      const raw = duty ?? (digital ? `digitalRead(${P})` : `analogRead(${P})`), max = duty ? 255 : c.board.adc;
      if (c.p.dir === 'write') {
        c.setup(`pinMode(${P}, OUTPUT);`);
        if (digital) c.loop(`digitalWrite(${P}, ${c.i.high} ? HIGH : LOW);`);
        else c.loop(`${duty} = (int)(fminf(fmaxf(${c.i.volts}, ${num(lo)}), ${num(hi)}) / ${num(V)} * 255.0f + 0.5f);`, `analogWrite(${P}, ${duty});`);
      } else if (digital && mine) c.setup(`pinMode(${P}, ${c.pulled('pin') ? 'INPUT_PULLUP' : 'INPUT'});`);
      c.out('raw', raw);
      if (digital) return c.out('isHigh', `${c.o('raw')} > 0`);
      c.out('v', `${c.o('raw')} * (${num(V)} / ${num(max)})`);
      const span = f32(f32(hi) - f32(lo));
      if (c.p.dir === 'read') c.out('part', span > 0 ? `constrain((${c.o('v')} - ${num(lo)}) / ${num(span)}, 0.0f, 1.0f)` : '0');
    },
  },

  // ---------------------------------------------------------------- Inputs
  button: {
    title: 'Button', cat: 'Inputs', keywords: 'push press key touch',
    desc: 'A push button wired between the pin and GND. Contact bounce is filtered out.',
    in: [], out: [bool('held', 'Held down'), pulse('press', 'Pressed')], props: [pin('pull')], bench: 'button',
    step(i, s, p, env) {
      const raw = !!env.control(false), was = !!s.stable;
      if (raw !== !!s.last) { s.last = raw; s.since = env.now; }
      if (env.now - (s.since ?? 0) >= 20) s.stable = !!s.last;
      return { held: !!s.stable, press: !!s.stable && !was };
    },
    cpp(c) {
      const P = c.pin('pin'), was = c.global('bool', 'Was', 'false'), last = c.global('bool', 'Last', 'false'), since = c.global('unsigned long', 'Since', '0');
      c.helper('debounce');
      c.setup(`pinMode(${P}, INPUT_PULLUP);`);
      c.loop(`const bool ${c.o('held')} = debounce(digitalRead(${P}) == LOW, ${was}, ${last}, ${since});`);
      c.loop(`const bool ${c.o('press')} = rising(${c.o('held')}, ${was});`);
    },
  },
  digitalIn: {
    title: 'Digital sensor', cat: 'Inputs', keywords: 'switch pir motion reed hall digital read door',
    desc: 'Any sensor that is either on or off, such as a motion sensor or a reed switch.',
    in: [], out: [bool('on', 'On')], bench: 'switch',
    props: [pin('in'), choice('active', 'Counts as on when the pin is', 'high', [['high', 'High'], ['low', 'Low (with pull-up)']])],
    step: (i, s, p, env) => ({ on: !!env.control(false) }),
    cpp(c) {
      const P = c.pin('pin', c.p.active === 'low' ? 'pull' : 'in'), low = c.p.active === 'low';
      c.setup(`pinMode(${P}, ${low ? 'INPUT_PULLUP' : 'INPUT'});`);
      c.out('on', `digitalRead(${P}) == ${low ? 'LOW' : 'HIGH'}`);
    },
  },
  analogIn: {
    title: 'Analog sensor', cat: 'Inputs', keywords: 'potentiometer knob light ldr moisture analog read slider',
    desc: 'A knob, light sensor or anything else that gives a varying voltage. Reads 0 to 1.',
    in: [], out: [num('value', 'Value (0 to 1)')], props: [pin('analog')], bench: 'slider', control: { v: 0.5, min: 0, max: 1, step: 0.01, unit: '' },
    step: (i, s, p, env) => ({ value: f32(Math.round(env.control(0.5) * env.adc) / env.adc) }),
    cpp(c) { c.out('value', `analogRead(${c.pin('pin')}) / ${c.board.adc}.0f`); },
  },
  distance: {
    title: 'Distance sensor', cat: 'Inputs', keywords: 'ultrasonic hc-sr04 sonar range parking',
    desc: 'An HC-SR04 ultrasonic sensor. Keeps the last distance when nothing echoes back.',
    in: [], out: [num('cm', 'Distance (cm)')], props: [pin('out', 'Trigger pin', 'trig'), pin('in', 'Echo pin', 'echo')],
    bench: 'slider', control: { v: 60, min: 2, max: 200, step: 1, unit: 'cm' }, global: true,
    warn: (n, board) => board.family !== 'avr' ? 'HC-SR04 sensors powered from 5 V need a voltage divider on Echo for this 3.3 V board.' : null,
    step(i, s, p, env) {
      if (s.at === undefined || env.now - s.at >= 60) { s.at = env.now; s.cm = f32(env.control(60)); }
      return { cm: s.cm };
    },
    cpp(c) {
      const T = c.pin('trig'), E = c.pin('echo'), at = c.global('unsigned long', 'At', '0');
      c.helper('readDistance');
      c.setup(`pinMode(${T}, OUTPUT);`); c.setup(`pinMode(${E}, INPUT);`); c.setup(`${at} = millis() - 60;`);
      c.loop(`if (now - ${at} >= 60) {`, `  ${at} = now;`, `  readDistance(${T}, ${E}, ${c.o('cm')});`, `}`);
    },
  },
  dht: {
    title: 'Temperature & humidity', cat: 'Inputs', keywords: 'dht11 dht22 thermometer weather climate',
    desc: 'A DHT11 or DHT22 sensor, read every 2 seconds.',
    in: [], out: [num('temp', 'Temperature (°C)'), num('hum', 'Humidity (%)')], global: true,
    props: [pin('pull'), choice('model', 'Model', 'DHT22', [['DHT22', 'DHT22'], ['DHT11', 'DHT11']])], bench: 'climate',
    step(i, s, p, env) {
      if (s.at === undefined || env.now - s.at >= 2000) { s.at = env.now; const v = env.control({ temp: 21, hum: 45 }); s.temp = f32(v.temp); s.hum = f32(v.hum); }
      return { temp: s.temp, hum: s.hum };
    },
    cpp(c) {
      const P = c.pin('pin'), at = c.global('unsigned long', 'At', '0');
      c.include('DHT.h', 'DHT sensor library');
      const d = c.object('Sensor', (n) => `DHT ${n}(${P}, ${c.p.model === 'DHT11' ? 'DHT11' : 'DHT22'});`);
      c.setup(`${d}.begin();`); c.setup(`${at} = millis() - 2000;`);
      c.loop(`if (now - ${at} >= 2000) {`, `  ${at} = now;`, `  const float t = ${d}.readTemperature();`, `  const float h = ${d}.readHumidity();`,
        `  if (!isnan(t)) ${c.o('temp')} = t;`, `  if (!isnan(h)) ${c.o('hum')} = h;`, `}`);
    },
  },

  // ---------------------------------------------------------------- Outputs
  led: out('LED', 'Turns an LED on and off.', 'light lamp blink digital write'),
  relay: { ...out('Relay / digital out', 'Switches a relay, a transistor or any other on/off device.', 'digital write pump fan valve'), bench: 'relay' },
  dimmer: {
    title: 'Dimmable LED', cat: 'Outputs', keywords: 'pwm brightness fade analog write light motor speed',
    desc: 'Sets the brightness of an LED, or the speed of a motor through a driver. 0 is off, 1 is full.',
    in: [num('level', 'Level (0 to 1)', 0)], out: [], props: [pin('pwm')], bench: 'led', hand: { port: 'level', min: 0, max: 1, step: 0.01, unit: '' },
    step(i, s, p, env) { env.show({ on: i.level > 0, level: clamp(i.level, 0, 1) }); env.drive(p.pin, Math.trunc(f32(f32(clamp(i.level, 0, 1) * 255) + 0.5)) || 0); return {}; },
    cpp(c) {
      const P = c.pin('pin'), duty = c.duty('pin'), value = `(int)(constrain(${c.i.level}, 0.0f, 1.0f) * 255 + 0.5f)`;
      c.setup(`pinMode(${P}, OUTPUT);`);
      if (duty) c.loop(`${duty} = ${value};`);
      c.loop(`analogWrite(${P}, ${duty ?? value});`);
    },
  },
  servo: {
    title: 'Servo', cat: 'Outputs', keywords: 'motor angle arm',
    desc: 'Turns a hobby servo to an angle between 0° and 180°.',
    in: [num('angle', 'Angle (°)', 90)], out: [], props: [pin('pwm')], pinAny: 'avr', bench: 'servo', hand: { port: 'angle', min: 0, max: 180, step: 1, unit: '°' },
    step(i, s, p, env) { env.show({ angle: Math.trunc(clamp(i.angle, 0, 180)) }); return {}; },
    cpp(c) {
      const P = c.pin('pin');
      c.board.family === 'esp32' ? c.include('ESP32Servo.h', 'ESP32Servo') : c.include('Servo.h', 'Servo');
      const s = c.object('Motor', (n) => `Servo ${n};`), at = c.global('int', 'Angle', '-1');
      c.setup(`${s}.attach(${P});`);
      const a = c.temp('Target');
      c.loop(`const int ${a} = (int)constrain(${c.i.angle}, 0.0f, 180.0f);`, `if (${a} != ${at}) {`, `  ${at} = ${a};`, `  ${s}.write(${a});`, `}`);
    },
  },
  buzzer: {
    title: 'Buzzer', cat: 'Outputs', keywords: 'sound tone beep speaker piezo alarm',
    desc: 'Plays a tone on a passive buzzer while it is on.',
    in: [bool('on', 'On'), num('freq', 'Pitch (Hz)', 880)], out: [], props: [pin('out')], bench: 'buzzer', hand: { port: 'on' },
    step(i, s, p, env) { env.show({ on: i.on && i.freq >= 31, freq: Math.trunc(clamp(i.freq, 0, 20000)) }); return {}; },
    cpp(c) {
      const P = c.pin('pin'), at = c.global('unsigned int', 'Playing', '0'), f = c.temp('Pitch');
      c.setup(`pinMode(${P}, OUTPUT);`);
      c.loop(`const unsigned int ${f} = ${c.i.on} && ${c.i.freq} >= 31 ? (unsigned int)constrain(${c.i.freq}, 0.0f, 20000.0f) : 0;`,
        `if (${f} != ${at}) {`, `  ${at} = ${f};`, `  if (${f}) tone(${P}, ${f});`, `  else noTone(${P});`, `}`);
    },
  },
  strip: {
    title: 'LED strip', cat: 'Outputs', keywords: 'neopixel ws2812 rgb colour color bar meter onboard',
    desc: 'WS2812 / NeoPixel LEDs in one colour. “How many” lights only the first few, like a bar meter. Also works for the colour LED built into many S3 and C3 boards (set Length to 1).',
    in: [num('hue', 'Hue (0 to 360)', 120), num('level', 'Brightness (0 to 1)', 0.3), num('lit', 'How many', 8)], out: [],
    props: [pin('out'), { id: 'count', label: 'Length', kind: 'int', v: 8, min: 1, max: 300 }], bench: 'strip', hand: { port: 'level', min: 0, max: 1, step: 0.01, unit: '' },
    step(i, s, p, env) { env.show({ hue: ((Math.trunc(i.hue) % 360) + 360) % 360, level: clamp(i.level, 0, 1), lit: Math.trunc(clamp(i.lit, 0, p.count)), count: p.count }); return {}; },
    cpp(c) {
      const P = c.pin('pin'), n = c.p.count;
      c.include('Adafruit_NeoPixel.h', 'Adafruit NeoPixel');
      const s = c.object('Leds', (x) => `Adafruit_NeoPixel ${x}(${n}, ${P}, NEO_GRB + NEO_KHZ800);`), was = c.global('uint32_t', 'Color', '0'), litWas = c.global('int', 'Lit', '-1');
      c.helper('hueColor');
      c.setup(`${s}.begin();`); c.setup(`${s}.show();`);
      const k = c.temp('Next'), l = c.temp('Count');
      c.loop(`const uint32_t ${k} = hueColor(${c.i.hue}, ${c.i.level});`, `const int ${l} = (int)constrain(${c.i.lit}, 0.0f, ${n}.0f);`,
        `if (${k} != ${was} || ${l} != ${litWas}) {`, `  ${was} = ${k};`, `  ${litWas} = ${l};`,
        `  for (int i = 0; i < ${n}; i++) ${s}.setPixelColor(i, i < ${l} ? ${k} : 0);`, `  ${s}.show();`, `}`);
    },
  },
  lcd: {
    title: 'LCD 16×2', cat: 'Outputs', keywords: 'display screen i2c liquidcrystal',
    desc: 'A 16×2 character display with an I²C backpack.',
    in: [text('line1', 'Line 1', 'Hello'), text('line2', 'Line 2')], out: [], i2c: true, bench: 'lcd',
    props: [choice('addr', 'Address', '0x27', [['0x27', '0x27'], ['0x3F', '0x3F']])],
    step(i, s, p, env) {
      if (s.at === undefined || env.now - s.at >= 200) { s.at = env.now; s.show = [i.line1, i.line2]; }
      env.show({ lines: s.show });
      return {};
    },
    cpp(c) {
      c.include('Wire.h'); c.include('LiquidCrystal_I2C.h', 'LiquidCrystal I2C (by Frank de Brabander)');
      const d = c.object('Lcd', (n) => `LiquidCrystal_I2C ${n}(${c.p.addr === '0x3F' ? '0x3F' : '0x27'}, 16, 2);`);
      const a = c.global('String', 'Line1', '"\\n"'), b = c.global('String', 'Line2', '"\\n"'), at = c.global('unsigned long', 'At', '0');
      c.helper('lcdLine');
      if (c.board.family === 'esp32') c.setup(`Wire.begin(${c.board.i2c.join(', ')});`);
      c.setup(`${d}.init();`); c.setup(`${d}.backlight();`); c.setup(`${at} = millis() - 200;`);
      c.loop(`if (now - ${at} >= 200) {`, `  ${at} = now;`, `  lcdLine(${d}, 0, ${c.i.line1}, ${a});`, `  lcdLine(${d}, 1, ${c.i.line2}, ${b});`, `}`);
    },
  },
  serial: {
    title: 'Serial print', cat: 'Outputs', keywords: 'log debug monitor console usb',
    desc: 'Writes a line to the Serial Monitor at 115200 baud. Without a “Send” wire it prints when the text changes, at most 10 times a second.',
    in: [text('text', 'Text', 'Hello'), pulse('send', 'Send')], out: [], bench: 'serial',
    step(i, s, p, env, wired) {
      if (wired('send')) { if (i.send) env.print(i.text); }
      else if (i.text !== s.last && (s.at === undefined || env.now - s.at >= 100)) { s.last = i.text; s.at = env.now; env.print(i.text); }
      return {};
    },
    cpp(c) {
      c.serial();
      if (c.wired('send')) return c.loop(`if (${c.i.send}) ${c.println(c.i.text)}`);
      const last = c.global('String', 'Shown', '"\\n"'), at = c.global('unsigned long', 'At', '0'), t = c.temp('Text');
      c.setup(`${at} = millis() - 100;`);
      c.loop(`const String ${t} = ${c.i.text};`, `if (now - ${at} >= 100 && ${t} != ${last}) {`, `  ${at} = now;`, `  ${last} = ${t};`, `  ${c.println(t)}`, `}`);
    },
  },

  // ---------------------------------------------------------------- Values
  number: { title: 'Constant value', cat: 'Values', keywords: 'number fixed', desc: 'A fixed number to use in several places.', in: [], out: [num('y', 'Value')], props: [{ id: 'v', label: 'Value', kind: 'number', v: 1 }], sub: (n) => toText(n.props.v, 4),
    step: (i, s, p) => ({ y: f32(p.v) }), cpp: (c) => c.out('y', c.lit(c.p.v, 'number')) },
  dynamic: {
    title: 'Dynamic number', cat: 'Values', keywords: 'slider variable tune adjust range min max value', desc: 'A number you change with a slider while the program runs, in the simulation or on a connected board. Without Wirebench the board uses the start value.',
    in: [], out: [num('y', 'Value')], bench: 'dial', dial: true, extra: 42,
    props: [{ id: 'lo', label: 'Minimum', kind: 'number', v: 0 }, { id: 'hi', label: 'Maximum', kind: 'number', v: 100 }, { id: 'v', label: 'Start value', kind: 'number', v: 50 }, { id: 'step', label: 'Step (0 = automatic)', kind: 'number', v: 0 }],
    warn: (n) => (n.props.lo >= n.props.hi ? 'The minimum has to be below the maximum.' : n.props.v < n.props.lo || n.props.v > n.props.hi ? 'The start value is outside the minimum and maximum.' : null),
    step(i, s, p, env) { const { lo, hi, v } = dialOf(p); return { y: f32(clamp(env.control(v), lo, hi)) }; },
    cpp: (c) => c.out('y', c.byHand(c.lit(dialOf(c.p).v, 'number'))),
  },
  onoff: { title: 'True / False', cat: 'Values', keywords: 'constant boolean on off', desc: 'A fixed true (on) or false (off).', in: [], out: [bool('y', 'Value')], props: [{ id: 'v', label: 'Value', kind: 'bool', v: true }], sub: (n) => (n.props.v ? 'True' : 'False'),
    step: (i, s, p) => ({ y: !!p.v }), cpp: (c) => c.out('y', c.lit(c.p.v, 'bool')) },
  words: { title: 'String', codeName: 'string value', cat: 'Values', keywords: 'constant text words', desc: 'A fixed piece of text.', in: [], out: [text('y', 'Text')], props: [{ id: 'v', label: 'Text', kind: 'text', v: 'Hello' }], sub: (n) => `“${n.props.v}”`,
    step: (i, s, p) => ({ y: String(p.v) }), cpp: (c) => c.out('y', c.lit(c.p.v, 'text')) },
  join: { title: 'Join text', cat: 'Values', keywords: 'concat append string label', desc: 'Puts pieces of text together, such as “Temp: ” and a number.', in: [text('a', 'First', 'Temp: '), text('b', 'Second'), text('c', 'Third')], out: [text('y', 'Text')],
    step: (i) => ({ y: i.a + i.b + i.c }), cpp: (c) => c.out('y', ['a', 'b', 'c'].map((k) => c.i[k]).filter((e) => e !== 'String("")').join(' + ') || 'String("")') },
  format: { title: 'Format number', cat: 'Values', keywords: 'decimals round string unit', desc: 'Turns a number into text with a fixed number of decimals and a unit.', in: [num('x', 'Number')], out: [text('y', 'Text')],
    props: [{ id: 'dec', label: 'Decimals', kind: 'int', v: 1, min: 0, max: 4 }, { id: 'unit', label: 'Unit', kind: 'text', v: '' }], sub: (n) => toText(1.23456, n.props.dec, false) + n.props.unit,
    step: (i, s, p) => ({ y: toText(i.x, p.dec, false) + p.unit }),
    cpp(c) { c.helper('fixedText'); c.out('y', `fixedText(${c.i.x}, ${c.p.dec})${c.p.unit ? ` + ${c.q(c.p.unit)}` : ''}`); } },

  // ---------------------------------------------------------------- Math
  formula: {
    title: 'Formula', cat: 'Math', keywords: 'expression equation calculate code custom',
    desc: `Type any calculation. Each name you use becomes an input. You can use + - * / % ^, comparisons, a ? b : c, and ${functionNames.join(', ')}.`,
    in: (n) => { try { return parseFormula(n.props.expr).vars.map((v) => num(v, v)); } catch { return []; } },
    out: [num('y', 'Result')], props: [{ id: 'expr', label: 'Formula', kind: 'formula', v: '(a + b) / 2' }], sub: (n) => n.props.expr,
    check: (n) => { try { parseFormula(n.props.expr); } catch (e) { return e.message; } },
    step: (i, s, p) => { if (s.src !== p.expr) { s.src = p.expr; s.f = parseFormula(p.expr); } return { y: s.f.run(i) }; },
    cpp: (c) => { const f = parseFormula(c.p.expr); c.out('y', f.cpp(Object.fromEntries(f.vars.map((v) => [v, c.i[v]])), c.helper).replace(/^\((.*)\)$/, (all, inner) => (balanced(inner) ? inner : all))); },
  },
  add: maths('Add', 'A plus B.', '+', (a, b) => a + b, (a, b) => `${a} + ${b}`, 'sum plus'),
  subtract: maths('Subtract', 'A minus B.', '−', (a, b) => a - b, (a, b) => `${a} - ${b}`, 'minus difference'),
  multiply: maths('Multiply', 'A times B.', '×', (a, b) => a * b, (a, b) => `${a} * ${b}`, 'times product'),
  divide: maths('Divide', 'A divided by B. Dividing by zero gives 0.', '÷', safeDiv, (a, b, c) => (c.helper('divide'), `divide(${a}, ${b})`), 'ratio'),
  smaller: maths('Smaller of', 'Whichever of A and B is smaller.', 'min', Math.min, (a, b) => `fminf(${a}, ${b})`, 'min minimum'),
  larger: maths('Larger of', 'Whichever of A and B is larger.', 'max', Math.max, (a, b) => `fmaxf(${a}, ${b})`, 'max maximum'),
  map: {
    title: 'Map range', cat: 'Math', keywords: 'scale convert remap linear', desc: 'Stretches a value from one range to another, and keeps it inside.',
    in: [num('x', 'Value'), num('a', 'From low', 0), num('b', 'From high', 1), num('c', 'To low', 0), num('d', 'To high', 100)], out: [num('y', 'Result')],
    step: (i) => ({ y: f32(i.c + f32(i.d - i.c) * clamp(f32(safeDiv(f32(i.x - i.a), f32(i.b - i.a))), 0, 1)) }),
    cpp(c) { c.helper('mapRange'); c.out('y', `mapRange(${['x', 'a', 'b', 'c', 'd'].map((k) => c.i[k]).join(', ')})`); },
  },
  clamp: { title: 'Limit', cat: 'Math', keywords: 'clamp constrain min max', desc: 'Keeps a value between two limits.', in: [num('x', 'Value'), num('lo', 'Lowest', 0), num('hi', 'Highest', 1)], out: [num('y', 'Result')],
    step: (i) => ({ y: Math.max(Math.min(i.x, i.hi), i.lo) }), cpp: (c) => c.out('y', `fmaxf(fminf(${c.i.x}, ${c.i.hi}), ${c.i.lo})`) },
  round: { title: 'Round', cat: 'Math', keywords: 'whole integer', desc: 'Rounds to a whole number.', in: [num('x', 'Value')], out: [num('y', 'Result')],
    step: (i) => ({ y: Math.sign(i.x) * Math.round(Math.abs(i.x)) }), cpp: (c) => c.out('y', `roundf(${c.i.x})`) },
  random: {
    title: 'Random number', cat: 'Math', keywords: 'dice chance noise', desc: 'Picks a new whole number each time it is triggered.', in: [pulse('go', 'Pick'), num('lo', 'Lowest', 1), num('hi', 'Highest', 6)], out: [num('y', 'Number')], global: true,
    step(i, s, p, env) { if (i.go) { const a = Math.trunc(i.lo), b = Math.trunc(i.hi); s.y = b < a ? a : a + Math.floor(env.random() * (b - a + 1)); } return { y: s.y ?? 0 }; },
    cpp(c) { if (c.board.family === 'avr') c.setup('randomSeed(analogRead(A0) + micros());'); c.loop(`if (${c.i.go}) ${c.o('y')} = random((long)${c.i.lo}, (long)${c.i.hi} + 1);`); },
  },
  smooth: {
    title: 'Smooth', cat: 'Math', keywords: 'filter average noise low pass', desc: 'Evens out a jumpy reading over the given time.', in: [num('x', 'Value'), num('t', 'Over (seconds)', 0.5)], out: [num('y', 'Smoothed')], breaks: true,
    step(i, s, p, env) {
      if (s.y === undefined) { s.y = i.x; s.at = env.now; }
      const dt = f32((env.now - s.at) / 1000); s.at = env.now;
      if (dt > 0) s.y = f32(s.y + f32(f32(i.x - s.y) * f32(dt / f32(Math.max(i.t, 0) + dt))));
      return { y: s.y };
    },
    cpp(c) {
      const at = c.global('unsigned long', 'At', '0'), on = c.global('bool', 'Started', 'false'), y = c.o('y');
      c.helper('smooth'); c.loop(`smooth(${y}, ${c.i.x}, ${c.i.t}, now, ${at}, ${on});`);
    },
  },

  // ---------------------------------------------------------------- Logic
  compare: {
    title: 'Compare', cat: 'Logic', keywords: 'greater less equal than if threshold', desc: 'On when the comparison is true.', in: [num('a', 'A'), num('b', 'B', 0.5)], out: [bool('y', 'True')],
    props: [choice('op', 'A is', '>', [['>', 'greater than B'], ['<', 'less than B'], ['>=', 'at least B'], ['<=', 'at most B'], ['==', 'equal to B'], ['!=', 'different from B']])],
    sub: (n) => ({ '>': 'A > B', '<': 'A < B', '>=': 'A ≥ B', '<=': 'A ≤ B', '==': 'A = B', '!=': 'A ≠ B' })[n.props.op],
    step(i, s, p) { const { a, b } = i, near = Math.abs(f32(a - b)) < f32(0.001); return { y: { '>': a > b, '<': a < b, '>=': a >= b, '<=': a <= b, '==': near, '!=': !near }[p.op] }; },
    cpp(c) { const { a, b } = c.i, o = c.p.op; c.out('y', o === '==' ? `fabsf(${a} - ${b}) < 0.001f` : o === '!=' ? `!(fabsf(${a} - ${b}) < 0.001f)` : `${a} ${['>', '<', '>=', '<='].includes(o) ? o : '>'} ${b}`); },
  },
  thermostat: {
    title: 'Keep between', cat: 'Logic', keywords: 'hysteresis thermostat threshold schmitt', desc: 'Turns on below the low limit and stays on until the high limit is reached, so it doesn’t flicker.', in: [num('x', 'Value'), num('lo', 'On below', 20), num('hi', 'Off above', 22)], out: [bool('y', 'On')], breaks: true,
    step(i, s) { if (i.x < i.lo) s.y = true; else if (i.x > i.hi) s.y = false; return { y: !!s.y }; },
    cpp(c) { c.loop(`if (${c.i.x} < ${c.i.lo}) ${c.o('y')} = true;`, `else if (${c.i.x} > ${c.i.hi}) ${c.o('y')} = false;`); },
  },
  and: { title: 'And', cat: 'Logic', keywords: 'both all', desc: 'On when both are on.', in: [bool('a', 'A', true, { pulseOk: true }), bool('b', 'B', true, { pulseOk: true })], out: [bool('y', 'Both')], step: (i) => ({ y: i.a && i.b }), cpp: (c) => c.out('y', `${c.i.a} && ${c.i.b}`) },
  or: { title: 'Or', cat: 'Logic', keywords: 'either any', desc: 'On when either is on.', in: [bool('a', 'A', false, { pulseOk: true }), bool('b', 'B', false, { pulseOk: true })], out: [bool('y', 'Either')], step: (i) => ({ y: i.a || i.b }), cpp: (c) => c.out('y', `${c.i.a} || ${c.i.b}`) },
  xor: { title: 'Only one', cat: 'Logic', keywords: 'xor exclusive different', desc: 'On when exactly one of the two is on.', in: [bool('a', 'A'), bool('b', 'B')], out: [bool('y', 'Only one')], step: (i) => ({ y: i.a !== i.b }), cpp: (c) => c.out('y', `${c.i.a} != ${c.i.b}`) },
  not: { title: 'Not', cat: 'Logic', keywords: 'invert opposite flip', desc: 'The opposite: on becomes off.', in: [bool('a', 'In')], out: [bool('y', 'Opposite')], step: (i) => ({ y: !i.a }), cpp: (c) => c.out('y', `!${c.i.a}`) },
  choose: {
    title: 'Choose', cat: 'Logic', keywords: 'if else select switch', desc: 'Passes on one of two values, depending on a condition.', in: (n) => [bool('if', 'If'), { id: 'a', label: 'Then', t: n.props.type, v: n.props.type === 'text' ? 'Yes' : 1 }, { id: 'b', label: 'Otherwise', t: n.props.type, v: n.props.type === 'text' ? 'No' : 0 }],
    out: (n) => [{ id: 'y', label: 'Result', t: n.props.type }], props: [choice('type', 'Kind of value', 'number', [['number', 'Number'], ['text', 'Text']])],
    step: (i) => ({ y: i.if ? i.a : i.b }), cpp: (c) => c.out('y', `${c.i.if} ? ${c.i.a} : ${c.i.b}`),
  },
  edge: {
    title: 'When it turns on', cat: 'Logic', keywords: 'edge rising falling trigger start', desc: 'Sends a pulse at the moment something switches on, off, or either way.', in: [bool('x', 'In')], out: [pulse('p', 'Pulse')], props: [choice('dir', 'Pulse when it turns', 'on', [['on', 'on'], ['off', 'off'], ['both', 'on or off']])], sub: (n) => ({ on: 'Turns on', off: 'Turns off', both: 'Either way' })[n.props.dir],
    step(i, s, p) { const was = !!s.was; s.was = i.x; return { p: i.x !== was && (p.dir === 'both' || (p.dir === 'on') === i.x) }; },
    cpp(c) {
      const was = c.global('bool', 'Was', 'false'), x = c.temp('In'), d = c.p.dir;
      c.loop(`const bool ${x} = ${c.i.x};`); c.out('p', d === 'on' ? `${x} && !${was}` : d === 'off' ? `!${x} && ${was}` : `${x} != ${was}`); c.loop(`${was} = ${x};`);
    },
  },
  change: {
    title: 'When it changes', cat: 'Logic', keywords: 'number different trigger', desc: 'Sends a pulse when a number has moved by at least the given amount.', in: [num('x', 'Value'), num('by', 'By at least', 1)], out: [pulse('p', 'Pulse')],
    step(i, s) { s.was ??= i.x; const go = i.x !== s.was && Math.abs(f32(i.x - s.was)) >= i.by; if (go) s.was = i.x; return { p: go }; },
    cpp(c) { const was = c.global('float', 'Was', '0'), on = c.global('bool', 'Started', 'false'), x = c.temp('In'); c.loop(`const float ${x} = ${c.i.x};`, `if (!${on}) ${was} = ${x};`, `${on} = true;`); c.out('p', `${x} != ${was} && fabsf(${x} - ${was}) >= ${c.i.by}`); c.loop(`if (${c.o('p')}) ${was} = ${x};`); },
  },

  // ---------------------------------------------------------------- Time
  every: {
    title: 'Every', cat: 'Time', keywords: 'timer interval clock tick repeat metronome', desc: 'Sends a pulse again and again at a steady interval.', in: [num('t', 'Seconds', 1), bool('on', 'Running', true)], out: [pulse('p', 'Pulse')],
    step(i, s, p, env) { s.at ??= 0; if (!i.on) { s.at = env.now; return { p: false }; } const go = env.now - s.at >= Math.max(1, ms(i.t)); if (go) s.at = env.now; return { p: go }; },
    cpp(c) { const at = c.global('unsigned long', 'At', '0'); c.helper('every'); c.out('p', `every(${c.i.t}, ${c.i.on}, now, ${at})`); },
  },
  blink: {
    title: 'Blink', cat: 'Time', keywords: 'flash square wave oscillator', desc: 'Switches on and off forever.', in: [num('a', 'Seconds on', 0.5), num('b', 'Seconds off', 0.5)], out: [bool('y', 'On')],
    step(i, s, p, env) {
      s.at ??= 0; const len = ms(s.y ? i.a : i.b); if (!s.go) { s.go = true; s.y = true; s.at = env.now; } else if (env.now - s.at >= len) { s.y = !s.y; s.at = env.now; } return { y: s.y };
    }, breaks: true,
    cpp(c) { const at = c.global('unsigned long', 'At', '0'), on = c.global('bool', 'Started', 'false'); c.helper('blink'); c.loop(`blink(${c.o('y')}, ${c.i.a}, ${c.i.b}, now, ${at}, ${on});`); },
  },
  wave: {
    title: 'Wave', cat: 'Time', keywords: 'sine breathe pulse oscillator lfo', desc: 'A value that glides up and down, like breathing.', in: [num('t', 'Seconds per wave', 2), num('lo', 'Lowest', 0), num('hi', 'Highest', 1)], out: [num('y', 'Value')],
    step(i, s, p, env) { const len = Math.max(1, ms(i.t)); const part = f32(0.5 - 0.5 * f32(Math.cos(f32(f32((env.now % len) / len) * f32(6.2831853))))); return { y: f32(i.lo + f32(f32(i.hi - i.lo) * part)) }; },
    cpp(c) { c.helper('wave'); c.out('y', `wave(${c.i.t}, ${c.i.lo}, ${c.i.hi}, now)`); },
  },
  delay: {
    title: 'Delay', cat: 'Time', keywords: 'wait later postpone', desc: 'Passes a pulse on after some time, without stopping anything else. A new pulse starts the wait again.', in: [pulse('go', 'Start'), num('t', 'Seconds', 1)], out: [pulse('p', 'Done')], breaks: true,
    step(i, s, p, env) { if (i.go) { s.on = true; s.at = env.now; } const done = !!s.on && env.now - s.at >= ms(i.t); if (done) s.on = false; return { p: done }; },
    cpp(c) { const at = c.global('unsigned long', 'At', '0'), on = c.global('bool', 'Waiting', 'false'); c.helper('toMs'); c.loop(`if (${c.i.go}) {`, `  ${on} = true;`, `  ${at} = now;`, `}`, `${c.o('p')} = ${on} && now - ${at} >= toMs(${c.i.t});`, `if (${c.o('p')}) ${on} = false;`); },
  },
  hold: {
    title: 'Hold on', cat: 'Time', keywords: 'timer stretch keep off delay motion', desc: 'Turns on right away and stays on for some time after the input ends.', in: [bool('x', 'Trigger', false, { pulseOk: true }), num('t', 'Stay on (seconds)', 3)], out: [bool('y', 'On')], breaks: true,
    step(i, s, p, env) { if (i.x) { s.y = true; s.at = env.now; } else if (s.y && env.now - s.at >= ms(i.t)) s.y = false; return { y: !!s.y }; },
    cpp(c) { const at = c.global('unsigned long', 'At', '0'), y = c.o('y'); c.helper('toMs'); c.loop(`if (${c.i.x}) {`, `  ${y} = true;`, `  ${at} = now;`, `} else if (${y} && now - ${at} >= toMs(${c.i.t})) {`, `  ${y} = false;`, `}`); },
  },
  ramp: {
    title: 'Glide', cat: 'Time', keywords: 'fade ramp ease slow move transition', desc: 'Moves towards a target at a steady speed instead of jumping.', in: [num('to', 'Target', 1), num('v', 'Change per second', 1)], out: [num('y', 'Value')], breaks: true,
    step(i, s, p, env) { s.at ??= env.now - 1; s.y ??= 0; const d = f32(f32(Math.abs(i.v)) * f32((env.now - s.at) / 1000)); s.at = env.now; s.y = Math.abs(f32(i.to - s.y)) <= d ? i.to : f32(s.y + (i.to > s.y ? d : -d)); return { y: s.y }; },
    cpp(c) { const at = c.global('unsigned long', 'At', '0'); c.helper('glide'); c.setup(`${at} = millis();`); c.loop(`glide(${c.o('y')}, ${c.i.to}, ${c.i.v}, now, ${at});`); },
  },
  uptime: { title: 'Time running', cat: 'Time', keywords: 'millis seconds clock uptime', desc: 'Seconds since the board started.', in: [], out: [num('y', 'Seconds')], step: (i, s, p, env) => ({ y: f32(env.now / 1000) }), cpp: (c) => c.out('y', 'now / 1000.0f') },
  start: { title: 'At start', cat: 'Time', keywords: 'boot setup begin once', desc: 'Sends one pulse when the board starts.', in: [], out: [pulse('p', 'Pulse')], step(i, s) { const go = !s.done; s.done = true; return { p: go }; }, cpp(c) { const d = c.global('bool', 'Done', 'false'); c.out('p', `!${d}`); c.loop(`${d} = true;`); } },

  // ---------------------------------------------------------------- Memory
  toggle: { title: 'Toggle', cat: 'Memory', keywords: 'flip flop switch latch alternate', desc: 'Flips between on and off with each pulse.', in: [pulse('flip', 'Flip'), pulse('off', 'Turn off')], out: [bool('y', 'On')], breaks: true,
    step(i, s) { if (i.flip) s.y = !s.y; if (i.off) s.y = false; return { y: !!s.y }; }, cpp(c) { c.loop(`if (${c.i.flip}) ${c.o('y')} = !${c.o('y')};`); if (c.wired('off')) c.loop(`if (${c.i.off}) ${c.o('y')} = false;`); } },
  latch: { title: 'Latch', cat: 'Memory', keywords: 'set reset remember alarm', desc: 'Turns on with one pulse and off with another. Off wins if both arrive.', in: [pulse('set', 'Turn on'), pulse('reset', 'Turn off')], out: [bool('y', 'On')], breaks: true,
    step(i, s) { if (i.set) s.y = true; if (i.reset) s.y = false; return { y: !!s.y }; }, cpp(c) { c.loop(`if (${c.i.set}) ${c.o('y')} = true;`, `if (${c.i.reset}) ${c.o('y')} = false;`); } },
  counter: {
    title: 'Counter', cat: 'Memory', keywords: 'count steps sequence index score', desc: 'Counts pulses up and down. With “Start over at”, it cycles: 0, 1, 2, 0, 1, 2…', in: [pulse('up', 'Up'), pulse('down', 'Down'), pulse('reset', 'Reset')], out: [num('y', 'Count')], breaks: true,
    props: [{ id: 'wrap', label: 'Start over at (0 = never)', kind: 'int', v: 0, min: 0, max: 100000 }], sub: (n) => (n.props.wrap ? `0 to ${n.props.wrap - 1}` : null),
    step(i, s, p) { let y = s.y ?? 0; if (i.up) y++; if (i.down) y--; if (i.reset) y = 0; if (p.wrap > 0) y = y >= p.wrap ? 0 : y < 0 ? p.wrap - 1 : y; return { y: (s.y = y) }; },
    cpp(c) { const y = c.o('y'), w = c.p.wrap; for (const [k, l] of [['up', `${y} += 1`], ['down', `${y} -= 1`], ['reset', `${y} = 0`]]) if (c.wired(k)) c.loop(`if (${c.i[k]}) ${l};`); if (w > 0) c.loop(`if (${y} >= ${w}) ${y} = 0;`, `if (${y} < 0) ${y} = ${w - 1};`); },
  },
  memory: { title: 'Remember', cat: 'Memory', keywords: 'store sample hold save buffer variable', desc: 'Keeps a number until the next “Store” pulse.', in: [num('x', 'Value'), pulse('go', 'Store')], out: [num('y', 'Stored')], breaks: true, step(i, s) { if (i.go) s.y = i.x; return { y: s.y ?? 0 }; }, cpp: (c) => c.loop(`if (${c.i.go}) ${c.o('y')} = ${c.i.x};`) },

  // ---------------------------------------------------------------- Tools
  watch: { title: 'Watch', cat: 'Tools', keywords: 'plot graph scope debug chart', desc: 'Draws the last few seconds of a value while simulating. Leaves nothing on the board.', in: [num('x', 'Value')], out: [], extra: 64, simOnly: true, step: () => ({}), cpp() {} },
  note: { title: 'Note', cat: 'Tools', keywords: 'comment label text', desc: 'A note to yourself. Doesn’t do anything.', in: [], out: [], props: [{ id: 'v', label: 'Note', kind: 'long', v: 'Double-click to write a note' }], simOnly: true, note: true, step: () => ({}), cpp() {} },
  in: {
    title: 'Input', cat: 'Custom node', keywords: 'terminal parameter', desc: 'Inside a node of your own: adds an input to it.', in: [], out: (n) => [{ id: 'y', label: 'Value', t: n.props.type }], inner: (n) => [{ id: 'x', label: '', t: n.props.type, v: n.props.def }], terminal: true,
    props: [choice('type', 'Kind of value', 'number', TYPE_OPTIONS), { id: 'def', label: 'Normal value', kind: 'number', v: 0 }], step: (i) => ({ y: i.x }), cpp: (c) => c.out('y', c.i.x),
  },
  out: {
    title: 'Output', cat: 'Custom node', keywords: 'terminal result', desc: 'Inside a node of your own: adds an output to it.', in: (n) => [{ id: 'x', label: 'Value', t: n.props.type, v: 0 }], out: [], innerOut: (n) => [{ id: 'y', label: '', t: n.props.type }], terminal: true,
    props: [choice('type', 'Kind of value', 'number', TYPE_OPTIONS)], step: (i) => ({ y: i.x }), cpp: (c) => c.out('y', c.i.x),
  },
};

function balanced(s) { let d = 0; for (const ch of s) { if (ch === '(') d++; if (ch === ')' && --d < 0) return false; } return d === 0; }

export const CATEGORIES = ['Microcontroller', 'Inputs', 'Outputs', 'Logic', 'Time', 'Math', 'Memory', 'Values', 'Tools', 'Custom node'];
