# Tile contract (read this before writing a tile)

A tile is one file `tools/<name>.mjs` (default export) plus one frame `ui/<name>.html`, and optionally one R
function file `r/op_<name>.R` (sourced automatically by `r/analysis.R`; see `r/common.R` for helpers). A new tile
needs only those files plus the add-on files described under "Extension points"; it should not need changes to the
server (`server.mjs`), the libs or `ui/kit.js`.

```js
import { z } from 'zod';
export default {
  name: 'distribution',                 // tool name and ui file stem; ^[a-z][a-z0-9_]{1,40}$
  title: 'Distribution',
  description: 'What the tool does and when to call it (the model reads this).',
  ext: '.sldist',                        // saved-file extension; ^\.[a-z0-9]{1,8}(\.[a-z0-9]{1,8})?$
  mime: 'application/x-stemleaf-dist',
  ui: 'distribution.html',
  promptHint: 'One sentence a host may show the model about opening this tile (<= 280 chars).',
  contextNumbers: ['mean', 'std_dev'],   // optional numeric fields the frame may push as model context
  input: {                               // zod shape; `dataset`, `filename`, `content` are added by the server
    column: z.string().max(80).describe('Column to analyze'),
    log: z.boolean().optional(),
  },
  async run(spec, ctx) {                 // spec = { dataset, ...input }; ctx = { ds, runR, columnsOf, log, owner, datasets(), platforms }
    const r = await ctx.runR('distribution', ctx.columnsOf(ctx.ds, [spec.column]), { column: spec.column, log: spec.log });
    if (r.error) throw new Error(r.error);
    return { text: 'One or two lines the model will read: the key numbers.', structuredContent: { ...r } };
  },
  async checks(call, ctx) {              // used by check.mjs; ctx = { dataset (testdata/class_demo.csv), dataset2 (measures.csv), url, loadTable(csv, name) }
    const r = await call({ dataset: ctx.dataset, column: 'height', filename: 'chk' });
    return [{ label: 'distribution returns quantiles', ok: r.structuredContent?.quantiles?.length === 11 }];
  },
};
```

A tile may also declare `noDataset: true` (the Home tile, DOE design mode): the server then runs it without a table
(`ctx.ds` is null) and leaves out the table fields from `structuredContent`. `ctx.datasets()` lists the owner's tables
and `ctx.platforms` is the catalogue (`ui/kit-platforms.js`).

**Register the analysis in the catalogue.** The catalogue is the one list behind the Analyze menu, the Home
tile, the `platforms` tool and the suggestions `load_table` returns. A new tile adds an entry: tool name, menu
group, a one-line "use it when", the launch roles (key, label, types, multiple, required) and the function that turns
cast roles into tool arguments, plus a `suggest` function when the data have a recognizable shape (column names or
types). The entry goes in your own catalogue add-on file `ui/kit-platforms-<name>.js` (next section),
not in `ui/kit-platforms.js`, which is not edited any more. A tile with no entry still works but nobody can find it
from a menu.

## Extension points

Three kinds of file add behavior without editing the core files. Each is picked up by name, so two contributors adding tiles never edit the same file.

1. **Catalogue add-ons: `ui/kit-platforms-<name>.js`.** A plain script, inlined after `kit-platforms.js` in every frame
   and run on the server by `lib/platforms.mjs`. It calls `StemleafPlatforms.add(entry, { suggest })`. `entry` has the
   same shape as the entries in `kit-platforms.js` (`tool, label, group, when, roles, args, noDataset?`), and the
   helpers `StemleafPlatforms.CONT, NOM, ANY, one, many, strip` are exported. `suggest(columns, h)` returns
   `[{ score, args, why, say }]`, where `h = { nrow, cont, meas, nom, nom2, bestY, NAME, low, nomLv, listNames, strip }`.
   Groups include `Tables` and `Method Validation`. **Register
   an analysis through an add-on file instead of editing `kit-platforms.js`.** Examples: `kit-platforms-tabulate.js`,
   `kit-platforms-sample_size.js` (a `noDataset` entry), `kit-platforms-limit_of_detection.js`,
   `kit-platforms-linearity.js`.
