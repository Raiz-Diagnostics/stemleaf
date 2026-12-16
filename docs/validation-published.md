# Reproducing published analyses from deposited data

The runs recorded here are dated 2026-11-12 and were made with Stemleaf 0.5.0; they have not been repeated on later
versions. Evidence lives in `benchmarks/published/` (published papers) and `benchmarks/reference-classics/`
(certified and textbook reference datasets). Run it with `node benchmarks/published/run.mjs` against a running server.

## Rules, fixed before any analysis was run

These rules were written and committed before any candidate dataset was loaded into Stemleaf, and were not changed after
results were seen.

Selection:

1. The source deposits observation-level data (not only summaries), in a public repository or as a supplementary
   source-data file.
2. The publication states the statistical method and prints the numbers (estimate, statistic, confidence interval or
   p-value) in text, a table or a figure legend. A table that the journal renders as an image counts as printed text when
   the numbers are typed in it; no value is read off a plotted axis.
3. The license allows redistribution with attribution (CC BY, CC0 or public domain), checked on the source page itself.
   If redistribution is not clearly allowed, or the raw file is larger than about 5 MB, the raw file is not committed:
   a fetch script and the SHA-256 of the file are committed instead, and the case says so.
4. The method is one Stemleaf implements.
5. No values digitized from figures. No human data that is not already public and de-identified by the source; no
   controlled-access data.
6. Analyses (and the published numbers to compare) are chosen before running them. Every analysis attempted stays in
   the table whatever the outcome.

Comparison:

7. Every published number is read from the source during this work (Europe PMC or PMC full text, the publisher page, or
   the downloaded file) and recorded with its location and a short quote. A source whose text could not be read is
   excluded and listed as "could not access".
8. Citations come from the source or PubMed metadata; anything not verified is marked [UNVERIFIED].
9. Numbers are compared at the precision the paper printed: Stemleaf's value, rounded to the printed number of
   decimals (or significant digits for scientific notation), must equal the printed value; a printed inequality
   ("p < 0.001") must hold.
10. Verdicts: **reproduced** (every chosen value matches); **reproduced with a stated convention difference** (the
    values that do not match in the primary run match when the named convention is switched, for example pooled
    versus Welch, tie handling or continuity correction, and the switch is a tool option); **not reproduced** (with the
    most likely reason, or "unknown"). Failures stay in the table.
11. Where the paper is ambiguous about curation (which rows, which event definition, which threshold), the reading is
    decided from the paper's text before running and recorded in the case; a second reading may be run as an
    alternative only when it is named in advance.
12. A discrepancy that points to a Stemleaf bug is documented with a minimal reproduction; tool code is not changed.
13. Curation is a script per dataset (`curate.mjs`) from the raw file to the analysis table, with filters, column picks
    and exclusions as the paper describes them.

Rules 1 to 13 above were committed (e0e1e22) before any candidate table was loaded into Stemleaf. Two mechanics were
added to the runner afterwards without changing a rule: `reading_runs` (the other readings of rule 11, reported but
never used for a verdict) and `derived` values (arithmetic on extracted numbers: a mean and SEM across replicate fits,
or the reciprocal of an odds ratio).

## Results: published analyses

Ten analyses from seven papers (all CC BY 4.0, all with observation-level data deposited as supplementary files),
run against Stemleaf 0.5.0 with R 4.5.2 on 2026-11-12. "Matched" counts the published values that equal Stemleaf's
at the printed precision. The last column reports the readings named in advance (rule 11), which do not change the
verdict.

