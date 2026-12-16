/* Stemleaf platform catalogue add-on: Consensus Clustering (group Expression and Prediction). Inlined after kit-platforms.js in
   every frame and run on the server by lib/platforms.mjs. Plain script: it only calls StemleafPlatforms.add. Samples are rows, one
   continuous column per feature; leaving the feature role empty means every continuous column. Suggested when a table has at
   least 10 samples and at least 20 continuous columns (and at most 300 samples), the shape of an expression table. */
(function (P) {
  'use strict';
  const { CONT, NOM, many, strip } = P;
  P.add({
    tool: 'consensus_cluster', label: 'Consensus Clustering', group: 'Expression and Prediction',
    when: 'Class discovery: are there stable groups of samples without using the labels? Resamples the samples (and optionally the features) with a seeded generator, clusters each resample (hierarchical or k-means), builds the consensus matrix for k = 2 to a maximum, shows the consensus heat map, the CDF of consensus values, PAC and cluster and item consensus, recommends a k, and reads the clusters against known columns (adjusted Rand index, contingency table, chi-square or Fisher test). Samples in rows, features as continuous columns, up to 300 samples and 5,000 features.',
    roles: [
      { key: 'features', label: 'Features (default: every continuous column)', types: CONT, multiple: true },
      { key: 'compare', label: 'Compare with (known classes, batch)', types: NOM, multiple: true },
    ],
    args: (v) => strip({ features: many(v, 'features'), compare: many(v, 'compare') }),
  }, {
    suggest: (columns, h) => {
      const cont = columns.filter((c) => c.type === 'continuous');
      if (h.nrow < 10 || h.nrow > 300 || cont.length < 20) return [];
      const known = h.nom.filter((c) => (h.nomLv(c) || 2) <= 12 && (h.nomLv(c) || 2) < h.nrow / 2);
      const cls = known.filter((c) => /(class|group|type|subtype|label|diagnosis|arm|cohort|batch|site|run|plate)/.test(h.low(c.name))).slice(0, 3);
      return [{ score: 63, args: strip({ compare: cls.length ? cls.map((c) => c.name) : undefined }),
        why: `${h.nrow} samples and ${cont.length} continuous columns look like an expression table`,
        say: `Consensus clustering of the ${h.nrow} samples on ${cont.length} features, read against ${cls.length ? cls.map((c) => c.name).join(', ') : 'any known class column'}` }];
    },
  });
})(StemleafPlatforms);
