# Published-analysis reproductions

Each folder reruns one analysis from a published paper on the data its authors deposited, with Stemleaf's tools, and
compares the numbers with the ones printed in the paper. The question is narrower than `docs/validation.md` (does
Stemleaf agree with R?): does Stemleaf reproduce what the authors published from their own data? The rules, the
summary table and the notes are in `docs/validation-published.md`. Certified and textbook reference datasets are in
`../reference-classics/` with the same layout.

## Layout of a case folder

| File | What it is |
|---|---|
| `source.json` | Citation (from PubMed metadata and the full text), license and where it is stated, data URL, retrieval date, raw file name, SHA-256 and size, the curation decisions, and every published value with its location and a short quote. `curation.table_sha256` pins the curated table. |
| `raw/` | The unmodified deposited file, when the license allows redistribution and it is under about 5 MB. Otherwise `fetch.mjs` downloads it and checks the SHA-256, and `raw/` is ignored by git. |
| `curate.mjs` | Raw file to `table.csv`: column picks, recoding, filters and exclusions, with the reason for each in a comment. Node only; `lib/xlsx.mjs` reads .xlsx files without dependencies. |
| `table.csv` | The analysis table loaded into Stemleaf. |
| `call.json` | The tool calls: `runs[]` of `{ label, tool, args, extract }`, where `extract` maps a name to a path in the tool's `structuredContent` (`a.b.0.c`, `list[field=value]`). Optional `derived` values do arithmetic on extracted numbers (mean, SEM, reciprocal). |
| `result.json` | The extracted numbers of every run and the server's `_provenance` (tool, server and R versions, table hash, rows used). |
| `comparison.json` | Each published value next to Stemleaf's, rounded to the printed precision, with the verdict. |
| `diagnostics/` | Optional R scripts and their output that explain a difference (for example a ties convention). They never feed the verdict. |

Runs are of three kinds. The primary run (or runs) decide the verdict. A run named in `alt_run` applies a stated
convention that is a tool option (for example the interval method). Runs listed in `reading_runs` apply another
reading of an ambiguous paper that was named before running; they are reported in `comparison.json` under
`other_readings` and never change the verdict.

## Running

Start a server (any port; 3504 is the default here), then in a second terminal, from the repository root, run the
benchmark. In PowerShell the first line is `cd server; $env:PORT=3504; $env:STEMLEAF_MAX_TABLES=400; node server.mjs`.

```
cd server && PORT=3504 STEMLEAF_MAX_TABLES=400 node server.mjs   # first terminal
node benchmarks/published/run.mjs                      # both sections, compare with the stored evidence
node benchmarks/published/run.mjs --section published  # or --section classics, --only <text>
node benchmarks/published/run.mjs --write              # rewrite result.json and comparison.json
node benchmarks/published/run.mjs --url http://127.0.0.1:3030/mcp
```

Without `--write` the script exits 1 when a verdict changes, any extracted number changes, a table's SHA-256 differs
from `source.json`, or a case fails to run. A case whose data are not committed (`data.committed: false` and no
`table.csv`) is skipped with a message; run its `fetch.mjs` and `curate.mjs` first. To rebuild a table from the raw
file: `node <case>/curate.mjs`.

It is not part of `server/verify.mjs`. To add it there, add `{ file: '../benchmarks/published/run.mjs', server: true,
slow: true }` to the suite list: verify.mjs passes the server URL as the first argument and in `STEMLEAF_URL`, both of
which run.mjs reads, and run.mjs prints PASS/FAIL lines and exits non-zero on a change like the other suites. The full
run makes about 250 tool calls (the IC50 case alone 40 grouped curve fits) and takes several minutes, so it belongs with
the slow suites. The Bland-Altman classic case is skipped on a fresh clone unless its fetch and curate scripts are run.
