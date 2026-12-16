/* Stemleaf platform catalogue add-on: Differential Expression (group Expression and Prediction). Inlined after kit-platforms.js in
   every frame and run on the server by lib/platforms.mjs. Plain script: it only calls StemleafPlatforms.add. */
(function (P) {
  'use strict';
  const { CONT, NOM, one, many, strip } = P;
  P.add({
    tool: 'differential_expression', label: 'Differential Expression', group: 'Expression and Prediction',
    when: 'Which genes differ between classes in a table with samples in rows and one log-scale column per gene: a model per gene with the empirical Bayes moderated t and F (limma style), ordinary t, Welch and Wilcoxon for comparison; contrasts between classes, covariates, a batch factor, paired samples; BH or other FDR, volcano, MA and p-value plots. Count-based (negative binomial) models are not implemented.',
    roles: [{ key: 'class', label: 'Class', types: NOM, required: true }, { key: 'features', label: 'Features (default: every other continuous column)', types: CONT, multiple: true },
      { key: 'covariates', label: 'Covariates', types: CONT, multiple: true }, { key: 'blocks', label: 'Batch or block', types: NOM, multiple: true }, { key: 'subject', label: 'Subject (paired samples)', types: NOM }],
    args: (v) => strip({ class: one(v, 'class'), features: many(v, 'features'), covariates: many(v, 'covariates'), blocks: many(v, 'blocks'), subject: one(v, 'subject') }),
  }, {
    suggest: (columns, h) => {
      const cont = columns.filter((c) => c.type === 'continuous');
      if (cont.length < 20 || h.nrow < 6) return [];
      const CLASS = /(^|_|\s)(class|group|subtype|diagnosis|condition|arm|status|label|phenotype|cohort|type)($|_|\s)/;
      const BATCH = /(batch|run|plate|lane|site|center|centre|lot)/;
      const GENEISH = /^(gene|ensg|enst|probe|feature|g)[_\d.]/i;
      const noms = h.nom.filter((c) => (h.nomLv(c) || 0) >= 2 && (h.nomLv(c) || 0) <= 12);
      const batchCol = noms.find((c) => BATCH.test(h.low(c.name)));
      const cls = noms.find((c) => CLASS.test(h.low(c.name)) && c !== batchCol) || noms.filter((c) => c !== batchCol && !/(^|_)id($|_)/.test(h.low(c.name))).sort((a, b) => (h.nomLv(a) || 99) - (h.nomLv(b) || 99))[0];
      if (!cls) return [];
      const gene = cont.filter((c) => GENEISH.test(c.name)).length;
      const score = gene >= 20 ? 86 : cont.length >= 100 ? 78 : 62;
      return [{ score, args: strip({ class: cls.name, blocks: batchCol ? [batchCol.name] : undefined }),
        why: `${cont.length} continuous columns look like features and ${cls.name} like the class`,
        say: `Differential expression of ${cont.length} features between the levels of ${cls.name}${batchCol ? `, adjusting for ${batchCol.name}` : ''} (moderated t and F, FDR)` }];
    },
  });
})(StemleafPlatforms);
