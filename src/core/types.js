// The four kinds of value a wire can carry, and how one becomes another.

export const TYPES = {
  number: { name: 'Number', cpp: 'float', zero: 0 },
  bool: { name: 'On/off', cpp: 'bool', zero: false },
  pulse: { name: 'Pulse', cpp: 'bool', zero: false },
  text: { name: 'Text', cpp: 'String', zero: '' },
};

export const f32 = Math.fround;

/** Returns null when a wire is allowed, or a sentence saying why not and what to do. */
export function whyNot(from, to, port = {}) {
  if (from === to) return null;
  if (to === 'text') return from === 'pulse' ? 'A pulse has no value to show. Count it with a Counter first.' : null;
  if (from === 'text') return 'Text can only go into a text input.';
  if (from === 'number' && to === 'pulse') return 'A number can’t trigger a pulse directly. Use “When it changes” or “Compare”.';
  if (from === 'pulse' && to === 'bool')
    return port.pulseOk ? null : 'A pulse is too short to see. Put a Toggle, Latch or Hold in between.';
  if (from === 'pulse' && to === 'number') return 'A pulse isn’t a number. Count it with a Counter first.';
  return null;
}

/** Number to text, the same way on the board and in the simulator: up to 2 decimals, no trailing zeros. */
export function toText(v, decimals = 2, trim = true) {
  if (Number.isNaN(v)) return '?';
  let s = f32(v).toFixed(decimals);
  if (trim && s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s;
}

export function convert(v, from, to) {
  if (from === to) return v;
  if (to === 'text') return from === 'number' ? toText(v) : v ? 'on' : 'off';
  if (to === 'number') return v ? 1 : 0;
  if (from === 'number') return v !== 0;
  return v;
}

/** Same as convert(), as a C++ expression. bool to pulse needs memory, so codegen handles it. */
export function convertCpp(e, from, to, helper) {
  if (from === to) return e;
  if (to === 'text') return from === 'number' ? (helper('toText'), `toText(${e})`) : `String(${e} ? "on" : "off")`;
  if (to === 'number') return `(${e} ? 1.0f : 0.0f)`;
  if (from === 'number') return `(${e} != 0)`;
  return e;
}

export function literal(v, type) {
  if (type === 'number') {
    const n = f32(Number(v) || 0);
    if (!Number.isFinite(n)) return '0.0f';
    let s = String(Number(n.toPrecision(7)));
    if (!/[.e]/.test(s)) s += '.0';
    return (n < 0 ? `(${s}f)` : `${s}f`);
  }
  if (type === 'text') return `String(${quote(v)})`;
  return v ? 'true' : 'false';
}

export const quote = (v) =>
  '"' + String(v ?? '').replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/[\x00-\x1f]/g, '').replace(/\?\?/g, '?\\?') + '"';
