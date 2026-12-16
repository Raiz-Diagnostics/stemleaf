/* Stemleaf platform catalogue add-on: Classification Performance (group Expression and Prediction). Inlined after
   kit-platforms.js in every frame and run on the server by lib/platforms.mjs. Plain script: it only calls StemleafPlatforms.add. */
(function (P) {
  'use strict';
  const { NOM, one, strip } = P;
  P.add({
    tool: 'classification_performance', label: 'Classification Performance', group: 'Expression and Prediction',
    when: 'How good are categorical calls against a reference: confusion matrix with percentages, overall and per-class percent agreement, PPV and NPV with Wilson and exact intervals, kappa, balanced accuracy and macro F1, indeterminate calls, multi-class AUC from probabilities, reproducibility across runs, sites or operators (Fleiss kappa, discordant samples), and a pass or fail against an acceptance criterion.',
    roles: [{ key: 'truth', label: 'Truth (reference)', types: NOM, required: true }, { key: 'call', label: 'Call', types: NOM, required: true },
      { key: 'sample', label: 'Sample id', types: NOM }, { key: 'run', label: 'Run, site or operator', types: NOM }],
    args: (v) => strip({ truth: one(v, 'truth'), call: one(v, 'call'), sample: one(v, 'sample'), run: one(v, 'run') }),
  }, {
    suggest: (columns, h) => {
      const TRUTH = /(^|_| )(truth|reference|ref|actual|true|gold|expected|known)($|_| )|true_?class|reference_?class|truth/, CALL = /(^|_| )(call|called|predicted|prediction|pred|classif\w*|result|assigned_class)($|_| )|call(ed)?$/;
      const SAMPLE = /(^|_| )(sample|specimen|case|subject|patient)(_?id)?($|_| )|sample_?id/, RUN = /(^|_| )(run|batch|site|operator|replicate|rep|lab)($|_| )/;
      const nom = h.nom.filter((c) => (h.nomLv(c) || 0) >= 2 && (h.nomLv(c) || 0) <= 30);
      const t = nom.find((c) => TRUTH.test(h.low(c.name))), cl = nom.find((c) => c !== t && CALL.test(h.low(c.name)));
      if (!t || !cl || h.nrow < 6) return [];
      const s = columns.find((c) => c.type !== 'continuous' && c !== t && c !== cl && SAMPLE.test(h.low(c.name))), run = nom.find((c) => c !== t && c !== cl && c !== s && RUN.test(h.low(c.name)) && (h.nomLv(c) || 0) <= 24);
      return [{ score: 84, args: strip({ truth: t.name, call: cl.name, sample: s && s.name, run: run && run.name }),
        why: `${t.name} looks like the reference and ${cl.name} like the call${s ? `, ${s.name} like a sample id` : ''}${run ? ` and ${run.name} like a run` : ''}`,
        say: `Classification performance of ${cl.name} against ${t.name}${s ? ` with samples in ${s.name}` : ''}${run ? ` across ${run.name}` : ''}` }];
    },
  });
})(StemleafPlatforms);
