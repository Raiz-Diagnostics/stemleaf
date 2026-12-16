/* Stemleaf platform catalogue add-on: Clustered Heatmap (group Expression and Prediction). Inlined after kit-platforms.js in
   every frame and run on the server by lib/platforms.mjs. Plain script: it only calls StemleafPlatforms.add. */
(function (P) {
  'use strict';
  const { CONT, ANY, many, strip } = P;
  P.add({
    tool: 'heatmap', label: 'Clustered Heatmap', group: 'Expression and Prediction',
    when: 'Samples in rows and one continuous column per feature (gene, analyte): the standard expression figure. Features in the rows of the picture, samples in its columns, row z-scores, hierarchical clustering of both with dendrograms, annotation tracks for class and batch, a cut into k clusters, linked selection of samples.',
    roles: [{ key: 'features', label: 'Features (continuous columns)', types: CONT, multiple: true, required: true }, { key: 'annotations', label: 'Annotation tracks', types: ANY, multiple: true }],
    args: (v) => strip({ features: many(v, 'features'), annotations: many(v, 'annotations') }),
  }, {
    suggest: (columns, h) => {
      const cont = columns.filter((c) => c.type === 'continuous');
      if (cont.length < 20 || h.nrow < 6) return [];
      const prefix = (() => { const names = cont.map((c) => c.name); let p = names[0]; for (const n of names) { while (p && !n.startsWith(p)) p = p.slice(0, -1); } return p; })();
      const annotations = h.nom.filter((c) => (h.nomLv(c) || 0) >= 2 && (h.nomLv(c) || 0) <= 12).slice(0, 3).map((c) => c.name);
      const expr = /(gene|expr|probe|ensg|rna|transcript|feature)/;
      const looks = cont.filter((c) => expr.test(h.low(c.name))).length >= cont.length * 0.6;
      return [{ score: looks ? 85 : 63, args: strip({ ...(prefix && prefix.length >= 2 && cont.every((c) => c.name.startsWith(prefix)) ? { feature_pattern: prefix + '*' } : { features: cont.slice(0, 200).map((c) => c.name) }), top_n: cont.length > 100 ? 100 : undefined, annotations: annotations.length ? annotations : undefined }),
        why: `${cont.length} continuous columns for ${h.nrow} samples look like an expression table`,
        say: `Clustered heat map of ${cont.length > 100 ? 'the 100 most variable of ' : ''}${cont.length} features${annotations.length ? ', with ' + annotations.join(' and ') + ' tracks' : ''}` }];
    },
  });
})(StemleafPlatforms);
