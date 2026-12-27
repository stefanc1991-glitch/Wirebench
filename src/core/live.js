// The live link: a program on the board tells Wirebench its values over USB, and Wirebench can set outputs.
//
// The board says nothing until Wirebench asks, so the Serial Monitor of Arduino IDE stays clean.
// Wirebench sends lines that start with ~ :
//   ~?        who are you? Also lets go of everything that was set by hand
//   ~         I'm still here. Without a word for 3 seconds the board takes its outputs back and falls silent
//   ~2=0.5    set hand 2 to 0.5        ~2-       let go of hand 2
// The board sends lines that start with character 1. Any other line is the program's own text.
//   !1|id|board|hands|values           the answer to ~?, with hands and values separated by commas
//   7:0.5     value 7 is 0.5
import { Simulator } from './sim.js';
import { quote } from './types.js';
import { BOARDS } from './boards.js';
import { handOf } from './nodes.js';

/** Changes when the program does something else, but not when only its name or comments change. */
export function liveId(code) {
  let x = 0x811c9dc5;
  for (const line of code) if (!/^\s*\/\//.test(line)) for (const c of line + '\n') x = Math.imul(x ^ c.codePointAt(0), 0x01000193);
  return (x >>> 0).toString(16).padStart(8, '0');
}

export function liveHelpers({ id, board, hands, values }) {
  const { usb, family } = BOARDS[board], n = Math.max(1, hands.length);
  // Not every Pico core can say how much room it has. Its USB is quick enough to do without.
  const room = family === 'rp2040' ? '' : ' || livePort->availableForWrite() < 48';
  return `// ---- Live link: shows the real values in Wirebench over USB. Says nothing until Wirebench asks. ----
const int liveValues = ${values.length};
bool liveOn = false, liveHeld[${n}];
float liveHand[${n}];
int liveNext = 0;
unsigned long liveHeard = 0, liveRound = 0;
char liveLine[24];
uint8_t liveLength = 0;
Stream *livePort = &Serial;
${usb ? `#if SOC_USB_SERIAL_JTAG_SUPPORTED && !ARDUINO_USB_CDC_ON_BOOT
HWCDC liveUsb;  // the chip's own USB socket, which Serial doesn't use while "USB CDC On Boot" is off
#define LIVE_USB liveUsb
#endif
` : ''}
void liveRelease() {
  for (int i = 0; i < ${n}; i++) liveHeld[i] = false;
}

void liveRead(Stream &port, unsigned long now) {
  while (port.available() > 0) {
    const char c = port.read();
    if (c != '\\n') {
      if (liveLength < sizeof(liveLine) - 1) liveLine[liveLength++] = c;
      continue;
    }
    liveLine[liveLength] = 0;
    liveLength = 0;
    if (liveLine[0] != '~') continue;
    livePort = &port;
    liveOn = true;
    liveHeard = now;
    if (liveLine[1] == '?') {
      liveRelease();
      liveNext = 0;
      port.println(F("\\1" ${quote(`!1|${id}|${board}|${hands.join(',')}|${values.join(',')}`)}));
    } else if (isDigit(liveLine[1])) {
      const int hand = atoi(liveLine + 1);
      const char *value = strchr(liveLine, '=');
      if (hand >= ${n}) continue;
      liveHeld[hand] = value != nullptr;
      if (value) liveHand[hand] = atof(value + 1);
    }
  }
}

void liveLink(unsigned long now) {
  liveRead(Serial, now);
${usb ? `#ifdef LIVE_USB
  liveRead(LIVE_USB, now);
#endif
` : ''}  if (liveOn && now - liveHeard > 3000) {
    liveOn = false;
    liveRelease();
  }
  if (liveNext >= liveValues && now - liveRound >= 40) {
    liveNext = 0;
    liveRound = now;
  }
}

// True when it's this value's turn and there is room to send it.
bool liveTurn(int value) {
  if (!liveOn || value != liveNext${room}) return false;
  liveNext++;
  livePort->print('\\1');
  livePort->print(value);
  livePort->print(':');
  return true;
}

String liveText(const String &text) {
  String line = text.substring(0, 38);
  line.replace('\\n', ' ');
  line.replace('\\r', ' ');
  return line;
}

bool liveSwitch(int hand, bool on) {
  return liveHeld[hand] ? liveHand[hand] != 0 : on;
}

float liveLevel(int hand, float level) {
  return liveHeld[hand] ? liveHand[hand] : level;
}

void livePrint(const String &text) {
  Serial.println(text);
${usb ? `#ifdef LIVE_USB
  LIVE_USB.println(text);
#endif
` : ''}}
// ---- End of the live link ----
`;
}

/** Reads what the board said about itself. Null if this version of Wirebench can't read it. */
export function readHello(text) {
  const [version, id, board, hands, values] = text.split('|');
  if (version !== '1' || values === undefined) return null;
  const list = (s) => (s ? s.split(',') : []);
  return { id, board, hands: list(hands), values: list(values) };
}

const parse = (text, t) => (t === 't' ? text : t === 'b' ? text !== '0' : text === 'nan' ? NaN : text === 'inf' || text === 'ovf' ? Infinity : text === '-inf' || text === '-ovf' ? -Infinity : Number(text));

/** Looks like a running simulation to the rest of the editor, but every value comes from the board. */
export class LiveView extends Simulator {
  constructor(hello, controls, hands) {
    super(controls);
    this.hello = hello;
    this.hands = hands;
    this.raw = new Map(); // '#5' or 'node.port' -> value
  }

  /** What the board sent: { place in the list: text } */
  take(values) {
    for (const [i, text] of Object.entries(values)) {
      const m = /^(#\w+|.+(?=:))(?::(\w))?$/.exec(this.hello.values[i] ?? '');
      if (m) this.raw.set(m[1], parse(text, m[2]));
    }
  }

  /** The raw value of a pin, or null when the board didn't say. */
  read(pin) {
    const u = this.pins.get(pin), max = u?.use === 'pwm' ? 255 : u?.use === 'analog' ? this.adc : 1;
    const node = [u?.owner, ...(u?.readers ?? [])].find((n) => n?.type === 'mcuPin');
    const raw = this.raw.get(`#${pin}`) ?? (node && this.raw.get(`${node.key}.raw`));
    return raw === undefined ? null : { raw, max };
  }

  /** Works out what everything looks like now. Nodes the board doesn't know, because you added them since, stay empty. */
  refresh(now) {
    this.now = now;
    if (!this.ok) return;
    for (const n of this.nodes) {
      if (n.def.simOnly) continue;
      const known = n.out.filter((p) => p.t !== 'pulse');
      for (const p of known) if (this.raw.has(`${n.key}.${p.id}`)) n.m.out[p.id] = this.raw.get(`${n.key}.${p.id}`);
      n.m.absent = known.some((p) => !this.raw.has(`${n.key}.${p.id}`));
    }
    for (const n of this.nodes) {
      const { m } = n, i = {}, wired = n.links.filter((l) => l.f);
      for (const { p, f, src } of n.links) i[p.id] = this.handed(n, p, f ? this.pass(src.out[f.port], f, p) : n.fixed[p.id]);
      m.in = i;
      if (n.def.simOnly) m.absent = false;
      m.absent ||= wired.some((l) => l.src.absent) || (!!handOf(n, this.board) && !this.hello.hands.includes(n.key));
      if (m.absent) { m.show = null; continue; }
      // These only pass on or show what goes in, so their looks follow from the values around them.
      if (n.def.simOnly || n.type === 'mcuPin' || n.def.cat === 'Outputs') {
        const r = n.def.step(i, {}, n.props, { now, adc: this.adc, volts: this.volts, random: this.random, control: (d) => d, print() {}, drive() {}, show: (v) => { m.show = v; }, read: (pin) => this.read(pin) ?? { raw: 0, max: 1 } }, () => true);
        if (n.def.simOnly) Object.assign(m.out, r);
      }
    }
  }

  step() {}
}
