// The parts you can place on the circuit sheet: how each looks and where its pins are.
// Coordinates are for an unturned part around (0, 0). A pin's d is the way its wire leaves: l, r, u or d.
// Pin kinds (k): gnd, power (needs a supply), out (drives its wire), in, 5v (gives a 5 V signal).
import { BOARDS } from './boards.js';

const P = (id, x, y, d, more) => ({ id, name: id, x, y, d, ...more });
const two = (a = 'A', b = 'B') => [P(a, -40, 0, 'l'), P(b, 40, 0, 'r')];
const val = (v, label = 'Value') => ({ id: 'value', label, kind: 'text', v });
const kindOf = (name) => (/^(GND|VSS|VEE)\d?$/.test(name) ? 'gnd' : /^(VCC\d?|VDD|VMOT|5V|V\+)$/.test(name) ? 'power' : undefined);

/** A box with named pins down both sides. Entries: "NAME" or [name, kind]. With dip, pins get numbers like on the real chip. */
function box(left, right, dip = false) {
  const norm = (l) => l.map((p) => (Array.isArray(p) ? { name: p[0], k: p[1] } : { name: p, k: kindOf(p) }));
  const L = norm(left), R = norm(right), long = (l) => Math.max(0, ...l.map((p) => p.name.length));
  const half = Math.max(40, Math.ceil(((long(L) + long(R)) * 8 + 34) / 20) * 10), rows = Math.max(L.length, R.length, 1), h = rows * 20;
  const y = (i) => i * 20 - (rows - 1) * 10;
  const seen = {};
  const id = (n) => { seen[n] = (seen[n] ?? 0) + 1; return seen[n] > 1 ? n + '#' + seen[n] : n; };
  const pins = [...L.map((p, i) => ({ ...p, id: id(p.name), x: -half - 20, y: y(i), d: 'l', inside: true, no: dip ? i + 1 : undefined })), ...R.map((p, i) => ({ ...p, id: id(p.name), x: half + 20, y: y(i), d: 'r', inside: true, no: dip ? L.length + R.length - i : undefined }))];
  return { pins, draw: [['rect', -half, -h / 2, half * 2, h], ...pins.map((p) => ['path', `M${p.x} ${p.y}h${p.d === 'l' ? 20 : -20}`])], bounds: [-half, -h / 2, half, h / 2], box: true };
}
/** A DIP chip: names listed by pin number, 1 to n. */
const dip = (...names) => box(names.slice(0, names.length / 2), names.slice(names.length / 2).reverse(), true);

const chip = (title, desc, shape, more = {}) => ({ title, cat: 'Chips', ref: 'IC', desc, ...shape, ...more });
const module = (title, desc, shape, more = {}) => ({ title, cat: 'Modules', ref: 'M', desc, ...shape, ...more });
const gate = (title, path, bubble, keywords) => ({
  title, cat: 'Logic gates', ref: 'IC', keywords, desc: 'One gate of a logic chip. The chip itself also needs power and ground.',
  pins: [P('A', -50, -10, 'l', { k: 'in' }), P('B', -50, 10, 'l', { k: 'in' }), P('Y', 50, 0, 'r', { k: 'out' })],
  draw: [['path', path], ['path', `M-50-10H-21M-50 10H-21M${bubble ? 33 : 25} 0H50`], ...(bubble ? [['circle', 29, 0, 4]] : [])], bounds: [-28, -20, 33, 20],
});
const ANDS = 'M-21-20H5A20 20 0 0 1 5 20H-21z', ORS = 'M-26-20Q10-20 25 0Q10 20-26 20Q-14 0-26-20z', XORS = ORS + 'M-33-20Q-21 0-33 20';
const ARROWS = 'M4-16l9-10m-5 0h5v5M-7-16l9-10m-5 0h5v5', ARROWS_IN = 'M13-28l-9 10m0-5v5h5M2-28l-9 10m0-5v5h5';
const RES = 'M-40 0H-22M22 0H40M-22-8H22V8H-22z', DIODE = 'M-40 0H40M-12-12V12L12 0zM12-12V12';
const transistor = (title, desc, pins, draw) => ({ title, cat: 'Semiconductors', ref: 'Q', desc, pins, draw, bounds: [-24, -28, 32, 28], props: [val('')] });
const BJT = 'M-40 0H-8M-8-16V16M-8-6L20-20V-40M-8 6L20 20V40', FET = 'M-40 0H-13M-13-14V14M-5-19V-9M-5-5V5M-5 9V19M-5-14H20V-40M-5 14H20V40M-5 0H20V14';
const rail = (title, name, desc, d, draw, bounds) => ({ title, cat: 'Power', rail: name, desc, pins: [P('1', 0, 0, d)], draw, bounds, plain: true });

