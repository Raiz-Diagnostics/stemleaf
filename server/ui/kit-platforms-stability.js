/* Stemleaf platform catalogue add-on: Stability (group Method Validation). Inlined after kit-platforms.js in every
   frame and run on the server by lib/platforms.mjs. Plain script: it only calls StemleafPlatforms.add. */
(function (P) {
  'use strict';
  const { CONT, NOM, one, strip } = P;
  P.add({
    tool: 'stability', label: 'Stability', group: 'Method Validation',
    when: 'Shelf life of a reagent or sample: a measured value followed over time (days, weeks, months) in one or more lots. Regression on time per lot with confidence limits on the slope, the time at which the one-sided confidence bound for the mean crosses an acceptance limit, poolability of lots (analysis of covariance), and percent change from time zero.',
    roles: [{ key: 'time', label: 'Time (days, months)', types: CONT, required: true }, { key: 'y', label: 'Y, Measured', types: CONT, required: true }, { key: 'lot', label: 'Lot (batch)', types: NOM }],
    args: (v) => strip({ time: one(v, 'time'), y: one(v, 'y'), lot: one(v, 'lot') }),
  }, {
    suggest: (columns, h) => {
      const TIME = /(^|_| )(time|timepoint|time_point|day|days|week|weeks|month|months|hour|hours|storage|stored|duration|age_days|elapsed)($|_| )/;
      const MEAS = /(measured|result|reading|potency|activity|concentration|conc|response|signal|value|titer|titre|assay|recovery|purity|yield)/;
      const SKIP = /(^|_| )(vial|replicate|rep|run|id|sample|index|row|level)($|_| )/;
      const cont = columns.filter((c) => c.type === 'continuous');
      const tCol = cont.find((c) => TIME.test(h.low(c.name)));
      if (!tCol || h.nrow < 6) return [];
      const rest = cont.filter((c) => c !== tCol && !SKIP.test(h.low(c.name)));
      const yCol = rest.find((c) => MEAS.test(h.low(c.name))) || rest[0];
      if (!yCol) return [];
      const lot = h.nom.find((c) => /(lot|batch)/.test(h.low(c.name)) && (h.nomLv(c) || 2) <= 24);
      const strong = MEAS.test(h.low(yCol.name));
      return [{ score: (strong ? 70 : 54) + (lot ? 14 : 0), args: strip({ time: tCol.name, y: yCol.name, lot: lot && lot.name }),
        why: `${tCol.name} looks like storage time and ${yCol.name} like a measurement${lot ? `, with ${lot.name} as the lot` : ''}`,
        say: `Stability of ${yCol.name} against ${tCol.name}${lot ? ` by ${lot.name}` : ''} (regression per lot, shelf life, poolability of lots)` }];
    },
  });
})(StemleafPlatforms);
