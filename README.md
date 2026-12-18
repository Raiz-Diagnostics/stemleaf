# Stemleaf

**Demo (2.5 minutes, synthetic data):**

https://github.com/user-attachments/assets/d66f4131-cb85-4d9d-8227-636aca36b3f3

![The Stemleaf Home tile](docs/screens/home.png)

Interactive statistics inside Claude. Stemleaf is an MCP App server (Node and R) that gives Claude 33 statistics
"tiles": live, linked reports (distributions, models, assay-validation studies, expression analysis, classifiers) that
open in the conversation. Each analysis is computed in R, and each tile also has a JavaScript port of its R code,
checked against R, so that saved HTML documents keep working without R.

Claude's role is plain: it calls the tools, you look at and click on the result, and it explains what you see. It does
not compute the statistics. The numbers come from R and from ports that are compared with R by tests you can run.

Built at Raiz Diagnostics. Licensed under the GNU GPL, version 3 or later.

**Status: shared as is.** Stemleaf was built for our own work and is published so that others can use it and build on
it. It is not a supported product: there is no support, no service commitment and no roadmap. Bug reports are welcome
and are read when time allows.

> **Research and educational use only.** Stemleaf is not a medical device and is not for clinical diagnosis or
> patient-care decisions. It comes with no warranty, and you are responsible for verifying results. Do not load
> protected health information into a server you do not control. See [DISCLAIMER.md](DISCLAIMER.md).

![One-way analysis in Y by X](docs/screens/fit_y_by_x-oneway.png)

![Chart Builder with a smoother and an overlay](docs/screens/graph_builder-overlay.png)

Every tile has interactive axes, box and lasso selection linked across plots and a rows table, row states (Exclude,
Hide, color, marker, label), named subsets, export to CSV or a workspace file, a Data Filter, an **Analyze**
menu that opens any other tile on the same table, and an "Ask Claude about this view" button that sends what you
selected or filtered into the conversation.

**Plot colors.** A **Colors** menu at the top right of a report (it appears when the pointer is over the report) switches
the plot colors between five themes: Default, Classic (black points, red lines), Grayscale, Pastel and Bold. A theme sets
the colors of points, fit and limit lines, confidence bands, bars and groups. It belongs to the table, so every tile on
that table follows it, and it is kept in a saved workspace, in exported figures and in print. You can also ask Claude
("use the grayscale theme"). Colors you give to rows yourself stay as they are, and heat maps and other color maps keep
their own scales.

## What it can do

Stemleaf registers 66 MCP tools: 33 tiles (tools that draw an interactive report), 30 table, matrix and session tools
that answer in text, and 3 helpers that only the tiles call. The groups below are for reading; the Home tile groups the
analyses a little differently.

