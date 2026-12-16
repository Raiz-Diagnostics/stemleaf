/* Stemleaf platform catalogue add-on: Partition (group Modeling). Inlined after kit-platforms.js in every
   frame and run on the server by lib/platforms.mjs. Plain script: it only calls StemleafPlatforms.add. */
(function (P) {
  'use strict';
  const { ANY, one, many, strip } = P;
  P.add({
    tool: 'partition', label: 'Partition', group: 'Modeling',
    when: 'Which factors, and which cut points, separate the response: a decision tree grown one split at a time (Split, Go, Prune), for a continuous response (sum of squares) or a nominal one (likelihood-ratio G2), with -log10(p) for every candidate, the split history, column contributions and leaves that select their rows. Use it to explore, not as a validated classifier.',
    roles: [{ key: 'y', label: 'Y, Response', types: ANY, required: true }, { key: 'x', label: 'X, Factors', types: ANY, multiple: true, required: true }],
    args: (v) => strip({ y: one(v, 'y'), x: many(v, 'x'), grow: 1 }),
  }, {
    suggest: (columns, h) => {
      if (h.nrow < 30 || columns.length < 3) return [];
      const OUT = /(outcome|response|class|label|status|diagnosis|subtype|result|target|y)$/;
      const nomY = h.nom2.find((c) => OUT.test(h.low(c.name)));
      const contY = h.meas.find((c) => /(outcome|response|result|score|yield|value|target)/.test(h.low(c.name)));
      const y = nomY || contY;
      if (!y) return [];
      const xs = columns.filter((c) => c !== y && (c.type === 'continuous' || (h.nomLv(c) || 2) <= 40) && !/(^|_)(id|sample|name|barcode)($|_)/.test(h.low(c.name))).slice(0, 12);
      if (xs.length < 2) return [];
      return [{ score: 52, args: strip({ y: y.name, x: xs.map((c) => c.name), grow: 1 }),
        why: `${y.name} looks like an outcome and ${xs.length} other columns could explain it`,
        say: `Partition tree of ${y.name} by ${h.listNames(xs, 4)}` }];
    },
  });
})(StemleafPlatforms);