const QUADS = { '74HC00': 'NAND', '74HC08': 'AND', '74HC32': 'OR', '74HC86': 'XOR' };
const PER_BOARD = new Map();
/** The board the program runs on. It follows the board chosen for the program. */
export function boardPart(board) {
  if (!PER_BOARD.has(board)) {
    const pins = [...BOARDS[board].pins], num = (p) => (p.id[0] === 'A' ? 1000 + Number(p.id.slice(1)) : Number(p.id));
    pins.sort((a, b) => num(a) - num(b));
    const half = Math.ceil(pins.length / 2), sides = [pins.slice(0, half), pins.slice(half)];
    const shape = box([['3V3', 'rail'], ...sides[0].map((p) => [p.name]), ['GND', 'rail']], [['5V', 'rail'], ...sides[1].map((p) => [p.name]), ['GND', 'rail']]);
    for (const p of shape.pins) p.gpio = pins.find((q) => q.name === p.name)?.id;
    PER_BOARD.set(board, { title: BOARDS[board].name, cat: 'Modules', ref: 'IC', desc: 'Your program runs on this board. The pins it can use are in number order, not where they sit on the real board.', ...shape, props: [] });
  }
  return PER_BOARD.get(board);
}

const OTHERS = new Map();
/** A board the program doesn't run on: its pins have the same names, but mean nothing to the program. */
export function otherBoard(board) {
  if (!OTHERS.has(board)) {
    const b = boardPart(board);
    OTHERS.set(board, { ...b, desc: 'A second board, or one you haven’t linked your program to yet.', pins: b.pins.map(({ gpio, k, ...p }) => ({ ...p, k: p.name === 'GND' ? 'gnd' : undefined })) });
  }
  return OTHERS.get(board);
}

