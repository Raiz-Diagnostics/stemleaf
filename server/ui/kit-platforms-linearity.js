/* Stemleaf platform catalogue add-on: Linearity (group Method Validation). Inlined after kit-platforms.js in every
   frame and run on the server by lib/platforms.mjs. Plain script: it only calls StemleafPlatforms.add. */
(function (P) {
  'use strict';
  const { CONT, NOM, one, strip } = P;
  P.add({
    tool: 'linearity', label: 'Linearity', group: 'Method Validation',
    when: 'Reportable-range study of an assay: measured values at five or more levels of a known relative concentration, in replicate. Polynomial fits of order 1 to 3 with t tests of the nonlinear terms, deviation from linearity at each level against an allowable nonlinearity, the linear range, repeatability, lack of fit from replicates, percent recovery.',
    roles: [{ key: 'x', label: 'X, Assigned value', types: CONT, required: true }, { key: 'y', label: 'Y, Measured', types: CONT, required: true }, { key: 'by', label: 'By (analyte, lot)', types: NOM }],
    args: (v) => strip({ x: one(v, 'x'), y: one(v, 'y'), by: one(v, 'by'), allowable_pct: 5 }),
  }, {
    suggest: (columns, h) => {
      const STRONG = /(assigned|expected|nominal|theoretical|target|dilution|spiked|spike|known|relative)/, WEAK = /(^|_| )(level|step|conc|concentration|dose|input|copies)($|_| )/;
      const MEAS = /(measured|observed|result|reading|recovered|response|signal|value|obtained|found)/;
      const cont = columns.filter((c) => c.type === 'continuous');
      const xs = cont.filter((c) => STRONG.test(h.low(c.name)));
      const weak = cont.filter((c) => WEAK.test(h.low(c.name)));
      const xCol = xs[0] || weak.find((c) => !/^(level|step)$/.test(h.low(c.name))) || weak[0];
      if (!xCol || h.nrow < 8) return [];
      const rest = cont.filter((c) => c !== xCol && !xs.includes(c) && !/(^|_)(level|step|replicate|rep|run|id|day)($|_)/.test(h.low(c.name)));
      const yCol = rest.find((c) => MEAS.test(h.low(c.name))) || (STRONG.test(h.low(xCol.name)) ? rest[0] : null);
      if (!yCol) return [];
      const by = h.nom.find((c) => /(analyte|assay|test|marker|lot|target)/.test(h.low(c.name)) && (h.nomLv(c) || 2) <= 12);
      const strong = STRONG.test(h.low(xCol.name)) && MEAS.test(h.low(yCol.name));
      return [{ score: strong ? 83 : 64, args: strip({ x: xCol.name, y: yCol.name, by: by && by.name, allowable_pct: 5 }),
        why: `${xCol.name} looks like an assigned level and ${yCol.name} like the measured result`,
        say: `Linearity of ${yCol.name} against ${xCol.name}${by ? ` by ${by.name}` : ''} (polynomial method, allowable 5%)` }];
    },
  });
})(StemleafPlatforms);
