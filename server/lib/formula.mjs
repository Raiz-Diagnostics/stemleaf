// Formula language for computed columns (formula columns). Own tokenizer, own parser, own evaluator:
// nothing here uses eval, Function or vm. A formula is evaluated over a whole table at once: every sub-expression
// yields one value per row (or one constant), so column functions (zscore, rank, lag, group_mean ...) see the full column.
//
//   Literals      1  2.5  .5  1e-3   "text"  'text'   null   true  false  pi
//   Columns       height   or   [name with spaces]   ([a]]b] for a name containing "]")
//   Operators     ^  (right to left, binds tighter than unary minus)   unary - + !   * / %   + -   < <= > >= == !=   &   |
//   Missing       null propagates through every operator and function; use is_missing(), coalesce() or if() to handle it.
//   Booleans      comparisons and & | ! give 1 or 0 (numbers); a condition is true when it is not 0.
//   Errors        division by zero, log of a non-positive number, sqrt of a negative and any non-finite result give null.
//   Row-wise      if log log10 log2 exp sqrt abs round floor ceil min max is_missing coalesce concat substr upper lower
//                 to_number to_string match cut row n
//   Column-wise   zscore rank lag dif cumsum col_mean col_sd col_median col_min col_max col_sum
//   By group      group_mean group_sd group_n group_median group_zscore
//
// evalFormula(src, table) -> { type: 'continuous' | 'nominal', values, refs }; parse(src) -> AST; errors are FormulaError
// with .pos (0-based character index) and a message that shows the formula with a caret.

export class FormulaError extends Error {
  constructor(msg, pos, src) {
    const p = Math.max(0, Math.min(pos ?? 0, (src ?? '').length));
    super(src != null ? `${msg} (at character ${p + 1})\n  ${src.replace(/\s/g, ' ')}\n  ${' '.repeat(p)}^` : msg);
    this.name = 'FormulaError'; this.pos = p; this.reason = msg;
  }
}

const MAX_LEN = 4000, MAX_DEPTH = 80, MAX_TOKENS = 4000;
// Resource bounds for one evaluation (the evaluator is synchronous, so the bounds are what keep one call from stalling the server).
// A formula costs about (parts x rows) cell operations: 1,900 additions over 200,000 rows took 2.9 s on the reference machine, so 100 million is about 0.8 s.
const MAX_WORK = 100_000_000;
const MAX_CELL_CHARS = 1_000_000;   // one text value built by a formula
const MAX_TEXT_CHARS = 50_000_000;  // all text built by one formula, summed over rows and steps
const MAX_NAME_SHOWN = 40;          // characters of a column name quoted in an error message

// ---------------------------------------------------------------------------------------------- tokenizer
export function tokenize(src) {
  if (typeof src !== 'string') throw new FormulaError('formula must be text', 0, null);
  if (src.length > MAX_LEN) throw new FormulaError(`formula is longer than ${MAX_LEN} characters`, 0, src.slice(0, 60));
  const out = []; let i = 0; const n = src.length;
  const isDigit = (c) => c >= '0' && c <= '9';
  const isIdStart = (c) => /[A-Za-z_]/.test(c) || c > '\u007f';
  const isId = (c) => /[A-Za-z0-9_.]/.test(c) || c > '\u007f';
  while (i < n) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (out.length >= MAX_TOKENS) throw new FormulaError('formula has too many parts', i, src);
    const pos = i;
    if (isDigit(c) || (c === '.' && isDigit(src[i + 1] ?? ''))) {
      let j = i; while (j < n && isDigit(src[j])) j++;
      if (src[j] === '.') { j++; while (j < n && isDigit(src[j])) j++; }
      if ((src[j] === 'e' || src[j] === 'E') && (isDigit(src[j + 1] ?? '') || ((src[j + 1] === '+' || src[j + 1] === '-') && isDigit(src[j + 2] ?? '')))) { j += 2; while (j < n && isDigit(src[j])) j++; }
      if (j < n && isIdStart(src[j])) throw new FormulaError(`a number cannot be followed by letters ('${src.slice(i, j + 1)}')`, i, src);
      out.push({ t: 'num', v: Number(src.slice(i, j)), pos }); i = j; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '';
      for (;;) {
        if (j >= n) throw new FormulaError('text is missing its closing quote', pos, src);
        const d = src[j];
        if (d === '\\') { const e = src[j + 1]; if (e === undefined) throw new FormulaError('text is missing its closing quote', pos, src); s += e === 'n' ? '\n' : e === 't' ? '\t' : e; j += 2; continue; }
        if (d === c) { j++; break; }
        s += d; j++;
      }
      out.push({ t: 'str', v: s, pos }); i = j; continue;
    }
    if (c === '[') {
      let j = i + 1, s = '';
      for (;;) {
        if (j >= n) throw new FormulaError("column name is missing its closing ']'", pos, src);
        if (src[j] === ']') { if (src[j + 1] === ']') { s += ']'; j += 2; continue; } j++; break; }
        s += src[j]; j++;
      }
      if (!s.trim()) throw new FormulaError('empty column name in brackets', pos, src);
      out.push({ t: 'col', v: s, pos }); i = j; continue;
    }
    if (isIdStart(c)) { let j = i; while (j < n && isId(src[j])) j++; out.push({ t: 'id', v: src.slice(i, j), pos }); i = j; continue; }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||', '<>'].includes(two)) { out.push({ t: 'op', v: two === '&&' ? '&' : two === '||' ? '|' : two === '<>' ? '!=' : two, pos }); i += 2; continue; }
    if ('+-*/^%<>&|!(),'.includes(c)) { out.push({ t: 'op', v: c, pos }); i++; continue; }
    if (c === '=') throw new FormulaError("use '==' to compare (a single '=' is not an operator)", pos, src);
    throw new FormulaError(`unexpected character '${c}'`, pos, src);
  }
  out.push({ t: 'end', v: '', pos: n });
  return out;
}

