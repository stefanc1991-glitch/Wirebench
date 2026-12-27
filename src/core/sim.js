// Runs a project in the browser, one pass of loop() per simulated millisecond.
import { check } from './graph.js';
import { valueOf } from './codegen.js';
import { BOARDS, voltsOf } from './boards.js';
import { handOf } from './nodes.js';
import { TYPES, convert, f32 } from './types.js';

export class Simulator {
  /** controls: Map of node key to what the person has set on the bench (knob position, button down...).
   *  hands: Map of node key to the value an output is set to by hand, instead of what its wire says. */
  constructor(controls = new Map(), random = Math.random, hands = new Map()) {
    this.controls = controls;
    this.hands = hands;
    this.random = random;
    this.now = 0;
    this.memory = new Map();
    this.serial = [];
    this.levels = new Map(); // what outputs put on their pins
    this.ok = false;
  }

  /** Swap in an edited project without losing time or memory, so edits apply while it runs. */
  load(project) {
    const r = check(project);
    this.ok = r.ok;
    this.problems = r.problems;
    if (!r.ok) return r;
    const old = this.memory;
    this.memory = new Map();
    this.adc = BOARDS[project.board].adc;
    this.volts = voltsOf(BOARDS[project.board]);
    this.pins = r.pins;
    this.board = BOARDS[project.board];
    const levels = this.levels; this.levels = new Map();
    for (const [pin, { first, use }] of r.pins) this.levels.set(pin, levels.get(pin) ?? (use === 'digital' && first.props.active === 'low' ? 1 : 0));
    this.nodes = r.sorted.map((n) => {
      const kept = old.get(n.key);
      const m = kept?.type === n.type ? kept : { type: n.type, s: {}, out: {}, was: {}, show: null };
      const out = {};
      for (const p of n.out) out[p.id] = typeof m.out[p.id] === typeof TYPES[p.t].zero ? m.out[p.id] : TYPES[p.t].zero;
      m.out = out;
      this.memory.set(n.key, m);
      return { ...n, m, fixed: Object.fromEntries(n.in.map((p) => { const v = valueOf(n, p); return [p.id, p.t === 'number' ? f32(v) : v]; })) };
    });
    for (const n of this.nodes) n.links = n.in.map((p) => ({ p, f: n.from[p.id], src: n.from[p.id] && this.memory.get(n.from[p.id].key) }));
    return r;
  }

  /** The raw value of a pin right now: 0 or 1, the converter's reading, or 0 to 255 for an analog output. */
  read(pin) {
    const { owner, first, use, pulled } = this.pins.get(pin), set = this.controls.get(first.key);
    if (use === 'pwm') return { raw: this.levels.get(pin), max: 255 };
    if (use === 'analog') return { raw: owner ? Math.round((set ?? owner.def.control.v) * this.adc) : set ?? Math.round(this.adc / 2), max: this.adc };
    if (!owner) return { raw: set ?? (pulled ? 1 : 0), max: 1 };
    if (owner.type === 'button') return { raw: set ? 0 : 1, max: 1 };
    if (owner.type === 'digitalIn') return { raw: !!set === (owner.props.active !== 'low') ? 1 : 0, max: 1 };
    return { raw: this.levels.get(pin), max: 1 };
  }

  pass(v, from, to) { return convert(v, from.t, to.t); }
  /** An input's value, unless you set it by hand. */
  handed(n, p, v) { return this.hands.has(n.key) && handOf(n, this.board)?.port === p.id ? this.hands.get(n.key) : v; }

  step(dt = 1) {
    if (!this.ok) return;
    this.now += dt;
    for (const n of this.nodes) {
      const { m } = n, i = {};
      for (const { p, f, src } of n.links) {
        if (!f) { i[p.id] = this.handed(n, p, n.fixed[p.id]); continue; }
        const v = src.out[f.port];
        if (f.t === 'bool' && p.t === 'pulse') { i[p.id] = v && !m.was[p.id]; m.was[p.id] = v; } else i[p.id] = this.handed(n, p, this.pass(v, f, p));
      }
      m.in = i;
      const r = n.def.step(i, m.s, n.props, {
        now: this.now, adc: this.adc, random: this.random,
        volts: this.volts, read: (pin) => this.read(pin), drive: (pin, raw) => { this.levels.set(pin, raw); },
        control: (d) => this.controls.get(n.key) ?? d,
        show: (v) => { m.show = v; },
        print: (t) => { this.serial.push({ at: this.now, key: n.key, text: t }); if (this.serial.length > 500) this.serial.splice(0, 100); },
      }, (id) => !!n.from[id]);
      for (const p of n.out) {
        m.out[p.id] = p.t === 'number' ? f32(r[p.id]) : r[p.id];
        if (p.t === 'pulse' && r[p.id]) (m.pulsed ??= {})[p.id] = this.now;
      }
    }
  }
}
