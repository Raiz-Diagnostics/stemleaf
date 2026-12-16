#!/usr/bin/env Rscript
# Stemleaf analysis entry point. Reads one JSON request on stdin, writes one JSON response on stdout.
#   { "op": "<name>", "columns": { "<col>": [values...], ... }, "args": { ... } }
# Dispatches to a function named op_<name>, defined in ops.R or in any op_*.R file in this folder (tiles add
# their own). Errors come back as { "error": "<message>" } with exit code 0 so the server can forward them.
here <- dirname(sub("^--file=", "", grep("^--file=", commandArgs(), value = TRUE)[1]))
source(file.path(here, "common.R")); source(file.path(here, "ops.R"))
for (f in list.files(here, pattern = "^op_.*\\.R$", full.names = TRUE)) source(f)

req <- tryCatch(fromJSON(file("stdin"), simplifyVector = FALSE), error = function(e) NULL)
if (is.null(req)) {
  cat(toJSON(list(error = "could not parse request JSON"), auto_unbox = TRUE))
} else {
  cols <- req$columns; args <- if (is.null(req$args)) list() else req$args
  # A column the table declares nominal arrives as { "__declared": "nominal", "values": [...] } (see declare() in ui/kit-r.js);
  # unwrap it and keep the declaration as attr "declared", which is_numeric_col (common.R) reads before looking at the values.
  cols <- lapply(cols, function(v) if (is.list(v) && identical(names(v), c("__declared", "values"))) structure(v$values, declared = v[["__declared"]]) else v)
  f <- get0(paste0("op_", req$op), mode = "function")
  res <- if (is.null(f)) list(error = paste0("unknown op: ", req$op))
         else tryCatch(f(cols, args), error = function(e) list(error = conditionMessage(e)))
  cat(toJSON(res, auto_unbox = TRUE, null = "null", na = "null", digits = NA))
}
