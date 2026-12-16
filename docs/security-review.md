# Security model and known limits

This page describes how Stemleaf handles untrusted input, what it protects, and what it deliberately leaves to the
person who runs it. It covers the inputs: formulas, tables and workspace files, names and values that end up in HTML,
exports, and per-user isolation. Transport and authentication are described in [self-hosting.md](self-hosting.md), and
the short version of everything is "Security and data handling" in the README.

Untrusted here means anything a user (or Claude on their behalf) can send, including table text that came from a third
party and file contents loaded into a table. In local mode there is one owner and the same bounds apply, because a
table from a collaborator is as untrusted as a request.

The checks behind this page are `server/check-security.mjs <url>` and the limit cases in `server/test-formula.mjs`;
`server/test-auth.mjs` covers token verification and isolation between two signed-in users. The escaping checks carry
canaries: the same documents with the escaping deliberately removed must be caught by the detector, or a "nothing
ran" result would prove nothing.

## What is protected, and how

### Formulas

- **No code execution.** There is no `eval`, `Function` or `vm` in `lib/formula.mjs`. Columns, keywords and functions
  are looked up with `hasOwnProperty`, so `__proto__`, `constructor`, `toString`, `this`, `process`, `globalThis`,
  `import()`, `require()` and `Function()` give "unknown column" or "unknown function". A column really named
  `constructor` is an ordinary column.
- **Bounded parsing.** A formula is at most 4,000 characters and 4,000 tokens, with nesting up to 80. The tokenizer
  and parser are linear; there is no backtracking regular expression over user text.
- **Bounded work.** The evaluator counts the parts of a formula first and refuses when parts times rows is over 100
  million, with a message that says what the limit is at this table size.
- **Bounded text.** One text value built by a formula is capped at 1,000,000 characters and all text built by one
  formula at 50 million characters.
- **Bounded suggestions.** The "did you mean" suggestion only compares names up to 80 characters, and names in
  messages are cut short.

### Tables and workspace files

- **Shape limits before allocation.** A table is at most 5 MB of content, 200,000 rows, 30,000 columns and 10,000,000
  cells (`LIMITS` in `lib/datasets.mjs`). Load, stack, split, join, concatenate, summary and the column tools check
  the result's shape before building it, and the reshaping tools make at most 500 columns. A many-to-many join that
  would multiply the rows past the limit is refused with the reason.
- **No silent truncation.** A table over the row limit is an error that gives the row count and the limit, not a cut.
- **Names that collide with object internals.** `__proto__` is refused as a column name and skipped as a subset name;
  lookups of columns and subsets use `hasOwnProperty`, in the server and in the JavaScript port (`ui/kit-r.js`).
- **Malformed JSON.** An array item that is not an object is refused with its number; null columns get a placeholder
  name; null rows read as missing.
- **Memory.** Tables are kept per user up to a count and a share of the memory the process can use; beyond it the
  table unused the longest is dropped, with a note in the tool result. Optional hard cell limits exist
  (`STEMLEAF_MAX_OWNER_CELLS`, `STEMLEAF_MAX_TOTAL_CELLS`). One user's share is capped first, so one user cannot push
  the others out.
- **Renaming a column** rewrites the formulas of other columns that refer to it, using the formula tokenizer and not a
  regular expression built from the name. Saved views are not rewritten; they still name the old column.

### Names and values that reach HTML

- **Tile frames** never use `innerHTML`, `outerHTML` or `insertAdjacentHTML` for data; the element builder uses
  `textContent`, `setAttribute` and listeners.
- **Saved HTML views and the journal.** Title, author, headings, narrative, table names, ids, section errors and
  provenance go through an escaping function. Tables, payloads and the kit travel as JSON with every `<` escaped,
  inside `<script type="application/json">` or as a string assigned to an iframe's `srcdoc` property. The narrative
  renderer escapes first and applies Markdown to the escaped text; it produces no links, images or raw HTML.
- **How it is checked.** The checks load a table whose column names, level names and table name are script and markup
  injections, build saved views and a journal from it, inspect the markup, then open the documents in Chromium and
  look for anything that ran, any `on*` attribute, injected elements and dialogs, and confirm the hostile names are
  visible as text.

### Exports

- **Spreadsheet formulas.** A text cell that starts with `=` or `@`, or with `+` or `-` and is not a plain number, is
  written to CSV with a leading apostrophe, so it does not run as a formula when the file is opened in a spreadsheet
  program. On import the apostrophe before one of those characters is read as the "this is text" marker and dropped,
  so an exported table loads back unchanged.