| id | Source | Method (tool) | Quantity | Published | Stemleaf | Matched | Verdict | Readings named in advance |
|---|---|---|---|---|---|---:|---|---|
| arl-cr-viral-load | Rapiti 2022, PLoS One, Table 1 | 2 x 2 odds ratio, Woolf CI (fit_y_by_x contingency) | OR of CR, VL < 50 vs >= 50 | 8.21 (2.68, 25.17) | 8.21 (2.68, 25.17) | 3/3 | **reproduced** | |
| arl-survival | Rapiti 2022, PLoS One, Figs 2-3, Tables 3-4 | log-rank; unadjusted Cox (survival) | OS log-rank p, IPI / aaIPI | 0.002 / 0.030 | 0.002 / 0.116 | 2/8 primary run; 7/8 with Breslow ties | not reproduced | deaths only: 0.029 / 0.133; censored at 48 mo: 0.002 / 0.116 |
| | | | HR stage; HR cycles | 2.05 (1.17, 3.59); 0.13 (0.07, 0.23) | 2.08 (1.19, 3.64); 0.12 (0.07, 0.21) Efron (primary run); 2.05 (1.17, 3.59); 0.13 (0.07, 0.23) Breslow | | (ties option added 2026-11-12) | |
| spleen-ct-diagnostic | Berzaczy 2019, PLoS One, Results | sensitivity, specificity, PPV, NPV with Wilson CIs at 13 and 12 cm (diagnostic) | Se / Sp at 13 cm (%) | 74.1 / 47 | 80 / 53 | 6/24 | not reproduced | SUVmax reference: 24/24 match |
| spleen-ct-correlation | Berzaczy 2019, PLoS One, Results | Pearson r (fit_y_by_x) | r, p | .320, .002 | 0.382, < 0.001 | 0/2 | not reproduced | spleen/liver SUVmean ratio: .320, .002 (match) |
| meso-biomarker-roc | Jimenez-Ramirez 2022, PLoS One, Table 3 | ROC AUC, CI, counts at cut-off by sex (diagnostic) | AUC mesothelin, men | 0.894 (0.847-0.941) | 0.895 (0.847-0.943) | 11/31 | not reproduced | |
| dce-hif-mannwhitney | Lindgren 2019, PLoS One, Table 2 | Mann-Whitney U (fit_y_by_x wilcoxon) | p, 8 parameters | 0.021, 0.018, 0.032, 0.033, 0.388, 0.420, 0.419, 0.488 | all 8 equal | 8/12 | not reproduced | |
| | | | Ktrans L mean (SD), low / high | 0.88 (0.96) / 0.30 (0.07) | 0.84 (0.89) / 0.28 (0.08) | | | |
| dce-hif-roc | Lindgren 2019, PLoS One, Table 3 | ROC AUC and Youden cut-off (diagnostic) | AUC, 4 parameters | 0.832, 0.840, 0.808, 0.808 | all 4 equal | 13/24 | not reproduced | |
| | | | AUC CI, Ktrans L | 0.691-0.973 | 0.689-0.975 | | | |
| melanoma-methylation-cox | Guo 2019, eLife, Results | Cox HR of a continuous score; KM medians (survival) | HR training / validation | 2.72 (1.91-3.88) / 3.58 (2.04-6.29) | 2.73 (2.08-3.59) / 2.26 (1.50-3.40) | 0/12 | not reproduced | |
| tetrahymena-ic50 | Harpel 2023, PLoS One, Fig 1 | 4PL on log concentration (dose_response) | IC50 5-FU, CU428 RT (uM) | 5.83 +/- 1.10 | 5.74 +/- 0.22 | 0/40 | not reproduced | one pooled fit per condition: 17/20 IC50s match (5.82) |
| ldl-friedewald-method-comparison | Dintshi 2022, PLoS One, text and Table 3 | Passing-Bablok, % bias (matched_pairs) | PB, Friedewald, TG < 1.7 | -0.161 + 0.965x | -0.161 + 0.965x | 3/28 (same after the limit was raised) | not reproduced | Tukey fences on TG: 4/28 |
| | | | PB, Friedewald, all rows | -0.201 + 0.966x | refused in the primary run (limit 1000 pairs); -0.196 + 0.963x after | | | |
| | | | N analyzed | 1247 | 1301 | | | |