// ---------------------------------------------------------------------------------------------- parser
export function parse(src) {
  const toks = tokenize(src); let p = 0; let depth = 0;
  const peek = () => toks[p];
  const isOp = (v) => toks[p].t === 'op' && toks[p].v === v;
  const fail = (msg, tok = toks[p]) => { throw new FormulaError(msg, tok.pos, src); };
  const describe = (tk) => (tk.t === 'end' ? 'the end of the formula' : tk.t === 'str' ? 'a text value' : tk.t === 'num' ? `the number ${tk.v}` : `'${tk.t === 'col' ? '[' + tk.v + ']' : tk.v}'`);
  const enter = () => { if (++depth > MAX_DEPTH) fail('formula is nested too deeply'); };
  const leave = () => { depth--; };
  function parseOr() {
    let a = parseAnd();
    while (isOp('|')) { const t = toks[p++]; const b = parseAnd(); a = { k: 'bin', op: '|', a, b, pos: t.pos }; }
    return a;
  }
  function parseAnd() {
    let a = parseCmp();
    while (isOp('&')) { const t = toks[p++]; const b = parseCmp(); a = { k: 'bin', op: '&', a, b, pos: t.pos }; }
    return a;
  }
  function parseCmp() {
    const a = parseAdd();
    const CM = ['==', '!=', '<', '<=', '>', '>='];
    if (toks[p].t === 'op' && CM.includes(toks[p].v)) {
      const t = toks[p++]; const b = parseAdd();
      if (toks[p].t === 'op' && CM.includes(toks[p].v)) fail("comparisons cannot be chained; combine them with '&' (for example a < b & b < c)");
      return { k: 'bin', op: t.v, a, b, pos: t.pos };
    }
    return a;
  }
  function parseAdd() {
    let a = parseMul();
    while (isOp('+') || isOp('-')) { const t = toks[p++]; const b = parseMul(); a = { k: 'bin', op: t.v, a, b, pos: t.pos }; }
    return a;
  }
  function parseMul() {
    let a = parseUnary();
    while (isOp('*') || isOp('/') || isOp('%')) { const t = toks[p++]; const b = parseUnary(); a = { k: 'bin', op: t.v, a, b, pos: t.pos }; }
    return a;
  }
  function parseUnary() {
    if (isOp('-') || isOp('+') || isOp('!')) { const t = toks[p++]; enter(); const a = parseUnary(); leave(); return { k: 'un', op: t.v, a, pos: t.pos }; }
    return parsePow();
  }
  function parsePow() {
    const a = parsePrimary();
    if (isOp('^')) { const t = toks[p++]; enter(); const b = parseUnary(); leave(); return { k: 'bin', op: '^', a, b, pos: t.pos }; }
    return a;
  }
  function parsePrimary() {
    const t = toks[p];
    if (t.t === 'num') { p++; return { k: 'num', v: t.v, pos: t.pos }; }
    if (t.t === 'str') { p++; return { k: 'str', v: t.v, pos: t.pos }; }
    if (t.t === 'col') { p++; return { k: 'id', name: t.v, bracket: true, pos: t.pos }; }
    if (t.t === 'id') {
      p++;
      if (isOp('(')) {
        p++; const args = [];
        enter();
        if (!isOp(')')) {
          for (;;) {
            args.push(parseOr());
            if (isOp(',')) { p++; continue; }
            if (isOp(')')) break;
            fail(`expected ',' or ')' in the arguments of ${t.v}(), found ${describe(toks[p])}`);
          }
        }
        leave();
        p++;
        return { k: 'call', name: t.v, args, pos: t.pos };
      }
      return { k: 'id', name: t.v, bracket: false, pos: t.pos };
    }
    if (isOp('(')) {
      p++; enter(); const e = parseOr(); leave();
      if (!isOp(')')) fail(`expected ')' but found ${describe(toks[p])} (the '(' at character ${t.pos + 1} is not closed)`);
      p++; return e;
    }
    if (t.t === 'end') fail('the formula ends where a value was expected');
    fail(`expected a value but found ${describe(t)}`);
  }
  if (toks[0].t === 'end') throw new FormulaError('the formula is empty', 0, src);
  const ast = parseOr();
  if (toks[p].t !== 'end') fail(`unexpected ${describe(toks[p])} after a complete expression (missing operator or comma?)`);
  return ast;
}

