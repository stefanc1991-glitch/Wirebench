// Ready-made projects. Written for the ESP32-S3; pins are refitted for other boards.
import { emptyProject, tidy } from './graph.js';
import { NODES } from './nodes.js';

/** nodes: id: [type, x, y, { props, values, label }]   wires: "from.port > to.port" */
function make(name, about, nodes, wires, extra = {}) {
  const build = (nodes, wires) => ({
    nodes: Object.entries(nodes).map(([id, [type, x, y, o = {}]]) => ({
      id, type, x, y, ...(o.label ? { label: o.label } : {}),
      props: { ...Object.fromEntries((NODES[type]?.props ?? []).map((p) => [p.id, p.v])), ...o.props }, values: { ...o.values },
    })),
    wires: wires.map((w, i) => { const [a, b] = w.split(' > '); return { id: 'w' + i, from: a.split('.'), to: b.split('.') }; }),
  });
  const project = emptyProject(name);
  Object.assign(project.patches.main, build(nodes, wires));
  for (const [id, p] of Object.entries(extra)) project.patches[id] = { id, name: p.name, desc: p.desc, ...build(p.nodes, p.wires) };
  tidy(project);
  return { name, about, project };
}

export const EXAMPLES = [
  make('Parking sensor', 'More lights and faster beeps as something gets closer', {
    note: ['note', 40, 60, { props: { v: 'Drag the distance slider on the Bench to move the car.' } }],
    dist: ['distance', 40, 170, { label: 'Car distance', props: { trig: '4', echo: '5' } }],
    near: ['formula', 290, 170, { label: 'Closeness', props: { expr: 'max(0, 1 - cm / 100)' } }],
    lights: ['multiply', 560, 40, { label: 'Lights on', values: { b: 8.99 } }],
    hue: ['map', 560, 200, { label: 'Green to red', values: { c: 120, d: 0 } }],
    strip: ['strip', 830, 80, { label: 'Light bar', props: { pin: '6', count: 8 } }],
    gap: ['formula', 290, 340, { label: 'Beep gap', props: { expr: '0.08 + min(cm, 100) / 200' } }],
    pitch: ['formula', 560, 440, { label: 'Pitch', props: { expr: 'cm < 80 ? 1200 : 0' } }],
    beep: ['blink', 830, 270, { label: 'Beeper', values: { a: 0.06 } }],
    buzz: ['buzzer', 1080, 270, { props: { pin: '7' }, values: { freq: 1200 } }],
  }, ['dist.cm > near.cm', 'near.y > lights.a', 'near.y > hue.x', 'hue.y > strip.hue', 'lights.y > strip.lit', 'dist.cm > gap.cm', 'dist.cm > pitch.cm', 'gap.y > beep.b', 'beep.y > buzz.on', 'pitch.y > buzz.freq']),
  make('Blink', 'The classic first program', {
    blink: ['blink', 60, 80], led: ['led', 340, 80, { props: { pin: '4' } }],
  }, ['blink.y > led.on']),
  make('Touch lamp', 'One button switches a lamp that fades softly', {
    btn: ['button', 40, 100, { label: 'Lamp button', props: { pin: '4' } }], tog: ['toggle', 290, 100],
    glide: ['ramp', 540, 100, { label: 'Soft fade', values: { v: 1.2 } }], led: ['dimmer', 800, 100, { label: 'Lamp', props: { pin: '5' } }],
  }, ['btn.press > tog.flip', 'tog.y > glide.to', 'glide.y > led.level']),
  make('Thermostat', 'Keeps a room warm and shows the temperature', {
    dht: ['dht', 40, 100, { label: 'Room', props: { pin: '4' } }], knob: ['analogIn', 40, 270, { label: 'Dial', props: { pin: '5' } }],
    set: ['map', 290, 270, { label: 'Wanted temperature', values: { c: 15, d: 28 } }], hi: ['add', 560, 330, { label: 'Off point', values: { b: 0.5 } }],
    keep: ['thermostat', 820, 200, { label: 'Heating needed' }], heat: ['relay', 1080, 200, { label: 'Heater', props: { pin: '6' } }],
    t1: ['format', 290, 60, { label: 'Room text', props: { unit: ' C' } }], l1: ['join', 560, 40, { label: 'Top line', values: { a: 'Room ' } }],
    t2: ['format', 560, 480, { label: 'Wanted text', props: { unit: ' C' } }], l2: ['join', 820, 440, { label: 'Bottom line', values: { a: 'Set  ' } }],
    lcd: ['lcd', 1080, 380],
  }, ['dht.temp > t1.x', 't1.y > l1.b', 'l1.y > lcd.line1', 'knob.value > set.x', 'set.y > hi.a', 'set.y > keep.lo', 'hi.y > keep.hi', 'dht.temp > keep.x', 'keep.y > heat.on', 'set.y > t2.x', 't2.y > l2.b', 'l2.y > lcd.line2']),
  make('Motion light', 'Light stays on for a while after movement, only when dark', {
    pir: ['digitalIn', 40, 80, { label: 'Motion', props: { pin: '4' } }], ldr: ['analogIn', 40, 230, { label: 'Daylight', props: { pin: '5' } }],
    dark: ['compare', 300, 230, { label: 'Is it dark', props: { op: '<' }, values: { b: 0.4 } }], both: ['and', 560, 100],
    hold: ['hold', 800, 100, { values: { t: 5 } }], led: ['relay', 1050, 100, { label: 'Light', props: { pin: '6' } }],
  }, ['pir.on > both.a', 'ldr.value > dark.a', 'dark.y > both.b', 'both.y > hold.x', 'hold.y > led.on']),
  make('Two servos, one custom node', 'A “Knob servo” node built from others and used twice', {
    a: ['patch:knob', 60, 80, { label: 'Pan', props: { 'k:pin': '4', 's:pin': '5' } }], b: ['patch:knob', 60, 260, { label: 'Tilt', props: { 'k:pin': '6', 's:pin': '7' }, values: { max: 90 } }],
    log: ['join', 340, 140, { values: { a: 'Pan ' } }], ser: ['serial', 600, 140],
  }, ['a.angle > log.b', 'log.y > ser.text'], {
    knob: { name: 'Knob servo', desc: 'A knob that turns a servo, with a limit. Double-click to look inside.', nodes: {
      k: ['analogIn', 40, 60, { label: 'Knob', props: { pin: '4' } }], max: ['in', 40, 210, { label: 'Largest angle', props: { def: 180 } }],
      m: ['multiply', 300, 90, { label: 'Angle' }], f: ['smooth', 540, 90, { values: { t: 0.15 } }], s: ['servo', 800, 60, { props: { pin: '5' } }], angle: ['out', 800, 180, { label: 'Angle' }],
    }, wires: ['k.value > m.a', 'max.y > m.b', 'm.y > f.x', 'f.y > s.angle', 'f.y > angle.x'] },
  }),
];
