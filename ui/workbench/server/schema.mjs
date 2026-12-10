// Saarthi settings schemas, after Hyperion's settings service (packages/settings/settings, schemastery):
// a namespace is ONE schema node; the resolved value is schema defaults, then the composition `base`
// (deployment config, e.g. env), then the user section. The same node is sent to the browser so the
// configuration surface renders from it instead of hard-coding rows.
export const S = {
  enum: (values, def) => ({type: 'union', list: values.map(value => ({type: 'const', value})), default: def}),
  int: (min, max, def) => ({type: 'natural', min, max, default: def}),
  string: ({pattern, max = 200, def} = {}) => ({type: 'string', ...(pattern ? {pattern: pattern.source} : {}), max, ...(def !== undefined ? {default: def} : {})}),
  object: dict => ({type: 'object', dict}),
  dict: (inner, keyPattern) => ({type: 'dict', inner, keyPattern: keyPattern.source}),
  list: (inner, max) => ({type: 'array', inner, max}),
  optional: node => ({...node, optional: true}),
};

/** Default value of a node; undefined means "absent". */
export function defaultOf(node) {
  if (node.type === 'object') {
    const out = {};
    for (const [k, n] of Object.entries(node.dict)) { const d = defaultOf(n); if (d !== undefined) out[k] = d; }
    return out;
  }
  if (node.type === 'dict') return {};
  if (node.type === 'array') return node.optional ? undefined : [];
  return node.default;
}

/** Throws Error(path: reason) when `v` does not fit `node`. Absent optional/defaulted leaves are fine. */
export function check(node, v, path = []) {
  const at = path.join('.') || '(root)';
  const fail = why => { throw new Error(`${at}: ${why}`); };
  if (v === undefined) { if (node.optional || node.default !== undefined || ['object', 'dict', 'array'].includes(node.type)) return; fail('required'); }
  switch (node.type) {
    case 'union': if (!node.list.some(c => c.value === v)) fail('not an allowed value'); return;
    case 'natural': if (!Number.isInteger(v) || v < node.min || v > node.max) fail(`whole number ${node.min}-${node.max}`); return;
    case 'string':
      if (typeof v !== 'string' || !v.length || v.length > node.max) fail(`text up to ${node.max} characters`);
      if (node.pattern && !new RegExp(node.pattern).test(v)) fail('wrong format');
      return;
    case 'object':
      if (!v || typeof v !== 'object' || Array.isArray(v)) fail('must be an object');
      for (const k of Object.keys(v)) if (!(k in node.dict)) fail(`unknown field ${k}`);
      for (const [k, n] of Object.entries(node.dict)) check(n, v[k], [...path, k]);
      return;
    case 'dict':
      if (!v || typeof v !== 'object' || Array.isArray(v)) fail('must be an object');
      for (const [k, x] of Object.entries(v)) { if (!new RegExp(node.keyPattern).test(k)) fail(`bad key ${k}`); check(node.inner, x, [...path, k]); }
      return;
    case 'array':
      if (!Array.isArray(v) || v.length > node.max) fail(`list of at most ${node.max}`);
      v.forEach((x, i) => check(node.inner, x, [...path, String(i)]));
      return;
    default: fail('unknown schema node');
  }
}

const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
/** Deep merge for resolution: objects merge key by key, everything else replaces. */
export function merge(a, b) {
  if (!isObj(a) || !isObj(b)) return b === undefined ? a : b;
  const out = {...a};
  for (const [k, v] of Object.entries(b)) out[k] = merge(a[k], v);
  return out;
}
export const getPath = (v, path) => path.reduce((x, k) => (isObj(x) ? x[k] : undefined), v);
export const hasPath = (v, path) => path.length > 0 && isObj(getPath(v, path.slice(0, -1))) && Object.hasOwn(getPath(v, path.slice(0, -1)), path.at(-1));
export function setPath(v, path, value) {
  const root = structuredClone(isObj(v) ? v : {});
  let x = root;
  for (const k of path.slice(0, -1)) { if (!isObj(x[k])) x[k] = {}; x = x[k]; }
  x[path.at(-1)] = structuredClone(value);
  return root;
}
export function unsetPath(v, path) {
  const root = structuredClone(isObj(v) ? v : {});
  const parent = getPath(root, path.slice(0, -1));
  if (isObj(parent)) delete parent[path.at(-1)];
  return root;
}
