/*
 * Stemleaf platform catalogue: the one list of analysis platforms, their launch roles and when to use them.
 * Loaded three ways from this single file: by the server (lib/platforms.mjs, for the `platforms` tool and the
 * suggestions load_table returns), by every tile frame after the kit (K.analyze: the Analyze menu and the launch
 * dialog), and inside saved documents. Keep it free of DOM code outside install(K) and free of Node code anywhere.
 */
(function (root, factory) {
  const P = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = P;
  if (root) { root.StemleafPlatforms = P; if (root.StemleafKit) P.install(root.StemleafKit); }
})(typeof window !== 'undefined' ? window : null, function () {
  // Roles: key (the tool argument), label (the button text), types ('continuous' | 'nominal' | 'any'),
  // multiple (a list argument), required. `args(v)` turns the cast roles {key: [names]} into the tool's arguments.
  const CONT = 'continuous', NOM = 'nominal', ANY = 'any';
  const one = (v, k) => (v[k] && v[k][0]) || undefined;
  const many = (v, k) => (v[k] && v[k].length ? v[k].slice() : undefined);
  const strip = (o) => { for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k]; return o; };

  const GROUPS = ['Basic', 'Modeling', 'Quality and Process', 'Method Validation', 'Screening and Diagnostics', 'Specialized Modeling', 'Reliability and Survival', 'Multivariate Methods', 'Tables'];

  const PLATFORMS = [
    { tool: 'distribution', label: 'Distribution', group: 'Basic', when: 'Describe one or more columns: histogram, quantiles, moments, normal fit, capability-style summaries of a single variable.',
      roles: [{ key: 'columns', label: 'Y, Columns', types: ANY, multiple: true, required: true }],
      args: (v) => strip({ columns: many(v, 'columns') }) },
    { tool: 'fit_y_by_x', label: 'Y by X', group: 'Basic', when: 'One Y against one X: regression and polynomial fits for two continuous columns, one-way ANOVA and means comparisons for a nominal X, contingency tables for two nominal columns, logistic fit for a two-level Y.',
      roles: [{ key: 'y', label: 'Y, Response', types: ANY, required: true }, { key: 'x', label: 'X, Factor', types: ANY, required: true }],
      args: (v) => strip({ y: one(v, 'y'), x: one(v, 'x') }) },
    { tool: 'fit_model', label: 'Fit Model', group: 'Modeling', when: 'Several factors and covariates at once: multiple regression and ANOVA with interactions and quadratics, effect tests, adjusted (LS) means with Tukey, leverage plots, a Prediction Explorer; nominal logistic for a two-level Y.',
      roles: [{ key: 'y', label: 'Y', types: ANY, multiple: true, required: true }, { key: 'effects', label: 'Add (effects)', types: ANY, multiple: true, required: true }],
      args: (v) => strip({ y: (v.y && v.y.length === 1) ? v.y[0] : many(v, 'y'), effects: many(v, 'effects') }) },
    { tool: 'matched_pairs', label: 'Matched Pairs', group: 'Basic', when: 'Two measurements of the same thing on the same rows (before and after, two methods, two readers): paired t, Wilcoxon, difference-by-mean plot, Bland-Altman limits of agreement, Passing-Bablok and Deming regression.',
      roles: [{ key: 'y1', label: 'Y, First', types: CONT, required: true }, { key: 'y2', label: 'Y, Second', types: CONT, required: true }, { key: 'by', label: 'By', types: NOM }],
      args: (v) => strip({ y1: one(v, 'y1'), y2: one(v, 'y2'), by: one(v, 'by'), options: ['bland_altman'] }) },
    { tool: 'graph_builder', label: 'Chart Builder', group: 'Basic', when: 'Free-form plots: drag columns to X, Y, overlay and group zones, pick points, lines, smoothers, bars, boxes, histograms, heat maps.',
      roles: [{ key: 'x', label: 'X', types: ANY }, { key: 'y', label: 'Y', types: ANY }, { key: 'overlay', label: 'Overlay', types: NOM }, { key: 'group_x', label: 'Group X', types: NOM }],
      args: (v) => strip({ x: one(v, 'x'), y: one(v, 'y'), overlay: one(v, 'overlay'), group_x: one(v, 'group_x') }) },
    { tool: 'variability', label: 'Variability and Gauge R&R', group: 'Quality and Process', when: 'Reproducibility and repeatability across nested factors (operator, day, run, replicate): variability chart, variance components, Gauge R&R against a tolerance.',
      roles: [{ key: 'y', label: 'Y, Response', types: CONT, required: true }, { key: 'x', label: 'X, Grouping (in order)', types: NOM, multiple: true, required: true }, { key: 'part', label: 'Part, Sample ID', types: NOM }, { key: 'operator', label: 'Operator', types: NOM }],
      args: (v) => strip({ y: one(v, 'y'), x: many(v, 'x'), part: one(v, 'part'), operator: one(v, 'operator') }) },
    { tool: 'control_chart', label: 'Control Charts', group: 'Quality and Process', when: 'Process and assay QC over time: Individuals and Moving Range, XBar-R and S, Levey-Jennings with Westgard rules, p, np, c, u, EWMA, CUSUM, phases, and process capability (Cp, Cpk, Pp, Ppk).',
      roles: [{ key: 'y', label: 'Y', types: CONT, required: true }, { key: 'subgroup', label: 'Subgroup', types: ANY }, { key: 'phase', label: 'Phase', types: NOM }, { key: 'time', label: 'Time (x labels)', types: ANY }],
      args: (v) => strip({ y: one(v, 'y'), subgroup: one(v, 'subgroup'), phase: one(v, 'phase'), time: one(v, 'time') }) },
    { tool: 'diagnostic', label: 'Diagnostic Test / ROC', group: 'Screening and Diagnostics', when: 'Evaluate a test or classifier against a known truth: ROC with DeLong intervals, Youden cutoff, sensitivity, specificity, PPV and NPV at any prevalence, likelihood ratios, kappa, calibration.',
      roles: [{ key: 'truth', label: 'Truth (2 levels)', types: NOM, required: true }, { key: 'score', label: 'Score(s)', types: CONT, multiple: true }, { key: 'predicted', label: 'Predicted class', types: NOM }, { key: 'by', label: 'By', types: NOM }],
      args: (v) => strip({ truth: one(v, 'truth'), score: (v.score && v.score.length === 1) ? v.score[0] : many(v, 'score'), predicted: one(v, 'predicted'), by: one(v, 'by') }) },
    { tool: 'response_screening', label: 'Response Screening', group: 'Screening and Diagnostics', when: 'Many responses against one factor at once (hundreds of genes or analytes by group): a test per column, FDR-adjusted p-values, volcano and FDR plots, a sortable hit table.',
      roles: [{ key: 'y', label: 'Y, Responses', types: CONT, multiple: true, required: true }, { key: 'x', label: 'X, Grouping', types: ANY, required: true }, { key: 'paired_by', label: 'Paired by', types: ANY }],
      args: (v) => strip({ y: many(v, 'y'), x: one(v, 'x'), paired_by: one(v, 'paired_by') }) },
    { tool: 'dose_response', label: 'Fit Curve (dose-response)', group: 'Specialized Modeling', when: 'Standard curves and dose-response: 4PL and 5PL logistic, exponential, Michaelis-Menten, Gompertz, qPCR linear-log with efficiency; EC50 and other EC values, inverse prediction of unknowns, parallelism tests between groups.',
      roles: [{ key: 'x', label: 'X, Concentration', types: CONT, required: true }, { key: 'y', label: 'Y, Response', types: CONT, required: true }, { key: 'group', label: 'Group', types: NOM }],
      args: (v) => strip({ x: one(v, 'x'), y: one(v, 'y'), group: one(v, 'group') }) },
    { tool: 'doe', label: 'DOE (design an experiment)', group: 'Specialized Modeling', when: 'Plan an experiment before there is data (factorial, screening, response-surface and D-optimal designs), evaluate a design, or analyze a designed experiment with a Pareto plot, half-normal plot and Prediction Explorer.',
      roles: [{ key: 'y', label: 'Y, Response(s)', types: CONT, multiple: true }, { key: 'factors', label: 'Factors', types: ANY, multiple: true }], noDataset: true,
      args: (v) => strip({ mode: v.y && v.y.length ? 'analyze' : 'design', y: many(v, 'y'), factors: many(v, 'factors') }) },
    { tool: 'survival', label: 'Survival', group: 'Reliability and Survival', when: 'Time to event with censoring: Kaplan-Meier curves with confidence bands and a risk table, median survival, log-rank and Wilcoxon tests, Nelson-Aalen hazard, Cox proportional hazards with hazard ratios.',
      roles: [{ key: 'time', label: 'Y, Time to Event', types: CONT, required: true }, { key: 'event', label: 'Censor / Event', types: ANY, required: true }, { key: 'group', label: 'Grouping', types: NOM }, { key: 'covariates', label: 'Covariates (Cox)', types: ANY, multiple: true }],
      args: (v) => strip({ time: one(v, 'time'), event: one(v, 'event'), group: one(v, 'group'), covariates: many(v, 'covariates') }) },
    { tool: 'multivariate', label: 'Multivariate', group: 'Multivariate Methods', when: 'Correlations among several continuous columns: correlation matrix, scatterplot matrix with density ellipses, pairwise and nonparametric correlations, outlier distances.',
      roles: [{ key: 'columns', label: 'Y, Columns', types: CONT, multiple: true, required: true, min: 2 }],
      args: (v) => strip({ columns: many(v, 'columns') }) },
    { tool: 'principal_components', label: 'Principal Components', group: 'Multivariate Methods', when: 'Reduce several continuous columns to a few components: eigenvalues, loadings, score and loading plots, biplot, outlier statistics.',
      roles: [{ key: 'columns', label: 'Y, Columns', types: CONT, multiple: true, required: true, min: 2 }, { key: 'color_by', label: 'Color by', types: NOM }],
      args: (v) => strip({ columns: many(v, 'columns'), color_by: one(v, 'color_by') }) },
    { tool: 'hierarchical_cluster', label: 'Hierarchical Clustering', group: 'Multivariate Methods', when: 'Group rows by similarity on several continuous columns: dendrogram, cluster assignment, cluster means, constellation of linked plots.',
      roles: [{ key: 'columns', label: 'Y, Columns', types: CONT, multiple: true, required: true, min: 2 }],
      args: (v) => strip({ columns: many(v, 'columns') }) },
    { tool: 'data_table', label: 'Data Table', group: 'Tables', when: 'See the rows: sort, select, set row states (exclude, hide, color, mark, label), save subsets, export with states.',
      roles: [{ key: 'columns', label: 'Columns (optional)', types: ANY, multiple: true }],
      args: (v) => strip({ columns: many(v, 'columns') }) },
  ];
  const byTool = Object.fromEntries(PLATFORMS.map((p) => [p.tool, p]));
  // Extension point: a file ui/kit-platforms-<name>.js (inlined after this one, and run by lib/platforms.mjs on the
  // server) calls StemleafPlatforms.add(entry, { suggest }) so a new tile registers itself without editing this file.
  // suggest(columns, helpers) returns [{ score, args, why, say }]; helpers = { nrow, cont, meas, nom, nom2, bestY, NAME,
  // low, nomLv, listNames, strip }.
  const EXTRA_SUGGEST = [];
  function addPlatform(p, opts) {
    if (!p || !p.tool || byTool[p.tool]) return;
    if (!GROUPS.includes(p.group)) GROUPS.push(p.group);
    PLATFORMS.push(p); byTool[p.tool] = p;
    if (opts && typeof opts.suggest === 'function') EXTRA_SUGGEST.push({ tool: p.tool, fn: opts.suggest });
  }

  // ----------------------------------------------------------------- fitting
  const isNom = (c) => c.type !== 'continuous';
  const okType = (c, t) => t === ANY || (t === CONT ? c.type === 'continuous' : isNom(c));
  /** Can this platform be launched on these columns? ({name, type, n_levels?}) */
  function fits(p, columns) {
    if (p.noDataset) return true;
    for (const r of p.roles) { if (!r.required) continue; const n = columns.filter((c) => okType(c, r.types)).length; if (n < (r.min || 1)) return false; }
    // Roles that must be distinct columns: two required single roles of the same type need two columns.
    const singles = p.roles.filter((r) => r.required && !r.multiple);
    for (const t of [CONT, NOM]) { const need = singles.filter((r) => r.types === t).length; if (need > 1 && columns.filter((c) => okType(c, t)).length < need) return false; }
    return true;
  }

  // ------------------------------------------------------------- suggestions
  const low = (s) => String(s || '').toLowerCase();
  const nomLv = (c) => (c.n_levels != null ? c.n_levels : (c.levels ? c.levels.length : null));
  const NAME = {
    time: /(^|_| )(time|days?|months?|years?|os|pfs|efs|dfs|followup|follow_up|survival|duration)($|_| )/,
    event: /(^|_| )(event|status|censor|censored|dead|death|died|relapse|progress|progression|recur|vital)($|_| )/,
    operator: /(operator|analyst|tech|instrument|machine|day|run|lot|batch|site|replicate|rep|plate|reader)/,
    conc: /(conc|dose|dilution|concentration|copies|input|ng|pg|nm|um|log10|titer|titre)/,
    truth: /(truth|diagnos|disease|label|class|outcome|status|positive|case|control|subtype|reference|gold|histolog|patholog)/,
    qc: /(qc|control|calibrator|lj|levey|shift|date|run|lot)/,
    paired: /(_?(a|b|1|2|x|y|pre|post|before|after|rep1|rep2|method_?[ab12]|old|new|day_?[12])$)/,
    index: /(^|_)(run|id|idx|index|row|day|rep|replicate|seq|order|sample|no|num|batch|lot|plate|well|position)($|_)/,
    measure: /(score|prob|signal|ct|value|result|conc|od|fluor|intensity|expression|level|titer|titre|yield|response)/,
  };
  const listNames = (cs, n) => cs.slice(0, n).map((c) => c.name).join(', ') + (cs.length > n ? ` and ${cs.length - n} more` : '');
  /**
   * Rank the platforms for a table. columns: [{name, type, n_levels?|levels?}], nrow optional.
   * Returns [{tool, label, args, why, say, score}] best first (at most `max`).
   */
  function suggest(columns, opts) {
    const max = (opts && opts.max) || 5, nrow = (opts && opts.nrow) || 0;
    const cont = columns.filter((c) => c.type === 'continuous');
    // Measurements first: integer-coded run numbers, ids and days are poor Y columns even though they are numeric.
    const measAll = cont.filter((c) => !NAME.index.test(low(c.name)));
    const meas = measAll.length ? measAll : cont;
    const bestY = (exclude) => meas.find((c) => NAME.measure.test(low(c.name)) && !(exclude && exclude(c))) || meas.find((c) => !(exclude && exclude(c))) || meas[0];
    const nom = columns.filter((c) => isNom(c) && (nomLv(c) == null || (nomLv(c) >= 2 && nomLv(c) <= 12)));
    const nom2 = nom.filter((c) => nomLv(c) === 2);
    const out = [];
    const add = (tool, score, args, why, say) => { if (byTool[tool] && fits(byTool[tool], columns)) out.push({ tool, label: byTool[tool].label, score, args, why, say }); };
    const timeCol = cont.find((c) => NAME.time.test(low(c.name)));
    const eventCol = columns.find((c) => NAME.event.test(low(c.name)) && (c.type === 'continuous' ? true : (nomLv(c) || 2) <= 3));
    if (timeCol && eventCol && timeCol !== eventCol) {
      const grp = nom.find((c) => c !== eventCol);
      add('survival', 92, strip({ time: timeCol.name, event: eventCol.name, group: grp && grp.name }), `${timeCol.name} looks like a time to event and ${eventCol.name} like its event indicator`, `Survival of ${timeCol.name} by ${eventCol.name}${grp ? `, grouped by ${grp.name}` : ''}`);
    }
    const ops = nom.filter((c) => NAME.operator.test(low(c.name)));
    if (ops.length && cont.length) {
      const y = bestY((c) => NAME.time.test(low(c.name)) || NAME.conc.test(low(c.name)));
      add('variability', 86, { y: y.name, x: ops.slice(0, 3).map((c) => c.name) }, `${listNames(ops, 3)} look like nested measurement factors`, `Variability chart of ${y.name} by ${listNames(ops, 3)}`);
    }
    const conc = cont.find((c) => NAME.conc.test(low(c.name)));
    if (conc && cont.length >= 2) {
      const y = bestY((c) => c === conc || NAME.conc.test(low(c.name)));
      if (y) add('dose_response', 84, strip({ x: conc.name, y: y.name, group: nom[0] && nom[0].name }), `${conc.name} looks like a concentration or dose`, `Fit Curve (4PL) of ${y.name} by ${conc.name}`);
    }
    if (cont.length >= 20 && nom.length) {
      const x = nom.find((c) => (nomLv(c) || 2) <= 6) || nom[0];
      add('response_screening', 88, { y: cont.map((c) => c.name), x: x.name }, `${cont.length} continuous columns against ${x.name}`, `Response Screening of ${cont.length} columns by ${x.name} (FDR, volcano)`);
    }
    const truth = nom2.find((c) => NAME.truth.test(low(c.name))) || (cont.length >= 1 && nom2.length === 1 && cont.length < 20 ? nom2[0] : null);
    if (truth && cont.length) {
      const pref = meas.filter((c) => NAME.measure.test(low(c.name)) && !NAME.time.test(low(c.name)) && !NAME.conc.test(low(c.name)));
      const scores = (pref.length ? pref : meas.filter((c) => !NAME.time.test(low(c.name)))).slice(0, 3);
      if (scores.length) add('diagnostic', truth && NAME.truth.test(low(truth.name)) ? 82 : 58, { truth: truth.name, score: scores.length === 1 ? scores[0].name : scores.map((c) => c.name) }, `${truth.name} has two levels and can serve as the truth`, `ROC of ${listNames(scores, 3)} against ${truth.name}`);
    }
    // Matched pairs: two continuous columns whose names share a stem.
    let pair = null;
    for (let i = 0; i < cont.length && !pair; i++) for (let j = i + 1; j < cont.length && !pair; j++) {
      const a = low(cont[i].name).replace(NAME.paired, ''), b = low(cont[j].name).replace(NAME.paired, '');
      if (a && a === b && cont[i].name !== cont[j].name && (NAME.paired.test(low(cont[i].name)) || NAME.paired.test(low(cont[j].name)))) pair = [cont[i], cont[j]];
    }
    if (pair) add('matched_pairs', 78, { y1: pair[0].name, y2: pair[1].name, options: ['bland_altman'] }, `${pair[0].name} and ${pair[1].name} look like two measurements of the same thing`, `Matched Pairs (Bland-Altman) of ${pair[0].name} and ${pair[1].name}`);
    if (nom.length && cont.length) {
      const x = nom[0], y = bestY((c) => NAME.time.test(low(c.name)));
      add('fit_y_by_x', 72, { y: y.name, x: x.name }, `${y.name} is continuous and ${x.name} has ${nomLv(x) || 'a few'} levels`, `Y by X: ${y.name} by ${x.name} (one-way)`);
    }
    if (meas.length >= 2 && !pair) add('fit_y_by_x', 62, { y: meas[1].name, x: meas[0].name }, 'two continuous columns', `Y by X: ${cont[1].name} by ${cont[0].name} (bivariate)`);
    if (nom.length && meas.length >= 2) { const fy = bestY(); const cov = meas.find((c) => c !== fy); add('fit_model', 60, { y: fy.name, effects: [...nom.slice(0, 2).map((c) => c.name), ...(cov ? [cov.name] : [])] }, 'several factors and covariates', `Fit Model of ${fy.name} on ${listNames([...nom.slice(0, 2), ...(cov ? [cov] : [])], 3)}`); }
    if (meas.length >= 3 && meas.length < 60) add('multivariate', 66, { columns: meas.slice(0, 12).map((c) => c.name) }, `${meas.length} continuous columns`, `Multivariate correlations of ${listNames(cont, 4)}`);
    if (meas.length >= 4 && meas.length < 200) add('principal_components', 61, { columns: meas.slice(0, 50).map((c) => c.name) }, `${meas.length} continuous columns`, `Principal Components of ${listNames(cont, 4)}`);
    const qcY = meas.find((c) => NAME.qc.test(low(c.name))) || (nrow >= 20 && columns.some((c) => NAME.qc.test(low(c.name))) ? bestY() : null);
    if (qcY && nrow >= 15) add('control_chart', 57, { y: qcY.name }, `${qcY.name} over ${nrow} runs`, `Control chart (IMR) of ${qcY.name}`);
    add('distribution', 55, { columns: columns.slice(0, 6).map((c) => c.name) }, 'always a good first look', `Distribution of ${listNames(columns, 4)}`);
    if (meas.length >= 3) add('hierarchical_cluster', 45, { columns: meas.slice(0, 12).map((c) => c.name) }, `${cont.length} continuous columns`, `Hierarchical clustering on ${listNames(cont, 4)}`);
    if (meas.length >= 1) { const gy = bestY(); add('graph_builder', 44, strip({ x: nom[0] ? nom[0].name : meas[0].name, y: gy.name, overlay: nom[1] ? nom[1].name : undefined }), 'free-form plot', `Chart Builder: ${gy.name} by ${nom[0] ? nom[0].name : meas[0].name}`); }
    for (const e of EXTRA_SUGGEST) {
      let rs = []; try { rs = e.fn(columns, { nrow, cont, meas, nom, nom2, bestY, NAME, low, nomLv, listNames, strip }) || []; } catch (_) { rs = []; }
      for (const r of rs) add(e.tool, r.score, r.args, r.why, r.say);
    }
    // Best first, one entry per platform.
    // A suggestion is a ready tool call: one whose arguments would name hundreds of columns (a wide expression table) is left out;
    // the platforms that take a name pattern (Classifier, Differential Expression, Expression QC) suggest themselves with one.
    for (let k = out.length - 1; k >= 0; k--) { let len = 0; try { len = JSON.stringify(out[k].args || {}).length; } catch (e) { len = 0; } if (len > 4000) out.splice(k, 1); }
    out.sort((a, b) => b.score - a.score);
    const seen = new Set(); const uniq = [];
    for (const s of out) { if (seen.has(s.tool)) continue; seen.add(s.tool); uniq.push(s); if (uniq.length >= max) break; }
    return uniq;
  }

  /** The request a user or a tile can put in the chat; the model calls the tool with these arguments. */
  function request(tool, dataset, args) {
    const p = byTool[tool]; const a = JSON.stringify(args || {});
    // The model may not have loaded this table itself (a tile can load one) and may not have this tool in view (hosts with many
    // tools load them on demand), so the request says both: without it the model answers that the table or the tool does not exist.
    const have = dataset ? ` ${dataset} is already loaded on the Stemleaf server (a table loaded from a tile does not appear in your earlier calls; list_datasets confirms it).` : '';
    return `Stemleaf: open ${p ? p.label : tool} (tool ${tool}) on dataset ${dataset || '(none)'} with arguments ${a}, and show the tile.${have} If the tool ${tool} is not among the tools you have loaded, search your tools for it on the Stemleaf connector before saying it is unavailable.`;
  }

  /** The catalogue as text for the `platforms` tool and the skill. */
  function catalogueText(columns, nrow) {
    const lines = ['Stemleaf platforms (tiles). Call the tool named in brackets after load_table.'];
    for (const g of GROUPS) {
      const ps = PLATFORMS.filter((p) => p.group === g); if (!ps.length) continue;
      lines.push(`\n${g}`);
      for (const p of ps) lines.push(`  ${p.label} [${p.tool}]: ${p.when} Roles: ${p.roles.map((r) => `${r.key}${r.required ? '' : '?'}${r.multiple ? '[]' : ''} (${r.types})`).join(', ')}.`);
    }
    if (columns && columns.length) {
      const s = suggest(columns, { max: 5, nrow });
      lines.push('\nSuggested for this table:');
      for (const x of s) lines.push(`  ${x.say}: ${x.tool} ${JSON.stringify(x.args)} (${x.why})`);
    }
    return lines.join('\n');
  }

  // ------------------------------------------------------------ frame glue
  function install(K) {
    if (!K || K.analyze) return;
    const h = K.h;
    const analyze = {
      _columns: null, _dataset: null, _nrow: 0, _ctx: null,
      /** Called by the kit with every structuredContent so the menu knows the table's columns. */
      note(sc) { if (!sc) return; if (Array.isArray(sc._filter_columns)) analyze._columns = sc._filter_columns; const ds = sc.dataset || (sc._spec && sc._spec.dataset); if (ds) analyze._dataset = ds; if (sc._nrow_total) analyze._nrow = sc._nrow_total; },
      /** "Analyze ▾" button: suggestions for this table, then every platform by group. */
      button({ ctx, dataset = null, columns = null } = {}) {
        const b = h('button', { class: 'sl-btn sl-analyze-btn', type: 'button', text: 'Analyze ▾', title: 'Open another platform on this table (Analyze menu)' });
        b.onclick = () => {
          const cols = columns || analyze._columns || []; const ds = dataset || analyze._dataset;
          const items = [];
          const sug = cols.length ? suggest(cols, { max: 4, nrow: analyze._nrow }) : [];
          if (sug.length) { items.push({ label: 'Suggested for this table', disabled: true }); for (const s of sug) items.push({ label: '   ' + s.say, onClick: () => analyze.send(ctx, s.tool, ds, s.args, s.label) }); items.push({ hr: true }); }
          for (const g of GROUPS) {
            const ps = PLATFORMS.filter((p) => p.group === g); if (!ps.length) continue;
            items.push({ label: g, disabled: true });
            for (const p of ps) items.push({ label: '   ' + p.label + '…', disabled: cols.length ? !fits(p, cols) : false, onClick: () => analyze.open(ctx, p, cols, ds) });
          }
          if (K.popMenu) K.popMenu(b, items); else alert(items.filter((i) => !i.disabled && !i.hr).map((i) => i.label.trim()).join('\n'));
        };
        return b;
      },
      /** The launch dialog for one platform (a launch window: click a column, click a role). */
      open(ctx, p, columns, dataset) {
        document.querySelectorAll('.sl-modal').forEach((e) => e.remove());
        const roles = p.roles.map((r) => ({ key: r.key, label: r.label + (r.required ? '' : ''), multiple: !!r.multiple, types: r.types, required: !!r.required }));
        const typed = columns.map((c) => ({ name: c.name, type: c.type === 'continuous' ? 'continuous' : 'nominal' }));
        const msg = h('div', { class: 'sl-muted sl-launch-msg' });
        const overlay = h('div', { class: 'sl-modal' });
        const close = () => overlay.remove();
        const dlg = K.launch({ columns: typed, roles, title: p.label, onCancel: close, onOk: (values) => {
          for (const r of p.roles) {
            const got = values[r.key] || [];
            if (r.required && got.length < (r.min || 1)) { msg.textContent = `${r.label}: ${r.min && r.min > 1 ? `choose at least ${r.min} columns` : 'required'}.`; return; }
            const bad = got.map((n) => columns.find((c) => c.name === n)).filter((c) => c && !okType(c, r.types));
            if (bad.length) { msg.textContent = `${r.label} needs ${r.types === CONT ? 'continuous' : 'nominal'} columns (${bad.map((c) => c.name).join(', ')} ${bad.length === 1 ? 'is' : 'are'} not).`; return; }
          }
          const args = p.args(values);
          close(); analyze.send(ctx, p.tool, dataset, args, p.label);
        } });
        const box = h('div', { class: 'sl-modal-box' }, h('div', { class: 'sl-modal-head' }, h('span', { class: 'sl-title', text: p.label }), h('button', { class: 'sl-btn', type: 'button', text: '×', title: 'Close' })),
          h('div', { class: 'sl-muted sl-launch-when', text: p.when }), dlg, msg);
        box.querySelector('.sl-modal-head button').onclick = close;
        overlay.append(box); overlay.addEventListener('mousedown', (ev) => { if (ev.target === overlay) close(); });
        document.body.append(overlay);
        return overlay;
      },
      /** Send the request into the chat (host) or show it to copy (saved document). */
      async send(ctx, tool, dataset, args, label) {
        const text = request(tool, dataset, args);
        const chat = K.chat; const status = (ctx && ctx.status) || (() => {});
        if (!ctx || ctx.standalone || !chat) { analyze.showCopy(text, label); return; }
        status(`Asking Claude to open ${label || tool}…`);
        const r = await chat.ask(text, null, {});
        if (r && r.ok) status(`Sent: Claude is opening ${label || tool}.`); else { status('The host did not take the message; copy the request below into the chat.'); analyze.showCopy(text, label); }
      },
      showCopy(text, label) {
        document.querySelectorAll('.sl-modal').forEach((e) => e.remove());
        const ta = h('textarea', { class: 'sl-ask-copy', readonly: 'readonly', rows: '3' }); ta.value = text;
        const note = h('span', { class: 'sl-muted', text: 'Paste this into the chat to open the view.' });
        const copy = h('button', { class: 'sl-btn primary', type: 'button', text: 'Copy' });
        copy.onclick = async () => { try { await navigator.clipboard.writeText(text); note.textContent = 'Copied. Paste it into the chat.'; } catch (_) { ta.focus(); ta.select(); note.textContent = 'Select and copy, then paste it into the chat.'; } };
        const overlay = h('div', { class: 'sl-modal' }); const closeBtn = h('button', { class: 'sl-btn', type: 'button', text: 'Close' }); closeBtn.onclick = () => overlay.remove();
        overlay.append(h('div', { class: 'sl-modal-box' }, h('div', { class: 'sl-modal-head' }, h('span', { class: 'sl-title', text: `Open ${label || 'platform'}` })), ta, h('div', { class: 'sl-launch-actions-row' }, copy, closeBtn, note)));
        document.body.append(overlay); ta.focus(); ta.select();
      },
      suggest, fits, request, PLATFORMS, GROUPS, byTool,
    };
    K.analyze = analyze;
  }

  return { PLATFORMS, GROUPS, byTool, fits, suggest, request, catalogueText, install, add: addPlatform, CONT, NOM, ANY, one, many, strip };
});
