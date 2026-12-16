// Parser and evaluator cases for lib/formula.mjs. No server needed:  node test-formula.mjs
// Expected statistics (sd, zscore, rank, group means ...) come from R (mean, sd, median, rank, %%); the rest is arithmetic by hand.
import { parse, tokenize, evalFormula, referencedColumns, renameInFormula, formulaMentions, columnRef, FormulaError, FUNCTION_NAMES } from './lib/formula.mjs';

const x = [4, 8, 15, 16, 23, 42, null, 8];
const T = {
  names: ['x', 'y', 's', 'g'], nrow: 8,
  columns: {
    x, y: [2, 0, -3, 1.5, 4, null, 5, 8],
    s: ['apple', 'Banana', 'cherry', null, 'apple', 'Date', 'elder', 'fig'],
    g: ['a', 'b', 'a', 'b', 'a', 'b', 'a', null],
  },
  meta: [{ name: 'x', type: 'continuous' }, { name: 'y', type: 'continuous' }, { name: 's', type: 'nominal' }, { name: 'g', type: 'nominal' }],
};
const T2 = { names: ['col a', 'a]b', 'a.b', 'pi'], nrow: 3, columns: { 'col a': [1, 2, 3], 'a]b': [10, 20, null], 'a.b': ['u', 'v', 'w'], pi: [1, 1, 1] }, meta: [{ name: 'col a', type: 'continuous' }, { name: 'a]b', type: 'continuous' }, { name: 'a.b', type: 'nominal' }, { name: 'pi', type: 'continuous' }] };

let pass = 0, fail = 0;
const close = (a, b) => (a === b) || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b)));
const same = (a, b) => a.length === b.length && a.every((v, i) => close(v, b[i]));
function report(label, ok, detail = '') { if (ok) pass++; else { fail++; console.log(`FAIL  ${label}${detail ? '  ' + detail : ''}`); } }
function val(label, src, expected, type, table = T) {
  try {
    const r = evalFormula(src, table); const exp = Array.isArray(expected) ? expected : Array(table.nrow).fill(expected);
    report(label, same(r.values, exp) && (!type || r.type === type), `${src} -> ${JSON.stringify(r.values)} (${r.type}) expected ${JSON.stringify(exp)}`);
  } catch (e) { report(label, false, `${src} threw ${e.message}`); }
}
function err(label, src, { pos, text, table = T } = {}) {
  try { evalFormula(src, table); report(label, false, `${src} did not fail`); }
  catch (e) { report(label, e instanceof FormulaError && (pos === undefined || e.pos === pos) && (!text || e.message.includes(text)), `${src} -> pos ${e.pos}: ${e.message}`); }
}
const N = null;

