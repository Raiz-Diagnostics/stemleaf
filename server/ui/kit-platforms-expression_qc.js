/* Stemleaf platform catalogue add-on: Expression QC (group Expression and Prediction). Inlined after kit-platforms.js in
   every frame and run on the server by lib/platforms.mjs. Plain script: it only calls StemleafPlatforms.add. */
(function (P) {
  'use strict';
  const { CONT, NOM, one, many, strip } = P;
  P.add({
    tool: 'expression_qc', label: 'Expression QC', group: 'Expression and Prediction',
    when: 'First look at an expression table (samples in rows, one continuous column per gene) before any testing: per-sample library size, detected features, box plots, density curves and relative log expression; sample correlation as a clustered heat map with outlier flags; principal components colored by class and batch, and the association of each leading component with every metadata column, which is how a batch effect shows itself.',
    roles: [
      { key: 'class', label: 'Class', types: NOM },
      { key: 'batch', label: 'Batch (run, plate, site)', types: NOM },
      { key: 'sample', label: 'Sample id', types: NOM },
      { key: 'features', label: 'Features (default: every other continuous column)', types: CONT, multiple: true },
    ],
    args: (v) => strip({ class: one(v, 'class'), batch: one(v, 'batch'), sample: one(v, 'sample'), features: many(v, 'features') }),
  }, {
    suggest: (columns, h) => {
      const CLASS = /(^|_| )(class|subtype|group|diagnosis|dx|label|phenotype|condition|status|type|cohort)($|_| )/;
      const BATCH = /(batch|run|plate|site|lot|center|centre|lane|flowcell|operator|extraction)/;
      const ID = /^(sample|sample_id|sampleid|id|specimen|case|case_id|name)$/;
      const cont = columns.filter((c) => c.type === 'continuous');
      const nom = columns.filter((c) => c.type !== 'continuous');
      // a wide table: many continuous columns against few rows is the shape of an expression matrix
      if (cont.length < 20 || h.nrow < 6 || h.nrow > 500 || cont.length > 5000) return [];
      const cls = nom.find((c) => CLASS.test(h.low(c.name)) && (h.nomLv(c) || 2) >= 2 && (h.nomLv(c) || 2) <= 12) || null;
      const bat = nom.find((c) => c !== cls && BATCH.test(h.low(c.name)) && (h.nomLv(c) || 2) >= 2 && (h.nomLv(c) || 2) <= 30) || null;
      const smp = nom.find((c) => ID.test(h.low(c.name))) || null;
      const score = (cont.length >= 100 ? 78 : cont.length >= 50 ? 70 : 60) + (cls ? 6 : 0) + (bat ? 6 : 0);
      return [{ score, args: strip({ class: cls && cls.name, batch: bat && bat.name, sample: smp && smp.name }),
        why: `${cont.length} continuous columns for ${h.nrow} rows looks like an expression table with samples in rows${cls ? `, ${cls.name} as the class` : ''}${bat ? ` and ${bat.name} as the batch` : ''}`,
        say: `Expression QC of ${h.nrow} samples by ${cont.length} features (library sizes, sample correlation, principal components against ${[cls && cls.name, bat && bat.name].filter(Boolean).join(' and ') || 'the metadata'})` }];
    },
  });
})(StemleafPlatforms);
