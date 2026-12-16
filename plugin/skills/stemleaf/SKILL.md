---
name: stemleaf
description: Interactive statistics in Claude, computed in R by the Stemleaf MCP server. Each analysis returns the numbers as text and, where the host renders MCP Apps, an interactive tile. Use when the user asks for summary statistics, a histogram or distribution, a group comparison, regression or ANOVA, a paired or method comparison (Bland-Altman, Passing-Bablok, Deming), a gauge or variability study, a control chart, ROC or diagnostic accuracy, screening many columns with FDR, a standard curve or EC50, survival analysis, an experimental design, sample size or power, correlations, PCA or clustering, assay validation (limit of detection, linearity, precision, reference interval, stability), an expression matrix (QC, differential expression, heat map, classifier, gene sets), reshaping or summarizing a table, a computed column, a journal of the analyses run, or says "open Stemleaf".
---

# Stemleaf: statistics tiles

Stemleaf is an MCP App server. Each analysis tool returns a text result that summarizes the
numbers (statistics tables, p-values, eigenvalues) so you can report them without opening a tile,
and, in hosts that render MCP Apps (Claude Desktop, claude.ai), opens an interactive tile named
after the `filename` you pass. Where a host does not render MCP Apps (Claude Code, for example), the
text result is complete by itself; for the interactive view call the tool with `html: true` and save
the returned document as `<filename>.html` (see "Saved HTML views").

## Where the data goes

In local mode the server runs on the user's own machine and tables stay there: in memory, with autosave
files under `Documents/stemleaf/autosave` and exports under `Documents/stemleaf`. With a self-hosted HTTP
server the `content` you pass to `load_table` travels to that server and is held in memory only, under a
dataset id, until the server restarts. The authors of Stemleaf operate no server. You see only what the
tools return (column names, summaries, statistics, and any rows or pictures you ask for). Use data the
user is allowed to analyze this way. No PHI or re-identifiable patient information (names, MRNs, dates of
birth, full service dates) on a server the user does not control; if a table carries such columns, tell
the user and ask them to drop or recode them before loading.

## How to call

Call the tools by name with JSON arguments. You see only the text content of the result. Every tile
tool opens one tile named after `filename` (optional; a name is made up when it is omitted). Use a short
stem (letters, digits, underscores, no extension) and a new filename for each new tile.

## Workflow

1. Call `load_table` once per table. It returns a dataset id (for example `ds_1`), a column
   summary (names, inferred type `continuous` or `nominal`, N and missing counts) and a short
   "Suggested next" list: three to five analyses that fit the columns, each a ready tool call.
   Show those suggestions to the user as choices (numbered, one line each) unless the user already
   asked for a specific analysis. With no table of the user's own, `load_sample_table` loads a bundled
   synthetic one. When the user says "open Stemleaf" with no analysis in mind,
   call `stemleaf` (the Home tile) and, where tiles do not render, `platforms` for the catalogue.
2. Call tile tools with that dataset id. Reuse the id across calls; do not reload the same table.
3. Read the numbers from the text result and report them in prose or a small table, then tell
   the user which tile to open for the interactive view.

Dataset ids live only as long as the server process. If a call reports an unknown dataset,
reload the table and continue.

## Tools

Exact tool names and main arguments. Optional arguments are marked with `?`. On every tile `dataset` is
the id from `load_table` and `filename` is optional; tiles take further display options that their
schemas list.

