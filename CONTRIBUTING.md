# Contributing to Stemleaf

Stemleaf is a small project maintained in spare time. Issues and pull requests are welcome; review is best-effort, so
a reply may take days or weeks. Read `DISCLAIMER.md` first: this is research software, and a change that makes a
statistic look more authoritative than it is will not be accepted.

## Reporting a problem or an idea

Open an issue at <https://github.com/Raiz-Diagnostics/stemleaf/issues>. For a wrong number, give the smallest table that shows it (synthetic or openly
licensed data only, never patient data), the tile and options, what you got, and what R or a textbook gives. For a
security problem do not open an issue; see `SECURITY.md`.

## Setting up

```bash
cd server
npm ci
npm run verify:quick     # everything except the slow suites (R comparison, reference validation, browser checks)
npm run verify           # the whole verification; allow an hour or more, depending on the machine
```

You need Node 20 or newer and R 4.4 or newer with the `jsonlite` package (and `MASS`,
which ships with R, for `r/lod-reference.mjs`). `Rscript` is found on `PATH`, or set `RSCRIPT`. The
browser checks need Chrome, Chromium or Edge. The full run creates more tables than the default per-user limit, so
start a server for it with `STEMLEAF_MAX_TABLES=400` (`verify.mjs` starts its own server; see the root README).

## Adding or changing a tile

Read `server/tools/README.md`: the tile contract, the three extension points, the interaction API and the
standalone-document rules. In short, a tile is a file in `server/tools/` (schema, run function, in-file `checks`), a
frame in `server/ui/`, an R op in `server/r/`, and a JavaScript port of that op in `server/ui/kit-r-<name>.js`.

A change is ready when:

1. **R and the JavaScript port agree.** Add cases to `server/r/compare-cases/` so that `node r/compare.mjs` compares
   every number of the new or changed op between R and the port (the harness requires agreement to 1e-9). A port that
   differs from R is a bug in the port, not a tolerance to loosen.
2. **The R op is right.** Where R has a function for the method, check the op against it or against an independent
   implementation in `server/r/reference/` (see `docs/validation.md`). Cite the method in `docs/citations.md` with an
   identifier you checked against the source; do not cite from memory.
3. **`npm run verify` passes.** It runs the unit cases, the behavioral checks, the R-versus-JavaScript harness, the
   reference validation and the browser checks. Add checks for what you added, including degenerate input (empty
   column, one level, all missing, constant values).
4. **Text says what the tile computes.** No claims of compliance, clinical validity or "gold standard". Say what is
   approximate or a convention.
5. **Examples are generic and data are synthetic or openly licensed.** Demo data live in `server/testdata/` with a
   seeded generator and a line in `server/testdata/README.md` saying where they came from.

## Style

American English, plain sentences, no marketing words. Match the surrounding code; there is no formatter to run.
Keep a change small and say in the pull request what it changes and how you checked it.

## License of contributions

Stemleaf is licensed under the GNU General Public License, version 3 or (at your option) any later version. By
submitting a contribution you agree that it is licensed under GPL-3.0-or-later. Do not submit code you cannot license
this way (for example code copied from a project with an incompatible license); when you port from R or another GPL
project, say so in the file comment and add it to `NOTICE`.

## Conduct

See `CODE_OF_CONDUCT.md`.
