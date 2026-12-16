/* Catalogue entry of the Limit of Detection tile. Loaded after kit-platforms.js in every frame and on the
   server (lib/platforms.mjs): a plain script that receives StemleafPlatforms. */
StemleafPlatforms.add({
  tool: 'limit_of_detection', label: 'Limit of Detection', group: 'Method Validation',
  when: 'The detection-capability study of an assay: Limit of Blank and Limit of Detection from blank and low-level results (with reagent lots), the probit hit-rate fit with the concentration at 95 percent detection and its interval, and the precision profile with the Limit of Quantitation.',
  roles: [
    { key: 'y', label: 'Y, Result (classical, quantitation)', types: StemleafPlatforms.CONT },
    { key: 'type', label: 'Type (blank or low sample)', types: StemleafPlatforms.ANY },
    { key: 'sample', label: 'Low-level sample ID', types: StemleafPlatforms.ANY },
    { key: 'lot', label: 'Reagent lot', types: StemleafPlatforms.ANY },
    { key: 'conc', label: 'X, Concentration (probit, quantitation)', types: StemleafPlatforms.CONT },
    { key: 'detected', label: 'Detected (yes or no)', types: StemleafPlatforms.ANY },
    { key: 'hits', label: 'Hits', types: StemleafPlatforms.CONT },
    { key: 'trials', label: 'Trials', types: StemleafPlatforms.CONT },
    { key: 'assigned', label: 'Assigned value (bias)', types: StemleafPlatforms.CONT },
  ],
  args: (v) => {
    const one = StemleafPlatforms.one, strip = StemleafPlatforms.strip;
    const mode = one(v, 'detected') || one(v, 'hits') ? 'probit' : one(v, 'type') ? 'classical' : one(v, 'conc') && one(v, 'y') ? 'loq' : undefined;
    return strip({ mode, y: one(v, 'y'), type: one(v, 'type'), sample: one(v, 'sample'), lot: one(v, 'lot'), conc: one(v, 'conc'), detected: one(v, 'detected'), hits: one(v, 'hits'), trials: one(v, 'trials'), assigned: one(v, 'assigned') });
  },
}, {
  suggest: (columns, h) => {
    const out = [], low = h.low;
    const HIT = /(hit|detect|call|reactiv|amplif|positive|pos_neg|result_call)/, BLANK = /(blank|lob|sample_?type|kind|^type$)/, CONC = /(conc|copies|copy|dilution|input|titer|titre|cfu|iu|ng|pg|level)/;
    const goodLevels = (c) => (c.levels || []).map(String);
    const nom = h.nom.length ? h.nom : columns.filter((c) => c.type !== 'continuous');
    const hitNom = nom.find((c) => HIT.test(low(c.name)) && (h.nomLv(c) == null || h.nomLv(c) === 2));
    const concCol = h.cont.find((c) => CONC.test(low(c.name))) || h.cont[0];
    const hitsCol = h.cont.find((c) => /^hits?$|^n_?detected$|^detected_?n$/.test(low(c.name))), trialsCol = h.cont.find((c) => /^(trials?|replicates?|reps?|n_?tested|total)$/.test(low(c.name)));
    if (hitsCol && trialsCol && concCol && concCol !== hitsCol && concCol !== trialsCol)
      out.push({ score: 76, args: { mode: 'probit', conc: concCol.name, hits: hitsCol.name, trials: trialsCol.name }, why: `${hitsCol.name} and ${trialsCol.name} look like hit counts and replicates per concentration`, say: `Probit limit of detection of ${concCol.name} from ${hitsCol.name} of ${trialsCol.name}` });
    else if (hitNom && concCol) {
      const lv = goodLevels(hitNom), det = lv.find((l) => /^(1|yes|y|true|t|detected|detect|positive|pos|hit|reactive)$/i.test(l));
      out.push({ score: 74, args: { mode: 'probit', conc: concCol.name, detected: hitNom.name, ...(det ? { detected_level: det } : {}) }, why: `${hitNom.name} looks like a detected or not-detected call and ${concCol.name} like the concentration`, say: `Probit limit of detection: ${hitNom.name} by ${concCol.name}` });
    }
    const typeCol = nom.find((c) => BLANK.test(low(c.name)) || goodLevels(c).some((l) => /^(blank|blanks|negative|neg|zero)$/i.test(l)));
    const resCol = h.meas.find((c) => c !== concCol && /(result|signal|value|od|fluor|ct|rfu|intensity|response|score)/.test(low(c.name))) || h.meas.find((c) => c !== concCol);
    if (typeCol && resCol) {
      const lot = nom.find((c) => /(lot|batch|reagent)/.test(low(c.name)) && c !== typeCol);
      out.push({ score: 72, args: { mode: 'classical', y: resCol.name, type: typeCol.name, ...(lot ? { lot: lot.name } : {}) }, why: `${typeCol.name} separates blanks from other samples and ${resCol.name} looks like the result`, say: `Limit of Blank and Limit of Detection of ${resCol.name} by ${typeCol.name}` });
    }
    return out;
  },
});
