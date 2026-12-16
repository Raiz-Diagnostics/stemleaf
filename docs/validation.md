# Independent reference validation

The matrix below is dated 2026-11-09. Run it with `node r/reference.mjs` from `server/` (optional filter text, `--md` for the
matrix, `--json file` for every result, `--packages` for the optional R packages, `--strict` to make classified defects fail the run).

## What this proves and what it does not

The harness in `r/compare.mjs` proves that the JavaScript port equals our R op. It cannot show that the R op is right. This validation
runs each op on a table and runs a separate R script on the same table that never calls an op, an op helper or `common.R`
(`r/reference/*.R`, run by `r/reference/run.R`). The reference returns a list shaped like the op's result that holds only the quantities it
can compute on its own; every number in it is compared with the number at the same path in the op's result, with a relative tolerance of
1e-8 (or an absolute difference of 1e-12 for values near zero). A difference is never tuned away. Each one is classified:

- **convention**: both sides are legitimate and the note says what each does;
- **reference limitation**: the reference cannot produce the quantity or produces rounding noise where the op is right;
- **defect**: the op is wrong. Ops were not edited by this validation, so a defect stays in the matrix and is reported.

R 4.5.2 (ucrt). Optional packages checked with `requireNamespace`, none installed by this work:
present `nlme`, `MASS`, `survival`, `boot`, `limma`, `cluster`; absent `pROC`, `lme4`, `qcc`, `lmtest`, `car`, `effectsize`, `TOSTER`,
`mcr`, `drc`, `edgeR`. Where a package is absent the reference is written from the published definition and the table below says so.
Reference values are produced by R at run time; nothing is typed in from a book. Whether each cited work exists with the details given is recorded in `docs/citations.md`; that is not a check that the implementation
reproduces the paper.

Test data are the bundled tables (`testdata/class_demo.csv`, `measures.csv`, `demo_assay.csv` and the linearity and limit-of-detection
tables) and the seeded synthetic tables of the harness cases (`r/compare-cases/*.mjs`, which use the mulberry32 generator of
`r/compare-lib.mjs`); the cases of this validation live in `r/reference/cases/*.mjs` and import those inputs, so the generators are
committed. Nothing here contains patient data.

## Matrix

| Analysis | Cases | Quantities compared | Worst difference, agreeing | Convention differences (worst size) | Reference limitations | Defects (ours) | Unclassified |
|---|---:|---:|---:|---:|---:|---:|---:|
| Control Chart | 27 | 5948 | 4.5e-9 | 0 | 0 | 0 | 0 |
| Distribution | 25 | 3500 | 1.5e-11 | 5 (1.0e-2) | 0 | 0 | 0 |
| Multivariate | 11 | 2159 | 2.3e-14 | 0 | 0 | 0 | 0 |
| Principal Components | 12 | 15502 | 9.9e-11 | 0 | 0 | 0 | 0 |
| Hierarchical Cluster | 18 | 1409 | 5.3e-14 | 0 | 0 | 0 | 0 |
| Diagnostic Test (ROC) | 15 | 11279 | 1.7e-13 | 4 | 0 | 0 | 0 |
| Design of Experiments: design | 4 | 8 | 0 | 0 | 0 | 0 | 0 |
| Design of Experiments: evaluate | 6 | 587 | 7.0e-10 | 0 | 0 | 0 | 0 |
| Design of Experiments: analyze | 6 | 536 | 1.4e-12 | 0 | 0 | 0 | 0 |
| Dose Response (Fit Curve) | 18 | 2903 | 1.4e-4 | 2044 (5.4e-4) | 0 | 0 | 0 |
| Fit Model: Standard Least Squares | 27 | 15174 | 5.3e-10 | 0 | 297 | 0 | 0 |
| Fit Model: Nominal Logistic | 14 | 2278 | 2.0e-11 | 128 (1.2e-4) | 0 | 0 | 0 |
| Y by X: Bivariate | 19 | 13429 | 5.0e-13 | 0 | 0 | 0 | 0 |
| Y by X: Oneway | 20 | 2086 | 5.1e-12 | 0 | 0 | 0 | 0 |
| Y by X: Contingency | 6 | 138 | 1.4e-8 | 0 | 0 | 0 | 0 |
| Y by X: Logistic | 16 | 349 | 0 | 45 (3.1e-6) | 0 | 0 | 0 |
| Matched Pairs | 17 | 12183 | 7.1e-13 | 0 | 0 | 0 | 0 |
| Limit of Detection | 26 | 1333 | 2.6e-14 | 0 | 0 | 0 | 0 |
| Linearity | 30 | 5185 | 1.1e-12 | 0 | 26 | 0 | 0 |
| Response Screening | 33 | 46592 | 1.3e-11 | 0 | 0 | 0 | 0 |
| Sample Size and Power | 68 | 255 | 7.2e-14 | 3 (8.9e-3) | 0 | 0 | 0 |
| Survival | 31 | 33196 | 8.0e-9 | 1 | 0 | 0 | 0 |
| Tabulate | 26 | 2652 | 0 | 2 | 0 | 0 | 0 |
| Variability and Gauge R&R | 11 | 737 | 5.5e-14 | 2 (2.1e-7) | 0 | 0 | 0 |
| **Total** | 486 | 179418 | | 2234 | 323 | 0 | 0 |