| Group | Tool | Name in the product | Kind | What it does |
|---|---|---|---|---|
| Home | `stemleaf` | Stemleaf Home | Tile | Loaded tables with a picture of each column, sample tables, suggested analyses, every analysis with search, a file picker. Needs no table. |
| Home | `platforms` | Analyses | Text | The catalogue of analyses, with suggestions for a table. |
| Home | `load_sample_table` | Load a sample table | Text | Loads a bundled synthetic table: `class_demo`, `measures` or `demo_assay`. |
| Tables and data | `load_table` | Load table | Text | Loads CSV, TSV or JSON text; in local mode also a file by `path`. Answers with an id and three to five suggested analyses. |
| Tables and data | `list_datasets` | List datasets | Text | The loaded tables, their ids and how full the store is. |
| Tables and data | `data_table` | Data Table | Tile | Sortable, filterable grid (1,000 rows shown), with a new-column dialog. |
| Tables and data | `tabulate` | Tabulate | Tile | Summary table with nested row and column groups and chosen statistics. |
| Tables and data | `workbench` | Workbench | Tile | Several linked reports of one table in one window (up to 12 reports, table under 3 MB). |
| Tables and data | `row_states` | Row states | Text | Exclude, hide, color, mark or label rows; named subsets; the plot color theme of the table. |
| Tables and data | `subset_table` | Subset table | Text | A new table from a subset or a filter. |
| Tables and data | `add_column` | Add column (formula) | Text | A computed column from the formula language. |
| Tables and data | `set_column` | Set column (values) | Text | Adds or overwrites a column from a list of values. |
| Tables and data | `column_info` | Column info | Text | Describes a column; renames it, deletes it or sets its type. |
| Tables and data | `stack` | Stack | Text | Wide to long; new table. |
| Tables and data | `split` | Split | Text | Long to wide; new table. |
| Tables and data | `join` | Join tables | Text | Inner, left, right or full join on key columns; new table. |
| Tables and data | `concatenate` | Concatenate tables | Text | Appends the rows of several tables; new table. |
| Tables and data | `sort` | Sort table | Text | A sorted copy; row states travel with the rows. |
| Tables and data | `summary` | Summary table | Text | Statistics by group as a new table. |
| Basic analysis | `distribution` | Distribution | Tile | Histogram, quantiles, moments and fits, for one to six columns. |
| Basic analysis | `fit_y_by_x` | Y by X | Tile | Bivariate fit, one-way analysis, contingency or logistic, chosen by column types; assumption checks, equivalence tests, effect sizes. |
| Basic analysis | `matched_pairs` | Matched Pairs | Tile | Paired tests, Bland-Altman, Passing-Bablok (up to 3,000 pairs), Deming. |
| Basic analysis | `graph_builder` | Chart Builder | Tile | Drag-and-drop plots: points, smoother, fit line, bar, box, histogram, trellis, paging. |
| Modeling | `fit_model` | Fit Model | Tile | Multiple regression and ANOVA with interactions; nominal logistic for a two-level Y. |
| Modeling | `partition` | Partition | Tile | A decision tree grown one split at a time. |
| Modeling | `dose_response` | Fit Curve | Tile | 4PL and other nonlinear curves, EC values, inverse prediction, parallelism. |
| Modeling | `doe` | Design of Experiments | Tile | Make a design (no table needed), evaluate it, analyze it. |
| Modeling | `survival` | Survival | Tile | Kaplan-Meier, log-rank, Cox with Efron or Breslow ties. |
| Quality and process | `variability` | Variability / Gauge Chart | Tile | Variability chart, variance components, Gauge R&R. |
| Quality and process | `control_chart` | Control Chart | Tile | Shewhart, Levey-Jennings with Westgard rules, attribute charts, EWMA, CUSUM, capability. |
| Screening and diagnostics | `diagnostic` | Diagnostic Test | Tile | ROC, AUC with a DeLong interval, cutoffs, sensitivity, specificity, predictive values, kappa, calibration. |
| Screening and diagnostics | `response_screening` | Response Screening | Tile | One test per response column with FDR, and a volcano plot. |
| Multivariate | `multivariate` | Multivariate | Tile | Correlations, scatterplot matrix, outlier methods. |
| Multivariate | `principal_components` | Principal Components | Tile | Eigenvalues, score and loading plots, 3D, biplot, outliers. |
| Multivariate | `hierarchical_cluster` | Hierarchical Clustering | Tile | Dendrogram with a draggable cut, cluster summary, two-way heat map. |
| Method validation studies | `limit_of_detection` | Limit of Detection | Tile | Limit of blank and limit of detection (classical), probit hit rate, precision profile for the limit of quantitation. |
| Method validation studies | `linearity` | Linearity | Tile | Polynomial method, deviation from linearity, linear range. |
| Method validation studies | `precision` | Precision Study | Tile | Nested variance components: repeatability, between-run, between-day, within-laboratory. |
| Method validation studies | `reference_interval` | Reference Interval | Tile | Nonparametric, parametric and robust intervals; partition test; verification. |
| Method validation studies | `stability` | Stability | Tile | Regression on time per lot, shelf life, poolability. |
| Method validation studies | `sample_size` | Sample Size and Power | Tile | Eleven calculators; needs no table. |
| Expression and prediction | `matrix_profile` | Matrix profile | Text | Profiles a features-by-samples table and suggests preprocessing. |
| Expression and prediction | `matrix_transform` | Matrix transform | Text | Filter, CPM, log, TMM, median ratio, upper quartile, quantile, z-score, impute; new table. |
| Expression and prediction | `transpose` | Transpose | Text | Features-by-samples to samples in rows (up to 29,900 features). |
| Expression and prediction | `matrix_to_long` | Matrix to long | Text | A long table of feature, sample, value. |
| Expression and prediction | `expression_qc` | Expression QC | Tile | Per-sample totals, distributions, relative log expression, correlation, PCA against class and batch. |
| Expression and prediction | `differential_expression` | Differential Expression | Tile | Moderated t and F tests on log-scale values, contrasts, covariates, volcano plot. |
| Expression and prediction | `heatmap` | Clustered Heatmap | Tile | Clustered heat map with annotation tracks. |
| Expression and prediction | `consensus_cluster` | Consensus Clustering | Tile | Resampling consensus clustering for class discovery. |
| Expression and prediction | `classifier` | Classifier | Tile | Multi-class prediction with nested cross-validation; optional locked model. |
| Expression and prediction | `lock_classifier` | Lock classifier model | Text | Runs the classifier and keeps a locked model with the table. |
| Expression and prediction | `predict_classes` | Predict classes | Text | Applies a locked model to a table; new table with calls and probabilities. |
| Expression and prediction | `classification_performance` | Classification Performance | Tile | Confusion matrix, agreement, per-class rates with intervals, kappa, reproducibility. |
| Expression and prediction | `load_gene_sets` | Load gene sets | Text | Loads gene sets from GMT or a two-column table (none are bundled). |
| Expression and prediction | `list_gene_sets` | List gene sets | Text | Lists the collections, or the sets in one. |
| Expression and prediction | `signature_score` | Signature score | Text | Per-sample signature scores as new columns. |
| Expression and prediction | `enrichment` | Gene Set Enrichment | Tile | Over-representation or preranked enrichment with FDR. |
| Session, journal, export | `export_table` | Export table | Text | CSV with the row-state columns plus a workspace file; written to `Documents/stemleaf/` in local mode, returned in the result over HTTP. |
| Session, journal, export | `restore_session` | Restore autosaved tables | Text | Local mode: lists and reloads autosaved tables. |
| Session, journal, export | `discard_autosave` | Remove autosaved tables | Text | Local mode: deletes autosave files. |
| Session, journal, export | `history` | Analysis history | Text | The last 100 tile calls for a table. |
| Session, journal, export | `journal` | Journal | Text | One self-contained HTML document with your notes and live analyses (up to 12 sections, 3 MB of embedded tables). |
| Session, journal, export | `view_picture` | View picture of a tile | Text | Returns the plot picture a tile handed over from "Ask Claude about this view" (kept 20 minutes). |
| Internal (tiles only) | `fetch_result` | Fetch result | Helper | Lets a tile read its own large result in parts. |
| Internal (tiles only) | `keep_picture` | Keep picture | Helper | Lets a tile hand a picture of its plot to the server. |
| Internal (tiles only) | `print_view` | Print view | Helper | Local mode: writes a printable copy of the tile to `Documents/stemleaf/` and opens it in the browser. |

