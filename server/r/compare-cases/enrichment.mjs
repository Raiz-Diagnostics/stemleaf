// Cases for the enrichment op (ui/kit-r-enrichment.js against r/op_enrichment.R): over-representation under both backgrounds, the
// size limits, case folding, missing hit values, and preranked enrichment with every weight, seeds, ties in the statistic, enriched
// and depleted sets, missing statistics, and the errors. All tables are seeded and synthetic (invented feature ids and set names).
// Cases with `base` also go through an R-only op that calls stats::phyper and p.adjust (ora) or runs the textbook running sum over
// every position of the ranked list (preranked); the message is "versus base R".
import { rng, normals } from '../compare-lib.mjs';

export const cases = [];
const add = (label, columns, args, base) => cases.push({ label, op: 'enrichment', columns, args, ...(base ? { base } : {}) });
const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

const id = (i, w = 4) => `GENE${String(i + 1).padStart(w, '0')}`;
function setsOf(N, sizes, seed, { prefix = 'SET', shiftedInto } = {}) {
  const r = rng(seed); const out = [];
  sizes.forEach((k, s) => {
    const pick = new Set(); while (pick.size < Math.min(k, N)) pick.add(Math.floor(r() * N));
    const members = [...pick].sort((a, b) => a - b).map((i) => id(i));
    out.push({ name: `${prefix}_${String(s + 1).padStart(2, '0')}`, description: `invented set ${s + 1}`, members });
  });
  return out;
}
/** A results table: feature ids, a statistic (standard normal, plus `shift` for the members of the first sets), the 0/1 flag |stat| >= cut. */
function table(N, seed, sets, shifts = [], cut = 2.3) {
  const z = normals(N, seed, 0, 1); const feature = Array.from({ length: N }, (_, i) => id(i));
  sets.forEach((st, s) => { if (shifts[s]) for (const m of st.members) z[Number(m.slice(4)) - 1] += shifts[s]; });
  const stat = z.map((v) => Math.round(v * 1e4) / 1e4);
  return { feature, stat, hit: stat.map((v) => (Math.abs(v) >= cut ? 1 : 0)) };
}
const baseOra = { op: 'enrichment_base', check: (r, b) => {
  if (r.error) return null;
  for (let j = 0; j < b.p.length; j++) { const p = r.table.p[j]; if (!near(p, b.p[j], 1e-7)) return `${r.table.name[j]} p ${p} vs phyper ${b.p[j]}`; if (!near(r.table.fdr[j], b.fdr[j], 1e-7)) return `${r.table.name[j]} BH ${r.table.fdr[j]} vs p.adjust ${b.fdr[j]}`; }
  return null;
} };
const basePre = { op: 'enrichment_base', check: (r, b) => {
  if (r.error) return null;
  for (let j = 0; j < b.es.length; j++) if (!near(r.table.es[j], b.es[j], 1e-9)) return `${r.table.name[j]} ES ${r.table.es[j]} vs running sum ${b.es[j]}`;
  return null;
} };