2. **Kit add-ons: `ui/kit-x-<name>.js`.** Inlined after the catalogue in every frame and in every saved document. An
   add-on may use only the public `window.StemleafKit` (K) surface and the DOM, injects its own `<style>`, and adds its
   own namespace on K (for example `K.figure`, `K.glossary`, `K.assumptions`). It must not edit `kit.js`,
   `kit-interact.js`, `kit-3d.js` or `kit.css`. Existing add-ons: `kit-x-export.js` (figure and table export, print
   style), `kit-x-glossary.js` (the hover glossary), `kit-x-assumptions.js` (the Assumptions node, advice lines and
   equivalence plot used by Y by X and Matched Pairs), `kit-x-link.js` (the frame side of the Workbench: does nothing
   unless the Workbench shell marked the frame) and `kit-x-responsive.js` (narrow-screen layout, scrolling tables, larger
   touch targets, accessible names for plots, keyboard focus).
3. **Plain tools: `plain/<name>.mjs`.** Registers tools that have no tile. See `plain/_README.md` for the default
   export (`register(server, api)` and `checks(call, ctx)`) and the `api` object (dataset functions, `runTile`,
   `standaloneHtml`, `digestOf`, `touch`, ...). `check.mjs` runs each module's `checks`, where `call(toolName, args)`
   reaches any registered tool. Existing modules: `tables.mjs` (add_column, column_info, stack, split, join,
   concatenate, sort, summary), `columns.mjs` (set_column), `samples.mjs` (load_sample_table), `session.mjs`
   (restore_session, discard_autosave), `journal.mjs` (journal, history), `matrix.mjs` (matrix_profile, matrix_transform,
   transpose, matrix_to_long; the numerics are in `lib/matrix.mjs`), `gene_sets.mjs` (load_gene_sets, list_gene_sets,
   signature_score; the per-user store is `lib/gene_sets.mjs`) and `classifier.mjs` (lock_classifier, predict_classes).
   `lib/formula.mjs` is the formula language the Tables tools use. A module may register no tools and only carry
   `checks` (`linearity_checks.mjs`, `stability_checks.mjs`, `expression_qc_checks.mjs`): checks against a demo table
   of the tile's own, with numbers computed in R when the table was generated.

`ctx` in `run` is unchanged: `{ ds, runR, columnsOf, log, owner, datasets(), platforms }`.

**Tables, files and limits.** `load_table` takes `content` (CSV, TSV or JSON text), or in local mode a `path`: delimited text, JSON, Excel
(`.xlsx`, `.xlsm`; `sheet` names the sheet or counts from 1, default the first sheet with cells), any of these gzipped (`.gz`), and SAS
(`.sas7bdat`, `.xpt`), SPSS (`.sav`, `.zsav`, `.por`) and Stata (`.dta`) files through the optional R package `haven` (`lib/import.mjs`,
`lib/xlsx.mjs`, `r/import_stats.R`). Old `.xls`, `.xlsb`, `.ods`, `.numbers` and `.jmp` files are refused with advice to export CSV or Excel.
Tables live in memory (`lib/datasets.mjs`): the total is half of what the process can use unless `STEMLEAF_MEMORY_MB` sets it, a user holds up to
1,000 tables on a single-user server and 200 when users sign in (`STEMLEAF_MAX_TABLES`), and the table unused the longest is dropped first.
In local mode `lib/autosave.mjs` writes every table that holds work to `Documents/stemleaf/autosave` shortly after each change, and
`restore_session` (`plain/session.mjs`) lists and loads those files, and `discard_autosave` removes them.

**Checks that need a table of their own: `ctx.loadTable`.** A check receives `ctx.loadTable(csv, name)`, which loads CSV text
through `load_table` on the same server and returns its `structuredContent` (`{ id, nrow, columns, ... }`); `ctx.url` is the
server's address. Before this a tile's check could only use the two bundled tables, so a study tile put its checks in a plain
module. A tile can now read its own demo CSV (`testdata/<name>_demo.csv`, with a `make_<name>_demo.mjs` that generates it from a
seed and is committed) and load it from its own `checks`. A check must not use `import.meta` (the module is also embedded in
saved documents); `check-standalone.mjs` flags it. The checks that call a running server take its URL as the first argument,
and `node check.mjs <url> <text>` runs only the tiles and plain modules whose name contains the text. The full run creates more
than 50 tables per user: start the server with `STEMLEAF_MAX_TABLES=400`.