/** Names of the columns an AST refers to, given the table's column names (keywords are not columns). */
export function referencedColumns(ast, names) {
  const have = new Set(names); const out = new Set();
  (function walk(n) {
    if (n.k === 'id') { if (have.has(n.name)) out.add(n.name); }
    else if (n.k === 'un') walk(n.a);
    else if (n.k === 'bin') { walk(n.a); walk(n.b); }
    else if (n.k === 'call') n.args.forEach(walk);
  })(ast);
  return [...out];
}

/** Number of nodes in an AST (iterative, so a deep chain cannot overflow the stack). */
function countParts(ast) {
  let n = 0; const stack = [ast];
  while (stack.length) {
    const node = stack.pop(); n++;
    if (node.k === 'un') stack.push(node.a);
    else if (node.k === 'bin') { stack.push(node.a, node.b); }
    else if (node.k === 'call') for (const a of node.args) stack.push(a);
  }
  return n;
}

const KEYWORD_IDS = new Set(['null', 'NA', 'true', 'false', 'pi']);
const BARE_NAME = /^[A-Za-z_\u0080-￿][A-Za-z0-9_.\u0080-￿]*$/;
/** How a column name is written in a formula: bare when that reads back as the same column, otherwise in brackets ("]" doubled). */
export function columnRef(name) {
  return BARE_NAME.test(name) && !KEYWORD_IDS.has(name) ? name : `[${name.replace(/\]/g, ']]')}]`;
}

/**
 * The formula text with every reference to column `from` changed to `to` (a bare name or a [bracketed] name; a function
 * call such as from(x) is not a column and stays). Text literals are left alone. Returns { text, count }; text is the
 * input itself when nothing changed or when the formula does not parse (a stored formula is never made worse).
 */
export function renameInFormula(src, from, to) {
  let toks;
  try { toks = tokenize(src); } catch { return { text: src, count: 0 }; }
  const hits = [];
  toks.forEach((t, i) => {
    if (t.t === 'col' && t.v === from) hits.push({ at: t.pos, len: `[${t.v.replace(/\]/g, ']]')}]`.length });
    else if (t.t === 'id' && t.v === from && !(toks[i + 1]?.t === 'op' && toks[i + 1].v === '(')) hits.push({ at: t.pos, len: t.v.length });
  });
  let out = src; const ref = columnRef(to);
  for (let k = hits.length - 1; k >= 0; k--) out = out.slice(0, hits[k].at) + ref + out.slice(hits[k].at + hits[k].len);
  return { text: out, count: hits.length };
}

/** True when the formula refers to column `name` (same rules as renameInFormula). */
export function formulaMentions(src, name) { return renameInFormula(src, name, name).count > 0; }

// ---------------------------------------------------------------------------------------------- evaluator
const fin = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const fmtNum = (x) => (Number.isInteger(x) ? String(x) : String(Number(x.toPrecision(15))));
const NUM_TEXT = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
const TNAME = { num: 'a number', str: 'text', any: 'a missing value' };

