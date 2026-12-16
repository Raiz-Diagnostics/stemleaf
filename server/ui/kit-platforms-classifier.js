/* Stemleaf platform catalogue add-on: Classifier (group Expression and Prediction). Inlined after kit-platforms.js in every
   frame and run on the server by lib/platforms.mjs. Plain script: it only calls StemleafPlatforms.add. */
(function (P) {
  'use strict';
  const { CONT, NOM, one, many, strip } = P;
  P.add({
    tool: 'classifier', label: 'Classifier', group: 'Expression and Prediction',
    when: 'Predict a class (subtype, diagnosis) from many continuous features (genes, markers) in a table with samples in rows: nearest shrunken centroids, linear predictor score, diagonal LDA, k nearest neighbors or penalized multinomial regression, with feature selection and tuning inside the cross-validation folds (no leakage), confusion matrix, per-class sensitivity and specificity with intervals, multi-class AUC, an indeterminate zone, and a model you can lock and apply to another table.',
    roles: [{ key: 'class', label: 'Class (true labels)', types: NOM, required: true }, { key: 'features', label: 'Features', types: CONT, multiple: true }, { key: 'group', label: 'Group (replicates of a subject)', types: NOM }],
    args: (v) => strip({ class: one(v, 'class'), features: many(v, 'features'), group: one(v, 'group'), method: 'centroids', folds: 5, seed: 1 }),
  }, {
    suggest: (columns, h) => {
      const cont = columns.filter((c) => c.type === 'continuous');
      if (cont.length < 20 || h.nrow < 20) return [];
      const HINT = /^(class|label|subtype|diagnosis|type|status|target|truth|outcome)$/;
      const cls = h.nom.filter((c) => (h.nomLv(c) || 2) >= 2 && (h.nomLv(c) || 2) <= 12);
      const c = cls.find((x) => HINT.test(h.low(x.name))) || cls.find((x) => /(class|label|subtype|diagnos)/.test(h.low(x.name)));
      if (!c) return [];
      // score 86: ties the Differential Expression suggestion (86) and ranks above Heatmap (85) and Matched Pairs (78), so that a table with a class column and 20+ features lists Expression QC, Differential Expression and the Classifier together
      // a common name prefix for the feature columns (G001, G002, ... or ENSG...) keeps the call short for wide tables
      const counts = {};
      for (const f of cont) { const m = /^([A-Za-z_]+)[0-9]/.exec(f.name); if (m) counts[m[1]] = (counts[m[1]] || 0) + 1; }
      const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      const pattern = best && best[1] >= 0.8 * cont.length ? `${best[0]}*` : null;
      return [{ score: 86, args: strip({ class: c.name, feature_pattern: pattern, method: 'centroids', folds: 5, seed: 1 }),
        why: `${c.name} looks like a class label and ${cont.length} columns are continuous features`,
        say: `Classify ${c.name} from ${cont.length} features with cross-validation (shrunken centroids)` }];
    },
  });
})(StemleafPlatforms);