/** One 'board' at most: the one that runs the program. Any other is an 'mcu'. linkProgram() in circuit.js swaps them. */
export const PARTS = {
  board: { title: 'Board with the program', cat: 'Modules', board: true, desc: 'The board your program runs on.' },
  mcu: { title: 'Microcontroller board', cat: 'Modules', mcu: true, desc: 'A microcontroller board.', props: [{ id: 'model', label: 'Board', kind: 'choice', v: 'esp32s3', options: Object.entries(BOARDS).map(([id, b]) => [id, b.name]) }] },
  block: { title: 'Circuit block', cat: 'Circuit blocks', ref: 'CB', block: true, keywords: 'group box frame module function ic', desc: 'A box for parts that do one job together. Place parts in it and they move along with it. Give it pins to connect it to the rest.', pins: [], draw: [], bounds: [0, 0, 320, 220] },
  gnd: rail('Ground', 'GND', 'Ground, 0 V. All ground symbols are connected to each other and to the board’s GND, without drawing a wire.', 'u', [['path', 'M0 0V12M-13 12H13M-8 17H8M-3 22H3']], [-13, 0, 13, 22]),
  v33: rail('3.3 V', '3V3', 'The 3.3 V supply. All 3.3 V symbols are connected to each other and to the board’s 3V3 pin.', 'd', [['path', 'M0 0V-12M-11-12H11']], [-14, -30, 14, 0]),
  v5: rail('5 V', '5V', 'The 5 V supply. All 5 V symbols are connected to each other and to the board’s 5V pin.', 'd', [['path', 'M0 0V-12M-11-12H11']], [-14, -30, 14, 0]),
  vcc: rail('VCC', 'VCC', 'A supply of your own, such as a battery or an adapter. All VCC symbols are connected to each other, but not to the board: connect one of them to where the power comes from.', 'd', [['path', 'M0 0V-12M-11-12H11']], [-14, -30, 14, 0]),
  battery: { title: 'Battery', cat: 'Power', ref: 'BT', desc: 'A battery or other supply.', keywords: 'supply lipo adapter', pins: [P('+', -40, 0, 'l'), P('−', 40, 0, 'r')], draw: [['path', 'M-40 0H-5M-5-16V16M5-8V8M5 0H40M-20-16v8M-24-12h8']], bounds: [-26, -18, 12, 18], props: [val('3.7 V')] },
  tag: { title: 'Label', cat: 'Power', keywords: 'net name tag connect', desc: 'Two labels with the same name are connected, without a long wire between them.', pins: [P('1', 0, 0, 'l')], draw: [], tag: true, bounds: [0, -11, 70, 11], plain: true, props: [{ id: 'value', label: 'Name', kind: 'text', v: 'SIGNAL' }, { id: 'dir', label: 'Direction', kind: 'choice', v: 'in', options: [['in', 'Input'], ['out', 'Output']] }] },
  junction: { title: 'Junction', cat: 'Power', keywords: 'node dot split corner', desc: 'A point where wires meet. Also handy as a corner to lead a wire around something.', pins: [P('1', 0, 0, '')], draw: [['dot', 0, 0, 4.5]], bounds: [-7, -7, 7, 7], plain: true },

  resistor: { title: 'Resistor', cat: 'Basic parts', ref: 'R', desc: 'Limits current or divides a voltage.', keywords: 'ohm pull-up', pins: two(), draw: [['path', RES]], bounds: [-22, -9, 22, 9], props: [val('10 kΩ')] },
  capacitor: { title: 'Capacitor', cat: 'Basic parts', ref: 'C', desc: 'A ceramic capacitor. 100 nF close to each chip’s power pins keeps it stable.', keywords: 'ceramic decoupling farad', pins: two(), draw: [['path', 'M-40 0H-5M-5-15V15M5-15V15M5 0H40']], bounds: [-8, -16, 8, 16], props: [val('100 nF')] },
  elco: { title: 'Electrolytic capacitor', cat: 'Basic parts', ref: 'C', desc: 'A larger capacitor with a plus and a minus side.', keywords: 'polarised farad', pins: two('+', '−'), draw: [['path', 'M-40 0H-5M-5-15V15M11-15Q-1 0 11 15M5 0H40M-20-15v8M-24-11h8']], bounds: [-24, -16, 12, 16], props: [val('100 µF')] },
  pot: { title: 'Potentiometer', cat: 'Basic parts', ref: 'RV', desc: 'A knob. The middle pin (W) gives a voltage between its two ends.', keywords: 'variable resistor trimmer knob', pins: [P('A', -40, 0, 'l'), P('B', 40, 0, 'r'), P('W', 0, 40, 'd')], draw: [['path', RES], ['path', 'M0 40V10M-5 16L0 9L5 16']], bounds: [-22, -9, 22, 20], props: [val('10 kΩ')] },
  ldr: { title: 'Light sensor (LDR)', cat: 'Basic parts', ref: 'R', desc: 'A resistor that depends on light. Use it with a fixed resistor to make a voltage.', keywords: 'photoresistor', pins: two(), draw: [['path', RES], ['path', ARROWS_IN]], bounds: [-22, -28, 22, 9], props: [val('LDR')] },
  thermistor: { title: 'Thermistor', cat: 'Basic parts', ref: 'TH', desc: 'A resistor that depends on temperature.', keywords: 'ntc', pins: two(), draw: [['path', RES], ['path', 'M-24 16H-16L16-16']], bounds: [-24, -17, 22, 17], props: [val('10 kΩ NTC')] },
  inductor: { title: 'Inductor', cat: 'Basic parts', ref: 'L', desc: 'A coil.', keywords: 'coil henry', pins: two(), draw: [['path', 'M-40 0H-24a8 8 0 0 1 16 0a8 8 0 0 1 16 0a8 8 0 0 1 16 0H40']], bounds: [-24, -9, 24, 3], props: [val('10 µH')] },
  crystal: { title: 'Crystal', cat: 'Basic parts', ref: 'Y', desc: 'Gives a steady clock.', keywords: 'oscillator quartz', pins: two(), draw: [['path', 'M-40 0H-13M-13-13V13M-7-13H7V13H-7zM13-13V13M13 0H40']], bounds: [-14, -14, 14, 14], props: [val('16 MHz')] },
  fuse: { title: 'Fuse', cat: 'Basic parts', ref: 'F', desc: 'Breaks the circuit when too much current flows.', pins: two(), draw: [['path', 'M-40 0H40M-22-8H22V8H-22z']], bounds: [-22, -9, 22, 9], props: [val('500 mA')] },
  pushbutton: { title: 'Push button', cat: 'Basic parts', ref: 'SW', desc: 'Connects its two pins while pressed.', keywords: 'switch key', pins: two(), draw: [['path', 'M-40 0H-17M17 0H40M-18-11H18M0-11V-20'], ['circle', -14, 0, 3], ['circle', 14, 0, 3]], bounds: [-18, -21, 18, 4] },
  switch: { title: 'Switch', cat: 'Basic parts', ref: 'SW', desc: 'An on/off switch.', keywords: 'toggle slide reed', pins: two(), draw: [['path', 'M-40 0H-17M17 0H40M-12-2L13-14'], ['circle', -14, 0, 3], ['circle', 14, 0, 3]], bounds: [-18, -16, 18, 4] },
  connector: { title: 'Connector', cat: 'Basic parts', ref: 'J', desc: 'A plug, header or terminal block. Name its pins yourself.', keywords: 'header terminal jst', named: ['pins'], props: [val(''), { id: 'pins', label: 'Pins', kind: 'text', v: '1, 2' }] },

  led: { title: 'LED', cat: 'Semiconductors', ref: 'D', desc: 'Lights up when current flows from A to K. It needs a resistor in line.', keywords: 'light', pins: two('A', 'K'), draw: [['fill', 'M-12-12V12L12 0z'], ['path', DIODE], ['path', ARROWS]], bounds: [-14, -28, 14, 13], props: [val('Red', 'Colour')] },
  diode: { title: 'Diode', cat: 'Semiconductors', ref: 'D', desc: 'Lets current through one way, from A to K. Put one across a relay coil or motor.', keywords: 'flyback rectifier', pins: two('A', 'K'), draw: [['path', DIODE]], bounds: [-14, -13, 14, 13], props: [val('1N4148')] },
  zener: { title: 'Zener diode', cat: 'Semiconductors', ref: 'D', desc: 'Holds a fixed voltage.', pins: two('A', 'K'), draw: [['path', 'M-40 0H40M-12-12V12L12 0zM7-16L12-12V12L17 16']], bounds: [-14, -16, 17, 16], props: [val('3.3 V')] },
  npn: { ...transistor('NPN transistor', 'Switches small loads. The base needs a resistor.', [P('B', -40, 0, 'l'), P('C', 20, -40, 'u'), P('E', 20, 40, 'd')], [['path', BJT], ['circle', 4, 0, 27], ['solid', 'M15 18L4 17L9 8z']]), props: [val('2N2222')] },
  pnp: { ...transistor('PNP transistor', 'Switches the plus side of small loads. The base needs a resistor.', [P('B', -40, 0, 'l'), P('E', 20, -40, 'u'), P('C', 20, 40, 'd')], [['path', BJT], ['circle', 4, 0, 27], ['solid', 'M-5-8L6-9L1-17z']]), props: [val('2N3906')] },
  nmos: { ...transistor('N-channel MOSFET', 'Switches motors, strips and other heavier loads. Pick a “logic level” type for 3.3 V boards.', [P('G', -40, 0, 'l'), P('D', 20, -40, 'u'), P('S', 20, 40, 'd')], [['path', FET], ['circle', 4, 0, 27], ['solid', 'M-4 0L5-4V4z']]), props: [val('IRLZ44N')] },
  pmos: { ...transistor('P-channel MOSFET', 'Switches the plus side of a load.', [P('G', -40, 0, 'l'), P('S', 20, -40, 'u'), P('D', 20, 40, 'd')], [['path', 'M-40 0H-13M-13-14V14M-5-19V-9M-5-5V5M-5 9V19M-5-14H20V-40M-5 14H20V40M-5 0H20V-14'], ['circle', 4, 0, 27], ['solid', 'M8 0L-1-4V4z']]), props: [val('IRF9540')] },
  regulator: { title: 'Voltage regulator', cat: 'Semiconductors', ref: 'IC', desc: 'Makes a steady lower voltage, such as 3.3 V from 5 V. Needs capacitors on both sides.', keywords: '7805 ams1117 ldo', ...box([['IN', 'power'], ['GND', 'gnd']], [['OUT']]), props: [val('AMS1117-3.3')] },
  opto: { title: 'Optocoupler', cat: 'Semiconductors', ref: 'IC', desc: 'Passes a signal by light, so two circuits stay apart. The LED side needs a resistor.', keywords: 'pc817 isolation', ...dip('A', 'K', 'E', 'C'), props: [val('PC817')] },

  and: gate('AND gate', ANDS, false, '7408'), or: gate('OR gate', ORS, false, '7432'), xor: gate('XOR gate', XORS, false, '7486'),
  nand: gate('NAND gate', ANDS, true, '7400'), nor: gate('NOR gate', ORS, true, '7402'), xnor: gate('XNOR gate', XORS, true, '74266'),
  not: { ...gate('NOT gate', 'M-21-18V18L25 0z', true, 'inverter 7404'), pins: [P('A', -50, 0, 'l', { k: 'in' }), P('Y', 50, 0, 'r', { k: 'out' })], draw: [['path', 'M-21-18V18L25 0z'], ['path', 'M-50 0H-21M33 0H50'], ['circle', 29, 0, 4]] },
  buffer: { ...gate('Buffer', 'M-21-18V18L25 0z', false, '74125 driver'), pins: [P('A', -50, 0, 'l', { k: 'in' }), P('Y', 50, 0, 'r', { k: 'out' })], draw: [['path', 'M-21-18V18L25 0z'], ['path', 'M-50 0H-21M25 0H50']] },

  quad: chip('Quad gate chip (74HC)', 'Four gates in one 14-pin chip.', dip('1A', '1B', ['1Y', 'out'], '2A', '2B', ['2Y', 'out'], 'GND', ['3Y', 'out'], '3A', '3B', ['4Y', 'out'], '4A', '4B', 'VCC'), { keywords: '7400 7408 7432 7486 nand and or xor', props: [{ id: 'value', label: 'Which one', kind: 'choice', v: '74HC08', options: Object.entries(QUADS).map(([k, v]) => [k, `${k} (${v})`]) }] }),
  hex: chip('Hex inverter (74HC14)', 'Six NOT gates in one 14-pin chip.', dip('1A', ['1Y', 'out'], '2A', ['2Y', 'out'], '3A', ['3Y', 'out'], 'GND', ['4Y', 'out'], '4A', ['5Y', 'out'], '5A', ['6Y', 'out'], '6A', 'VCC'), { keywords: '7404 7414 schmitt not', props: [{ id: 'value', label: 'Which one', kind: 'choice', v: '74HC14', options: [['74HC14', '74HC14'], ['74HC04', '74HC04']] }] }),
  shift: chip('Shift register (74HC595)', 'Eight outputs from three pins.', dip('QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH', 'GND', 'QH′', 'SRCLR', 'SRCLK', 'RCLK', 'OE', 'SER', 'QA', 'VCC'), { props: [val('74HC595')] }),
  mux: chip('Analog multiplexer (CD4051)', 'Reads eight signals through one pin.', dip('Y4', 'Y6', 'Z', 'Y7', 'Y5', 'E', 'VEE', 'VSS', 'C', 'B', 'A', 'Y3', 'Y0', 'Y1', 'Y2', 'VDD'), { props: [val('CD4051')] }),
  timer: chip('Timer (NE555)', 'The classic timer chip.', dip('GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THRES', 'DISCH', 'VCC'), { props: [val('NE555')] }),
  opamp: chip('Dual op-amp (LM358)', 'Two amplifiers for sensor signals.', dip('OUT1', 'IN1−', 'IN1+', 'GND', 'IN2+', 'IN2−', 'OUT2', 'VCC'), { props: [val('LM358')] }),
  hbridge: chip('Motor driver (L293D)', 'Drives two motors both ways. VCC1 is 5 V for the chip, VCC2 is the motor supply.', dip('EN1', 'IN1', 'OUT1', 'GND', 'GND', 'OUT2', 'IN2', 'VCC2', 'EN2', 'IN3', 'OUT3', 'GND', 'GND', 'OUT4', 'IN4', 'VCC1'), { keywords: 'h-bridge', props: [val('L293D')] }),
  darlington: chip('Driver array (ULN2003)', 'Seven strong switches to ground, for relays and stepper motors.', dip('IN1', 'IN2', 'IN3', 'IN4', 'IN5', 'IN6', 'IN7', 'GND', 'COM', 'OUT7', 'OUT6', 'OUT5', 'OUT4', 'OUT3', 'OUT2', 'OUT1'), { keywords: 'stepper relay', props: [val('ULN2003A')] }),
  expander: chip('I²C pin expander (PCF8574)', 'Eight more pins over I²C.', dip('A0', 'A1', 'A2', 'P0', 'P1', 'P2', 'P3', 'GND', 'P4', 'P5', 'P6', 'P7', 'INT', 'SCL', 'SDA', 'VCC'), { props: [val('PCF8574')] }),
  custom: chip('Chip of your own', 'Any chip or module that isn’t in the list. Type its pin names, separated by commas.', {}, { keywords: 'generic ic module other', named: ['left', 'right'], props: [val('My chip', 'Name'), { id: 'left', label: 'Pins on the left', kind: 'text', v: 'VCC, IN, GND' }, { id: 'right', label: 'Pins on the right', kind: 'text', v: 'OUT' }] }),

  ultrasonic: module('Distance sensor (HC-SR04)', 'Runs on 5 V, and so does its Echo signal. On a 3.3 V board, Echo needs two resistors to bring it down.', box(['VCC', 'TRIG', ['ECHO', '5v'], 'GND'], []), { keywords: 'ultrasonic' }),
  dht: module('Temperature sensor (DHT)', 'A DHT11 or DHT22. A bare sensor also needs a 10 kΩ resistor from DATA to the supply.', box(['VCC', 'DATA', 'GND'], []), { keywords: 'humidity', props: [val('DHT22')] }),
  sensor: module('Sensor module', 'Any sensor board with three pins, such as a motion or moisture sensor.', box(['VCC', 'OUT', 'GND'], []), { keywords: 'pir motion moisture hall', props: [val('Sensor', 'Name')] }),
  servo: module('Servo', 'A hobby servo. Give it its own 5 V supply when it moves something heavy.', box(['5V', 'SIG', 'GND'], []), { keywords: 'motor' }),
  relay: module('Relay module', 'A relay on a board that already has its transistor and diode. Mains voltage is dangerous: have that side checked.', box([['VCC', 'power'], 'IN', 'GND'], ['NC', 'COM', 'NO']), { keywords: 'switch' }),
  lcd: module('LCD 16×2 (I²C)', 'A character display with an I²C backpack.', box(['VCC', 'SDA', 'SCL', 'GND'], []), { keywords: 'display screen' }),
  ips154: module('IPS display 1.54″ (ZJY)', 'A 240×240 color display with an ST7789 chip, connected by SPI: SCL is the clock and SDA the data. Give it 3.3 V. BLK is the backlight. Check the pin names printed on yours.', box(['GND', 'VCC', 'SCL', 'SDA', 'RES', 'DC', 'CS', 'BLK'], []), { keywords: 'oled 1.54" zjy tft lcd screen st7789 spi 240x240 color colour' }),
  oled91: module('OLED 0.91″ 128×32', 'A small display with an SSD1306 chip, connected by I²C, usually at address 0x3C. Some makers swap GND and VCC, so check the names printed on yours.', box(['GND', 'VCC', 'SCL', 'SDA'], []), { keywords: '0.91" 32x128 128x32 display screen ssd1306 i2c' }),
  oled96: module('OLED 0.96″ 128×64', 'A small display with an SSD1306 chip, connected by I²C, usually at address 0x3C. Some makers swap GND and VCC, so check the names printed on yours.', box(['GND', 'VCC', 'SCL', 'SDA'], []), { keywords: '0.96" 64x128 128x64 display screen ssd1306 i2c' }),
  rtc: module('Real-time clock (DS3231)', 'Keeps the time on its own battery, connected by I²C at address 0x68. Many of these modules try to charge the battery: a CR2032 can’t be charged, so check yours before you put one in.', box(['32K', 'SQW', 'SCL', 'SDA', 'VCC', 'GND'], []), { keywords: 'rtc time date i2c zs-042' }),
  oled: module('OLED display (I²C)', 'Any other small I²C display.', box(['VCC', 'SDA', 'SCL', 'GND'], []), { keywords: 'screen ssd1306' }),
  strip: module('LED strip (WS2812)', 'NeoPixel LEDs. A long strip needs its own 5 V supply.', box(['5V', 'DIN', 'GND'], [['DOUT']]), { keywords: 'neopixel rgb', props: [{ id: 'value', label: 'Length', kind: 'text', v: '8 LEDs' }] }),
  buzzer: { title: 'Buzzer', cat: 'Modules', ref: 'BZ', desc: 'A passive piezo buzzer.', keywords: 'speaker sound', pins: two('+', '−'), draw: [['path', 'M-40 0H-18M18 0H40M-6-7H0L7-13V13L0 7H-6z'], ['circle', 0, 0, 18]], bounds: [-18, -18, 18, 18] },
  motor: { title: 'DC motor', cat: 'Modules', ref: 'M', desc: 'Needs a driver or a transistor. Never connect it straight to a board pin.', pins: two('1', '2'), draw: [['path', 'M-40 0H-18M18 0H40M-8 8V-8L0 3L8-8V8'], ['circle', 0, 0, 18]], bounds: [-18, -18, 18, 18] },
  levelshift: module('Level shifter', 'Connects 5 V signals to a 3.3 V board. LV is the 3.3 V side, HV the 5 V side.', box([['LV', 'power'], 'LV1', 'LV2', 'LV3', 'LV4', 'GND'], [['HV', 'power'], 'HV1', 'HV2', 'HV3', 'HV4', 'GND']), { keywords: 'logic converter 5v 3.3v' }),
};
export const PART_CATEGORIES = ['Circuit blocks', 'Power', 'Basic parts', 'Semiconductors', 'Logic gates', 'Chips', 'Modules'];
const MCUS = ['esp32s3', 'esp32c3', ...Object.keys(BOARDS).filter((b) => !['esp32s3', 'esp32c3'].includes(b))].map((id) => ({ type: 'mcu:' + id, title: BOARDS[id].name, desc: 'A microcontroller board. Your program can be linked to it.', cat: 'Modules', keywords: 'mcu microcontroller board arduino esp32 ' + id }));
/** What you can pick from. Each board has its own entry, 'mcu:' with the board's id. */
export const PART_LIST = PART_CATEGORIES.flatMap((cat) => [...(cat === 'Modules' ? MCUS : []), ...Object.entries(PARTS).filter(([, d]) => d.cat === cat && !d.board && !d.mcu).map(([type, d]) => ({ type, title: d.title, desc: d.desc, cat, keywords: d.keywords }))]);