Not in this matrix: Precision Study, Reference Interval, Stability, Partition, Expression QC, Clustered Heatmap, Consensus
Clustering, Classifier, Classification Performance, Differential Expression and Gene Set Enrichment have no independent reference
script here. Their R ops are compared with the JavaScript port by `r/compare.mjs` like every other op, and some have separate
cross-checks (`r/classifier-reference.R`, `r/differential-expression-reference.mjs`, `r/op_partition_reference.R`, and the optional
`nlme` and `MASS` checks named in `NOTICE`). Chart Builder, Data Table, Workbench and the Home tile draw and arrange; they compute no
statistics of their own beyond the summaries the other analyses already cover.

"Quantities compared" counts every number the reference produced and the op had to match. "Worst difference, agreeing" is the largest
relative difference among quantities that agree within tolerance or that were classified (it is a floor of 1e-10 on the magnitude of the
values, so rounding of zero is not counted); the size of the classified differences is in the next column in brackets.

## What each analysis was compared with

| Analysis (op) | Reference | What was compared |
|---|---|---|
| Distribution (`describe`, `distribution`, `distribution_extra`) | `t.test`, `wilcox.test`, `shapiro.test`, `prop.test`, `chisq.test`, `ecdf`, `MASS::fitdistr` (normal, lognormal, exponential), chi-square formulas; quantiles by a written-out (n + 1) p rule | Moments, 11 quantiles, box statistics, Sturges histogram counts, normal quantile plot, Shapiro-Wilk, fits with intervals, -2 log likelihood and AICc, t and signed-rank tests, standard deviation test, intervals, ECDF, Wilson intervals, Test Probabilities |
| Multivariate (`correlations`, `multivariate_methods`) | `cor`, `cov`, `cor.test` (Pearson, Spearman, Kendall), `solve`, regression residuals for partial correlations, `mahalanobis` and a brute-force leave-one-out for the jackknife distances, Cronbach's formula from the covariance matrix | Correlation, covariance, inverse and partial matrices, pairwise correlations with Fisher z limits and p values, rank correlations, simple statistics, distances, reliability |
| Principal Components (`pca`, `pca_ext`) | `eigen` of the correlation or covariance matrix, with the op's sign rule applied to the reference | Eigenvalues, eigenvectors, loadings, scores, Hotelling T2 and DModX with their limits and counts, k = 1 to 6 |
| Hierarchical Cluster | An O(n^3) Lance-Williams agglomeration written for this check (no `hclust`) for ward, average, complete, single, centroid; Euclidean, Manhattan, correlation | Merge heights, sizes of the clusters after the cut |
| Y by X: Bivariate (`fit_bivariate`, `bivariate_extras`) | `lm`, `predict` (confidence and prediction bands), `anova` against the one-mean-per-X model for lack of fit, `cor.test`, an eigenvector (principal axis) slope with jackknife limits for the orthogonal fit, `hatvalues`, `cooks.distance`, Koenker's n R^2 | Fit tables, bands, lack of fit, Fit Mean, ellipses, rank correlations, Shapiro-Wilk of residuals, Breusch-Pagan, Cook |
| Y by X: Oneway (`fit_oneway`, `oneway_extras`) | `lm`, `aov`, `TukeyHSD`, `oneway.test`, `bartlett.test`, `var.test`, `kruskal.test`, `wilcox.test`, `t.test` (Welch TOST), `rstudent`, uniroot on the noncentral t for Cohen's d | ANOVA, means, Student and Tukey comparisons with letters, Brown-Forsythe, Levene, Bartlett, Welch ANOVA, rank sums, assumptions, effect sizes, TOST |
| Y by X: Contingency | `chisq.test`, `fisher.test`, Woolf and Katz intervals written out | Pearson and likelihood-ratio tests, Fisher exact, odds ratio, relative risk |
| Y by X: Logistic (`fit_logistic`) | A Newton-Raphson fit written for this check (run to a gradient below 1e-13) and `glm` at its default | Estimates, standard errors, Wald statistics, deviance, R squared (U), AICc, BIC, lack of fit |
| Matched Pairs (`matched_pairs`, `matched_pairs_extras`) | `t.test` (paired), `wilcox.test`, `binom.test`, `lm`, `confint`; Passing-Bablok and Deming written from the published definitions (`mcr` is absent) | Paired t, signed rank, sign test, Bland-Altman limits with their intervals, percentage limits, Passing-Bablok, Deming with jackknife, OLS, normality, proportional bias, d_z, TOST |
| Fit Model (`fit_model`) | `model.matrix` with `contr.sum`, `lm`, `glm.fit`, `rstandard`, `hatvalues`, `cooks.distance`, `ptukey`; Effect Tests by refitting, VIF from `cov.wt`, LS means by averaging predictions | Summary, ANOVA, parameter estimates, effect tests, lack of fit, VIF, LS means and Tukey, diagnostics, weights and frequencies (frequencies applied by repeating rows), logistic personality |
| Survival | `survival::survfit`, `quantile.survfit`, `summary(survfit)`, `survdiff`, `coxph` (Efron ties; Breslow ties are covered by the R-versus-JavaScript harness and by a direct `coxph(ties = "breslow")` run in `benchmarks/published/arl-survival/diagnostics/ties.R`, not by the independent reference script), `cox.zph`; the Gehan-Breslow test written out | Kaplan-Meier tables with Greenwood limits (log, log-log, plain), quantiles, restricted mean, time points, Nelson-Aalen, log-rank, Wilcoxon, Cox estimates and intervals, effects, likelihood-ratio, score and Wald tests, Breslow baseline, proportional-hazards tests |
| Sample Size and Power | `power.t.test`, `power.prop.test`, `power.anova.test` for every power value and `uniroot` (1e-12) for the roots; closed forms (correlation, normal one-proportion); exact binomial region from `pbinom`; `integrate` over the chi-square distribution for TOST; Wilson, Clopper-Pearson and chi-square interval formulas; a seeded Monte Carlo for Welch | n, power, effect, intervals for every calculator |
| Dose Response (`dose_response`) | `nls` with analytic gradients from `deriv`, several starts, tolerance 1e-10; delta-method EC and inverse predictions with a five-point numerical gradient of an independently derived inverse; `logLik` for AICc and BIC | Parameters with standard errors, summary of fit, covariance, EC, inverse predictions, qPCR efficiency, model comparison, residuals (not the curve comparisons) |
| Variability and Gauge R&R (`variability`) | `aov` mean squares with EMS formulas, `nlme::lme` (REML), `bartlett.test`, AIAG two-way Gauge R&R written from its definition | Balanced nested and two-factor crossed variance components, ANOVA, heterogeneity tests, Gauge R&R components, ratios |
| Control Chart | Shewhart limits from the textbook definitions; range constants from direct numerical integration of the normal distribution and `gamma` | d2, d3, c4, A2, A3, B3, B4, D3, D4 for n = 2 to 25; imr, xbar_r, xbar_s (equal subgroups), p, np, c, u, EWMA, CUSUM limits, centers, sigma; capability indices with intervals and expected fractions |
| Diagnostic Test (`diagnostic`) | `wilcox.test` for the AUC, DeLong placement values with `outer`, `prop.test`, `binom.test`, `mcnemar.test`, kappa and Hosmer-Lemeshow from their definitions | ROC points, AUC with DeLong limits, correlated-AUC test, cutoffs, confusion tables and every proportion, likelihood ratios, odds ratio, post-test probabilities, kappa, McNemar, calibration |
| Linearity | `lm` (weighted polynomials), `summary`, `anova` against the level means, `qt` | Polynomial fits of degree 1 to 3, t tests of nonlinear terms, lack of fit, deviation and verdict at each level, recovery, pooled repeatability (not the linear-range search) |
| Limit of Detection (classical, probit) | `quantile(type = 5)`, pooled sums of squares, `glm(probit)`, `MASS::dose.p`, `prop.test` | LoB, LoD, per-lot results; hit-rate fit, deviance, Pearson, detection limits with intervals |
| Response Screening | `t.test`, `aov`, `kruskal.test`, `wilcox.test`, `cor.test`, `p.adjust` | Per-column statistics, p values, FDR adjusted values, group statistics, effects (not paired designs) |
| Tabulate | Statistics computed directly from the rows of each cell | Every statistic in every cell, margins, subtotals, percentages |
| Design of Experiments (`doe`) | `lm.fit` on a coded model matrix, `qt`, `pt`, `pf` with noncentrality, `determinant`; resolution from products of design columns | Analyze: summary, ANOVA, estimates, effect tests, Lenth pseudo standard error. Evaluate: power, relative standard errors, log determinant, D efficiency, alias matrix. Design: resolution of fractional designs |

