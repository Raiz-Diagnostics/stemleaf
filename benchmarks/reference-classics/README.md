# Classic reference datasets

This folder is the second section of the reproduction package. Its cases are certified or textbook reference results,
not published research papers reproduced from deposited data (that is `../published/`). Each case pairs a classic
dataset with numbers its source printed: NIST Statistical Reference Datasets (StRD) certified values, the worked example
of Bland and Altman (1986), and Student's (1908) paired example.

The layout and the rules are the same as in `../published/` (see its README and `docs/validation-published.md`): per case
`source.json` (citation, license and where it is stated, data URL and SHA-256, the printed values with their location
and a short quote), `raw/` (the unmodified file when redistribution is allowed), `curate.mjs` (raw file to `table.csv`),
`call.json` (tool and arguments), and `result.json` and `comparison.json` written by the runner.

| Case | Source | Tool |
|---|---|---|
| `nist-norris` | NIST StRD Norris, linear regression, lower difficulty | fit_y_by_x (Fit Line) |
| `nist-pontius` | NIST StRD Pontius, quadratic, lower difficulty | fit_model (x, x*x, centering off) |
| `nist-longley` | NIST StRD Longley, six predictors, higher difficulty | fit_model |
| `nist-sirstv` | NIST StRD SiRstv, one-way ANOVA, lower difficulty | fit_y_by_x (Oneway) |
| `nist-atmwtag` | NIST StRD AtmWtAg, one-way ANOVA, average difficulty | fit_y_by_x (Oneway) |
| `nist-smls03` | NIST StRD SmLs03, one-way ANOVA, 18,009 rows | fit_y_by_x (Oneway) |
| `bland-altman-1986-pefr` | Bland and Altman, Lancet 1986, PEFR by two meters | matched_pairs (Bland-Altman) |
| `student-1908-sleep` | Student, Biometrika 1908, Illustration I | matched_pairs |

How to read the verdicts. Comparison is at the printed precision. NIST prints certified values to 15 significant digits,
so a NIST value counts as matched only when all 15 digits agree; double-precision least squares usually agrees to 12 to 15
digits on these datasets and fewer on the harder ones. `node benchmarks/reference-classics/lre.mjs` writes `lre.json` in
each NIST case with the number of agreeing digits (the log relative error NIST uses), which is the more informative
measure for these cases. The Bland and Altman and Student cases differ from Stemleaf by stated conventions that are not
tool options (limits at 2 SD rather than 1.96 SD; an SD that divides by n); each `source.json` says which.

The Bland and Altman data are not committed: the authors' reprint carries no reuse terms, so `fetch.mjs` downloads it,
checks its SHA-256 and `curate.mjs` writes `table.csv` (both are listed in that folder's `.gitignore`). Run them before
the runner:

```
node benchmarks/reference-classics/bland-altman-1986-pefr/fetch.mjs
node benchmarks/reference-classics/bland-altman-1986-pefr/curate.mjs
node benchmarks/published/run.mjs --section classics
```

The runner needs a Stemleaf server (default `http://127.0.0.1:3504/mcp`, or `--url`).

Considered and not included: the Freireich et al. (1963) 6-MP remission data. The publisher PDF returned HTTP 403 and
a course copy returned 404, so the printed results could not be read; under the rules the case is excluded as "could
not access".
