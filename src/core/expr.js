// The Formula node's little language. One parse gives both a JS function and a C++ expression,
// so the simulator and the board always agree.
import { f32, literal } from './types.js';

const roundHalfAway = (x) => Math.sign(x) * Math.round(Math.abs(x));
export const safeDiv = (a, b) => (b === 0 ? 0 : a / b);

const FUNCS = {
  min: [2, Math.min, (a, b) => `fminf(${a}, ${b})`],
  max: [2, Math.max, (a, b) => `fmaxf(${a}, ${b})`],
  pow: [2, Math.pow, (a, b) => `powf(${a}, ${b})`],
  abs: [1, Math.abs, (a) => `fabsf(${a})`],
  round: [1, roundHalfAway, (a) => `roundf(${a})`],
  floor: [1, Math.floor, (a) => `floorf(${a})`],
  ceil: [1, Math.ceil, (a) => `ceilf(${a})`],
  sqrt: [1, (a) => Math.sqrt(Math.max(0, a)), (a) => `sqrtf(fmaxf(0.0f, ${a}))`],
  sin: [1, Math.sin, (a) => `sinf(${a})`],
  cos: [1, Math.cos, (a) => `cosf(${a})`],
};
const CONSTS = { pi: Math.PI };
export const functionNames = Object.keys(FUNCS);

function tokenize(src) {
  const out = [];
  const re = /\s*(?:(\d+\.?\d*|\.\d+)|([A-Za-z][A-Za-z0-9]*)|(<=|>=|==|!=|&&|\|\||[-+*/%^()<>,?:!=]))/y;
  let at = 0;
  while (src.slice(at).trim()) {
    re.lastIndex = at;
    const m = re.exec(src);
    if (!m) throw new Error(`I don’t understand “${src.slice(at).trim()[0]}” here`);
    at = re.lastIndex;
    out.push(m[1] ? { num: Number(m[1]) } : m[2] ? { id: m[2] } : { op: m[3] === '=' ? '==' : m[3] });
  }
  return out;
}

const LEVELS = [['||'], ['&&'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', '%']];

/** Returns { vars, run(values), cpp(names, helper) }. Throws with a plain-language message. */
export function parseFormula(src) {
  const t = tokenize(String(src));
  if (!t.length) throw new Error('The formula is empty');
  let p = 0;
  const vars = [];
  const eat = (op) => t[p]?.op === op && (p++, true);
  const need = (op) => { if (!eat(op)) throw new Error(`Missing “${op}”`); };

  function ternary() {
    const c = binary(0);
    if (!eat('?')) return c;
    const a = ternary();
    need(':');
    return { k: 'if', c, a, b: ternary() };
  }
  function binary(level) {
    if (level === LEVELS.length) return unary();
    let a = binary(level + 1);
    while (LEVELS[level].includes(t[p]?.op)) {
      const op = t[p++].op;
      a = { k: 'bin', op, a, b: binary(level + 1) };
    }
    return a;
  }
  function unary() {
    if (eat('-')) return { k: 'neg', a: unary() };
    if (eat('!')) return { k: 'not', a: unary() };
    const a = atom();
    return eat('^') ? { k: 'call', f: 'pow', args: [a, unary()] } : a;
  }
  function atom() {
    const x = t[p++];
    if (!x) throw new Error('The formula stops too early');
    if (x.num !== undefined) return { k: 'num', v: x.num };
    if (x.op === '(') { const e = ternary(); need(')'); return e; }
    if (x.op) throw new Error(`“${x.op}” is in an unexpected place`);
    if (t[p]?.op === '(') {
      if (!Object.hasOwn(FUNCS, x.id)) throw new Error(`There is no function “${x.id}”`);
      p++;
      const args = [ternary()];
      while (eat(',')) args.push(ternary());
      need(')');
      if (args.length !== FUNCS[x.id][0]) throw new Error(`${x.id}() takes ${FUNCS[x.id][0]} value${FUNCS[x.id][0] > 1 ? 's' : ''}`);
      return { k: 'call', f: x.id, args };
    }
    if (Object.hasOwn(CONSTS, x.id)) return { k: 'num', v: CONSTS[x.id] };
    if (!vars.includes(x.id)) vars.push(x.id);
    return { k: 'var', id: x.id };
  }

  const tree = ternary();
  if (p < t.length) throw new Error(`Something extra after the end: “${t[p].op ?? t[p].id ?? t[p].num}”`);
  if (vars.length > 8) throw new Error('A formula can have up to 8 inputs');
  return { vars, run: (v) => evaluate(tree, v), cpp: (names, helper) => emit(tree, names, helper) };
}

function evaluate(e, v) {
  switch (e.k) {
    case 'num': return f32(e.v);
    case 'var': return v[e.id];
    case 'neg': return -evaluate(e.a, v);
    case 'not': return evaluate(e.a, v) === 0 ? 1 : 0;
    case 'if': return evaluate(e.c, v) !== 0 ? evaluate(e.a, v) : evaluate(e.b, v);
    case 'call': return f32(FUNCS[e.f][1](...e.args.map((a) => evaluate(a, v))));
  }
  const a = evaluate(e.a, v), b = evaluate(e.b, v);
  switch (e.op) {
    case '+': return f32(a + b);
    case '-': return f32(a - b);
    case '*': return f32(a * b);
    case '/': return f32(safeDiv(a, b));
    case '%': return b === 0 ? 0 : f32(a % b);
    case '<': return +(a < b);
    case '>': return +(a > b);
    case '<=': return +(a <= b);
    case '>=': return +(a >= b);
    case '==': return +(a === b);
    case '!=': return +(a !== b);
    case '&&': return +(a !== 0 && b !== 0);
    case '||': return +(a !== 0 || b !== 0);
  }
}

function emit(e, names, helper) {
  const go = (x) => emit(x, names, helper);
  switch (e.k) {
    case 'num': return literal(e.v, 'number');
    case 'var': return names[e.id];
    case 'neg': return `(-${go(e.a)})`;
    case 'not': return `(${go(e.a)} == 0 ? 1.0f : 0.0f)`;
    case 'if': return `(${go(e.c)} != 0 ? ${go(e.a)} : ${go(e.b)})`;
    case 'call': return FUNCS[e.f][2](...e.args.map(go));
  }
  const a = go(e.a), b = go(e.b);
  if (e.op === '/') return helper('divide'), `divide(${a}, ${b})`;
  if (e.op === '%') return helper('remainder'), `modulo(${a}, ${b})`;
  if ('+-*'.includes(e.op)) return `(${a} ${e.op} ${b})`;
  if (e.op === '&&' || e.op === '||') return `(${a} != 0 ${e.op} ${b} != 0 ? 1.0f : 0.0f)`;
  return `(${a} ${e.op} ${b} ? 1.0f : 0.0f)`;
}
