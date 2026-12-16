/* Stemleaf platform catalogue add-on: Gene Set Enrichment (group Expression and Prediction; plain tools load_gene_sets,
   list_gene_sets and signature_score belong with it). Inlined after kit-platforms.js in every frame and run on the server by
   lib/platforms.mjs. Plain script: it only calls StemleafPlatforms.add.
   Suggestion rule: a text column that is unique in every row (the feature id), and either a continuous column named like a
   ranking statistic (t, z, stat, score, logfc, signed p) or a flag column (two levels named like significant, de, hit, flag).
   The suggestion's text says that gene sets must be loaded first; the tile asks for them (collection or sets) and says so. */
(function (P) {
  'use strict';
  const { CONT, ANY, one, strip } = P;
  P.add({
    tool: 'enrichment', label: 'Gene Set Enrichment', group: 'Expression and Prediction',
    when: 'A per-feature results table (one row per gene or protein, a statistic or a significance flag from a differential-expression run) read against gene sets: over-representation by the hypergeometric test with a stated background, or preranked enrichment by a running-sum statistic with seeded permutations (normalized score, p, FDR), the top sets, the running-sum plot of a chosen set and its leading edge. Load the sets first with load_gene_sets (GMT text or a two-column table); no collection is bundled. For per-sample scores of a signature use signature_score on a samples-in-rows table.',
    roles: [
      { key: 'feature', label: 'Feature (gene id)', types: ANY, required: true },
      { key: 'stat', label: 'Ranking statistic (preranked)', types: CONT },
      { key: 'flag', label: 'Significance flag (over-representation)', types: ANY },
    ],
    args: (v) => strip({ feature: one(v, 'feature'), stat: one(v, 'stat'), flag: one(v, 'flag'), method: one(v, 'stat') ? 'preranked' : one(v, 'flag') ? 'ora' : undefined }),
  }, {
    suggest: (columns, h) => {
      const nrow = h.nrow || 0; if (nrow < 50) return [];
      const id = columns.find((c) => c.type !== 'continuous' && c.n_levels != null && c.n_levels === nrow);
      if (!id) return [];
      const STAT = /(^|_| )(t|z|stat|statistic|score|logfc|log2fc|lfc|log2_?fold_?change|fold_?change|signed_?p|wald|nes|rank_?stat|moderated_?t)($|_| )/;
      const FLAG = /(sig|significant|de|deg|hit|flag|differential|selected|called|up|down)/;
      const cont = columns.filter((c) => c.type === 'continuous');
      const stat = cont.find((c) => STAT.test(h.low(c.name)));
      const flag = columns.find((c) => c !== id && c.type !== 'continuous' && h.nomLv(c) === 2 && FLAG.test(h.low(c.name)));
      const out = [];
      if (stat) out.push({ score: 71, args: { feature: id.name, stat: stat.name, method: 'preranked' }, why: `${id.name} is unique in every row and ${stat.name} looks like a ranking statistic`, say: `Preranked gene-set enrichment of ${id.name} by ${stat.name} (load gene sets first with load_gene_sets, then pass collection)` });
      if (flag) out.push({ score: 69, args: { feature: id.name, flag: flag.name, method: 'ora' }, why: `${id.name} is unique in every row and ${flag.name} looks like a significance flag`, say: `Over-representation of the genes flagged in ${flag.name} (load gene sets first with load_gene_sets, then pass collection)` });
      return out;
    },
  });
})(StemleafPlatforms);