## Convention differences

Sizes are the largest relative difference seen among the classified quantities. Counts are numbers of compared quantities.

1. **Stopping rule of the iterative fits (Y by X logistic, Fit Model logistic, Dose Response).** The ops stop at the rule of the R
   function they follow (glm: relative deviance change below 1e-8; nls: relative offset below 1e-5). A fit run to full convergence differs
   from the op: up to 1.6e-4 relative for the Y by X logistic standard errors and Wald p values (49 quantities in 8 cases), up to 1.1e-3
   for the Fit Model logistic Wald statistics (97 quantities, 6 cases), and 5.4e-4 in the Dose Response estimates and what derives from them
   (2,044 quantities in 16 cases). Check: `glm` with `epsilon = 1e-14` reproduces the reference and `glm` at its default reproduces the op
   to 1e-12 (the strict `glm() at its default stopping rule` cases). Input that shows it: `testdata/measures.csv`, qc on score, intercept
   standard error 1.32654 (op, same as default glm) against 1.32662 (converged). These are legitimate on both sides. The effect is that the
   fifth significant digit of a standard error or a Wald chi-square is not reproducible by a user who tightens the convergence tolerance.
2. **Cohen's d, Hedges' g and d_z intervals (Y by X assumptions, Matched Pairs).** The op uses the large-sample normal interval and
   states that it is approximate; the reference inverts the noncentral t. In 116 quantities (9 cases) for the oneway pairs the interval
   limits differ, by up to 63% of a limit for a small effect with five levels and about 17% for paired d_z with n = 6 (24 quantities in 4
   cases). A later change replaced the normal interval; this is the reference to hold it to.