function nearest(name, list) {
  // Only short names are compared: the edit distance is quadratic in the length, and a table can carry thousands of very long names.
  if (name.length > 80) return null;
  const lo = name.toLowerCase(); let best = null, bd = 3;
  for (const c of list) {
    if (c.length > 80) continue;
    if (c.toLowerCase() === lo) return c;
    const a = lo, b = c.toLowerCase(); if (Math.abs(a.length - b.length) > 2) continue;
    const row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) { let prev = row[0]; row[0] = i; for (let j = 1; j <= b.length; j++) { const tmp = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = tmp; } }
    if (row[b.length] < bd) { bd = row[b.length]; best = c; }
  }
  return best;
}

function mean(a) { let s = 0; for (const x of a) s += x; return s / a.length; }
function sd(a) { if (a.length < 2) return null; const m = mean(a); let s = 0; for (const x of a) s += (x - m) * (x - m); return Math.sqrt(s / (a.length - 1)); }
function median(a) { if (!a.length) return null; const b = a.slice().sort((x, y) => x - y); const h = b.length >> 1; return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2; }

/**
 * Evaluate a parsed formula over a table { names, columns, nrow, meta? }. Returns { type: 'num' | 'str' | 'any', values }.
 * `src` is only used to show the formula in error messages.
 */