// ---- arithmetic and precedence
val('add and multiply precedence', '1 + 2 * 3', 7);
val('parentheses', '(1 + 2) * 3', 9);
val('power is right to left', '2 ^ 3 ^ 2', 512);
val('unary minus binds looser than power', '-2 ^ 2', -4);
val('negative exponent', '2 ^ -1', 0.5);
val('column plus constant keeps missing', 'x + 1', [5, 9, 16, 17, 24, 43, N, 9], 'continuous');
val('division by zero is missing', 'x / 0', Array(8).fill(N));
val('modulo', 'x % 5', [4, 3, 0, 1, 3, 2, N, 3]);
val('modulo of a negative follows the divisor (as R)', '-7 % 3', 2);
val('modulo by a negative number', '7 % -3', -2);
val('modulo of a fraction', '5.5 % 2', 1.5);
val('two columns multiply, either missing gives missing', 'x * y', [8, 0, -45, 24, 92, N, N, 64]);
val('bracketed column name', '[x] + 0', x);
val('scientific notation and leading dot', '1e2 + .5', 100.5);
val('text plus text joins', '"a" + "b"', 'ab', 'nominal');
val('single quoted text with an escape', "'it\\'s'", "it's", 'nominal');
// ---- comparison and logic
val('greater than gives 1 and 0, missing stays missing', 'x > 10', [0, 0, 1, 1, 1, 1, N, 0]);
val('and', 'x > 10 & y > 0', [0, 0, 0, 1, 1, N, N, 0]);
val('or', 'x > 10 | y > 0', [1, 0, 1, 1, 1, N, N, 1]);
val('not', '!(x > 10)', [1, 1, 0, 0, 0, 0, N, 1]);
val('text equality', 's == "apple"', [1, 0, 0, N, 1, 0, 0, 0]);
val('not equal', 'x != 8', [1, 0, 1, 1, 1, 1, N, 0]);
val('less or equal', 'x <= 8', [1, 1, 0, 0, 0, 0, N, 1]);
val('double ampersand is and', 'x > 10 && y > 0', [0, 0, 0, 1, 1, N, N, 0]);
// ---- if, coalesce, is_missing
val('if with text result is nominal', 'if(x > 10, "big", "small")', ['small', 'small', 'big', 'big', 'big', 'big', N, 'small'], 'nominal');
val('if with is_missing', 'if(is_missing(x), 0, x)', [4, 8, 15, 16, 23, 42, 0, 8]);
val('if picks from columns', 'if(y > 0, x, -x)', [4, 8, 15, 16, 23, 42, N, 8].map((v, i) => (v === N ? N : [2, 0, -3, 1.5, 4, N, 5, 8][i] === N ? N : [2, 0, -3, 1.5, 4, N, 5, 8][i] > 0 ? v : -v)));
val('coalesce takes the first present value', 'coalesce(x, y, -1)', [4, 8, 15, 16, 23, 42, 5, 8]);
val('coalesce with text', 'coalesce(s, "?")', ['apple', 'Banana', 'cherry', '?', 'apple', 'Date', 'elder', 'fig']);
val('is_missing on text', 'is_missing(s)', [0, 0, 0, 1, 0, 0, 0, 0]);
// ---- math
val('sqrt gives missing for a negative', 'sqrt(y)', [Math.sqrt(2), 0, N, Math.sqrt(1.5), 2, N, Math.sqrt(5), Math.sqrt(8)]);
val('log of non-positive is missing', 'log(y)', [Math.log(2), N, N, Math.log(1.5), Math.log(4), N, Math.log(5), Math.log(8)]);
val('log10', 'log10(x)', x.map((v) => (v === N ? N : Math.log10(v))));
val('log2', 'log2(8)', 3);
val('exp', 'exp(0)', 1);
val('abs', 'abs(y)', [2, 0, 3, 1.5, 4, N, 5, 8]);
val('round to one digit', 'round(x / 3, 1)', [1.3, 2.7, 5, 5.3, 7.7, 14, N, 2.7]);
val('round half away from zero', 'round(2.5) + round(-2.5)', 0);
val('round to tens', 'round(1234.5678, -1)', 1230);
val('floor and ceil', 'floor(y) + ceil(-1.5)', [1, -1, -4, 0, 3, N, 4, 7]);
val('row-wise min', 'min(x, y)', [2, 0, -3, 1.5, 4, N, N, 8]);
val('row-wise max with a constant', 'max(x, y, 10)', [10, 10, 15, 16, 23, N, N, 10]);
// ---- text
val('concat numbers and text', 'concat(s, "-", x)', ['apple-4', 'Banana-8', 'cherry-15', N, 'apple-23', 'Date-42', N, 'fig-8'], 'nominal');
val('upper', 'upper(s)', ['APPLE', 'BANANA', 'CHERRY', N, 'APPLE', 'DATE', 'ELDER', 'FIG']);
val('lower', 'lower(s)', ['apple', 'banana', 'cherry', N, 'apple', 'date', 'elder', 'fig']);
val('substr with length (1-based)', 'substr(s, 2, 3)', ['ppl', 'ana', 'her', N, 'ppl', 'ate', 'lde', 'ig']);
val('substr to the end', 'substr(s, 4)', ['le', 'ana', 'rry', N, 'le', 'e', 'er', '']);
val('to_number with comma and decimals', 'to_number("1,234.5")', 1234.5);
val('to_number of text that is not a number', 'to_number("abc")', N);
val('to_string of a number', 'to_string(x)', ['4', '8', '15', '16', '23', '42', N, '8'], 'nominal');
val('to_number of a text column', 'to_number(substr(concat("1", s), 1, 1))', Array(8).fill(1).map((v, i) => (i === 3 ? N : v)));
// ---- cut and match
val('cut gives interval labels', 'cut(x, 10, 20)', ['< 10', '< 10', '[10, 20)', '[10, 20)', '>= 20', '>= 20', N, '< 10'], 'nominal');
val('match with else', 'match(g, "a", "Alpha", "b", "Beta", "other")', ['Alpha', 'Beta', 'Alpha', 'Beta', 'Alpha', 'Beta', 'Alpha', N]);
val('match without else leaves unmatched missing', 'match(s, "apple", 1, "fig", 2)', [1, N, N, N, 1, N, N, 2], 'continuous');
val('match falls to else for other values', 'match(s, "apple", "A", "-")', ['A', '-', '-', N, 'A', '-', '-', '-']);
val('row()', 'row()', [1, 2, 3, 4, 5, 6, 7, 8]);
val('n()', 'n()', 8);
// ---- column and group functions (expected values from R)
val('col_mean', 'col_mean(x)', 16.5714285714286);
val('col_sd', 'col_sd(x)', 12.8822506167355);
val('col_median', 'col_median(x)', 15);
val('col_sum', 'col_sum(x)', 116);
val('col_min', 'col_min(y)', -3);
val('col_max', 'col_max(x)', 42);
val('zscore', 'zscore(x)', [-0.975872069675225, -0.665367320233108, -0.121984008709403, -0.044357821348874, 0.499025490174831, 1.97392305002489, N, -0.665367320233108]);
val('rank with ties (average) and missing', 'rank(x)', [1, 2.5, 4, 5, 6, 7, N, 2.5]);
val('lag', 'lag(x)', [N, 4, 8, 15, 16, 23, 42, N]);
val('lag by two', 'lag(x, 2)', [N, N, 4, 8, 15, 16, 23, 42]);
val('lead (negative lag)', 'lag(x, -1)', [8, 15, 16, 23, 42, N, 8, N]);
val('lag of text', 'lag(g)', [N, 'a', 'b', 'a', 'b', 'a', 'b', 'a'], 'nominal');
val('dif', 'dif(x)', [N, 4, 7, 1, 7, 19, N, N]);
val('cumsum skips missing and gives missing there', 'cumsum(x)', [4, 12, 27, 43, 66, 108, N, 116]);
val('group_mean (missing group gives missing)', 'group_mean(x, g)', [14, 22, 14, 22, 14, 22, 14, N]);
val('group_sd', 'group_sd(x, g)', [9.53939201416946, 17.7763888346312, 9.53939201416946, 17.7763888346312, 9.53939201416946, 17.7763888346312, 9.53939201416946, N]);
val('group_n counts non-missing values', 'group_n(x, g)', [3, 3, 3, 3, 3, 3, 3, N]);
val('group_median', 'group_median(x, g)', [15, 16, 15, 16, 15, 16, 15, N]);
val('group_zscore', 'group_zscore(x, g)', [-1.048284836721918, -0.787561530648217, 0.104828483672192, -0.337526370277807, 0.943456353049727, 1.125087900926024, N, N]);
val('column function inside an expression', 'x - col_mean(x)', x.map((v) => (v === N ? N : v - 116 / 7)));
val('condition on a column function', 'if(x > col_mean(x), 1, 0)', [0, 0, 0, 0, 1, 1, N, 0]);
val('group by a numeric column', 'group_mean(y, x > 10)', [1.5, 1.5, 1.5 + 0, 1.5, 1.5, N, N, 1.5].map((_, i) => [(2 + 0 + 8) / 3, (2 + 0 + 8) / 3, (-3 + 1.5 + 4) / 3, (-3 + 1.5 + 4) / 3, (-3 + 1.5 + 4) / 3, (-3 + 1.5 + 4) / 3, N, (2 + 0 + 8) / 3][i]).map((v, i) => (i === 5 ? (-3 + 1.5 + 4) / 3 : v)));
// ---- keywords, names
val('null is missing', 'null + 1', Array(8).fill(N));
val('true and false are 1 and 0', 'true + true + false', 2);
val('pi', 'pi', Math.PI);
val('NA in coalesce', 'coalesce(NA, 5)', 5);
val('column with spaces in brackets', '[col a] * 2', [2, 4, 6], 'continuous', T2);
val('column name with a closing bracket', '[a]]b] + 1', [11, 21, N], 'continuous', T2);
val('dotted column name', 'upper(a.b)', ['U', 'V', 'W'], 'nominal', T2);
val('a column named like a keyword wins', 'pi + 1', [2, 2, 2], 'continuous', T2);
// ---- errors with positions
err('operator without right side', 'x +', { pos: 3, text: 'ends where a value was expected' });
err('unclosed parenthesis', '(x + 1', { pos: 6, text: "expected ')'" });
err('unexpected character', 'x $ 1', { pos: 2, text: "unexpected character '$'" });
err('unterminated text', '"abc', { pos: 0, text: 'closing quote' });
err('unterminated bracket name', '[abc', { pos: 0, text: "closing ']'" });
err('unknown function', 'foo(x)', { pos: 0, text: "unknown function 'foo'" });
err('unknown function suggests a name', 'sqt(x)', { text: "did you mean 'sqrt'" });
err('unknown column', 'zz + 1', { pos: 0, text: "unknown column 'zz'" });
err('unknown column suggests a name', '1 + xx', { pos: 4, text: "did you mean 'x'" });
err('text where a number is needed', 's + 1', { pos: 0, text: 'needs numbers' });
err('comparing text with a number', 'x == "a"', { text: 'cannot compare' });
err('if needs three arguments', 'if(x, 1)', { pos: 0, text: 'takes 3 arguments' });
err('if branches of different kinds', 'if(x > 1, 1, "a")', { text: 'same kind of value' });
err('single equals sign', 'x = 1', { pos: 2, text: "'=='" });
err('missing operator', '1 2', { pos: 2, text: 'unexpected the number 2' });
err('too few arguments', 'sqrt()', { text: 'takes 1 argument but got 0' });
err('chained comparison', 'x < y < 3', { text: 'cannot be chained' });
err('round digits must be fixed', 'round(x, y)', { text: 'must be a fixed number' });
err('cut breaks must increase', 'cut(x, 5, 3)', { pos: 10, text: 'must increase' });
err('empty formula', '   ', { pos: 0, text: 'empty' });
err('number followed by letters', '1e', { pos: 0, text: 'cannot be followed by letters' });
err('match compares a number column with text keys', 'match(x, "a", 1)', { text: 'compares a column of a number with text' });
err('deep nesting is refused', '('.repeat(200) + '1' + ')'.repeat(200), { text: 'nested too deeply' });
err('stray comma', 'x, y', { pos: 1, text: "unexpected ','" });
err('upper of a number', 'upper(x)', { text: 'needs text' });
err('lag offset must be fixed', 'lag(x, y)', { text: 'fixed number' });
err('formula too long', '1+'.repeat(3000) + '1', { text: 'longer than' });
err('prototype names are not columns', 'constructor + 1', { text: 'unknown column' });
err('prototype names are not functions', 'constructor(1)', { text: 'unknown function' });
err('code is not evaluated', 'process.exit(1)', { text: 'unknown function' });
err('error message carries a caret', 'x + * 2', { pos: 4, text: '^' });
// ---- parser structure
{
  const a = parse('a + b * c');
  report('parse: precedence builds * under +', a.k === 'bin' && a.op === '+' && a.b.k === 'bin' && a.b.op === '*');
  const b = parse('-a ^ 2');
  report('parse: unary minus over power', b.k === 'un' && b.a.k === 'bin' && b.a.op === '^');
  const c = parse('f(1, g(2), "x")');
  report('parse: call with nested call', c.k === 'call' && c.args.length === 3 && c.args[1].k === 'call');
  report('tokenize: counts tokens plus end', tokenize('a+b*2').length === 6);
  report('referencedColumns lists the real columns only', referencedColumns(parse('x + y * pi + col_mean(x)'), ['x', 'y']).join() === 'x,y');
  report('the function list is complete', ['if', 'zscore', 'group_zscore', 'match', 'cut', 'row', 'n'].every((f) => FUNCTION_NAMES.includes(f)) && FUNCTION_NAMES.length === 40);
}