- **File names.** `export_table` reduces a requested name to word characters, dots and hyphens.
- **Where files are written.** `export_table` writes to disk only in local (stdio) mode, to `Documents/stemleaf/`. So does
  a tile's Print button (`print_view`, callable by tiles only), which also opens the copy it wrote in the default browser; the
  file name is built by the server from the tool name, never from a path the caller gives. An
  HTTP server returns the files in the result and writes nothing.

### Saved views

A saved view (`content`) is validated against the tile's own input schema before it runs, so a bound that an explicit
argument must respect cannot be skipped by putting the value in a saved view. Views in a workspace file are data: they
are not executed and reach a tile only through that validation.

### Per-user isolation (HTTP server with sign-in)

Tables, gene sets, results kept for a tile and plot pictures are keyed by the owner taken from the access token's
`sub`. A call that names another owner's table is refused with the same "not loaded" message as a missing id, so
there is no way to learn that an id exists. `check-security.mjs` runs two owners against the registered tools, with
one owner's table ids in every id-shaped argument of the other's calls, and `test-auth.mjs` does the same through real
tokens from a local test issuer.

### R

R runs as a child process with JSON on standard input and output. Column names and values are data and are never
evaluated: the R layer has no `eval(parse(text = ...))`, `system()` or `source()` of anything but its own op files.
The R ops were not reviewed line by line beyond that search. `Rscript` processes are capped (4 at once by default) and
queued (64 waiting), and a call beyond the queue is refused with "the server is busy". With `NODE_ENV=production`
(the container image sets it) R's error output goes to the server log and the caller gets a short message.

### Request size

The HTTP server answers 413 to a body over 6 MB before any tool runs; `load_table` content is also capped at 5 MB by
its schema.

## Known limits

These are deliberate for a small project, or open. Weigh them before you put a server on a network.

- **No refusal to start without authentication.** With `AUTH_ISSUER` unset every caller is the single owner `local`.
  That is right on your own computer and wrong on a network, and the server does not stop you. With a non-loopback
  `HOST` and no `ALLOWED_HOSTS`, the `Host` header is not checked either.
- **The audience check is optional.** With `AUTH_ISSUER` set and `AUTH_AUDIENCE` unset, any access token from that
  issuer is accepted, whichever client it was issued to. Set the audience.
- **`/health` is unauthenticated** and shows the table count, the R version, the Stemleaf version and build, and the
  tool names.
- **No per-user rate limit and no web application firewall.** R processes are capped and queued for everyone together,
  not per user. Work done in Node (formulas, table reshaping) is bounded as described above but is synchronous.
- **The advertised origin follows the request.** The `WWW-Authenticate` header and the protected-resource metadata
  build the public origin from `X-Forwarded-Proto` and `X-Forwarded-Host`. It only affects the caller's own response;
  put the server behind a reverse proxy that sets those headers.
- **Errors before a route** (a body that is too large, malformed JSON) are rendered by the web framework's default
  handler, which includes a stack with server file paths unless `NODE_ENV=production`.
- **Journal frames** carry both `allow-scripts` and `allow-same-origin`. Their content is Stemleaf's own code and every
  value in it is escaped or JSON, and the browser checks show nothing from the data running; the sandbox is defense
  in depth, and with both flags it is a weak one.
- **Without `NODE_ENV=production`**, an R failure returns up to a few hundred characters of R's error output to the
  caller, which can contain server paths and package names.
- **A saved HTML view or journal embeds the whole table.** Share it like a spreadsheet.
- **Not approved for protected health information.** In-memory handling is not a compliance control.

## Limits

| Limit | Value | Where |
|---|---|---|
| Table content | 5 MB, 200,000 rows, 30,000 columns, 10,000,000 cells | `lib/datasets.mjs` (`LIMITS`) |
| Tables per user | Set from the memory available: all of the table memory on a single-user server, half of it when users sign in; 1,000 tables single-user, 200 per user when users sign in (`STEMLEAF_MAX_TABLES`). Beyond it the table unused the longest is dropped, with a note in the tool result | `lib/datasets.mjs` |
| All users together | Half of the memory the server process can use (`STEMLEAF_MEMORY_MB` to set it); least recently used dropped. Optional hard cell limits: `STEMLEAF_MAX_OWNER_CELLS`, `STEMLEAF_MAX_TOTAL_CELLS` | `lib/datasets.mjs` |
| Columns made by the reshaping tools | 500 | `plain/tables.mjs` |
| Formula | 4,000 characters, 4,000 tokens, nesting 80, 100 million part-rows, 1,000,000 characters per value, 50 million characters in all | `lib/formula.mjs` |
| Journal | 12 sections, 3 MB of embedded tables | `plain/journal.mjs` |
| HTTP body | 6 MB | `server.mjs` |
| R processes | 4 at once (`STEMLEAF_R_CONCURRENCY`), 64 waiting (`STEMLEAF_R_QUEUE`) | `lib/r.mjs` |