export function evaluate(ast, table, src = null) {
  const n = table.nrow; const names = table.names;
  const fail = (msg, node) => { throw new FormulaError(msg, node?.pos ?? 0, src); };
  const parts = countParts(ast);
  if (parts * Math.max(n, 1) > MAX_WORK) fail(`this formula (${parts} parts) over ${n} rows is more work than one formula may do (limit ${MAX_WORK / 1e6} million part-rows, about ${Math.floor(MAX_WORK / Math.max(n, 1))} parts at this table size); shorten it, or build it in several columns`, ast);
  let chars = 0;
  const textTooBig = () => fail(`the text this formula builds is too large (limit ${MAX_CELL_CHARS} characters in one value, ${MAX_TEXT_CHARS / 1e6} million in all)`, ast);
  /** Counts the text a step just built (call after building, before keeping it); fails once the total is over the limit. */
  const charge = (vals) => { let s = 0; for (let i = 0; i < vals.length; i++) { const x = vals[i]; if (typeof x === 'string') s += x.length; } chars += s; if (chars > MAX_TEXT_CHARS) textTooBig(); return vals; };
  const C = (t, s) => ({ t, c: true, s, v: null });
  const A = (t, v) => ({ t, c: false, s: null, v });
  const arr = (r) => (r.c ? Array.from({ length: n }, () => r.s) : r.v);
  const at = (r, i) => (r.c ? r.s : r.v[i]);
  const colType = (name) => {
    const m = table.meta?.find((x) => x.name === name);
    if (m) return m.type === 'continuous' ? 'num' : 'str';
    for (const v of table.columns[name]) if (v != null) return typeof v === 'number' ? 'num' : 'str';
    return 'num';
  };
  function zip(a, b, t, f) {
    if (a.c && b.c) return C(t, f(a.s, b.s));
    const out = new Array(n); for (let i = 0; i < n; i++) out[i] = f(at(a, i), at(b, i));
    return A(t, out);
  }
  function map1(a, t, f) {
    if (a.c) return C(t, f(a.s));
    const out = new Array(n); for (let i = 0; i < n; i++) out[i] = f(a.v[i]);
    return A(t, out);
  }
  const needNum = (r, node, what) => { if (r.t === 'str') fail(`${what} needs a number but this is text`, node); };
  const needStr = (r, node, what) => { if (r.t === 'num') fail(`${what} needs text but this is a number`, node); };
  const unify = (a, b, node, what) => {
    if (a === 'any') return b; if (b === 'any') return a;
    if (a !== b) fail(`${what} must give the same kind of value (found ${TNAME[a]} and ${TNAME[b]}); use to_string() or to_number() to convert`, node);
    return a;
  };
  const constNum = (r, node, what, { int = false, min = -Infinity, max = Infinity } = {}) => {
    if (!r.c || typeof r.s !== 'number') fail(`${what} must be a fixed number (not a column)`, node);
    if (int && !Number.isInteger(r.s)) fail(`${what} must be a whole number`, node);
    if (r.s < min || r.s > max) fail(`${what} must be between ${min} and ${max}`, node);
    return r.s;
  };

  const BIN = {
    '+': (x, y) => fin(x + y), '-': (x, y) => fin(x - y), '*': (x, y) => fin(x * y),
    '/': (x, y) => (y === 0 ? null : fin(x / y)), '%': (x, y) => (y === 0 ? null : fin(x - Math.floor(x / y) * y)),
    '^': (x, y) => fin(Math.pow(x, y)),
  };
  const CMP = { '==': (x, y) => x === y, '!=': (x, y) => x !== y, '<': (x, y) => x < y, '<=': (x, y) => x <= y, '>': (x, y) => x > y, '>=': (x, y) => x >= y };

  function groupsOf(g) {
    const m = new Map(); const gv = arr(g);
    for (let i = 0; i < n; i++) { if (gv[i] == null) continue; const k = String(gv[i]); let l = m.get(k); if (!l) m.set(k, l = []); l.push(i); }
    return { m, gv };
  }

  // Row-wise functions take evaluated argument results (a, b, c ...) and return a result.
  const num1 = (f) => (args, node) => { needNum(args[0], node.args[0], `${node.name}()`); return map1(args[0], 'num', (x) => (x == null ? null : fin(f(x)))); };
  const colStat = (f) => (args, node) => {
    needNum(args[0], node.args[0], `${node.name}()`);
    const v = arr(args[0]).filter((x) => x != null); const s = v.length ? f(v) : null;
    return C('num', fin(s));
  };
  const FN = {
    log: { min: 1, max: 1, f: num1((x) => (x > 0 ? Math.log(x) : null)) },
    log10: { min: 1, max: 1, f: num1((x) => (x > 0 ? Math.log10(x) : null)) },
    log2: { min: 1, max: 1, f: num1((x) => (x > 0 ? Math.log2(x) : null)) },
    exp: { min: 1, max: 1, f: num1(Math.exp) },
    sqrt: { min: 1, max: 1, f: num1((x) => (x >= 0 ? Math.sqrt(x) : null)) },
    abs: { min: 1, max: 1, f: num1(Math.abs) },
    floor: { min: 1, max: 1, f: num1(Math.floor) },
    ceil: { min: 1, max: 1, f: num1(Math.ceil) },
    round: { min: 1, max: 2, f: (args, node) => {
      needNum(args[0], node.args[0], 'round()');
      const d = args[1] ? constNum(args[1], node.args[1], 'the digits of round()', { int: true, min: -15, max: 15 }) : 0; const k = Math.pow(10, d);
      return map1(args[0], 'num', (x) => (x == null ? null : fin(Math.sign(x) * Math.round(Math.abs(x) * k) / k)));
    } },
    min: { min: 2, max: 50, f: (args, node) => rowMinMax(args, node, Math.min) },
    max: { min: 2, max: 50, f: (args, node) => rowMinMax(args, node, Math.max) },
    is_missing: { min: 1, max: 1, f: (args) => map1(args[0], 'num', (x) => (x == null ? 1 : 0)) },
    coalesce: { min: 2, max: 50, f: (args, node) => {
      let t = 'any'; args.forEach((a, i) => { t = unify(t, a.t, node.args[i], 'the arguments of coalesce()'); });
      const out = new Array(n); for (let i = 0; i < n; i++) { let v = null; for (const a of args) { const x = at(a, i); if (x != null) { v = x; break; } } out[i] = v; }
      return A(t, out);
    } },
    concat: { min: 2, max: 50, f: (args) => {
      const out = new Array(n);
      for (let i = 0; i < n; i++) { let s = ''; let miss = false; for (const a of args) { const x = at(a, i); if (x == null) { miss = true; break; } s += typeof x === 'number' ? fmtNum(x) : x; if (s.length > MAX_CELL_CHARS) textTooBig(); } out[i] = miss ? null : s; }
      return A('str', charge(out));
    } },
    substr: { min: 2, max: 3, f: (args, node) => {
      needStr(args[0], node.args[0], 'substr()'); needNum(args[1], node.args[1], 'the start of substr()'); if (args[2]) needNum(args[2], node.args[2], 'the length of substr()');
      const out = new Array(n);
      for (let i = 0; i < n; i++) {
        const s = at(args[0], i), st = at(args[1], i), len = args[2] ? at(args[2], i) : Infinity;
        if (s == null || st == null || len == null) { out[i] = null; continue; }
        const from = Math.max(1, Math.floor(st)) - 1; const cnt = Math.max(0, Math.floor(len));
        out[i] = s.substr(from, cnt);
      }
      return A('str', charge(out));
    } },
    upper: { min: 1, max: 1, f: (args, node) => { needStr(args[0], node.args[0], 'upper()'); return map1(args[0], 'str', (x) => (x == null ? null : x.toUpperCase())); } },
    lower: { min: 1, max: 1, f: (args, node) => { needStr(args[0], node.args[0], 'lower()'); return map1(args[0], 'str', (x) => (x == null ? null : x.toLowerCase())); } },
    to_number: { min: 1, max: 1, f: (args) => map1(args[0], 'num', (x) => { if (x == null) return null; if (typeof x === 'number') return x; const s = x.trim().replace(/,/g, ''); return NUM_TEXT.test(s) ? fin(Number(s)) : null; }) },
    to_string: { min: 1, max: 1, f: (args) => map1(args[0], 'str', (x) => (x == null ? null : typeof x === 'number' ? fmtNum(x) : x)) },
    match: { min: 3, max: 50, f: (args, node) => {
      const x = args[0]; const rest = args.slice(1); const pairs = rest.length >> 1; const hasElse = rest.length % 2 === 1;
      const keys = [], vals = []; let t = 'any';
      for (let k = 0; k < pairs; k++) {
        const kn = node.args[1 + 2 * k], vn = node.args[2 + 2 * k]; const kr = rest[2 * k], vr = rest[2 * k + 1];
        if (!kr.c) fail('the values to look for in match() must be fixed (numbers or text), not columns', kn);
        if (x.t !== 'any' && kr.t !== 'any' && kr.t !== x.t) fail(`match() compares a column of ${TNAME[x.t]} with ${TNAME[kr.t]}`, kn);
        keys.push(kr.s); vals.push(vr); t = unify(t, vr.t, vn, 'the results of match()');
      }
      let elseR = null; if (hasElse) { elseR = rest[rest.length - 1]; t = unify(t, elseR.t, node.args[node.args.length - 1], 'the results of match()'); }
      const out = new Array(n);
      for (let i = 0; i < n; i++) {
        const xv = at(x, i); let res = null, done = false;
        if (xv != null) { for (let k = 0; k < pairs; k++) if (keys[k] === xv) { res = at(vals[k], i); done = true; break; } }
        if (!done && xv != null && elseR) res = at(elseR, i);
        out[i] = res;
      }
      return A(t, out);
    } },
    cut: { min: 2, max: 50, f: (args, node) => {
      needNum(args[0], node.args[0], 'cut()');
      const br = args.slice(1).map((r, k) => constNum(r, node.args[1 + k], 'a break point of cut()'));
      for (let k = 1; k < br.length; k++) if (!(br[k] > br[k - 1])) fail('the break points of cut() must increase', node.args[1 + k]);
      const labels = [`< ${fmtNum(br[0])}`]; for (let k = 1; k < br.length; k++) labels.push(`[${fmtNum(br[k - 1])}, ${fmtNum(br[k])})`); labels.push(`>= ${fmtNum(br[br.length - 1])}`);
      return map1(args[0], 'str', (x) => { if (x == null) return null; let k = 0; while (k < br.length && x >= br[k]) k++; return labels[k]; });
    } },
    row: { min: 0, max: 0, f: () => A('num', Array.from({ length: n }, (_, i) => i + 1)) },
    n: { min: 0, max: 0, f: () => C('num', n) },
    // column functions: one value per row, computed from the whole column
    zscore: { min: 1, max: 1, f: (args, node) => {
      needNum(args[0], node.args[0], 'zscore()'); const v = arr(args[0]); const ok = v.filter((x) => x != null); const m = ok.length ? mean(ok) : null; const s = sd(ok);
      return A('num', v.map((x) => (x == null || s == null || s === 0 ? null : fin((x - m) / s))));
    } },
    rank: { min: 1, max: 1, f: (args, node) => {
      needNum(args[0], node.args[0], 'rank()'); const v = arr(args[0]);
      const idx = []; for (let i = 0; i < n; i++) if (v[i] != null) idx.push(i);
      idx.sort((a, b) => v[a] - v[b] || a - b); const out = new Array(n).fill(null);
      for (let s = 0; s < idx.length;) { let e = s; while (e + 1 < idx.length && v[idx[e + 1]] === v[idx[s]]) e++; const r = (s + e) / 2 + 1; for (let k = s; k <= e; k++) out[idx[k]] = r; s = e + 1; }
      return A('num', out);
    } },
    lag: { min: 1, max: 2, f: (args, node) => {
      const k = args[1] ? constNum(args[1], node.args[1], 'the offset of lag()', { int: true, min: -100000, max: 100000 }) : 1; const v = arr(args[0]);
      return A(args[0].t, v.map((_, i) => (i - k >= 0 && i - k < n ? v[i - k] : null)));
    } },
    dif: { min: 1, max: 2, f: (args, node) => {
      needNum(args[0], node.args[0], 'dif()'); const k = args[1] ? constNum(args[1], node.args[1], 'the offset of dif()', { int: true, min: -100000, max: 100000 }) : 1; const v = arr(args[0]);
      return A('num', v.map((x, i) => (x == null || i - k < 0 || i - k >= n || v[i - k] == null ? null : fin(x - v[i - k]))));
    } },
    cumsum: { min: 1, max: 1, f: (args, node) => { needNum(args[0], node.args[0], 'cumsum()'); let s = 0; return A('num', arr(args[0]).map((x) => { if (x == null) return null; s += x; return fin(s); })); } },
    col_mean: { min: 1, max: 1, f: colStat(mean) }, col_sd: { min: 1, max: 1, f: colStat(sd) }, col_median: { min: 1, max: 1, f: colStat(median) },
    col_min: { min: 1, max: 1, f: colStat((v) => v.reduce((a, b) => (b < a ? b : a))) }, col_max: { min: 1, max: 1, f: colStat((v) => v.reduce((a, b) => (b > a ? b : a))) },
    col_sum: { min: 1, max: 1, f: colStat((v) => v.reduce((a, b) => a + b, 0)) },
    // by-group functions: (x, g) one value per row from the rows that share the value of g; a missing g gives null
    group_mean: { min: 2, max: 2, f: grp((v) => mean(v)) }, group_sd: { min: 2, max: 2, f: grp(sd) }, group_median: { min: 2, max: 2, f: grp(median) },
    group_n: { min: 2, max: 2, f: (args) => {
      const { m, gv } = groupsOf(args[1]); const x = arr(args[0]); const cnt = new Map();
      for (const [k, rows] of m) cnt.set(k, rows.filter((i) => x[i] != null).length);
      return A('num', gv.map((g) => (g == null ? null : cnt.get(String(g)))));
    } },
    group_zscore: { min: 2, max: 2, f: (args, node) => {
      needNum(args[0], node.args[0], 'group_zscore()'); const { m, gv } = groupsOf(args[1]); const x = arr(args[0]); const st = new Map();
      for (const [k, rows] of m) { const v = rows.map((i) => x[i]).filter((e) => e != null); st.set(k, v.length ? [mean(v), sd(v)] : [null, null]); }
      return A('num', x.map((e, i) => { const g = gv[i]; if (e == null || g == null) return null; const [mu, s] = st.get(String(g)); return s == null || s === 0 ? null : fin((e - mu) / s); }));
    } },
  };
  function grp(f) {
    return (args, node) => {
      needNum(args[0], node.args[0], `${node.name}()`); const { m, gv } = groupsOf(args[1]); const x = arr(args[0]); const val = new Map();
      for (const [k, rows] of m) { const v = rows.map((i) => x[i]).filter((e) => e != null); val.set(k, v.length ? fin(f(v)) : null); }
      return A('num', gv.map((g) => (g == null ? null : val.get(String(g)))));
    };
  }
  function rowMinMax(args, node, f) {
    args.forEach((a, i) => needNum(a, node.args[i], `${node.name}()`));
    const out = new Array(n); for (let i = 0; i < n; i++) { let v = at(args[0], i); for (let k = 1; k < args.length && v != null; k++) { const x = at(args[k], i); v = x == null ? null : f(v, x); } out[i] = v; }
    return A('num', out);
  }
  const KEYWORDS = { null: () => C('any', null), NA: () => C('any', null), true: () => C('num', 1), false: () => C('num', 0), pi: () => C('num', Math.PI) };

  function ev(node) {
    switch (node.k) {
      case 'num': return C('num', node.v);
      case 'str': return C('str', node.v);
      case 'id': {
        if (Object.prototype.hasOwnProperty.call(table.columns, node.name)) { const t = colType(node.name); return A(t, table.columns[node.name]); }
        if (!node.bracket && Object.prototype.hasOwnProperty.call(KEYWORDS, node.name)) return KEYWORDS[node.name]();
        const sug = nearest(node.name, names);
        const shown = (s) => (s.length > MAX_NAME_SHOWN ? `${s.slice(0, MAX_NAME_SHOWN - 1)}~` : s);
        fail(`unknown column '${shown(node.name)}'${sug ? ` (did you mean '${shown(sug)}'?)` : ''}; the columns are: ${names.slice(0, 40).map(shown).join(', ')}${names.length > 40 ? ', ...' : ''}`, node);
        return null;
      }
      case 'un': {
        const a = ev(node.a);
        if (node.op === '!') { needNum(a, node.a, "'!'"); return map1(a, 'num', (x) => (x == null ? null : x === 0 ? 1 : 0)); }
        needNum(a, node.a, `unary '${node.op}'`);
        return node.op === '-' ? map1(a, 'num', (x) => (x == null ? null : -x)) : a;
      }
      case 'bin': {
        const a = ev(node.a), b = ev(node.b); const op = node.op;
        if (op in BIN) {
          if (op === '+' && a.t === 'str' && b.t === 'str') {
            const r = zip(a, b, 'str', (x, y) => { if (x == null || y == null) return null; if (x.length + y.length > MAX_CELL_CHARS) textTooBig(); return x + y; });
            if (!r.c) charge(r.v);
            return r;
          }
          if (a.t === 'str' || b.t === 'str') fail(op === '+' ? "'+' needs numbers on both sides (or text on both sides to join them; use concat() or to_string() to mix)" : `'${op}' needs numbers but this is text`, a.t === 'str' ? node.a : node.b);
          const f = BIN[op]; return zip(a, b, 'num', (x, y) => (x == null || y == null ? null : f(x, y)));
        }
        if (op in CMP) {
          if (a.t !== 'any' && b.t !== 'any' && a.t !== b.t) fail(`cannot compare ${TNAME[a.t]} with ${TNAME[b.t]} (use to_number() or to_string() to convert)`, node);
          const f = CMP[op]; return zip(a, b, 'num', (x, y) => (x == null || y == null ? null : f(x, y) ? 1 : 0));
        }
        needNum(a, node.a, `'${op}'`); needNum(b, node.b, `'${op}'`);
        return op === '&' ? zip(a, b, 'num', (x, y) => (x == null || y == null ? null : x !== 0 && y !== 0 ? 1 : 0)) : zip(a, b, 'num', (x, y) => (x == null || y == null ? null : x !== 0 || y !== 0 ? 1 : 0));
      }
      case 'call': {
        if (node.name === 'if') {
          if (node.args.length !== 3) fail(`if() takes 3 arguments (condition, value if true, value if false) but got ${node.args.length}`, node);
          const [c, a, b] = node.args.map(ev); needNum(c, node.args[0], 'the condition of if()');
          const t = unify(a.t, b.t, node, 'the two results of if()');
          const out = new Array(n); for (let i = 0; i < n; i++) { const cv = at(c, i); out[i] = cv == null ? null : cv !== 0 ? at(a, i) : at(b, i); }
          return A(t, out);
        }
        const def = Object.prototype.hasOwnProperty.call(FN, node.name) ? FN[node.name] : null;
        if (!def) { const sug = nearest(node.name, [...Object.keys(FN), 'if']); fail(`unknown function '${node.name}'${sug ? ` (did you mean '${sug}'?)` : ''}`, node); }
        if (node.args.length < def.min || node.args.length > def.max) fail(`${node.name}() takes ${def.min === def.max ? def.min : def.max >= 50 ? `at least ${def.min}` : `${def.min} to ${def.max}`} argument${def.max === 1 ? '' : 's'} but got ${node.args.length}`, node);
        return def.f(node.args.map(ev), node);
      }
      default: fail('internal error: unknown node', node); return null;
    }
  }
  const r = ev(ast);
  return { t: r.t, values: arr(r).map((v) => (v === undefined ? null : v)) };
}

/** Parse and evaluate in one step. type is the modeling type of the result: text gives nominal, numbers (and all-missing) continuous. */
export function evalFormula(src, table) {
  const ast = parse(src);
  const r = evaluate(ast, table, src);
  return { type: r.t === 'str' ? 'nominal' : 'continuous', values: r.values, refs: referencedColumns(ast, table.names) };
}

export const FUNCTION_NAMES = ['if', 'log', 'log10', 'log2', 'exp', 'sqrt', 'abs', 'round', 'floor', 'ceil', 'min', 'max', 'is_missing', 'coalesce', 'concat', 'substr', 'upper', 'lower', 'to_number', 'to_string', 'match', 'cut', 'row', 'n',
  'zscore', 'rank', 'lag', 'dif', 'cumsum', 'col_mean', 'col_sd', 'col_median', 'col_min', 'col_max', 'col_sum', 'group_mean', 'group_sd', 'group_n', 'group_median', 'group_zscore'];