/** Heights for the pins on one side: where they were put (at), or else spread out, and never closer than 20. */
function pinHeights(side, h) {
  const spread = side.map((_, i) => Math.round((h * (i + 1)) / (side.length + 1) / 10) * 10), out = [];
  const free = (y) => y >= 20 && y <= h - 10 && !out.some((o) => o !== undefined && Math.abs(o - y) < 20);
  for (const fixed of [true, false]) for (const [i, p] of side.entries()) {
    if ((p.at !== undefined) !== fixed) continue;
    const want = fixed ? Math.max(20, Math.min(h - 10, p.at)) : spread[i];
    for (let k = 0; out[i] === undefined; k += 10) { if (k > h) return spread; out[i] = [want - k, want + k].find(free); }
  }
  return out;
}
/** A circuit block: its corner is at (0, 0). Inputs are on the left and outputs on the right. */
export function blockShape({ w, h, pins }) {
  const sides = ['in', 'out'].map((dir) => pins.filter((p) => p.dir === dir));
  w = Math.max(120, w); h = Math.max(80, h, (Math.max(...sides.map((s) => s.length)) + 1) * 20);
  const heights = sides.map((s) => pinHeights(s, h));
  const both = sides.flatMap((side, right) => side.flatMap(({ id, name, dir }, i) => {
    const y = heights[right][i], edge = right ? w : 0, out = right ? 1 : -1;
    return [{ id, name, dir, x: edge + 20 * out, y, d: right ? 'r' : 'l' }, { id: id + 'i', name, inner: id, x: edge - 20 * out, y, d: right ? 'l' : 'r' }];
  }));
  return { pins: both, bounds: [0, 0, w, h] };
}

const split = (s) => String(s ?? '').split(',').map((x) => x.trim().slice(0, 14)).filter(Boolean).slice(0, 40);
/** Chips whose pins you type yourself. Pins are known by place, so renaming one keeps its wires. */
export function namedShape(def, props) {
  const [l, r] = def.named.map((k) => split(props[k])), shape = box(l, r ?? []);
  shape.pins.forEach((p, i) => { p.id = i < l.length ? `L${i + 1}` : `R${i - l.length + 1}`; });
  return shape;
}