Every tile tool also accepts `dataset`, `filename`, `content` (a saved view), `filter` and `html` (see "Saved HTML
views" below).

Options worth knowing: Survival's Cox model takes `ties` (`efron`, the default and the `survival` package default, or
`breslow`, the default of some other programs and of many papers); Matched Pairs takes `limit_multiplier` for the
Bland-Altman limits (default 1.96, or 2 for the convention of the 1986 paper); Passing-Bablok regression accepts up to
3,000 pairs per report.

What the study tiles are: the published methods they compute, not compliance with any guideline. Differential
Expression is a moderated t test on log-scale values; it does not model raw counts. A classifier's cross-validated
performance is an estimate on the samples you gave it, not a validation.

## Where your data goes

There is **no public hosted instance**. The authors run no server and receive none of your data. You run Stemleaf
yourself, either on your own computer or on a server you operate.

- **Local mode** keeps tables on your machine: in the server's memory, in autosave files under
  `Documents/stemleaf/autosave/`, and in the files you export to `Documents/stemleaf/`.
- **Claude sees what the tools return**: column names, summaries, statistics, any rows you ask about, and a picture
  of a plot when you press "Ask Claude about this view". That, like everything else in the conversation, goes to
  Anthropic under your own account terms.
- **Table text pasted or attached in the chat goes through the conversation**, because Claude passes it to
  `load_table`. In local mode, the Home tile's file picker and `load_table` with a `path` load a table without its
  text passing through the chat.

## Install

### What you need

