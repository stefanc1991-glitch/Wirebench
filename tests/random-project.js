// Makes random but valid projects, for tests.
import { NODES } from '../src/core/nodes.js';
import { emptyProject, createNode, describe, tidy, check, freePin } from '../src/core/graph.js';
import { whyNot } from '../src/core/types.js';

export function rng(seed) { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32; }

const FORMULAS = ['a + b * 2', 'max(a, b) - min(a, 3)', 'a > b ? a : -b', '(x % 7) / y', 'round(x) ^ 2', 'a && b || !c', 'abs(floor(k) - ceil(m))', 'sqrt(p) + sin(q / 40)', '-a / (b - 1)', 'a = b'];

export function randomProject(seed, size = 18, board = 'mega') {
  const r = rng(seed), pick = (a) => a[Math.floor(r() * a.length)];
  const project = emptyProject('Random ' + seed);
  project.board = board;
  const { nodes, wires } = project.patches.main;
  const types = Object.keys(NODES).filter((t) => !NODES[t].simOnly);
  for (let i = 0; i < size; i++) {
    const type = pick(types), node = createNode(project, type, i * 10, 0, { id: 'n' + i });
    if (r() < 0.3) node.label = pick(['Delay', 'my LED', '2 fast', 'Größe', 'int', '??', 'a\\', 'Sum', 'Sum']);
    for (const p of NODES[type].props ?? []) {
      if (p.kind === 'choice') node.props[p.id] = pick(p.options)[0];
      if (p.kind === 'number') node.props[p.id] = Math.round((r() * 60 - 20) * 100) / 100;
      if (p.kind === 'int') node.props[p.id] = p.min + Math.floor(r() * Math.min(9, p.max - p.min));
      if (p.kind === 'bool') node.props[p.id] = r() < 0.5;
      if (p.kind === 'text') node.props[p.id] = pick(['', 'x "q" \\ y', 'ok', '°C']);
      if (p.kind === 'formula') node.props[p.id] = pick(FORMULAS);
    }
    if (type === 'mcuPin') { node.props.pin = ''; node.props.pin = freePin(project, type, NODES.mcuPin.props.find((p) => p.id === 'pin'), node); }
    nodes.push(node);
    for (const p of describe(project, node).in) {
      if (p.t === 'number' && r() < 0.6) node.values[p.id] = Math.round((r() * 12 - 2) * 100) / 100;
      if (p.id === 't' || /second/i.test(p.label)) node.values[p.id] = Math.round(r() * 40) / 100;
    }
  }
  nodes.forEach((node, i) => {
    for (const p of describe(project, node).in) {
      if (r() < 0.2) continue;
      const from = pick(r() < 0.85 ? nodes.slice(0, i) : nodes);
      const o = from && pick(describe(project, from).out);
      if (!o || whyNot(o.t, p.t, p)) continue;
      const w = { id: 'w' + wires.length, from: [from.id, o.id], to: [node.id, p.id] };
      wires.push(w);
      if (check(project).problems.some((x) => /feed back/.test(x.msg))) wires.pop();
    }
  });
  tidy(project);
  return project;
}