// ---------------------------------------------------------------- over-representation
const N1 = 400; const S1 = setsOf(N1, [12, 25, 40, 8, 60, 15, 30, 6, 100, 20], 11); const T1 = table(N1, 101, S1, [1.3, 0, 0.9, 0, 0, -1, 0, 0, 0, 0]);
add('ora 400 features, 10 sets, background table', { feature: T1.feature, hit: T1.hit }, { method: 'ora', sets: S1 }, baseOra);
add('ora background annotated (features in at least one set)', { feature: T1.feature, hit: T1.hit }, { method: 'ora', sets: S1, background: 'annotated' }, baseOra);
add('ora min_size 10 and max_size 50 drop the small and the large sets', { feature: T1.feature, hit: T1.hit }, { method: 'ora', sets: S1, min_size: 10, max_size: 50 }, baseOra);
add('ora alpha 0.2 and a chosen set for the member list', { feature: T1.feature, hit: T1.hit }, { method: 'ora', sets: S1, alpha: 0.2, curve_set: 'SET_03' }, baseOra);
add('ora with a stricter flag (fewer hits)', { feature: T1.feature, hit: T1.stat.map((v) => (Math.abs(v) >= 3 ? 1 : 0)) }, { method: 'ora', sets: S1, min_size: 5 }, baseOra);
add('ora with a looser flag (many hits)', { feature: T1.feature, hit: T1.stat.map((v) => (Math.abs(v) >= 0.8 ? 1 : 0)) }, { method: 'ora', sets: S1 }, baseOra);
add('ora hit values other than 0 and 1 count as flagged when not 0', { feature: T1.feature, hit: T1.hit.map((v, i) => (v ? (i % 2 ? 2 : 1) : 0)) }, { method: 'ora', sets: S1 }, baseOra);
{
  const hit = T1.hit.map((v, i) => (i % 11 === 0 ? null : v));
  add('ora rows with a missing hit value are left out', { feature: T1.feature, hit }, { method: 'ora', sets: S1 }, baseOra);
  const feat = T1.feature.map((f, i) => (i % 17 === 0 ? null : f));
  add('ora rows with a missing feature name are left out', { feature: feat, hit: T1.hit }, { method: 'ora', sets: S1 }, baseOra);
}
{
  const lower = S1.map((s) => ({ ...s, members: s.members.map((m) => m.toLowerCase()) }));
  add('ora set members in lower case do not match without ignore_case (sets are skipped, an error)', { feature: T1.feature, hit: T1.hit }, { method: 'ora', sets: lower });
  add('ora ignore_case matches lower-case members', { feature: T1.feature, hit: T1.hit }, { method: 'ora', sets: lower, ignore_case: true }, baseOra);
  const mixed = { feature: T1.feature.map((f, i) => (i % 2 ? f.toLowerCase() : f)), hit: T1.hit };
  add('ora ignore_case with mixed-case feature names', mixed, { method: 'ora', sets: S1, ignore_case: true }, baseOra);
}
{
  const withMiss = S1.map((s, i) => ({ ...s, members: [...s.members, ...Array.from({ length: 7 + i }, (_, k) => `NOTINTABLE${i}_${k}`)] }));
  add('ora members that are not in the table are ignored and the set size counts only those present', { feature: T1.feature, hit: T1.hit }, { method: 'ora', sets: withMiss }, baseOra);
  add('ora size_total (n_total) is carried to the table', { feature: T1.feature, hit: T1.hit }, { method: 'ora', sets: S1.map((s, i) => ({ ...s, n_total: s.members.length + 10 * i })) });
  const dupMembers = S1.map((s) => ({ ...s, members: [...s.members, ...s.members.slice(0, 3)] }));
  add('ora repeated members inside a set count once', { feature: T1.feature, hit: T1.hit }, { method: 'ora', sets: dupMembers }, baseOra);
}
{
  const S = setsOf(60, [10, 12, 6], 5); const T = table(60, 6, S, [2.5, 0, 0], 1.8);
  add('ora a small table (60 features)', { feature: T.feature, hit: T.hit }, { method: 'ora', sets: S, min_size: 3 }, baseOra);
  const all = { feature: T.feature, hit: T.hit.map((v, i) => (i < 6 ? 1 : v)) };
  const members = { name: 'EVERY_HIT', members: T.feature.filter((_, i) => all.hit[i] === 1) };
  add('ora a set that holds every flagged feature (smallest possible p for its size)', all, { method: 'ora', sets: [members, ...S], min_size: 3 }, baseOra);
  add('ora a set with no flagged member gets p = 1', { feature: T.feature, hit: T.hit.map((v, i) => (i < 5 ? 1 : 0)) }, { method: 'ora', sets: [{ name: 'LATE', members: T.feature.slice(30, 45) }], min_size: 3 }, baseOra);
}
{
  const N = 5000; const S = setsOf(N, Array.from({ length: 40 }, (_, i) => 10 + 7 * i), 21); const T = table(N, 77, S, S.map((_, i) => (i < 4 ? 1.1 : 0)), 3);
  add('ora 5,000 features, 40 sets (the documented design size)', { feature: T.feature, hit: T.hit }, { method: 'ora', sets: S, min_size: 10, max_size: 300 }, baseOra);
}
{
  const N = 20000; const S = setsOf(N, [150, 400, 33], 31); const T = table(N, 88, S, [0.7, 0.4, 0], 3);
  add('ora 20,000 features (large log factorials), 3 sets', { feature: T.feature, hit: T.hit }, { method: 'ora', sets: S }, baseOra);
}
add('error: ora with no flagged feature', { feature: T1.feature, hit: T1.hit.map(() => 0) }, { method: 'ora', sets: S1 });
add('error: ora with every feature flagged', { feature: T1.feature, hit: T1.hit.map(() => 1) }, { method: 'ora', sets: S1 });
add('error: ora with a duplicated feature name', { feature: [...T1.feature.slice(0, 399), T1.feature[0]], hit: T1.hit }, { method: 'ora', sets: S1 });
add('error: ora duplicates ignoring case', { feature: ['A1', 'a1', 'B', 'C'], hit: [1, 0, 0, 1] }, { method: 'ora', sets: [{ name: 'X', members: ['A1', 'B'] }], ignore_case: true, min_size: 1 });
add('error: no gene sets', { feature: T1.feature, hit: T1.hit }, { method: 'ora', sets: [] });
add('error: no set has enough members', { feature: T1.feature, hit: T1.hit }, { method: 'ora', sets: S1, min_size: 500 });
add('error: unknown method', { feature: T1.feature, hit: T1.hit }, { method: 'gsva', sets: S1 });
add('error: curve_set names a set that was not tested', { feature: T1.feature, hit: T1.hit }, { method: 'ora', sets: S1, curve_set: 'NOPE' });
add('error: a bad background', { feature: T1.feature, hit: T1.hit }, { method: 'ora', sets: S1, background: 'genome' });