// ---- resource bounds. Each of these ran for seconds or ate memory before the limits existed.
{
  const n = 100_000;
  const BIG = { names: ['x', 'g', 's'], nrow: n, columns: { x: Array.from({ length: n }, (_, i) => (i * 7919) % 1013 + 0.5), g: Array.from({ length: n }, (_, i) => 'g' + (i % 50)), s: Array.from({ length: n }, (_, i) => 'text' + (i % 977) + 'x') }, meta: [{ name: 'x', type: 'continuous' }, { name: 'g', type: 'nominal' }, { name: 's', type: 'nominal' }] };
  const timed = (f) => { const t = Date.now(); let r, e = null; try { r = f(); } catch (x) { e = x; } return { r, e, ms: Date.now() - t }; };
  let o = timed(() => evalFormula(Array(1300).fill('x').join('+'), BIG));
  report('work limit: 1,300 additions over 100,000 rows are refused before they run', o.e instanceof FormulaError && /more work than one formula/.test(o.e.message) && o.ms < 500, `${o.ms} ms ${o.e?.message?.slice(0, 80)}`);
  o = timed(() => evalFormula(Array(150).fill('x').join('+'), BIG));
  report('work limit: 150 additions over 100,000 rows (a long but real formula) still run', !o.e && o.r.values.length === n, o.e?.message);
  o = timed(() => evalFormula('rank(x) + cumsum(x) + group_zscore(x, g) + zscore(x) + group_mean(x, g) + lag(x, 3) + dif(x)', BIG));
  report('rank, cumsum, group functions and lag on 100,000 rows finish in under 3 s', !o.e && o.ms < 3000, `${o.ms} ms ${o.e?.message}`);
  o = timed(() => evalFormula(Array(16).fill('s').join('+'), BIG));
  report('text budget: sixteen concatenations over 100,000 rows are refused (about 500 MB of text) without building it', o.e instanceof FormulaError && /text this formula builds is too large/.test(o.e.message) && o.ms < 3000, `${o.ms} ms ${o.e?.message?.slice(0, 80)}`);
  o = timed(() => evalFormula('concat(' + Array(50).fill('s').join(',') + ')', { ...BIG, nrow: 3, columns: { ...BIG.columns, s: ['a'.repeat(30000), 'b', null] } }));
  report('text budget: one value over 1,000,000 characters is refused (50 x 30,000)', o.e instanceof FormulaError && /too large/.test(o.e.message) && o.ms < 3000, `${o.ms} ms ${o.e?.message?.slice(0, 80)}`);
  const cell = { names: ['s'], nrow: 2, columns: { s: ['a'.repeat(600_000), 'b'] }, meta: [{ name: 's', type: 'nominal' }] };
  err('text budget: s + s over 600,000 characters is refused', 's + s', { table: cell, text: 'too large' });
  err('text budget: concat over 600,000 characters is refused', 'concat(s, s)', { table: cell, text: 'too large' });
  val('text under the limits works: concat of two 100-character values', 'concat(s, s)', ['a'.repeat(1000), 'bb'], 'nominal', { names: ['s'], nrow: 2, columns: { s: ['a'.repeat(500), 'b'] }, meta: [{ name: 's', type: 'nominal' }] });
  // names: the edit-distance suggestion is bounded and error messages quote names briefly
  const longNames = Array.from({ length: 1200 }, (_, i) => 'n'.repeat(3990) + String(i).padStart(4, '0'));
  const LN = { names: longNames, nrow: 1, columns: Object.fromEntries(longNames.map((c) => [c, [1]])), meta: longNames.map((c) => ({ name: c, type: 'continuous' })) };
  o = timed(() => evalFormula('m'.repeat(3990), LN));
  report('unknown name against 1,200 columns with 4,000-character names: fast and the message stays short', o.e instanceof FormulaError && o.ms < 1500 && o.e.message.length < 4000 + 40 * 60 + 400, `${o.ms} ms, ${o.e?.message?.length} chars`);
}
err('prototype names: __proto__ is not a column', '__proto__ + 1', { text: 'unknown column' });
err('prototype names: [__proto__] is not a column', '[__proto__]', { text: 'unknown column' });
err('prototype names: toString, valueOf, hasOwnProperty are not columns', 'toString + valueOf + hasOwnProperty', { text: 'unknown column' });
err('prototype names: hasOwnProperty() is not a function', 'hasOwnProperty("x")', { text: 'unknown function' });
err('prototype names: __proto__() is not a function', '__proto__(x)', { text: 'unknown function' });
err('prototype names: constructor.constructor is one name, not a property access', 'constructor.constructor("return 1")', { text: 'unknown function' });
val('a column really named constructor is an ordinary column', 'constructor + toString', [11, 22, 33], 'continuous', { names: ['constructor', 'toString'], nrow: 3, columns: { constructor: [1, 2, 3], toString: [10, 20, 30] }, meta: [{ name: 'constructor', type: 'continuous' }, { name: 'toString', type: 'continuous' }] });
{
  const odd = ['[' + ']]'.repeat(1990) + ']', '"' + '\\\\'.repeat(1990) + '"', '.'.repeat(3990), '1' + 'e'.repeat(3990), 'a'.repeat(3990), '('.repeat(3990), '-'.repeat(3990) + 'x', ' '.repeat(3990) + 'x', '[' + 'x '.repeat(1990), 'x' + ' +'.repeat(1990)];
  const t0 = Date.now(); let bad = 0;
  for (const f of odd) { try { evalFormula(f, T); } catch (e) { if (!(e instanceof FormulaError)) bad++; } }
  report('tokenizer and parser: ten 4,000-character pathological formulas take under 1 s in total and fail only with FormulaError', Date.now() - t0 < 1000 && bad === 0, `${Date.now() - t0} ms, ${bad} other errors`);
}

