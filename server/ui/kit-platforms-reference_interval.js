/* Stemleaf platform catalogue add-on: Reference Interval (group Method Validation). Inlined after kit-platforms.js in every
   frame and run on the server by lib/platforms.mjs. Plain script: it only calls StemleafPlatforms.add. */
(function (P) {
  'use strict';
  const { CONT, NOM, one, strip } = P;
  P.add({
    tool: 'reference_interval', label: 'Reference Interval', group: 'Method Validation',
    when: 'Establish or verify a reference interval from healthy-subject results: nonparametric percentiles with rank-based confidence intervals, normal theory on the raw, log or Box-Cox scale, a robust biweight method with a seeded bootstrap, outlier flags (Tukey, Dixon-Reed), a partition test by a group column (sex, age group), and a check of 20 results against an existing interval.',
    roles: [{ key: 'y', label: 'Y, Results', types: CONT, required: true }, { key: 'by', label: 'By (sex, age group)', types: NOM }],
    args: (v) => strip({ y: one(v, 'y'), by: one(v, 'by'), transform: 'none' }),
  }, {
    suggest: (columns, h) => {
      const RESULT = /(^|_| )(alt|ast|alp|ggt|ldh|creatinine|creat|bun|urea|glucose|hemoglobin|hgb|hematocrit|hct|wbc|rbc|plt|platelet|sodium|potassium|calcium|albumin|bilirubin|cholesterol|triglyceride|tsh|ferritin|crp|psa|result|value|analyte)($|_| |\d)/;
      const REF = /(reference|healthy|normal|donor|control)/;
      const cont = columns.filter((c) => c.type === 'continuous' && !/(^|_)(age|id|row|index|year)($|_)/.test(h.low(c.name)));
      if (h.nrow < 40) return [];
      const yCol = cont.find((c) => RESULT.test(h.low(c.name)));
      if (!yCol) return [];
      const by = h.nom.find((c) => /(sex|gender|age_group|agegroup|age_band|group)/.test(h.low(c.name)) && (h.nomLv(c) || 2) >= 2 && (h.nomLv(c) || 2) <= 6);
      const ref = columns.some((c) => REF.test(h.low(c.name)));
      return [{ score: ref ? 62 : 48, args: strip({ y: yCol.name, by: by && by.name, transform: 'none' }),
        why: `${yCol.name} looks like a laboratory result${by ? ` and ${by.name} like a partitioning column` : ''}`,
        say: `Reference interval for ${yCol.name}${by ? ` by ${by.name}` : ''} (2.5th to 97.5th percentiles with confidence intervals)` }];
    },
  });
})(StemleafPlatforms);