- [Claude Desktop](https://claude.com/download) (Windows or macOS). With a self-hosted server the tiles also render on claude.ai.
- Node 20 or newer ([nodejs.org](https://nodejs.org)), and git.
- R 4.4 or newer ([cloud.r-project.org](https://cloud.r-project.org)); developed and tested on R 4.5.
- On macOS, Python 3 (the installer script uses it to edit the configuration file).
- Optional: the R package `haven`, to read SAS, SPSS and Stata files.

Install Node, git and R yourself first. The installer script checks for Node and R and stops with a message if one is
missing; it does not install them. It does install the one R package Stemleaf needs, `jsonlite`, into your user
library when it is missing, without asking.

**Platforms.** The server itself runs on Windows, macOS and Linux: the hosted container image is Debian. The test suite
is run on Windows and, on every push, on Ubuntu and macOS (`.github/workflows/verify.yml`). The installer scripts are for Claude Desktop on Windows and macOS. On
Linux, run the server over HTTP (section B) or add it to Claude Code by hand (below).

### A. Local, on your own computer (Claude Desktop)

The server runs on your computer as a child process of Claude Desktop, over stdio. Nothing listens on the network.

1. Clone the repository:

   ```bash
   git clone https://github.com/Raiz-Diagnostics/stemleaf stemleaf
   cd stemleaf
   ```

2. Run the installer. Windows (PowerShell):

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/install-claude-desktop.ps1
   ```

   macOS:

   ```bash
   bash scripts/install-claude-desktop.sh
   ```

   It runs `npm ci` in `server/`, finds Node and Rscript, installs `jsonlite` if it is missing, backs up your Claude
   Desktop configuration, and adds a `stemleaf` entry with absolute paths.

3. Or add the entry by hand. Run `npm ci` in `server/`, then put this in `claude_desktop_config.json` (with your own
   paths; on Windows double the backslashes or use forward slashes):

   ```json
   {
     "mcpServers": {
       "stemleaf": {
         "command": "node",
         "args": ["<path to the clone>/server/server.mjs", "--stdio"],
         "env": { "RSCRIPT": "<path to Rscript>" }
       }
     }
   }
   ```

   Where the file is:

   | Install | Configuration file |
   |---|---|
   | Windows, Microsoft Store install | `%LOCALAPPDATA%\Claude-Data\<package folder>\claude_desktop_config.json` |
   | Windows, classic installer | `%APPDATA%\Claude\claude_desktop_config.json` |
   | macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |

4. Quit Claude Desktop completely (on Windows, Quit from the tray icon) and open it again.

5. Check that it works. In a new chat say "open Stemleaf". Claude asks once to allow the tools and once to show the
   interactive view. On the Home tile, click one of the sample tables, then one of the suggested analyses. Without
   Claude: `cd server && node server.mjs`, then open `http://127.0.0.1:3030/health` and look for `"ok": true` and an R
   version.

6. Then, with your own table:

   ```text
   Load this table with Stemleaf and open the Distribution of height and the Chart Builder with x=height, y=weight, overlay=sex.
   ```

**Files a local server reads by path:** CSV, TSV and other delimited text, JSON, Excel (`.xlsx`, `.xlsm`; one sheet,
chosen with `sheet`), any of the text types gzipped (`.gz`), and SAS (`.sas7bdat`, `.xpt`), SPSS (`.sav`, `.zsav`,
`.por`) and Stata (`.dta`) files when the R package `haven` is installed (`install.packages("haven")`; optional, asked
for only when such a file is loaded). Value labels load as the label text and dates as ISO text. Not read: the
unpublished binary formats of other statistics programs (export CSV or Excel from the program that made the file), old
`.xls`, `.rds`, `.parquet`. A self-hosted HTTP server takes table text only (CSV, TSV, JSON).

**Autosave (local mode only).** Closing Claude Desktop stops the server and clears the tables in memory, and nothing
can ask first. So a local server writes every table that holds work (excluded rows, colors, computed columns, subsets,
derived and pasted tables) to `Documents/stemleaf/autosave/` a few seconds after each change, as a workspace file. In
the next session the first tool result says that autosaved tables are waiting, and `restore_session` lists and reloads
them (with new dataset ids: rerun the analysis on the new id). `discard_autosave` removes the files. A change made in
the last three seconds before the server is stopped can be lost. Not autosaved: a table loaded from a file and not
changed (the file is the copy), and tables above 5 million cells (use `export_table`). Files are removed after 14
days and at most 200 are kept; `STEMLEAF_AUTOSAVE=0` turns autosave off and `STEMLEAF_AUTOSAVE_DIR` moves the folder.
A self-hosted HTTP server never stores tables.

**Claude Code.** `claude mcp add --scope user stemleaf -e RSCRIPT="<path to Rscript>" -- node "<repo>/server/server.mjs" --stdio`.
Claude Code shows the text results; the tiles render in Claude Desktop and on claude.ai. For the interactive view as a
file, see "Saved HTML views" below.

**Or ask Claude to do it.** In Claude Code, or the Code tab of the Claude desktop app (anywhere Claude can run commands
on your computer), you can say: "Clone https://github.com/Raiz-Diagnostics/stemleaf and install it for Claude Desktop
with the installer script in `scripts/`." Claude runs the same steps as above; Node and R must already be installed,
or you approve their installation when it asks. Then quit Claude Desktop completely and open it again. A normal chat
cannot do this, because it cannot run commands on your computer.

### B. Self-hosted HTTP server (for a group)

1. Build and run the image, bound to this machine only:

   ```bash
   docker build -t stemleaf ./server
   docker run --rm -p 127.0.0.1:3030:3030 stemleaf
   ```

   Or without a container, with Node 20 and R 4.4 or newer: `cd server && npm ci --omit=dev && node server.mjs`.

2. Check it: `curl http://127.0.0.1:3030/health`.

3. Before anyone else can reach it, put TLS in front, set `ALLOWED_HOSTS`, and turn on token verification with your
   own OAuth/OIDC identity provider (`AUTH_ISSUER`, `AUTH_AUDIENCE`). Without `AUTH_ISSUER` every caller shares one
   table store, and the container accepts any caller: never expose that to a network. The server verifies bearer
   tokens; it does not issue them.

4. Add `https://<your-host>/mcp` in Claude as a custom connector, with the OAuth client id and secret from your
   identity provider. On a Team or Enterprise plan an owner adds it for the organization.

5. What is stored: nothing at rest. Tables live in the server's memory under the signed-in user and are gone after a
   restart. You are the operator; the authors run no server.

The full guide, with every environment variable and a worked example with placeholder values, is
[docs/self-hosting.md](docs/self-hosting.md).

### Update

`git pull`, then `npm ci` in `server/` (or rebuild the image). Quit Claude Desktop completely and open it again, and
start a new chat if tools were added. Every tile shows the version it is running.

### Uninstall

Remove the `stemleaf` entry from `claude_desktop_config.json` (the installer left `.bak-<timestamp>` copies next to
it), delete the clone, and delete `Documents/stemleaf` if you do not want the exports and autosaved tables. For Claude
Code: `claude mcp remove stemleaf`.

### Troubleshooting

- **The tools do not appear.** Check that the entry is in the configuration file your install reads (the table
  above), and that Claude Desktop was quit completely, not only closed.
- **"Rscript failed" or R is not found.** Set `RSCRIPT` in the entry to the full path of `Rscript`. On Windows the
  server looks on `PATH` and in the default folders of R 4.5.1 and 4.5.2 only.
- **The server log.** Windows: `%LOCALAPPDATA%\Claude\Logs\mcp-server-stemleaf.log`. macOS:
  `~/Library/Logs/Claude/mcp-server-stemleaf.log`.
- **A note that two versions of Stemleaf are running.** Quit the app completely and open it again.
- **No tile opens, only text.** The host does not render MCP Apps. Ask for the view "as an HTML file (html=true)" and
  open the file.
- **A SAS, SPSS or Stata file is refused.** Run `install.packages("haven")` in R.
- **A table is gone.** The store dropped the table unused the longest; `list_datasets` shows how full it is.

### Saved HTML views (hosts that do not render MCP Apps)

Claude Desktop and claude.ai draw the tiles in the conversation. Where a host shows only text (Claude Code, for
example), every tile tool takes `html: true` and then returns the whole tile as one self-contained HTML document that
Claude saves as a file for you to open in a browser. The skill in `plugin/skills/stemleaf/SKILL.md` carries the
recipe. The saved document embeds the whole table and the JavaScript port, so the Data Filter, row subsets and options
recompute inside it (the smoothing spline is the one option that asks Claude). Share it like a spreadsheet.

The standalone Claude Science app has been folded into Claude Desktop, so Stemleaf has no separate support path for
it and needs none.

## How the numbers are checked

- **R versus the JavaScript port**: `node server/r/compare.mjs` runs every case of every op through both and requires agreement to 1e-9.
- **Independent R references**: for the analyses listed in [docs/validation.md](docs/validation.md), a separate R
  script that never calls our code recomputes the quantities, and `node server/r/reference.mjs` compares them (486 cases, more than 179,000 quantities, relative
  tolerance 1e-8). Two defects of ours were found and fixed; the rest agreed or are classified convention
  differences. [docs/validation.md](docs/validation.md) says what this proves and what it does not, and lists
  every difference.
- **Behavior checks**: checks of every tile and tool, plus checks of degenerate and hostile input, browser
  checks of saved documents, and phone and tablet measurements.
- **Published analyses from deposited data**: [docs/validation-published.md](docs/validation-published.md) runs Stemleaf on
  18 cases: ten analyses from published papers whose observation-level data are public, and eight classic reference
  data sets (NIST StRD, Bland and Altman 1986, Student 1908). The comparison rules were fixed before any analysis was
  run. Under that strict rule one case is reproduced and 17 are not. For the ten published analyses, 46 of 184 published
  values matched in the primary runs (51 of 184 counting five that match only with the Breslow tie option). The document
  groups the causes: a different reading of the data than the one chosen, a convention the tool did not offer at first,
  intervals computed by a method the paper does not state, inconsistencies inside a paper, analyzed rows that cannot be
  rebuilt from the deposit, and one deposit that does not give the printed numbers in any software tried. Where a direct
  computation in R on the same table was possible, it gave Stemleaf's numbers. This is evidence about agreement, not a
  certification.
- **Sources**: every method cited in the product is listed with an identifier and the result of checking it in
  [docs/citations.md](docs/citations.md). A verified citation means the work exists as described, not that the tile
  reproduces the paper.

Passing these tests is evidence, not a guarantee. Conventions differ between statistics packages; read what a tile says
it computed.

## Security and data handling

The security model and its known limits are in [docs/security-review.md](docs/security-review.md) (every input:
formulas, tables, workspace files, names that reach HTML, exports, per-user isolation). In summary:

- **Local route**: Claude Desktop starts the server as a child process over stdio. Nothing listens on the network;
  copies of the local server on one machine talk to each other over a named pipe (Windows) or a Unix socket that only
  your account can open.
- **HTTP route**: Claude's servers call `https://<your-host>/mcp`; the table travels inside the tool call. With
  `AUTH_ISSUER` set, every `/mcp` request needs a bearer access token verified against your provider's keys (signature,
  issuer, expiry, and the audience if configured), and tables are keyed by the token's `sub`, so users see only their
  own. Without it every caller is one shared owner: never expose that to a network.
- **Data at rest.** An HTTP server stores nothing: tables live in process memory and vanish on restart. A local
  server writes only to your own machine: autosave files in `Documents/stemleaf/autosave/` (off with
  `STEMLEAF_AUTOSAVE=0`) and the files `export_table` and the tiles' Print button save to `Documents/stemleaf/` (a printable copy holds the
  table it shows; delete it when you are done). Table values are not logged. R
  runs as a child process with JSON on stdin and stdout; column names and values are data, never code (no `eval`).
  Outside the server, the Claude conversation lives under your Anthropic account terms, and an `html: true` document
  embeds the whole table, so share it like a spreadsheet.
- **Not approved for PHI.** There is no business associate agreement with anyone for this software, and in-memory
  handling is not a compliance control. Use sample ids, not patient identifiers.

Known gaps, by design of a small project: no per-user rate limiting or WAF (R processes are capped and queued), the
audience check is optional, `/health` is unauthenticated and shows the table count, the R version, the Stemleaf version and build, and the tool names, and the journal's
frames carry both `allow-scripts` and `allow-same-origin`.

Limits (from `server/lib/` and `server/server.mjs`):

| Limit | Value |
|---|---|
| Table content | 5 MB, 200,000 rows, 30,000 columns, 10,000,000 cells |
| Table from a file (`load_table` `path`, local mode only) | up to 200 MB (as text, after unpacking), same rows, columns and cells |
| Tables per user | Set from the memory available: all of the table memory on a single-user server, half of it when users sign in; 1,000 tables single-user, 200 per user when users sign in (`STEMLEAF_MAX_TABLES`). Beyond it the table unused the longest is dropped, with a note in the tool result |
| All users together | Half of the memory the server process can use (`STEMLEAF_MEMORY_MB` to set it); least recently used dropped. Optional hard cell limits: `STEMLEAF_MAX_OWNER_CELLS`, `STEMLEAF_MAX_TOTAL_CELLS` |
| Columns made by the Tables tools | 500 |
| Formula | 4,000 characters, 4,000 tokens, nesting 80 |
| Journal | 12 sections, 3 MB of embedded tables |
| HTTP body | 6 MB |
| Tool result | Hosts cap one result (Claude: about 1 MB). Tiles read larger results and tables in parts (`fetch_result`, `export_table` with `rows`), and the Data Table shows 1,000 rows |
| Saved HTML view and Workbench | Tables up to 3 MB |
| Transpose | 29,900 features |
| Gene sets | 10 MB per load, 20 collections per user |
| Plot pictures | 8 kept, for 20 minutes |
| R processes | 4 at once (`STEMLEAF_R_CONCURRENCY`), 64 waiting (`STEMLEAF_R_QUEUE`) |

Report a vulnerability privately as described in [SECURITY.md](SECURITY.md).

## Repository map

| Path | What |
|---|---|
| `server/` | The MCP App server: `server.mjs`, tiles in `tools/`, frames in `ui/`, R in `r/`, `Dockerfile` |
| `server/plain/` | Tools with no tile of their own (see `_README.md`) |
| `server/lib/` | Datasets, authentication, the R runner, the formula language, matrix and gene-set code |
| `server/r/` | R ops, the R-versus-JavaScript harness (`compare.mjs`) and independent reference scripts (`reference/`) |
| `server/testdata/` | Synthetic demo and test tables with their generators; provenance in its README |
| `server/tools/README.md` | How to write a tile |
| `scripts/` | Installers for Claude Desktop |
| `plugin/` | Claude Code plugin and the skill text for the model |
| `benchmarks/` | Published analyses and classic reference data sets run through Stemleaf, with sources and comparisons |
| `docs/` | Quick start, validation, citations, security model, self-hosting, screenshots |
| `.github/workflows/verify.yml` | The verification as a GitHub Actions workflow |

## Developing

```bash
cd server && npm ci && node server.mjs          # http://127.0.0.1:3030/mcp
npm run verify                                   # every suite on its own server, one summary table, non-zero on failure
npm run verify:quick                             # the same without the slow suites (R comparison and browser checks)
node check.mjs http://127.0.0.1:3030/mcp fit_y   # one tile's checks (second argument filters by tile name)
node r/compare.mjs                               # R versus the JavaScript port
node r/reference.mjs                             # independent R reference scripts (optional name filter)
node test-formula.mjs                            # the formula language, no server needed
node test-auth.mjs                               # token verification and per-user isolation against a local test issuer
```

`node verify.mjs --list` shows every suite; a new suite only has to be dropped into `server/`. The browser checks use
`playwright-core` (installed by `npm ci`) and a system Chrome, Chromium or Edge; `PLAYWRIGHT_MODULE` and
`PLAYWRIGHT_CHROMIUM` override where they are found. The full run creates more than 50 tables per user, so a server
started by hand for it needs `STEMLEAF_MAX_TABLES=400` (`verify.mjs` sets it for its own server). Set `STEMLEAF_DEV=1`
to re-read frame files on every request, and open `http://127.0.0.1:3030/ui/<tile>` to preview a frame without a host.
`.github/workflows/verify.yml` holds the verification as a GitHub Actions workflow for push and pull request; it runs
once Actions are switched on for the repository.

## Feedback and contributing

Use [GitHub issues](https://github.com/Raiz-Diagnostics/stemleaf/issues) for bugs, wrong numbers and ideas. Include the smallest synthetic table that
shows the problem; never post patient data. Stemleaf is shared as is, so issues are read when time allows and a reply
or a fix is not promised. Contributions are welcome and reviewed on a best-effort basis; see
[CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). A short guide for people using it:
[docs/quick-start.md](docs/quick-start.md).

## License and disclaimer

Copyright (C) 2026 Raiz Diagnostics. Stemleaf is free software under the GNU General Public License, version 3 or (at
your option) any later version ([LICENSE](LICENSE)). Many routines port or follow R's own sources, which is why the
project is GPL; third-party components and their licenses are in [NOTICE](NOTICE). The software is provided without
warranty of any kind (GPL sections 15 and 16) and is for research and educational use only: [DISCLAIMER.md](DISCLAIMER.md).

"Stemleaf" is a trademark of Raiz Diagnostics. The GPL covers the code, not the name.