// ---------------------------------------------------------------- preranked
const N2 = 300; const P2 = setsOf(N2, [10, 20, 35, 8, 50, 14, 25, 6], 41); const Q2 = table(N2, 201, P2, [1.2, 0, -1.0, 0, 0.6, 0, 0, 0]);
const pre = (extra = {}) => ({ method: 'preranked', sets: P2, permutations: 200, seed: 7, ...extra });
add('preranked 300 features, 8 sets, 200 permutations, weight 1', { feature: Q2.feature, stat: Q2.stat }, pre(), basePre);
for (const w of [0, 1.5, 2]) add(`preranked weight ${w}`, { feature: Q2.feature, stat: Q2.stat }, pre({ weight: w }), basePre);
for (const seed of [1, 123456789, 4294967295, 0]) add(`preranked seed ${seed}`, { feature: Q2.feature, stat: Q2.stat }, pre({ seed, permutations: 120 }), basePre);
add('preranked a single permutation', { feature: Q2.feature, stat: Q2.stat }, pre({ permutations: 1 }), basePre);
add('preranked 25 permutations (few nulls)', { feature: Q2.feature, stat: Q2.stat }, pre({ permutations: 25 }), basePre);
add('preranked min_size 12 and max_size 40', { feature: Q2.feature, stat: Q2.stat }, pre({ min_size: 12, max_size: 40 }), basePre);
add('preranked alpha 0.25 and the chosen set the second one', { feature: Q2.feature, stat: Q2.stat }, pre({ alpha: 0.25, curve_set: 'SET_02' }), basePre);
add('preranked the chosen set is a depleted one (negative ES, leading edge from the bottom)', { feature: Q2.feature, stat: Q2.stat }, pre({ curve_set: 'SET_03' }), basePre);
add('preranked statistic reversed (up and down swap)', { feature: Q2.feature, stat: Q2.stat.map((v) => -v) }, pre(), basePre);
{
  const ties = Q2.stat.map((v) => Math.round(v));
  add('preranked many ties in the statistic (rounded to integers), ties kept in table order', { feature: Q2.feature, stat: ties }, pre(), basePre);
  add('preranked ties with weight 0', { feature: Q2.feature, stat: ties }, pre({ weight: 0 }), basePre);
  const zeros = Q2.stat.map((v, i) => (i % 3 === 0 ? 0 : v));
  add('preranked a third of the statistics exactly 0 (zero weights)', { feature: Q2.feature, stat: zeros }, pre(), basePre);
  const allSame = Q2.stat.map(() => 1);
  add('preranked a constant statistic (every ES is decided by table order)', { feature: Q2.feature, stat: allSame }, pre({ permutations: 60 }), basePre);
  const allZero = Q2.stat.map(() => 0);
  add('error: preranked with a statistic that is 0 everywhere and weight 1', { feature: Q2.feature, stat: allZero }, pre({ permutations: 20 }));
}
{
  add('preranked missing statistics are left out', { feature: Q2.feature, stat: Q2.stat.map((v, i) => (i % 13 === 0 ? null : v)) }, pre(), basePre);
  add('preranked ignore_case with mixed-case names', { feature: Q2.feature.map((f, i) => (i % 3 ? f.toLowerCase() : f)), stat: Q2.stat }, pre({ ignore_case: true }), basePre);
  const big = setsOf(N2, [280, 12, 9], 3);
  add('preranked a set larger than max_size is skipped; a set with most of the list is scored', { feature: Q2.feature, stat: Q2.stat }, pre({ sets: big, max_size: 290, min_size: 5 }), basePre);
}
{
  const S = setsOf(60, [10, 14, 7], 9); const T = table(60, 91, S, [1.5, -1.5, 0]);
  add('preranked 60 features', { feature: T.feature, stat: T.stat }, { method: 'preranked', sets: S, permutations: 300, seed: 3, min_size: 5 }, basePre);
  add('preranked 60 features, a set with every member at the top', { feature: T.feature, stat: T.stat }, { method: 'preranked', sets: [{ name: 'TOP', members: T.feature.map((f, i) => [f, T.stat[i]]).sort((a, b) => b[1] - a[1]).slice(0, 8).map((x) => x[0]) }, ...S], permutations: 150, seed: 5, min_size: 5 }, basePre);
}
{
  const N = 2000; const S = setsOf(N, Array.from({ length: 30 }, (_, i) => 15 + 9 * i), 51); const T = table(N, 301, S, S.map((_, i) => (i < 3 ? 0.5 : i === 3 ? -0.5 : 0)));
  add('preranked 2,000 features, 30 sets, 150 permutations', { feature: T.feature, stat: T.stat }, { method: 'preranked', sets: S, permutations: 150, seed: 11, min_size: 10, max_size: 300 }, basePre);
}
add('error: preranked with a duplicated feature name', { feature: [...Q2.feature.slice(0, 299), Q2.feature[5]], stat: Q2.stat }, pre());
add('error: preranked without a stat column', { feature: Q2.feature, hit: Q2.hit }, pre());
add('error: ora without a hit column', { feature: Q2.feature, stat: Q2.stat }, { method: 'ora', sets: P2 });
add('error: curve_set not tested (preranked)', { feature: Q2.feature, stat: Q2.stat }, pre({ curve_set: 'NOPE' }));
add('error: preranked no set has enough members', { feature: Q2.feature, stat: Q2.stat }, pre({ min_size: 400 }));
