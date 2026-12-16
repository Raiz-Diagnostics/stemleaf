// Seeded generator for the gene-set demo files. No real expression data and no real gene-set collection: every feature id (SYN0001 ...),
// every set name and every number is invented here.
//   node testdata/make_enrichment_demo.mjs   rewrites the three files (the same bytes every time)
//   enrichment_demo.csv          per-feature results, 1,000 rows: feature, log2_fc, stat, p_value, significant (yes or no)
//   enrichment_demo_sets.gmt     30 invented sets (GMT: name, description, members), members are the feature ids above
//   enrichment_demo_samples.csv  a samples-in-rows table for signature_score: sample, class (A or B), 40 samples, one column per feature
//                                that belongs to the first two sets plus 40 other features
// Model: the statistic of a feature is standard normal; members of ENRICHED_UP sets (the first three) get +1.2, +1.0 and +0.8, members of the
// fourth set get -1.1, the fifth is half up and half down; the sixth shares half of its members with the first. In the samples table the
// features of the first two sets are 1.0 higher (on a log-like scale with mean 8, sd 1) in class B.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let s = 20261110;
const rnd = () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const normal = () => Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd());
const erfc = (x) => { // Numerical Recipes erfcc, relative error below 1.2e-7: enough for an invented p-value column
  const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
};
const G = 1000;
const id = (i) => `SYN${String(i + 1).padStart(4, '0')}`;
const NAMES = ['AMBER_TRACT', 'BASALT_RIDGE', 'CEDAR_LOOP', 'DUNE_SHIFT', 'EMBER_FIELD', 'FJORD_NODE', 'GARNET_BAND', 'HARBOR_GATE', 'IVORY_SPAN', 'JASPER_CORE', 'KELP_WEAVE', 'LICHEN_ARC', 'MARSH_LINK', 'NACRE_PATH', 'OPAL_FRAME',
  'PEBBLE_RUN', 'QUARTZ_HUB', 'RUSSET_PLAIN', 'SLATE_WAVE', 'TUNDRA_BEND', 'UMBER_DELTA', 'VELVET_COIL', 'WILLOW_STEP', 'XENON_VEIN', 'YARROW_SPIKE', 'ZINC_MESA', 'ALDER_CREST', 'BIRCH_DRIFT', 'COBALT_REEF', 'DRIZZLE_PEAK'];
const SIZES = [40, 30, 25, 35, 20, 30, 12, 60, 80, 15, 45, 22, 100, 9, 28, 55, 18, 70, 33, 26, 120, 10, 38, 50, 14, 65, 24, 42, 19, 85];
const pick = (k, pool = null) => { const out = new Set(); while (out.size < k) out.add(pool ? pool[Math.floor(rnd() * pool.length)] : Math.floor(rnd() * G)); return [...out].sort((a, b) => a - b); };
const sets = SIZES.map((k, i) => ({ name: NAMES[i], idx: pick(k) }));
// the sixth set shares half of its members with the first
sets[5].idx = [...new Set([...sets[0].idx.slice(0, 6), ...pick(6)])].sort((a, b) => a - b);
const shift = new Float64Array(G);
const bump = (set, d) => { for (const i of set.idx) shift[i] += d; };
bump(sets[0], 1.2); bump(sets[1], 1.0); bump(sets[2], 0.8); bump(sets[3], -1.1);
sets[4].idx.forEach((i, k) => { shift[i] += k % 2 ? -0.9 : 0.9; });

const rows = ['feature,log2_fc,stat,p_value,significant'];
for (let i = 0; i < G; i++) {
  const z = normal() + shift[i];
  const p = erfc(Math.abs(z) / Math.SQRT2);
  rows.push(`${id(i)},${(0.4 * z + 0.05 * normal()).toFixed(4)},${z.toFixed(4)},${p.toPrecision(4)},${Math.abs(z) >= 2.576 ? 'yes' : 'no'}`);
}
const gmt = sets.map((st) => `${st.name}\tsynthetic set, invented name, members are synthetic feature ids\t${st.idx.map(id).join('\t')}`).join('\n') + '\n';

// samples-in-rows table
const cols = [...new Set([...sets[0].idx, ...sets[1].idx, ...pick(40)])].sort((a, b) => a - b);
const up = new Set([...sets[0].idx, ...sets[1].idx]);
const head = ['sample', 'class', ...cols.map(id)];
const samples = [head.join(',')];
for (let n = 0; n < 40; n++) {
  const cls = n % 2 ? 'B' : 'A';
  samples.push([`S${String(n + 1).padStart(2, '0')}`, cls, ...cols.map((i) => (8 + normal() + (cls === 'B' && up.has(i) ? 1 : 0)).toFixed(3))].join(','));
}
const here = dirname(fileURLToPath(import.meta.url));
writeFileSync(join(here, 'enrichment_demo.csv'), rows.join('\n') + '\n');
writeFileSync(join(here, 'enrichment_demo_sets.gmt'), gmt);
writeFileSync(join(here, 'enrichment_demo_samples.csv'), samples.join('\n') + '\n');
console.log(`wrote enrichment_demo.csv (${G} features), enrichment_demo_sets.gmt (${sets.length} sets) and enrichment_demo_samples.csv (40 samples x ${cols.length} features)`);