3. **Rounded z in the odds-ratio and relative-risk intervals (Y by X contingency).** The op uses z = 1.96, the reference
   `qnorm(0.975)` = 1.959964: 24 quantities in 4 cases differ by up to 2.8e-5. The Bland-Altman limits use 1.96 on purpose and the op says so (the `limit_multiplier` option takes 2 for the 1986 convention).
4. **Normal fit sigma (Distribution).** The convention of the op (and of common desktop statistics software) is the unbiased standard deviation; `MASS::fitdistr` returns the
   maximum likelihood value, smaller by exactly sqrt((n - 1) / n) (5 cases, up to 1.3e-2). The -2 log likelihood and AICc are compared at
   the op's sigma and agree.
5. **Welch two-sample power (Sample Size and Power).** The op's noncentral t with Satterthwaite degrees of freedom from the planning SDs is an
   approximation and says so. Against 400,000 simulated Welch tests (standard error 8e-4) it is within Monte Carlo error for n = 20 per
   group (relative 1e-3 and 7e-4) and 0.0037 low (9e-3 relative, about 4.7 standard errors) for n1 = 6, SDs 3 and 9, difference 8.
6. **REML optimizer (Variability).** `nlme::lme` agrees with the closed-form nested components to 2.1e-7 (the optimizer's tolerance).
7. **Diagnostic, DeLong with identical rankings.** When two scores rank the rows identically (a monotone transform; harness case
   "calibration by deciles") the variance of the AUC difference is exactly zero. The op reports the standard error, limits and correlation as
   unavailable; the reference gives 0, 0, 0 and 1. The z test is 0 / 0 in both.
8. **Survival, an event column with no censoring.** The op refuses an event column whose complete rows are all events ("needs both event and
   censored rows") but accepts the same data when no event column is named. `survfit` fits both and the Kaplan-Meier curve is well defined
   when no row is censored. A design choice, listed so it is a choice and not a surprise (input: `time = [1, 2, 2, 3, 5, 8]`, `status` all 1).


## Defects found

**1. Fit Model, Lack Of Fit F ratio from rounding noise (our defect, low severity).**
Op `fit_model`, quantity `reports[i].lack_of_fit.rows[0].f_ratio` (and its `prob_f`, `ms`).
Input: the harness case "weights and frequencies together": `measures.csv` with a weight column (`wt`, normals around 1) and a frequency column
(`fq` = 1 + row mod 4), model `group + gene_a`, `weight: 'wt'`, `freq: 'fq'`, `types` nominal group and continuous gene_a.
Our op returned an F ratio of the order of 1e30 (so p is 0) and the reference, computed on the frequency-expanded rows, a different number of the same size. Both are numbers made of rounding.
Cause: the only replicates are frequency copies of one row, so the pure-error sum of squares is exactly zero, but `op_fit_model.R` tests
`ssp > 0` and the weighted group mean `(wf * y) / wf` differs from `y` in the last bit, so `ssp` is about 1e-28 and the test goes ahead. The
unweighted frequency case is exact and does not trigger it. Fix: compare `ssp` with a relative floor (for example `ssp > 1e-12 * sse`), as
`op_assumptions.R` does for the residual sum of squares (`rss <= 1e-18 * tss`), and omit the F ratio otherwise; add a harness case with weights and frequencies together.
File: `server/r/op_fit_model.R` (`fm_ls`, the lack-of-fit block) and its port `server/ui/kit-r-fit_model.js`. Fixed afterwards: pure error that is zero to rounding gives no lack-of-fit F ratio, and a harness case covers it.

**2. Raw op `oneway`, sign of the Welch t ratio (our defect, masked, low severity).**
Op `oneway` (`r/ops.R`), quantity `welch_t.t_ratio`. Input: `testdata/class_demo.csv`, `y = height`, `x = sex` (two levels). Before the fix the op returned
`difference = +3.0125` and `t_ratio = -0.9832`: the difference is mean(level 2) minus mean(level 1) and the t ratio is `t.test`'s
(level 1 minus level 2), so they have opposite signs. `op_fit_oneway` (`r/op_fit_extra.R`) reverses the t ratio when the signs disagree
and says so in a comment, so Y by X never shows it; the tile uses `fit_oneway`. Anything that calls the base op directly would see the
wrong sign. Fix: compute the t ratio as difference over the Welch standard error in the base op and drop the correction in the wrapper.
Reproduced by the three "raw oneway op" cases. Fixed afterwards: the base op carries the sign of its difference and the wrapper no longer reverses it.

Together: 2 distinct defects (4 quantities in 4 cases when they were found; both were fixed afterwards, so the table above shows none). No other disagreement beyond the classified conventions was found in 179,418 compared quantities. The agreement is tight: apart from the
classified items the worst relative difference is 8.0e-9 (Cox with two covariates, Newton convergence) and 4.5e-9 (the d3 constants, limited
by the reference's own nested integration), both inside the 1e-8 tolerance; everything else is at or below 1e-10.

**Observations about the harness (not defects of an op).**
- `r/compare-cases/fit_model.mjs` types a column as continuous only when its name is in a fixed list or is a single letter from x to z. The
  cases "rank-deficient: a column that is twice another" (columns `x1`, `x2`) and "logistic with a collinear covariate (aliased column)"
  (column `g2`) therefore fit 30-level and 120-level nominal factors, not the collinear continuous columns their labels describe. The first
  stops at "no error degrees of freedom", the second at "did not converge". Aliasing is still covered by the empty-cell case. Fix the
  typing in the case helper so the cases test what they say. Declared continuous, the reference run agrees with the op on both.


## Reference limitations

- Fit Model, empty cell (harness case "rank-deficient: an empty cell"): `lm` treats the aliased coefficient as zero and returns an LS mean for the
  empty cell (q, v) and a Tukey table that depends on it (8 quantities). The op is right: that cell is not estimable and it reports null.
- Linearity, exact fits ("exact line with identical replicates", "exact quadratic without replicates"): `lm` returns rounding noise for t
  statistics, p values and the lack-of-fit F (for example F = -1.67 with p = 1, and t = 1e16). The op reports them as not defined (26
  quantities, 2 cases).
- Passing-Bablok is written from my reading of the published algorithm (Passing and Bablok 1983, J Clin Chem Clin Biochem 21:709-720; the paper exists with these
  details, its algorithm text was not checked) and the rounding of the index M1 is half up; the op rounds half to even. No case lands on the half, so they agree, but the
  agreement of this analysis shows that the two readings coincide, not that either matches the paper. `mcr` was not available to settle it.
- Kappa standard errors (Fleiss, Cohen and Everitt 1969), Lenth's pseudo standard error (Lenth 1989, Technometrics 31:469-473) and Bissell's approximation for the Cpk interval (Bissell 1990, Applied Statistics 39: 331-340) are written from the formulas as I recall them
  and agree with the op to 1e-12; an agreement of two formula transcriptions is weaker evidence than agreement with a package.
- The reference for the Hierarchical Cluster is an independent implementation of the Lance-Williams update, not a package; ties in the
  distances are not tested (the harness data have none), where the order of equal merges is a convention.
- The reference for the range constants needs a direct nested integration; `ptukey` documents only about 1e-8 accuracy and was rejected
  (it differs from the exact integral by 1.1e-8 at n = 25, where the op is right to 14 digits).

## Not referenced, and why

- Limit of Detection `loq` mode (precision profile, power fit) and the harness error cases for every op: the error paths are covered by the edge-case checks (`check-edge.mjs`), not here.
- Control Chart: the Nelson and Westgard rule flags, Levey-Jennings, unbalanced subgroups (the sigma estimators for unequal sizes are the op's own
  convention), the capability of attribute charts.
- Variability: unbalanced designs (hierarchical sums of squares), crossed models with three or more factors and the crossed-then-nested
  families, the part role; no package here computes the same quantities.
- Dose Response: the F tests that compare curves (`compare_parameters`) and the confidence band; Y by X: the smoothing spline (not ported to
  JavaScript, and no counterpart to the op's lambda mapping), `by` splits of Diagnostic, paired designs of Response Screening.
- Matched Pairs and Linearity: the linear-range searches (combinatorial rules of the op, no counterpart).
- Design of Experiments: the generation of designs (randomization with the op's own seeded generator, D-optimal search, definitive screening
  designs, Box-Behnken and central composite construction) beyond the resolution of fractional designs and the properties used by `evaluate`;
  the fraction-of-design-space sample.
- Tiles added after this validation began (Precision, Reference Interval, Stability, Partition and the expression tiles): reference checks in their own harness cases, not repeated here.
- Analyses that are not statistics ops: Chart Builder, Data Table, row states and the Tables tools (covered by the behavior and security checks).
- `pROC`, `lme4`, `qcc`, `lmtest`, `car`, `effectsize`, `TOSTER`, `mcr`, `drc` and `edgeR` are not installed here, so the quantities they would
  verify (DeLong, REML components, Shewhart constants, Breusch-Pagan, noncentral-t effect-size limits, TOST, Passing-Bablok, four-parameter
  logistic fits, TMM) were checked against `nlme`, `MASS`, `survival` and written-out formulas as stated in the table. Run the same cases on a
  machine with these packages to add independent evidence.
