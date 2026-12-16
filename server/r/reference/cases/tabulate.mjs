// Cases for Tabulate: the tables of r/compare-cases/tabulate.mjs (nested row and column groups, margins, subtotals, every statistic,
// missing values, numeric and text level order) against statistics computed straight from the rows of each cell. The op's cells are
// mapped to a dictionary keyed by the cell's row and column path so that key order does not matter.
import { cases as src } from '../../compare-cases/tabulate.mjs';

const key = (p) => (p.length ? p.map((v) => (v === null ? '*' : v)).join('|') : '');
const toDict = (o) => {
  const rk = o.row_keys, ck = o.column_keys, d = {};
  rk.forEach((r, i) => ck.forEach((c, j) => { d[`${key(r.path)}&${key(c.path)}`] = o.cells[i * ck.length + j]; }));
  return { cells: d };
};
export const cases = src.filter((c) => !/error|too many/i.test(c.label)).map((c) => ({
  platform: 'Tabulate', label: c.label, op: c.op, ref: 'tabulate', columns: c.columns, args: c.args, map: toDict,
  ...(/numeric levels sort/.test(c.label) ? { known: [{ path: /^cells\.[^.]+\.a\[\d+\]$/, note: 'a row-and-column combination with no rows (no male of age 12 in the demo table): the op lists an empty cell, the reference lists none' }] } : {}),
}));
