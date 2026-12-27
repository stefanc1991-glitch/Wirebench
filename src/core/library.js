// One place for the UI to get everything about node types from.
import { NODES, CATEGORIES } from './nodes.js';
export * from './graph.js';
export { NODES, CATEGORIES };
export const NODES_BY_CAT = CATEGORIES.flatMap((cat) => Object.entries(NODES).filter(([, d]) => d.cat === cat).map(([type, d]) => ({ type, title: d.title, desc: d.desc, cat, keywords: d.keywords })));