Counts by verdict (primary run, 2026-11-12): reproduced 1; reproduced with a stated convention difference 0; not reproduced 9. Published values
matched in the primary runs: 46 of 184. The same counts hold after the three tool options added afterwards (see "Changes after the
primary run" below): the primary runs still match 46 of 184, and 5 more values match only under a newly available convention
(Breslow ties), 51 of 184 in all. Every verdict and number is in `benchmarks/published/<id>/comparison.json`.

The verdict is strict by design (rule 10 requires every chosen value to match and a convention to be a tool option),
so "not reproduced" covers several different situations. Grouped by cause:

- **The paper's reading differs from the primary reading I chose, and a reading named in advance reproduces it**
  (3 cases): spleen-ct-diagnostic (all 24 values under the SUVmax reference standard), spleen-ct-correlation (the
  spleen-to-liver ratio, which the paper's Fig 2 plots), tetrahymena-ic50 (a pooled fit per condition: 17 of 20 IC50s;
  the printed "+/- SEM" values are not SEMs across replicates).
- **A named convention that Stemleaf did not offer in the primary run** (1 case, partly): arl-survival hazard ratios. Stata's
  default Breslow ties give the published 2.05 (1.17, 3.59) and 0.13 (0.07, 0.23) in R's `coxph`; the primary run fitted
  Efron only. The tool now has the option and reproduces them (see "Changes after the primary run"). The aaIPI log-rank p
  in the same case is not explained.
- **Point estimates reproduced, intervals or descriptive values not** (3 cases): dce-hif-roc (all AUCs; the SPSS
  interval method is unstated and is neither DeLong nor Hanley-McNeil), dce-hif-mannwhitney (all eight p-values; the
  printed means and SDs of one parameter differ), meso-biomarker-roc (AUCs to within 0.001, apparently truncated rather
  than rounded in print; women's counts all match).
- **Inconsistencies inside the paper** found along the way: meso-biomarker-roc (the printed counts for men do not give
  the printed sensitivity and specificity; Stemleaf's counts do; an observation made after the run), dce-hif-roc (the
  Kep L-ROI cut-off is not the Youden-optimal point the methods describe).
- **The analyzed rows cannot be rebuilt from the deposit** (1 case): ldl-friedewald-method-comparison (54 outliers
  removed by an unstated rule; values close but not equal; the overall Passing-Bablok fit was refused in the primary run and
  runs now).
- **The deposit does not reproduce the printed numbers in any software tried** (1 case): melanoma-methylation-cox. R
  `coxph` and `survfit` on the same table agree with Stemleaf.

No discrepancy points to a defect in Stemleaf. Where a check was possible (arl-survival, meso-biomarker-roc,
dce-hif-roc, melanoma-methylation-cox), a direct computation in R on the same table gives Stemleaf's numbers; the R
scripts and their output are in each case's `diagnostics/`. Two documented limits were met in the primary run: Passing-Bablok was limited
to 1000 pairs (the overall LDL fit, n = 1301, was refused with a message), and the Cox model offered Efron ties only. A third
gap, limits of agreement fixed at 1.96 SD, showed in the Bland and Altman case. All three were removed the same day
(next section).

### Per-analysis notes

**arl-cr-viral-load.** Rapiti N, Abdelatif N, Moosa MS. PLoS One 2022;17(9):e0272282, doi 10.1371/journal.pone.0272282,
PMID 36048870. 65 patients with a viral load (the paper says 65). Stemleaf orders the levels alphabetically, so its odds
ratio is the reciprocal of the printed one; the comparison inverts it (and swaps the limits), decided from the level
order and recorded in `source.json`.

**arl-survival.** Same paper and file. Event: the deposited column "Died/Lost to follow-up" non-empty (51 events),
decided before running from the width of the printed interval for chemotherapy cycles (deaths alone are 20). IPI
log-rank p matches (0.002). Hazard ratios differ in the second decimal under Efron ties; `diagnostics/ties.R` shows Breslow ties
reproduce all four printed numbers, and so does the survival tile once it has a `ties` option (below). aaIPI log-rank: 0.116 against 0.030, also 0.116 in R `survdiff`; cause unknown.

**spleen-ct-diagnostic and spleen-ct-correlation.** Berzaczy D et al. PLoS One 2019;14(3):e0213551, doi
10.1371/journal.pone.0213551, PMID 30849131. The paper defines involvement as spleen uptake higher than liver uptake
without saying SUVmean or SUVmax; I chose SUVmean as the primary reading and SUVmax as the alternative, and the
alternative reproduces all 24 values, with Wilson intervals. For the correlation the paper prints one r for "SUVmean
and SUVmax"; the spleen-to-liver SUVmean ratio (what Fig 2 plots) gives the printed r and p.

**meso-biomarker-roc.** Jimenez-Ramirez C et al. PLoS One 2022;17(10):e0275936, doi 10.1371/journal.pone.0275936,
PMID 36240245. Stata 14. Stemleaf's AUCs are 0.89472, 0.93180, 0.42691 (men) and 0.94729, 0.82977 (women); the paper
prints 0.894, 0.931, 0.426, 0.947, 0.829, which is the truncated value every time. The women's mesothelin interval is
printed as 0.870-1.024 (a Wald interval allowed above 1); Stemleaf caps the DeLong limit at 1. Women: all eight
confusion counts match. Men: the printed counts (62/174/5/28 for mesothelin) do not match Stemleaf's at the printed
cut-off (65/171/8/25), but the paper's own sensitivity and specificity (72.2%, 95.5%) are 65/90 and 171/179.

**dce-hif-mannwhitney and dce-hif-roc.** Lindgren A et al. PLoS One 2019;14(8):e0221340, doi 10.1371/journal.pone.0221340,
PMID 31437208. SPSS 22. All eight Mann-Whitney p-values and all four AUCs match. The Ktrans L-ROI means and SDs in
Table 2 do not match the deposited values (0.84 against 0.88 in the low group) although the rank test does; cause unknown.
AUC intervals: neither DeLong nor Hanley-McNeil (`diagnostics/auc_ci_and_youden.R`). Kep L-ROI: the printed cut-off
0.874 (Youden 0.520) is the midpoint of 0.862 and 0.886; the Youden-optimal point is 0.979 (Youden 0.560), which
Stemleaf reports.

**melanoma-methylation-cox.** Guo W et al. eLife 2019;8:e44310, doi 10.7554/eLife.44310, PMID 31169496. Data are the
eLife source data for Figure 1 (TCGA-derived, open tier). None of the 12 values follows from the deposited tables in
Stemleaf or in R (training HR 2.73 (2.08-3.59), p 7.1e-13, against 2.72 (1.91-3.88), p 1.73e-7; medians 5101 and 1315
days against 2639 and 1119). Cause unknown. The MakeMyFigure repository recreates a different panel of this paper
(Fig 2C, the GSE51547 cohort) and records a log-rank p of 0.051 against the printed 3.09E-2, which it attributes to a
test variant (`benchmarks/ten_publication_recreation/publications/guo2019_melanoma_methylation/.../differences_from_published.md`);
the paper's methods name a Wilcoxon test for its Kaplan-Meier comparisons.

**tetrahymena-ic50.** Harpel Z et al. PLoS One 2023;18(9):e0284309, doi 10.1371/journal.pone.0284309, PMID 37708236.
GraphPad Prism 9.2, log(inhibitor) vs response, variable slope. The values are typed in Fig 1, a table rendered as an
image; they were read from the image, not digitized from a plot. Primary reading (fit each replicate column, mean and
SEM) matches nothing; the pooled reading matches 17 of 20 IC50s at two decimals (the other three differ in the last
digits: 5.82 against 5.83, 654.15 against 654.20, 499.54 against 499.50).

**ldl-friedewald-method-comparison.** Dintshi M, Kone N, Khoza S. PLoS One 2022;17(12):e0277981, doi
10.1371/journal.pone.0277981, PMID 36516155. MedCalc 19.8. The raw workbook is 8.9 MB, so it is fetched by `fetch.mjs`
(SHA-256 6d789d1f...) and not committed; the curated 1301-row table is committed. The paper removed 54 results by "the
Tukey test" on an unnamed variable; the deposit has all 1301. The Friedewald Passing-Bablok line for TG < 1.7 matches
(-0.161 + 0.965x) despite the extra rows; the other values are close but not equal. The overall Passing-Bablok fit on all 1301
rows was refused in the primary run (limit 1000 pairs) and runs after the limit was raised (below).

## Results: classic reference datasets

Eight cases in `benchmarks/reference-classics/`, built by the same rules. These are certified or textbook results, not
published research reproduced from a deposit.

| id | Source | Tool | Quantities | Matched at printed precision | Verdict | Agreement |
|---|---|---|---|---:|---|---|
| nist-norris | NIST StRD Norris (linear) | fit_y_by_x | coefficients, SDs, residual SD, R-square, ANOVA | 9/11 | not reproduced | 12.5 to 15 digits |
| nist-pontius | NIST StRD Pontius (quadratic) | fit_model | same | 4/13 | not reproduced | 12.2 to 15 digits |
| nist-longley | NIST StRD Longley (6 predictors) | fit_model | same | 7/21 | not reproduced | 12.4 to 15 digits |
| nist-sirstv | NIST StRD SiRstv (one-way ANOVA) | fit_y_by_x | SS, MS, F, residual SD, R-square | 0/7 | not reproduced | 12.7 to 13.5 digits |
| nist-atmwtag | NIST StRD AtmWtAg (one-way ANOVA) | fit_y_by_x | same | 0/7 | not reproduced | 9.6 to 11.4 digits |
| nist-smls03 | NIST StRD SmLs03 (one-way ANOVA, 18,009 rows) | fit_y_by_x | same | 4/7 | not reproduced | 13.3 to 15 digits |
| bland-altman-1986-pefr | Bland and Altman, Lancet 1986 (authors' reprint) | matched_pairs | bias, SD, SE, bias CI, r; limits and their CIs | 6/13 (same with the 2 SD option) | not reproduced | limits at d +/- 2s in the paper, 1.96s in Stemleaf in the primary run; option for 2 added 2026-11-12 |
| student-1908-sleep | Student, Biometrika 1908 | matched_pairs | mean difference, mean, SD, one-sided probability | 2/4 | not reproduced | SD divides by n in the paper |

"Agreement" for NIST is the log relative error (the number of agreeing significant digits, NIST's measure), written to
`lre.json` by `benchmarks/reference-classics/lre.mjs`. NIST prints 15 significant digits, so rule 9 counts a value as
matched only when all 15 agree; that is stricter than any double-precision least-squares program is expected to meet,
and the rule was not relaxed after the results. The useful reading is the digits column: 12 or more digits on every
dataset except AtmWtAg, whose responses share their first seven digits and lose digits to cancellation in the
between-groups sum of squares (9.6 digits). The Bland and Altman case matches the bias, its SD, SE and interval and the
correlation; in the primary run the limits differed because the paper uses 2 SD (Stemleaf used 1.96 and had no option), and the
standard error of a limit uses a slightly different formula (16.3 against 16.4). The option was added afterwards and does not
close the gap (next section). Student's mean difference and mean
match; his SD divides by n and his probability is interpolated from his own table (0.9985 against 0.99858). The
Bland-Altman data (Lancet copyright, no reuse terms on the reprint page) are not committed: `fetch.mjs` and
`curate.mjs` rebuild the table.

Under rule 10 as written, these named-convention cases (2 SD limits, the n divisor) did not count as "reproduced with a
stated convention difference" in the primary run because the switch was not a tool option. The 2 SD switch is one now; Student's
n divisor still is not.

## Changes after the primary run (2026-11-12)

The primary run ended with three cases held back by missing tool options, not by the data. The rules
above did not change, no value was reclassified by hand, and no other case was touched (the NIST cases and Student 1908 are
byte-identical, and every other published case reproduces its stored numbers exactly).

**First-run verdicts of the three cases.** arl-survival: not reproduced, 2 of 8 values (Cox with Efron ties only; Breslow
reproduced the four hazard-ratio numbers in R but was not a Stemleaf option). bland-altman-1986-pefr: not reproduced, 6 of 13
(limits fixed at 1.96 SD, the paper uses 2 SD). ldl-friedewald-method-comparison: not reproduced, 3 of 28 (the overall
Passing-Bablok fit on 1301 pairs was refused: limit 1000 pairs).

**Three options were added to the tool because of these findings.** Defaults are unchanged and every existing harness and
reference case passes unchanged.

| Option | Where | Default | Validation against R |
|---|---|---|---|
| `ties` (`efron` or `breslow`) | survival tile, Cox fit | `efron` | harness cases R versus the JavaScript port at 1e-9; reference cases against `survival::coxph(ties = "breslow")` and `cox.zph` |
| `limit_multiplier` (1 to 3) | matched_pairs, Bland-Altman limits | 1.96 | harness cases R versus the port; reference cases against textbook formulas written separately (the limits and the standard error of a limit follow the multiplier) |
| Passing-Bablok pair limit | matched_pairs | 3000 pairs (was 1000) | harness cases at 1,001 (tied Y1) and 1,301 pairs, a reference case at 1,301 pairs against an `outer()` implementation, refusal above 3,000 |

`ties = "exact"` is not offered (it is a conditional-logistic computation that grows combinatorially with tied deaths).
Fit Model has no Cox fit, so the option exists only in the survival tile. The pair limit was chosen from measurements (one
run each on one workstation; the R column is the whole Rscript call, about 1 s of it process start, the
function-only time and peak memory are in the last two columns; the JavaScript port is the saved-document engine):

| Pairs | Slopes ranked | R call (s) | R function (s) | R peak memory (MB, R's maximum used, session included) | JavaScript (s) | JavaScript process (MB) |
|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 499,500 | 2.0 | | | 0.11 | 72 |
| 1,301 | 845,650 | 1.2 | 0.20 | 101 | 0.20 | 76 |
| 2,000 | 1,999,000 | 1.6 | | | 0.44 | 85 |
| 3,000 | 4,498,500 | 2.0 | 1.07 | 129 | 0.98 | 107 |
| 4,000 | 7,998,000 | | 1.76 | 210 | 1.97 | 134 |
| 5,000 | 12,497,500 | | 2.27 | 314 | 3.19 | 177 |

Time and memory grow with n squared, as expected. Both implementations could go to 5,000 pairs on this machine, but the
hosted server runs several R processes at once and the saved-document engine runs in a browser tab, so the cap was set at
3,000 (4.5 million slopes, about 130 MB in R and 107 MB in the port); above it the report says so and keeps the rest.
The R op now fills a preallocated vector instead of growing one with `c()`, and the port fills and sorts a
`Float64Array`; the results below 1,000 pairs are identical (all earlier Passing-Bablok harness and reference cases pass
unchanged, to 1e-9 and 1e-8). The 3,000 cap was not measured on other hardware.

**Verdicts after, with the convention runs.** The primary runs keep the defaults, so the first-run numbers remain in each
`comparison.json`; the new runs are named in `alt_run`, which is how rule 10 counts a convention that is a tool option.

| id | Option used | Primary run | After | Remaining mismatch |
|---|---|---|---|---|
| arl-survival | `ties: breslow` (runs "Cox stage, Breslow ties", "Cox cycles, Breslow ties") | not reproduced, 2/8 | **not reproduced, 7/8** (2 in the primary runs, 5 only with Breslow ties) | aaIPI log-rank p: 0.116 against 0.030, same in R `survdiff`, cause unknown |
| bland-altman-1986-pefr | `limit_multiplier: 2` (run "limits at 2 SD") | not reproduced, 6/13 | **not reproduced, 6/13** (0 more match) | limits -79.6 and 75.4 against -79.7 and 75.5 printed; SE of a limit 16.6 against 16.3; intervals -114.9 to -44.4 and 40.2 to 110.6 against -114.3 to -45.1 and 40.9 to 110.1 |
| ldl-friedewald-method-comparison | none needed (the call is unchanged; the fit now runs) | not reproduced, 3/28 | **not reproduced, 3/28** | overall Friedewald line -0.196 + 0.963x (n = 1301) against -0.201 + 0.966x; the paper's 1247 rows cannot be rebuilt |

How each moved:

- **arl-survival.** With Breslow ties Stemleaf gives HR stage 2.05 (1.17, 3.59) and HR cycles 0.13 (0.07, 0.23), equal to the
  printed values at the printed precision (the lower limit for cycles, 0.07, matched under both conventions). Five values
  moved from mismatch to a match under a stated convention. The aaIPI log-rank p still fails, so under rule 10 the case
  stays "not reproduced"; had that value matched, it would have been "reproduced with a stated convention difference".
  The Breslow results equal R `coxph(ties = "breslow")` (harness and reference cases below, and `diagnostics/ties.R`).
- **bland-altman-1986-pefr.** The option does what it should (limits bias +/- 2 SD, standard error of a limit
  s sqrt(1/n + 4/(2(n-1))), intervals follow), but under rule 9 no more value matches. The paper computes its limits
  from rounded numbers (-2.1 - 77.6 = -79.7 where the exact value is -79.65), so Stemleaf's -79.6 and 75.4 are 0.1 away
  at the printed precision, and the paper's standard error of a limit uses the approximation sqrt(3 s^2 / n) = 16.3, not
  the 1999 formula (16.4 at 1.96, 16.6 at 2). Neither is a tool option, so nothing was matched by relaxing a rule. The
  limits are closer than in the primary run (within 0.1 of the printed values instead of 1.6) but the count does not move.
- **ldl-friedewald-method-comparison.** The overall Passing-Bablok fit on all 1301 rows now runs (slope 0.962742,
  intercept -0.196200, r 0.966), against -0.201 + 0.966x printed on 1247 rows. The values are close but differ in the
  third decimal, as the other values did, because the analyzed rows are not the deposited rows. The reading named in
  advance (Tukey fences on triglycerides, 1223 rows) gives -0.18 + 0.960x. The number matched stays 3 of 28.

So the options made one case measurably better (arl-survival, 2/8 to 7/8), made the Bland-Altman case closer without
changing its count, and removed a refusal in the third. None of the three verdicts changed.

**Reruns.** The full runner (`node benchmarks/published/run.mjs`, 18 cases) was run twice end to end against one server after
these changes; both runs passed (18 cases, 1 reproduced and 17 not reproduced, 0 failures) with identical numbers and the stored
evidence unchanged between them.

## Candidates considered and excluded

| Candidate | Reason |
|---|---|
| Organotin compounds on CCRF-CEM cells (PLoS One 2025, PMC12338828) | Raw MTT data deposited, but the IC50 fitting method is not stated and IC50s are printed as mean +/- SD with SDs larger than the means |
| Tree shrew blood volume (PLoS One 2020, PMC7470369) | Deposit lacks the sex and body-weight columns the t tests and fit used |
| Serum MMP-14 in gastric cancer (PLoS One 2018, PMC6285995) | S1 Table is a summary table, not observation-level data |
| CT texture of tonsil cancer (PLoS One 2021, PMC8357133) | No observation-level data (PDF of correlation results) |
| TEMs and DKK1 in AFP-negative HCC (PLoS One 2017, PMC5597119) | Supplements are summary tables (DOCX) |
| Inflammatory markers in NSCLC (PLoS One 2020, PMC7605706) | No data deposited beyond figures |
| IL6, CA-125, HE4 in ovarian cancer (PLoS One 2023, PMC10550129) | Data not shared (confidentiality statement) |
| Serum miR-1246 and miR-150-5p in HGSOC (Sci Rep 2023, PMC10630404) | limma with voom precision weights, not implemented |
| GEO2R microarray and miRNA reanalyses (PLoS One 2024-2025: PMC11828392, PMC11687890, PMC10403070, PMC11717257, PMC11482689) | The moderated t uses every feature on the array; typical arrays exceed Stemleaf's 5,000-feature limit, and no small-platform candidate with printed limma results was found in the search |
| Aripiprazole on MCF-7 (PMC7398703), lapatinib in ovarian cancer (PMC8336885), O-GlcNAc in CRC (PMC11482669), Hsp90/mTOR in TSC (PMC8064564), brigatinib in NF2 (PMC8282008) | No raw dose-response data deposited (figures, DOCX or PDF only) |
| Gorman et al. 2014 penguins (PLoS One, PMC3943793) | Data are not deposited with the article; analyses are model-based and were not examined further |
| Freireich et al. 1963, 6-MP remission (classic) | Could not access: the publisher PDF returned HTTP 403 and a course copy 404 |
| NIST StRD Wampler (classic) | Degree-5 polynomial; not attempted |

Could not access: Freireich et al. 1963 (above). The MakeMyFigure preprint's own text could not be read either (bioRxiv
returned HTTP 429 to every request); its protocol is described below from its public repository.

## Comparison with the MakeMyFigure validation

The MakeMyFigure preprint (Poudel et al., bioRxiv 2026, doi 10.64898/2026.09.15.751916; metadata from the bioRxiv API)
validates in two ways, as described in its repository (`benchmarks/r_validation/README.md` and
`benchmarks/ten_publication_recreation/README.md`, read 2026-11-12; the preprint text itself could not be read). Its R
validation compares each statistical component with an independent R implementation on frozen synthetic data and one
GEO series, with absolute and relative tolerances and a separate class for methods that differ by design; that is the
counterpart of our `docs/validation.md`. Its publication recreation rebuilds figures of the kind each source paper shows
(three CC BY papers, after viewing each figure), stores the real figure where the license allows, and records
quantitative differences in a notes file per panel; the recreations are explicitly not exact reproductions.

This package differs in what it compares: printed numbers, not figure kinds. Each case fixes the published values, their
location and quote, and the curation before running, compares at the printed precision with a mechanical verdict, keeps
failures, and reruns the whole set with one command that fails if any number changes. It shares their stance on
licenses (CC BY data committed with attribution, everything else fetched) and on not padding the set. One paper is
common to both (Guo et al. 2019), through different panels; neither package reproduced its printed survival p-values
or hazard ratios exactly from the deposited data.

## Limitations

The selection is not random: candidates came from keyword searches of Europe PMC restricted to CC BY articles with
supplementary files, favoring oncology and laboratory medicine, and a case was kept when its deposit and printed numbers
fit the rules, so the set says little about how often published analyses reproduce in general. Ten analyses from seven
papers is a small sample, and two papers contribute two analyses each. Not covered: parametric t tests and ANOVA from a
paper (only the NIST ANOVA datasets), limma differential expression against a published result, and clustering or
classification; no clean open candidate was found for these within the search. Several verdicts rest on my choice of
the primary reading of an ambiguous methods section; the readings named in advance show how much that choice matters
(three cases flip to full or near-full agreement under the alternative). The comparison stops at the printed precision,
so agreement to two or three decimals is all a "match" claims. Most human data here are small retrospective clinical
series deposited by the authors.

## How this differs from docs/validation.md

`docs/validation.md` asks whether each Stemleaf op computes what an independent R script computes on the same table, to
a relative tolerance of 1e-8, across 486 cases built from bundled and synthetic tables. It tests the implementation.
This document asks whether a user who loads an author's deposited data into Stemleaf and follows the paper's methods
gets the numbers the paper printed. It tests the whole path: the deposit, the curation the paper describes, the method
and conventions the authors used, and Stemleaf. A failure here usually says something about the paper or the deposit
(unstated conventions, unstated exclusions, inconsistent tables) rather than about the tool, and the notes say which.