**The `standalone` export.** `check-standalone.mjs` calls every tile against `testdata/class_demo.csv` with the arguments in its
`ARGS` table. A tile that class_demo.csv has no columns for (or that needs a table of its own, like the expression tiles) exports
`standalone: { args, csv?, filter?, n? }`: `args` is the call, `csv` an optional table of its own, `filter` the filter for the
in-document rerun, and `n(sc)` reads the row count back out of the result. The tile's document is rendered in a browser with no
host and must draw without errors. Without `ARGS` or `standalone`, a tile is not covered.

**Declared column types.** A column has a type, `continuous` or `nominal`, that `column_info` can set and `createFromColumns`
accepts in `extra.types`. A declared type wins over the values: a numeric column declared nominal is a factor everywhere, with its
plain values (`"1"`, `"2"`) as levels. In R such a column arrives wrapped as `{ __declared, values }`, which `r/analysis.R` unwraps into
`attr(v, "declared")`; `is_numeric_col` in `r/common.R` reads it. An op that decides whether a column is numeric must call
`is_numeric_col` (and the port its counterpart in `ui/kit-r.js`), not test the values. `check-x-declared.mjs` covers the server, the
Data Filter, saved documents and a workspace round trip.

**What the server adds to every tile result.** Besides `_tile`, `_spec`, `_spec_hex`, `_filename`, `_call`,
`_served_at`, each result carries `_provenance`: `{ tool, server, build: { id, version, date }, r, at, table: { id, name, nrow, ncol, rows_used,
sha256 } }` (`table` is null for a `noDataset` tile). The server also appends each call to the table's `history`
(tool, arguments, time; the last 100 calls). A tile does nothing to get either; the `history` tool lists the entries and
`journal` can build a document from them.