| Tool | Arguments | What you get |
| :- | :- | :- |
| `load_table` | `content?`, `path?`, `sheet?`, `name?` | Dataset id plus column summary. Give `content` or `path`. `content` is CSV or TSV text, or JSON rows (a list of objects). Keep it under about 5 MB. Tables are held in memory only: the server sets the total from the memory it can use (`STEMLEAF_MEMORY_MB` overrides it), and a user may hold up to 1,000 tables on a single-user server or 200 each when users sign in (`STEMLEAF_MAX_TABLES`); beyond a limit the table unused the longest is dropped. `name` is a short label for the table. `path` (local mode only, Claude Desktop with the server on the user's own machine; an HTTP server refuses it) loads a file from the full path instead of `content`, for tables too large to paste (up to 200 MB, 200,000 rows, 30,000 columns, 10 million cells). Path formats: CSV, TSV and other delimited text, JSON, Excel (`.xlsx`, `.xlsm`), any of the text types gzipped (`.gz`), and SAS (`.sas7bdat`, `.xpt`), SPSS (`.sav`, `.zsav`, `.por`) and Stata (`.dta`) files through the R package `haven` (optional; the error says how to install it). Old `.xls`, `.xlsb`, `.ods`, `.numbers` and `.jmp` files are refused with advice to export CSV or Excel. `sheet` (only with a path to an Excel workbook) names the sheet or counts from 1; the default is the first sheet that has cells. |
| `load_sample_table` | `sample` (`class_demo`, `measures`, `demo_assay`) | Loads one of the bundled synthetic tables and returns its dataset id, for trying Stemleaf without data. |
| `list_datasets` | none | The loaded tables with their ids, sizes and the store's capacity. Use it to check an id, not as a start screen. |
| `restore_session` | `file?`, `all?` | Local mode only. Stemleaf autosaves every table that holds work (excluded rows, colors, computed columns, subsets, derived and pasted tables) to `Documents/stemleaf/autosave` a few seconds after each change, because closing Claude Desktop clears the tables in memory. With no arguments it lists the autosaved tables, newest first; `file` loads one, `all: true` loads up to 20 from earlier sessions. It removes nothing. A restored table gets a new dataset id, so rerun earlier analyses on it. Files older than 14 days are removed. On an HTTP server it says nothing is stored and points to `export_table`. Call it first when the user returns after closing Claude Desktop and asks for their table. |
| `discard_autosave` | `file?` | Local mode only. Removes one autosaved file (`file`) or every file from earlier sessions. It deletes files, so call it only when the user asks. |
| `data_table` | `dataset`, `columns?`, `sort_by?`, `descending?`, `filename?` | A data grid (up to 1,000 rows shown): sort, filter, column types, new-column dialog. |
| `distribution` | `dataset`, `columns` (one to six; `column` is still accepted for one), `log?`, `bins?`, `stack?`, `normal_quantile?`, `options?`, `filename?` | Continuous column: histogram with outlier box plot, Quantiles (100% maximum down to 0% minimum), Summary Statistics (Mean, Std Dev, Std Err Mean, Upper 95% Mean, Lower 95% Mean, N) and Shapiro-Wilk. Nominal column: bar chart and Frequencies table. `log: true` uses a log axis. |
| `fit_y_by_x` | `dataset`, `y`, `x`, `log_x?`, `log_y?`, `degree?`, `options?`, `assumptions?`, `equivalence_margin?`, `x_nominal?`, `y_nominal?`, `filename?` | Chooses the report from the column types. Continuous y by continuous x: Bivariate Fit (scatter, linear fit with confidence band, Summary of Fit, Analysis of Variance, Parameter Estimates). Continuous y by nominal x: Oneway Analysis (points, box plots, mean diamonds, Means and Anova, Welch t test when x has two levels). Nominal y by nominal x: Contingency table with Likelihood Ratio and Pearson chi-square. A nominal y with two levels by a continuous x gives a logistic fit. `x_nominal` or `y_nominal` treats a numeric column as groups. |
| `multivariate` | `dataset`, `columns?`, `options?`, `ellipses?`, `alpha?`, `histograms?`, `cluster?`, `filename?` | Correlations matrix and Scatterplot Matrix over the continuous columns given (all continuous columns when `columns` is omitted). |
| `principal_components` | `dataset`, `columns?`, `on_covariances?`, `components?`, `plane?`, `color_by?`, `outlier_k?`, `show?`, `filename?` | Principal components on correlations (or covariances): eigenvalue table with percent of variance, Scree Plot, Score Plot and Loading Plot with component selectors, 3D score and loading plots, biplot, outlier analysis. |
| `graph_builder` | `dataset`, `filename?`, `x?`, `y?`, `group_x?`, `group_y?`, `wrap?`, `page?`, `color?`, `overlay?`, `element?` | Chart Builder: drag-and-drop zones, Points, Smoother, Line of Fit, Bar, Box Plot, Histogram, trellis and paging. Open it with a sensible first X and Y; the user explores interactively in the tile. |
| `hierarchical_cluster` | `dataset`, `columns?`, `method?`, `distance?`, `standardize?`, `k?`, `filename?` | Hierarchical clustering (Ward by default): dendrogram with a draggable cut, clustering history, cluster summary, two-way color map, parallel coordinate plots. |
| `fit_model` | `dataset`, `y` (one or a list), `effects` (strings: `"A"`, `"A*B"`, `"A*A"`), `macros?` (`full_factorial`, `response_surface`), `weight?`, `freq?`, `effect_details?`, `prediction_profiler?`, `leverage_plots?`, `vif?`, `filename?` | Fit Model, Standard Least Squares: any mix of continuous and nominal effects with interactions and quadratics (effect coding), Summary of Fit, ANOVA, Parameter and Expanded Estimates, Effect Tests, LS means with Tukey letters, leverage plots, residual diagnostics, a Prediction Explorer with desirability. A two-level nominal `y` gives the Nominal Logistic personality. |
| `matched_pairs` | `dataset`, `y1`, `y2` (or `pairs`), `by?`, `options?` (`bland_altman`, `ba_percent`, `passing_bablok`, `deming`, `scatter`, `pairs_plot`), `alpha?`, `deming_ratio?`, `limit_multiplier?` (Bland-Altman limits at mean difference +/- this many SDs: 1.96 default, 2 for the 1986 convention), `filename?` | Matched Pairs: mean difference with CI, paired t, Wilcoxon signed-rank and sign tests, difference-by-mean plot; method comparison: Bland-Altman limits of agreement with CIs, Passing-Bablok (up to 3,000 pairs) and Deming regression. Use for two measurements of the same thing (before and after, two methods or readers). |
| `variability` | `dataset`, `y`, `x` (list of grouping columns, outer to inner), `part?`, `operator?`, `standard?`, `options?`, `model?` (`nested`, `crossed`, ...), `tolerance?` or `lsl?`/`usl?`, `filename?` | Variability and Gauge R&R: cell and group means, std dev chart, variance components by EMS, Gauge R&R (repeatability, reproducibility, part-to-part, % of tolerance, distinct categories), heterogeneity tests, bias against a standard. Use for reproducibility and repeatability studies. |
| `control_chart` | `dataset`, `y`, `subgroup?`, `phase?`, `time?`, `chart?` (`imr`, `xbar_r`, `xbar_s`, `levey_jennings`, `p`, `np`, `c`, `u`, `ewma`, `cusum`), `tests?`, `westgard?`, `baseline?`, `mean?`, `sd?`, `capability?`, `lsl?`, `usl?`, `target?`, `filename?` | Control Charts and Process Capability: Shewhart charts with Nelson tests, Levey-Jennings with the Westgard rules, attribute charts, EWMA, CUSUM, phases, Cp, Cpk, Pp, Ppk, Cpm with PPM out of spec. Use for QC runs and run acceptance. |
| `diagnostic` | `dataset`, `truth`, `positive?`, `score` (one or a list), `predicted?`, `direction?`, `prevalence?`, `cutoff?`, `by?`, `compare_curves?`, `calibration?`, `kappa?`, `filename?` | Diagnostic test and classifier evaluation: ROC with DeLong CI and DeLong comparison of curves, Youden cutoff, sensitivity, specificity, PPV, NPV at the sample or a given prevalence with Wilson or Clopper-Pearson CIs, likelihood ratios, Cohen's kappa, McNemar, calibration with Hosmer-Lemeshow; a draggable cutoff in the tile. |
| `response_screening` | `dataset`, `y` (list, or `"all_numeric"`) or `y_pattern` (regex), `x`, `paired_by?`, `test?` (`welch`, `t`, `anova`, `wilcoxon`, `kruskal`, `correlation`, `spearman`), `fdr_method?` (`BH`, `BY`, `bonferroni`, `holm`), `alpha?`, `fc_threshold?`, `log2_data?`, `top?`, `filename?` | Response Screening: one test per response column against X, FDR-adjusted p-values, volcano and FDR p-value plots, a sortable hit table; thousands of columns in seconds. Use for "which genes or analytes differ by group". |
| `dose_response` | `dataset`, `x`, `y`, `group?`, `weight?`, `model?` (`logistic4` default, `logistic5`, `logistic3`, `logistic2`, `exponential2`, `exponential3`, `michaelis_menten`, `gompertz3`, `linear_log`), `models?` (compare several), `log_x?`, `ec_values?`, `inverse_prediction?` (list of y), `compare_parameters?`, `filename?` | Fit Curve: nonlinear fits for standard curves and dose-response with parameter CIs, EC50 and other EC values, inverse prediction of unknowns with CIs, qPCR efficiency (`linear_log`), parallelism and parameter comparison tests between groups. |
| `survival` | `dataset`, `time`, `event`, `event_value?`, `group?`, `covariates?`, `ties?` (`efron` default, `breslow`), `ci_type?` (`loglog`, `log`, `plain`), `time_points?`, `hazard?`, `cox?`, `filename?` | Survival and Fit Proportional Hazards: Kaplan-Meier with Greenwood CIs and a risk table, median and quartiles with Brookmeyer-Crowley CIs, log-rank and Wilcoxon tests, Nelson-Aalen hazard, Cox regression with Efron (default) or Breslow ties, hazard ratios, global tests and the proportional-hazards test. |
| `doe` | `mode` (`design`, `evaluate`, `analyze`), factors and responses for design, `dataset` for evaluate and analyze, `filename?` | DOE: classic designs (full and fractional factorial with aliasing, Plackett-Burman, Box-Behnken, central composite, definitive screening) and custom D-optimal, design evaluation (power, correlation map, fraction of design space), analysis with Pareto and half-normal plots and a Prediction Explorer. Design mode needs no dataset and creates the design table as a new dataset. |
| `set_column` | `dataset`, `name`, `values`, `type?`, `replace?` | Adds (or with `replace` overwrites) a column from a list of values, one per row of the unfiltered table, in place; `type` declares it continuous or nominal. Use it to write back results such as cluster assignments; for computed columns prefer `add_column`. |
| `add_column` | `dataset`, `name`, `formula`, `replace?`, `preview?` | Adds a computed column to the loaded table in place, for example `log10(ct)` or `if(age >= 14, "teen", "young")`; the formula is kept with the column. Answers with the shape, a five-row preview and suggested analyses. See "Formula language". With `preview: true` nothing is changed: it returns the type, the first values, the missing count and a summary, so show the user that before adding. The Data Table tile has the same thing as a dialog (New column, the menu on each column header, Recode levels), and marks computed columns with an fx badge. |
| `column_info` | `dataset`, `column`, `rename?`, `type?` (`continuous`, `nominal`), `delete?`, `level_prefix?` | With no change requested: type, missing count, levels or range, and the formula. Otherwise renames, deletes or sets the modeling type in place. Setting numbers to nominal turns them into text labels (prefixed `<column>=` when they would still read as numbers). Renaming does not rewrite other columns' formulas. |
| `stack` | `dataset`, `columns` (two or more), `id_columns?`, `names_to?`, `values_to?`, `drop_missing?`, `name?` | Wide to long: a new table with a label column and a data column. |
| `split` | `dataset`, `split` (column or list), `by`, `id_columns?`, `name?` | Long to wide (the inverse of stack): the levels of `by` become new columns; a new table. |
| `join` | `dataset`, `right`, `by`, `right_by?`, `type?` (`inner`, `left`, `right`, `full`), `suffix?`, `name?` | Joins two loaded tables on key columns; a new table. |
| `concatenate` | `datasets` (two or more), `source_column?`, `name?` | Appends the rows of several tables, matching columns by name, with a source column; a new table. |
| `sort` | `dataset`, `by` (names or `{column, descending}`), `descending?`, `name?` | A new table sorted by columns; row states and subsets travel with the rows. |
| `summary` | `dataset`, `columns?`, `by?`, `statistics?` (`n`, `mean`, `sd`, `sem`, `cv`, `min`, `max`, `median`, `sum`, `n_missing`), `filter?`, `name?` | A new table of statistics by groups, one row per group. Use it when the result must be a table to analyze further; use `tabulate` for a report-ready display. |
| `tabulate` | `dataset`, `row_groups?`, `column_groups?`, `analysis?`, `statistics?`, `all_rows?`, `all_columns?`, `subtotals?`, `stats_in?`, `decimals?`, `heatmap?`, `filename?` | Tabulate: nested row groups (up to three), column groups (up to two), analysis columns and the statistics you choose (N, mean, std dev, std err, min, max, median, sum, range, CV, quartiles, geometric mean, N missing, percent of total, column and row percent), "All" margins, heat-map shading. The tile adds and removes groups and statistics, and "Make into data table" loads the result as a new table. |
| `sample_size` | `calc` (`mean1`, `paired`, `mean2`, `anova`, `prop1`, `prop2`, `tost`, `diag_ci`, `diag_test`, `sd_ci`, `corr`), `solve` (`n`, `power`, `effect`), the calculator's inputs (`delta`, `sd`, `alpha`, `power`, `n`, `p0`, `p1`, ...), `filename?` | Sample Size and Power; needs no table. Solves for sample size, power or the detectable effect and draws power against n and against effect. Includes equivalence and noninferiority, the n to estimate sensitivity or specificity to a given interval half-width, and the precision of an SD or CV. The result is only as good as the planning values supplied. |
| `limit_of_detection` | `dataset`, `mode` (`classical`, `probit`, `loq`), roles for the mode (`y`, `type`, `lot`; `conc`, `detected` or `hits` and `trials`; `conc`, `y`, `assigned`), `filename?` | The detection-capability study. Classical: Limit of Blank and Limit of Detection from blank and low-level results (Armbruster and Pry 2008). Probit: hit rate by concentration, Wilson intervals, probit regression, the concentration at 95 percent detection with an interval. LoQ: precision profile and the lowest level that meets a CV (and bias) goal. |
| `linearity` | `dataset`, `x` (assigned), `y` (measured), `by?`, `weighted?`, `allowable_pct?`, `allowable_abs?`, `goal_cv?`, `filename?` | Linearity (reportable range) by the polynomial method: first to third order fits, deviation from linearity at each level against an allowable nonlinearity, repeatability, lack of fit, recovery, and the linear range. |
| `precision` | `dataset`, `y`, `day`, `run?`, `sample?`, `site?`, `conf_level?`, `verify_alpha?`, `claim_repeatability_sd?` or `_cv?`, `claim_within_lab_sd?` or `_cv?`, `filename?` | Precision study: nested random-effects ANOVA by the method of moments over days, runs and replicates (optionally sites), repeatability, between-run, between-day, within-laboratory and reproducibility SD and CV with Satterthwaite degrees of freedom and intervals, one report per `sample` level, and verification of an observed SD against a claimed one. Computes the method of the CLSI EP05 and EP15 kind; it does not claim compliance. |
| `reference_interval` | `dataset`, `y`, `by?`, `central?`, `ci_level?`, `transform?` (`none`, `log`, `boxcox`), `boot?`, `seed?`, `verify_lower?`, `verify_upper?`, `filename?` | Reference interval from results of healthy subjects: nonparametric (rank-based intervals for the limits), parametric (raw, log or Box-Cox) and robust (biweight, bootstrap) side by side, outlier flags that never remove a value, a partition test between groups of `by`, and verification of an existing interval. The robust method does not reproduce the published one. |
| `stability` | `dataset`, `time`, `y`, `lot?`, `lower?`, `upper?`, `log?`, `confidence?`, `pool_alpha?`, `drift_pct?`, `model?`, `filename?` | Stability and shelf life: regression of a value on time per lot, the time at which the one-sided confidence bound meets an acceptance limit, poolability across lots by analysis of covariance, percent change from time zero. Does not claim ICH Q1E compliance. |
| `partition` | `dataset`, `y`, `x` (list), `nominal?`, `min_split?`, `adjust?`, `target?`, `splits?`, `grow?`, `filename?` | Decision tree grown by splits (sum of squares for a continuous response, likelihood-ratio chi-square for a nominal one), -log10(p) per candidate, leaf report with rules. Greedy, no pruning or cross-validation: it overfits small tables, so read it as a guide. |
| `workbench` | `dataset`, `open?` (list of `{tool, arguments}`), `filename?` | Several linked reports of one table in one window: selection, row states and the Data Filter apply to every report, and the Analyze menu inside the window adds another. With no `open`, the top suggestions open. For one analysis use the single tile. The table must be under 3 MB. |
| `expression_qc` | `dataset`, `class?`, `batch?`, `sample?`, `metadata?`, `features?` or `feature_pattern?`, `detect?`, `cor_method?`, `n_components?`, `scale?`, `log2?`, `outlier_mads?`, `filename?` | First look at a samples-in-rows expression table: per-sample totals and detection, distributions, relative log expression, sample correlation with outlier flags, PCA against class, batch and other metadata. Nothing is normalized. Reports flags by documented rules; a flag is a prompt to look. |
| `differential_expression` | `dataset`, `class`, `features?` or `feature_pattern?`, `covariates?`, `blocks?`, `subject?`, `contrasts?`, `reference?`, `method?` (`moderated`, `ordinary`, `welch`, `wilcoxon`), `trend?`, `fdr_method?`, `alpha?`, `lfc_threshold?`, `filename?` | Differential expression on log-scale values, samples in rows, in the style of limma (moderated t and F, contrasts, covariates, batch or subject factors), volcano, MA, p-value histogram and FDR. Values are taken as given. Count-based models (edgeR, DESeq2) are not implemented. |
| `heatmap` | `dataset`, `features?` or `feature_pattern?` or `top_n?`, `top_by?`, `scale?`, `cluster_rows?`, `cluster_cols?`, `distance?`, `method?`, `annotations?`, `label?`, `order_by?`, `filename?` | Clustered heat map of an expression-like table: features in rows, samples in columns, hierarchical clustering of each, annotation tracks from metadata columns, selection linked to the samples. Clusters are descriptive, not a validated classification. |
| `consensus_cluster` | `dataset`, `features?` or `feature_pattern?`, `compare?`, `k_max?`, `resamples?`, `item_fraction?`, `feature_fraction?`, `algorithm?`, `linkage?`, `distance?`, `seed?`, `filename?` | Resampling consensus clustering of samples for class discovery without using labels: consensus matrix and CDF per k, PAC, cluster and item consensus, and a comparison with a metadata column. The recommended k is advice only. |
| `classifier` | `dataset`, `class`, `features?` or `feature_pattern?`, `group?`, `method?` (`centroids`, `lps`, `dlda`, `knn`, `logistic`), `select?`, `n_select?`, `folds?`, `repeats?`, `seed?`, `threshold?`, `lock?`, `filename?` | Multi-class prediction with nested, stratified, repeated cross-validation (selection, scaling and tuning inside each training fold), confusion matrix, per-class rates with Wilson intervals, AUC, calibration, and an optional locked model. Cross-validated performance is an estimate on these samples, not a validation. |
| `classification_performance` | `dataset`, `truth`, `call`, `indeterminate?`, `probabilities?` or `prob_prefix?`, `ordered?`, `sample?`, `run?`, `conf_level?`, `ci_method?`, `n_boot?`, `seed?`, `filename?` | Accuracy and reproducibility of categorical calls against a reference, for any classifier or assay: confusion matrix, percent agreement, per-class PPA, NPA, PPV and NPV with intervals, kappa, balanced accuracy, indeterminate calls, multi-class AUC, and agreement across runs. Every rate states its numerator and denominator. |
| `enrichment` | `dataset`, `feature`, `method` (`ora` or `preranked`), `stat?`, `flag?`, `flag_values?`, `threshold?`, `direction?`, `collection?`, `sets?`, `set_names?`, `background?`, `permutations?`, `seed?`, `filename?` | Gene-set enrichment on a per-feature results table (one row per gene): over-representation by the hypergeometric test, or preranked running-sum enrichment with seeded permutations, FDR across sets. The sets come from `load_gene_sets` or inline; none are bundled. |
| `matrix_profile` | `dataset`, `id_column?`, `value_columns?`, `annotation_columns?` | Profiles a features-by-samples table (rows are genes, proteins or probes): finds the identifier, annotation and value columns, reports shape, zeros, negatives, missing values and per-sample totals, labels the values count-like, intensity-like, log-like or normalized by fixed rules, and suggests preprocessing chains as ready step lists. Advisory only: it changes nothing. Run it before any transform. |
| `matrix_transform` | `dataset`, `steps?` (ordered list of `{op, ...}`) or `replay_from?`, `id_column?`, `value_columns?`, `annotation_columns?`, `name?` | An ordered chain of steps on a features-by-samples table, giving a NEW table (the original never changes): `filter`, `cpm`, `log2`, `log_cpm`, `tmm`, `median_ratio`, `upper_quartile`, `quantile`, `zscore_rows`, `center_rows`, `impute`. The steps are recorded in the new table and can be replayed on another one. |
| `transpose` | `dataset`, `id_column?`, `value_columns?`, `annotation_columns?`, `metadata?`, `sample_key?`, `name?` | Features-by-samples to samples-in-rows (first column `sample`, one continuous column per feature), optionally joining a sample metadata table, as the expression tiles, PCA, clustering and Response Screening need. At most 29,900 features: filter first. |
| `matrix_to_long` | `dataset`, `id_column?`, `value_columns?`, `annotation_columns?`, `metadata?`, `sample_key?`, `value_name?`, `drop_missing?`, `name?` | Features-by-samples to a long table (feature, sample, value, plus metadata), at most 200,000 rows. |
| `load_gene_sets` | `content`, `name?` | Loads gene sets from GMT text or a two-column table (set, member) into memory for this user and returns a collection id (`gs_N`). No collection is bundled; the user supplies the text. |
| `list_gene_sets` | `collection?`, `pattern?`, `limit?` | Lists the loaded collections, or the sets of one. |
| `signature_score` | `dataset`, `method?` (`mean_z`, `median_z`, `rank`, `weighted`), `collection?` or `sets?` or `features?`, `set_names?`, `set_pattern?`, `weights?`, `standardize?`, `name?`, `column_prefix?`, `min_features?`, `replace?` | Adds per-sample signature scores as new continuous columns, in place, to a samples-in-rows table. |
| `lock_classifier` | the `classifier` arguments, `dataset` | Runs the classifier, then fits the chosen method on all included samples with the cross-validated settings and keeps the locked model with the table; the model (method, features, constants, threshold, cross-validated performance, SHA-256 of the training table) comes back as JSON to save. |
| `predict_classes` | `dataset`, `model?`, `threshold?`, `include_excluded?`, `name?` | Applies a locked model to a samples-in-rows table and returns a NEW table with `predicted_class`, `call` (empty below the indeterminate threshold), `max_probability` and one `prob_<class>` column per class. The model is applied exactly as locked. |
| `row_states` | `dataset`, `excluded?`, `hidden?`, `labeled?`, `color?`, `marker?`, `clear?`, `subset?` | Sets row states and named subsets in place; see "Row states, subsets, export and re-import". |
| `subset_table` | `dataset`, `subset?` or `filter?`, `name?` | A new table from a named subset or a filter. |
| `export_table` | `dataset`, `format?` (`csv`, `json`, `both`), `filename?`, `views?`, `save?` | The table with its row states and subsets as a CSV and a workspace JSON file; see the same section. |
| `view_picture` | `id` | Returns the picture of a plot that a tile handed over when the user clicked "Ask Claude about this view" (kept for 20 minutes). |
| `history` | `dataset`, `distinct?` | Lists the analyses recorded for a table (the last 100 tile calls: tool, arguments, time), numbered. |
| `journal` | `title`, `author?`, `sections?` (each `{heading?, text?, tool?, dataset?, arguments?}`, at most 12), `from_history?` (dataset id) | One self-contained HTML document with narrative text and several live analyses, a provenance block per table and a table of contents. The text result is the document: save it as `<name>.html`. With empty `sections`, `from_history` builds the sections from the table's recorded analyses. An unknown tool or failed analysis is reported inside its own section. |
| `stemleaf` | `dataset?`, `filename?` | The Home tile: loaded tables, sample tables, suggested analyses, every analysis with a launch dialog, a file picker that loads a CSV without pasting it into the chat. Needs no dataset. |
| `platforms` | `dataset?` | The catalogue as text (every analysis, when to use it, its roles), with suggestions for a dataset. |

Every tile also accepts `filter` (a list of `{column, in: [levels]}` or `{column, min, max}`), the Data Filter,
and `html` (boolean: return the tile as one self-contained HTML document instead of the numbers, for hosts that do not
render MCP Apps).
Tiles carry their own axis settings, selection tools and an "Ask Claude about this view" button that sends the user's
current view back into the chat (in a saved HTML view the button copies the note for the user to paste). When that
message gives a picture id, call `view_picture` with it before you describe the plot: until then you have not seen it.

## Expression tables

For gene expression, RNA-seq counts or any omics table, work in this order. Every step names what it computes; none of it is a
claim of clinical validity.

1. **Load.** `load_table` with `content`, or in local mode (Claude Desktop on the user's own machine) `load_table` with `path` for a file
   too large to paste. A table with one row per gene and one column per sample is features by samples; a table with one row per
   sample is samples in rows.
2. **Profile.** For features by samples, `matrix_profile` first. It labels the values (count-like, intensity-like, log-like or normalized) by fixed rules and
   reports what is zero or negative. Relay what it says to the user.
3. **Transform.** `matrix_transform` with a chain of steps (for example `filter`, then `cpm` and `log2`, or `log_cpm`; `tmm`,
   `median_ratio` or `upper_quartile` for library-size normalization; `quantile`; `zscore_rows`). It makes a new table and records
   the steps. Never normalize silently: say which steps you chose and why, and let the user change them.
4. **Samples in rows.** `transpose` (with a metadata table and `sample_key` so class and batch columns are joined on). The expression
   tiles all take one table with samples in rows, metadata columns and one continuous column per feature. Over 29,900 features,
   filter first.
5. **QC.** `expression_qc` with `class` and `batch`. Report the flags (outlier samples, batch association with the components) in
   your own words before testing anything.
6. **What differs.** `differential_expression` (log-scale values; it says when a table looks like raw counts). Count-based differential
   expression (negative binomial, as in edgeR or DESeq2) is not implemented; say so if asked.
7. **Structure.** `heatmap` (top features by variance, annotation tracks) and `consensus_cluster` (class discovery without labels).
8. **Prediction.** `classifier` for honest cross-validated performance, then `lock_classifier` to fix the model, then `predict_classes`
   on samples the model has never seen, then `classification_performance` with the true class and the call (and probabilities) to
   report accuracy, per-class agreement and indeterminate calls with intervals.
9. **Gene sets.** `load_gene_sets` (GMT text from the user), then `enrichment` on a per-feature results table (the differential expression
   top table, made into a data table from the tile) and `signature_score` for per-sample scores on a samples-in-rows table.

Rules for this work:

- **Never normalize silently.** The expression tiles take values as given. If `matrix_profile` or a tile says the table looks like raw
  counts, tell the user and offer the transform; do not apply one unasked.
- **Relay the caution lines.** The tiles' text results carry them (raw counts, small groups, batch confounded with class, features
  left out). Mention them to the user.
- **Cross-validated performance is not validation.** Cross-validation estimates performance on the samples given. A locked model must
  be evaluated on independent samples before any statement about how it performs; say that every time a performance figure is given.
- **No claim of clinical validity.** These are research and assay-development tools. Do not say a classifier, signature or cluster is
  validated, diagnostic or clinically useful, or that a result complies with a regulation or guideline.
- **Count-based differential expression is not implemented.** Do not describe `differential_expression` as edgeR or DESeq2; it is a
  linear-model method in the style of limma on log-scale values.
- **Describe methods by what they compute.** Name the quantity and the choices (the normalization step, the contrast, the correction,
  the seed), not a package or paper the tile merely resembles. `docs/citations.md` in the repository records which cited works were
  checked; that does not mean a tile reproduces them.

## Formula language (add_column)

The server has its own parser; nothing is evaluated as code. A formula is computed for every row at once.

- Columns by bare name (`height`) or `[name with spaces]`; numbers; text in double or single quotes; `null`, `true`, `false`, `pi`.
- Operators, tightest first: `^` (right to left), unary `-` `+` `!`, `*` `/` `%`, `+` `-` (`+` also joins text), `<` `<=` `>` `>=` `==` `!=`, `&`, `|`. Comparisons, `&`, `|` and `!` give 1 or 0.
- Row-wise functions: `if(cond, a, b)`, `log`, `log10`, `log2`, `exp`, `sqrt`, `abs`, `round(x, digits)`, `floor`, `ceil`, `min(a, b, ...)`, `max(a, b, ...)`, `is_missing`, `coalesce(a, b, ...)`, `concat(a, b, ...)`, `substr(s, start, len)`, `upper`, `lower`, `to_number`, `to_string`, `match(x, "a", "A", "b", "B", else)`, `cut(x, b1, b2, ...)`, `row()`, `n()`.
- Whole-column functions (one value per row, computed from the entire column, missing values ignored): `zscore`, `rank`, `lag(x, k)`, `dif(x, k)`, `cumsum`, `col_mean`, `col_sd`, `col_median`, `col_min`, `col_max`, `col_sum`.
- By group: `group_mean(x, g)`, `group_sd`, `group_n`, `group_median`, `group_zscore(x, g)`.
- Missing values propagate as null through every operator and function; handle them with `is_missing`, `coalesce` or `if`. Division by zero, the log of a non-positive number and the square root of a negative give null. Errors name the character position of the problem.
- Text results make a nominal column; numbers and comparisons make a continuous one (change it with `column_info`). Whole-column functions use every row, including rows excluded with `row_states`.
- Examples: `log10(gene_a)`, `weight / (height / 100) ^ 2`, `zscore(score)`, `group_mean(score, group)`, `cut(age, 13, 15)`, `x - lag(x)`, `if(is_missing(ct), 40, ct)`.

## Examples

Tool name, then the JSON arguments.

1. Load a table. The result reports the dataset id and the columns, for example "dataset ds_1 ... height (continuous) ...".

   `load_table` `{"content": "<CSV text>", "name": "trial_a"}`

2. One tile per question.

   - `data_table` `{"dataset": "ds_1", "filename": "trial_a_table"}`
   - `distribution` `{"dataset": "ds_1", "columns": ["height"], "filename": "height_dist"}`
   - `fit_y_by_x` `{"dataset": "ds_1", "y": "weight", "x": "height", "filename": "weight_by_height"}`
   - `fit_y_by_x` `{"dataset": "ds_1", "y": "weight", "x": "sex", "filename": "weight_by_sex"}`
   - `multivariate` `{"dataset": "ds_1", "columns": ["height", "weight", "age"], "filename": "trial_a_corr"}`
   - `principal_components` `{"dataset": "ds_1", "filename": "trial_a_pca"}`

In local mode a file loads without passing through the chat: `load_table` `{"path": "<full path to the file>"}`.

## Rules of thumb

- Match the tool to the question: one column, `distribution`; a response and one factor,
  `fit_y_by_x`; several factors or covariates, `fit_model`; two measurements of the same thing,
  `matched_pairs`; reproducibility across operators or days, `variability`; QC over runs,
  `control_chart`; a test against a truth, `diagnostic`; many columns by group, `response_screening`;
  a standard curve or EC50, `dose_response`; time to event, `survival`; planning an experiment,
  `doe`; several continuous columns together, `multivariate` or `principal_components`; imprecision across days and runs,
  `precision`; a reference range from healthy subjects, `reference_interval`; shelf life, `stability`; a tree of rules,
  `partition`; several views of one table at once, `workbench`; expression data, see "Expression tables".
- Reshape with the Tables tools instead of asking the user to edit a file: a derived or transformed column is
  `add_column`, wide to long is `stack`, long to wide is `split`, combining tables is `join` or `concatenate`, groups
  into a table is `summary`. The tools that make a new table answer with its id, so continue with that id.
- The Assumptions node in Y by X and Matched Pairs gives advice lines. Mention the caution lines to the user in
  your own words (the tool's text result includes them) and offer the suggested option, for example Welch's test or
  the rank test. Never switch the test or the model silently; the user decides.
- For a write-up, build a `journal`: a title, narrative sections and the tiles that carry the figures. Optionally
  start from `history` (or `from_history` on `journal`) so it holds the analyses already run, then add the narrative.
  Save the returned text as an `.html` file. Do not paste the document into the conversation.
- For study planning (how many samples, how much power, how wide an interval) use `sample_size`; say that the answer
  rests on the planning values the user supplied (SD, rate, effect) and ask where they come from if they were guessed.
- For detection capability and the reportable range use `limit_of_detection` and `linearity`. Describe them as the
  published methods they implement (Armbruster and Pry 2008 for LoB and LoD, the probit approach, the polynomial method
  of Kroll and Emancipator 1993 for linearity), with the thresholds the user chose, and do not say the result complies
  with, or follows, a standard or guideline.
- Every tile result carries `_provenance` (table SHA-256, tool and versions); when the user asks what a figure was
  computed from, cite it.
- Every plot and table in a tile has an Export button (image, SVG, CSV, copy) and underlined statistics have a hover
  explanation; point the user to them instead of re-explaining a term at length.
- When the user launches an analysis from a tile's Analyze menu, a message arrives in the chat of
  the form "Stemleaf: open <analysis> (tool <name>) on dataset ds_N with arguments {...}, and show
  the tile": call exactly that tool with those arguments and the same dataset id.
- Check the column types in the `load_table` summary before fitting. Numeric group codes are
  inferred as continuous; if the user means groups, say so and ask them to recode, or pick a
  nominal column.
- Report p-values the way the tile prints them (`<.0001` when tiny) and name the test.
- A failed call returns an error message in the text result. Relay it, fix the arguments
  (column name, dataset id, filename) and retry once; do not loop.
- Do not paste large tables into the conversation. Load once, reuse the dataset id.

## Row states, subsets, export and re-import (data-table habits)

- `row_states(dataset, ...)`: row states. `excluded: {rows}` takes rows out of every analysis (`on: false`
  brings them back), `hidden: {rows}` keeps them out of point plots only, `color: {rows, value: "#rrggbb"}`,
  `marker: {rows, value: "square"|"diamond"|"triangle"|"plus"|"x"}`, `labeled: {rows}`, `clear: ["excluded", ...]`,
  and `subset: {name, rows}` saves a named row selection. Row numbers count from 0 in the unfiltered table. The tiles
  have the same controls in their Rows panel, so the user may have set states already; the tool text reports the counts.
- Filters accept `{"subset": "name"}` next to column items and `{"rows": [...], "exclude": true}`.
- `subset_table(dataset, subset | filter, name)` makes a new table from those rows and returns
  its id for every other tool; this is how "do a PCA on the rows I selected" works.
- `export_table(dataset, format: "csv" | "json" | "both", views)` writes the table with its states and subsets. In local
  mode it saves to `~/Documents/stemleaf/`; elsewhere the file contents come back in the result: save each block
  under its file name. `load_table` reads both formats back, states and subsets included, and reports the saved views
  (reopen one by calling that tool with `content: <spec_hex>`).

## Where the tiles render

The interactive tiles appear by themselves in hosts that render MCP Apps: Claude Desktop and claude.ai. Elsewhere
(Claude Code, for example) the tool returns the same numbers as text and no tile mounts. There, never tell the user a
tile is open: present the returned statistics, and for the interactive view use a saved HTML view.

## Saved HTML views

For hosts that do not render MCP Apps. Two calls per view: one for the numbers you report, one for the document the
user explores.

1. Call the tool as usual and report the numbers from the text result.
2. Call it again with the same arguments plus `"html": true`. The text result is one self-contained HTML document
   (it starts with `<!DOCTYPE html>`). Write it to `<filename>.html` and tell the user to open the file in a browser.
   Never print the document into the conversation.

The saved document is interactive on its own. It carries the whole table and a JavaScript port of the R layer, so
the Data Filter, the row subsets and the report options recompute inside the file for every tile; the one exception
is the smoothing spline, which shows a notice with the request to paste back to you. Because the table is inside
the file, treat the file like the data. It has the full report: zoomable axes, box and lasso selection linked
across its plots, a linked rows table ("Keep selected" and "Exclude selected" subset the data), the options menus,
and the Chart Builder's drag-and-drop zones. Everything is inlined, so no network is needed. Options that need R
again (for example a Continuous Fit or a Compare Means test that was not in the call) cannot be computed inside a
saved view: the view says so in its status line, and you make a new call with that option and save a new file. Give
each view its own `filename`; the same stem names the `.html` file.

Do not call with `html: true` in Claude Desktop or claude.ai, where the tile renders on its own.
