/* Stemleaf platform catalogue add-on: Precision Study (group Method Validation). Inlined after kit-platforms.js in every
   frame and run on the server by lib/platforms.mjs. Plain script: it only calls StemleafPlatforms.add. */
(function (P) {
  'use strict';
  const { CONT, NOM, ANY, one, strip } = P;
  P.add({
    tool: 'precision', label: 'Precision Study', group: 'Method Validation',
    when: 'Nested precision experiment: replicates within runs within days (optionally within sites or lots above the days), per sample or level. Repeatability, between-run, between-day and within-laboratory SD and CV with confidence intervals, and verification against a claimed SD or CV.',
    roles: [{ key: 'y', label: 'Y, Result', types: CONT, required: true }, { key: 'day', label: 'Day', types: ANY, required: true }, { key: 'run', label: 'Run (within day)', types: ANY },
      { key: 'sample', label: 'Sample or level', types: NOM }, { key: 'site', label: 'Site or lot (above day)', types: ANY }],
    args: (v) => strip({ y: one(v, 'y'), day: one(v, 'day'), run: one(v, 'run'), sample: one(v, 'sample'), site: one(v, 'site') }),
  }, {
    suggest: (columns, h) => {
      const DAY = /(^|_| )(day|days|date|dates)($|_| )/, RUN = /(^|_| )(run|runs|batch|session|series|plate)($|_| )/, SITE = /(^|_| )(site|lab|laboratory|lot|instrument|center|centre)($|_| )/;
      const SAMPLE = /(sample|level|control|pool|specimen|material)/, MEAS = /(result|value|measured|reading|signal|response|conc|concentration|copies|ct)/;
      const dayCol = columns.find((c) => DAY.test(h.low(c.name)));
      if (!dayCol || h.nrow < 8) return [];
      const runCol = columns.find((c) => c !== dayCol && RUN.test(h.low(c.name)));
      const siteCol = columns.find((c) => c !== dayCol && c !== runCol && SITE.test(h.low(c.name)) && (c.type === 'nominal' || (h.nomLv ? h.nomLv(c) : 99) <= 12));
      const skip = (c) => c === dayCol || c === runCol || c === siteCol || /(^|_)(id|replicate|rep|n|row|index|number)($|_)/.test(h.low(c.name));
      const yCol = columns.find((c) => c.type === 'continuous' && !skip(c) && MEAS.test(h.low(c.name))) || (runCol ? columns.find((c) => c.type === 'continuous' && !skip(c)) : null);
      if (!yCol) return [];
      const sample = h.nom.find((c) => c !== dayCol && c !== runCol && c !== siteCol && SAMPLE.test(h.low(c.name)) && (h.nomLv(c) || 2) <= 24);
      const strong = !!runCol && MEAS.test(h.low(yCol.name));
      return [{ score: strong ? 84 : runCol ? 70 : 56, args: strip({ y: yCol.name, day: dayCol.name, run: runCol && runCol.name, site: siteCol && siteCol.name, sample: sample && sample.name }),
        why: `${dayCol.name}${runCol ? ` and ${runCol.name}` : ''} look like the day${runCol ? ' and run' : ''} of a precision experiment and ${yCol.name} like the result`,
        say: `Precision study of ${yCol.name}: ${siteCol ? siteCol.name + ' > ' : ''}${dayCol.name}${runCol ? ' > ' + runCol.name : ''} > replicate${sample ? ` by ${sample.name}` : ''}` }];
    },
  });
})(StemleafPlatforms);