**Harness cases and the `base` field.** A case in `r/compare-cases/<name>.mjs` is `{ label, op, columns, args }` and
`node r/compare.mjs` runs R and the JavaScript port on it and requires agreement to 1e-9 relative. A case may also
carry `base: { op, check(r, b) }`: after the two sides agree, the same `columns` and `args` go through a second,
R-only op named by `base.op` (one that calls base R's own function, for example `power.t.test`), and
`check(r, b)` receives R's result for the case (`r`) and the base op's result (`b`) and returns a message when the
conventions disagree, or nothing when they match. The message is reported as "versus base R: ...". It judges the
numbers, not the port, and is how the Sample Size and Power calculators are held against `power.t.test`, `power.prop.test` and `power.anova.test`.

**Standalone check.** `check-standalone.mjs` calls every tile against `testdata/class_demo.csv` with the arguments in
its `ARGS` table, or with the tile's own `standalone: { args, csv?, filter?, n? }` export when the class_demo table has
no suitable columns. Add one or the other; a tile that only passes because it guesses defaults with no arguments is
not covered.

What the server does around `run`:

- Merges a saved spec (the `content` argument, hex-encoded JSON written by the viewer's save field) under the
  explicit arguments, so reopening a saved tile and a fresh call both arrive as a plain `spec`.
- Adds to `structuredContent`: `_tile`, `_spec`, `_spec_hex`, `_filename`, `_call`, `_served_at`. On error it
  returns `isError` with `structuredContent.error`.
- Registers `ui://stemleaf/<name>` serving `ui/<name>.html` with `/*__EXT_APPS_BUNDLE__*/`, `/*__KIT_CSS__*/`
  and `/*__KIT_JS__*/` replaced inline. Nothing else may be loaded from the network.

Frame skeleton (`ui/<name>.html`): copy `ui/data_table.html`. The pattern is

```js
const K = window.StemleafKit;
const ctx = await K.connect({ toolName: 'distribution', onInput, onResult });
// onResult(result): draw from result.structuredContent; on user interaction: ctx.call({...spec, column}) and draw
// after each draw: ctx.pushContext(spec, { n, mean }, changed)
```

Use `K.node(title, body)` for every outline node, `K.table(...)` and `K.kv(...)` for statistical tables,
`K.svg.*` for plots, `K.launch(...)` for the column/role chooser, `K.fmt.*` for numbers (`fmt.p` writes p-values
as <.0001 or 0.0351*). Class names come from `ui/kit.css` (the shared stylesheet); do not add global CSS that fights it, tile-local
styles are fine. Keep the frame readable at 640 px wide; sibling nodes can sit side by side (`K.row`).

Text results: the model only sees `text`, so put the headline numbers there (n, means, p-values, R square), in one
or two lines, plus which columns were used.

Testing locally: `node server.mjs` then `node check.mjs` (runs every tile's `checks`; `node verify.mjs` runs every suite, `--only <text>` for some), and open
`http://127.0.0.1:3030/ui/<name>` to see the frame without a host (it waits for the handshake; call
`window.__tileDebug.render(sampleResult)` from devtools if you expose one).

## Interaction (kit-interact.js, inlined after kit.js)

Every tile with a plot wires these three behaviors:

- **Axes:** `const ax = K.axes.state(spec.axes)`; scales use `ax.get('x', autoDomain)`; after drawing,
  `K.axes.bind(svg, { x: {scale, strip}, y: {scale, strip}, plot, state: ax, redraw, labels })` gives wheel zoom, drag
  pan, shift-drag stretch and a double-click Axis Settings dialog (min, max, increment, log). Ticks via
  `K.axes.ticks(ax, 'x', domain)`. Keep `axes: ax.toSpec()` in the spec you push.
- **Row states (Exclude, Hide, colors, markers, labels) and subsets.** A dataset carries `states` ({ excluded,
  hidden, labeled: row numbers; colors, markers: by row number }) and `subsets` ({ name: row numbers }), kept by the
  `row_states` tool (`StemleafR.data.updateStates`). `applyFilter` drops excluded rows before anything else and accepts
  `{ subset: name }` items. Every result carries `_row_states` by position in the kept rows (hidden, labeled, colors,
  markers, subset counts, `subset_rows`, `excluded_rows`, counts). The kit does the rest without tile code: `K.select.apply`
  calls `K.rows.applyStates(root)`, which hides `[data-i]` points, paints colors, swaps circles for marker paths and
  adds row-number labels, and `K.rows.install(root)` adds the right-click menu; `K.filter.predicate` honors Exclude and
  subsets for frame-side tiles. A tile passes `ctx`, `rerun` (rerun with the same spec, or redraw for frame-side
  tiles) and `spec` to `K.rows.panel` (or `K.rows.toolbar` in the Data Table), and the panel runs `row_states`,
  `subset_table` and `export_table` through `ctx.callTool`. In saved documents `callTool` runs `row_states` and
  `export_table` on the embedded table; `subset_table` needs the server. The data layer lives once in `ui/kit-r.js`
  and the server loads it through `lib/engine.mjs`.
- **Linked rows table (the data table beside the report):** every result carries `_table` ({ names, rows, nrow }
  for up to 1,000 rows and 25 columns, `rows: null` with `limit` above that) and `_row_ids` (the kept rows' numbers in the
  unfiltered table when a filter is on, else null). `K.rows.panel({ ...K.rows.tableFrom(sc), onSubset })` draws a
  collapsible "Rows (n)" node whose rows carry the same `data-i` as the plots, so one selection highlights both ways
  (a plot selection scrolls the first selected row into view; "Selected only" filters the table). "Keep selected" and
  "Exclude selected" call `onSubset({ rows: [row numbers], exclude })`; the tile pushes that item into its filter state
  and reruns. The `filter` argument accepts `{ rows: [...], exclude?: true }` items (row numbers count from 0 in the
  unfiltered table); `K.filter.panel` shows them as "n rows kept/excluded", `K.filter.toToolArg` / `fromToolArg` round-trip
  them, and `K.filter.predicate` applies them by index for tiles that filter in the frame.
- **Selection:** point elements carry `data-i`; `K.select.bind(svg, { points: () => [{i, x, y}], plot })`;
  `K.select.toolbar()` (Arrow, Box, Lasso, Clear); `K.select.on(() => K.select.apply(root))` re-applies the shared
  selection (`.sl-sel` on selected, `.sl-dim` on the rest) across every plot in the tile.
- **Wide tables:** above 200 columns the server sends filter entries only for the columns a tile names in `res.filter_columns` (its
  metadata columns) or, failing that, the nominal columns plus the first 50 continuous ones, with `_filter_columns_truncated`. A tile
  writes a column back with the plain tool `set_column` through `ctx.callTool` (`plain/columns.mjs`); it needs the live server.
- **Data Filter:** `K.filter.panel({ columns: sc._filter_columns, state, onChange })`. Tiles with raw rows filter
  client-side with `K.filter.predicate(state, getValue)`; R-backed tiles set `spec.filter = K.filter.toToolArg(state)`
  and `spec.filter_state = state`, then `ctx.call(spec)`. The server filters rows before `run` and returns `_nrow` and
  `_nrow_total`.

## Standalone documents (`html: true`)

Every tile tool accepts `html: true`. The server then runs the tile as usual and returns, as the text result, the
tile's HTML with the kit inlined, no ext-apps client, and the result embedded as `window.__STEMLEAF_STANDALONE =
{ tool, title, arguments, served_at, result: { content, structuredContent } }` (`lib/ui.mjs`, `standaloneHtml`).
`K.connect` sees that global and, instead of connecting to a host, returns a ctx with `standalone: true`, a stub
`app`, a no-op `pushContext`, and a `call(args)` that draws one notice box at the top of `#root` (`K.standaloneNotice`:
"this saved view cannot recompute", plus the request to paste to Claude built by `K.standaloneRequest` from the
attempted arguments, with a Copy button) and rejects with an Error carrying `standalone: true`; it then delivers the
embedded result through `onInput` and `onResult` on the next tick. Everything a frame computes itself keeps working.
A tile's catch around `ctx.call` must return quietly when `e.standalone` is set (reset its busy state, keep the
view), since the kit has already told the user; every tile does.

**In-document reruns (the JavaScript R layer).** When the tool module has no Node imports, `standaloneHtml` also embeds
the unfiltered table (`payload.data`, up to 3 MB of JSON), the tool module itself (`lib/ui.mjs` `toolSource`: imports
stripped, `export default` becomes `window.__STEMLEAF_TOOL`, zod replaced by a stand-in) and the engine (`ui/kit-r.js` plus
every `ui/kit-r-*.js`). `window.StemleafR.runR(op, columns, args)` has the signature of `lib/r.mjs` and returns the same
JSON R would, so the standalone `ctx.call(args)` applies the Data Filter with `StemleafR.data.applyFilter`, calls
`__STEMLEAF_TOOL.run(spec, { ds, runR: StemleafR.runR, columnsOf })` and hands the tile a result shaped exactly like the
server's (`_spec`, `_nrow`, `_filter_columns`, `_local: true`). Every op the tiles call is ported, one
`ui/kit-r-<name>.js` per op or group of ops (see `ui/`; `kit-r.js` and `kit-r-fit.js` are the base, with the routines
that follow R's own sources such as hclust, ptukey/qtukey, density(), fisher.test and the zeroin root finder). One
exception: the smoothing spline (smooth.spline) is not ported and comes back as an error item that the frame shows as
a message. The Gauss-Newton, Newton and coordinate-exchange loops are written identically on both sides. Two conventions were added on the R side so the two agree exactly: principal components are signed so the
first of the (near) largest loadings is positive, and PCA's T2 and DModX are undefined for components with no variance
beyond rounding. `density()` follows R 4.4+ grid coordinates (the container image installs a current R 4.5, so
the two agree; R 4.2 drew density curves that differed by about a part in a thousand). Tiles declared `noDataset: true` (Sample Size and Power) have no table, so for them `standaloneHtml` embeds the engine alone (`engine: true`, no `data`): the saved document carries `kit-r.js` and every `kit-r-*.js` and recomputes the calculators itself. A new `noDataset` tile also needs a `standalone: { args, csv?, ... }` export, where a small `csv` only gives the check a table to carry. An op that is missing would reject with "cannot run <op> without the
server", which falls back to the notice. `node r/compare.mjs` proves every ported op against R (1e-9 relative);
`node check-standalone.mjs` reruns each tile's document in Node with a filter and prints NOTE for tiles still waiting
on their port. To port an op: add `R.ops.<name>` in a new `ui/kit-r-<area>.js` (an IIFE that receives StemleafR) and a
case file in `r/compare-cases/`; never change the JSON shape on one side only. `K.chat.button`
copies the view note instead of sending it; `K.display.fullscreenButton` renders nothing. `K.connect` also installs `K.selectPopover` there: a list drawn inside
the page replaces every native `<select>` popup, because some embedded viewers close native popups the moment
they open. This is the route for hosts that do not render MCP Apps (a saved HTML view), and it is also what `GET /ui/<tile>` lacks: that preview has no data. `node
check-standalone.mjs` renders every tile's document headlessly.