// ---- renaming a column inside formulas
{
  const R = (src, from, to) => renameInFormula(src, from, to);
  report('rename: bare and bracketed references change, text literals do not', R('x + [x] * 2 + concat("x", \'x\')', 'x', 'w').text === 'w + w * 2 + concat("x", \'x\')' && R('x + [x]', 'x', 'w').count === 2);
  report('rename: a function call with the old name is not a column', R('x(1) + x', 'x', 'w').text === 'x(1) + w');
  report('rename: a new name with a space or a bracket is written in brackets, the bracket doubled', R('x + 1', 'x', 'new name').text === '[new name] + 1' && R('x', 'x', 'a]b').text === '[a]]b]' && columnRef('plain_name') === 'plain_name' && columnRef('1abc') === '[1abc]');
  report('rename: a keyword as the new name is written in brackets', R('x', 'x', 'pi').text === '[pi]' && R('x', 'x', 'null').text === '[null]');
  report('rename: a bracketed old name with a doubled bracket matches', R('[a]]b] + 1', 'a]b', 'c').text === 'c + 1');
  report('rename: names with a dot (a.b) match as one name, not as a and b', R('a.b + a', 'a.b', 'w').text === 'w + a' && R('a.b + a', 'a', 'w').text === 'a.b + w');
  report('rename: unicode names', R('naïve + [naïve]', 'naïve', 'x y').text === '[x y] + [x y]');
  report('rename: a formula that does not parse is returned unchanged', R('x + "abc', 'x', 'w').text === 'x + "abc' && R('x + "abc', 'x', 'w').count === 0);
  report('rename: formulaMentions agrees', formulaMentions('log([a b]) + c', 'a b') && !formulaMentions('log([a b]) + c', 'a') && !formulaMentions('"c" + 1', 'c') && !formulaMentions('c(1)', 'c'));
  const f = 'if(x > 1, [x y] * 2, concat("x", x))'; const g = R(f, 'x', 'q').text;
  const t = { names: ['x', 'x y'], nrow: 2, columns: { x: [1, 2], 'x y': [3, 4] }, meta: [{ name: 'x', type: 'continuous' }, { name: 'x y', type: 'continuous' }] };
  const t2 = { names: ['q', 'x y'], nrow: 2, columns: { q: [1, 2], 'x y': [3, 4] }, meta: [{ name: 'q', type: 'continuous' }, { name: 'x y', type: 'continuous' }] };
  let same2 = false; try { same2 = JSON.stringify(evalFormula(f.replace('concat("x", x)', '5'), t).values) === JSON.stringify(evalFormula(g.replace('concat("x", q)', '5'), t2).values); } catch { /* false */ }
  report('rename: the rewritten formula gives the same values on the renamed table', same2 && g === 'if(q > 1, [x y] * 2, concat("x", q))', g);
}

console.log(`${pass} passed, ${fail} failed (${pass + fail} cases)`);
process.exitCode = fail ? 1 : 0;
