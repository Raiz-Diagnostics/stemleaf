#!/usr/bin/env Rscript
# Reference runner for r/reference.mjs. One JSON request on stdin: { "ref": "<name>", "columns": {...}, "args": {...} }.
# Calls ref_<name>(cols, args), defined in the per-analysis scripts next to this file, and writes the result as JSON.
# Nothing here, and nothing in the per-analysis scripts, sources or calls the ops in r/op_*.R, r/ops.R or r/common.R:
# the references use R's own functions, the packages named in each script, or textbook formulas written separately.
suppressPackageStartupMessages(library(jsonlite))
here <- dirname(sub("^--file=", "", grep("^--file=", commandArgs(), value = TRUE)[1]))
for (f in list.files(here, pattern = "\\.R$", full.names = TRUE)) if (basename(f) != "run.R") source(f)

# Column decoding, written here so the references do not depend on the ops' helpers. JSON null is missing.
flat <- function(v) unlist(lapply(v, function(x) if (is.null(x)) NA else x))
cnum <- function(v) suppressWarnings(as.numeric(flat(v)))
cchr <- function(v) { x <- flat(v); ifelse(is.na(x), NA_character_, as.character(x)) }
have <- function(pkg) requireNamespace(pkg, quietly = TRUE)
# A list of rows from a data frame, for results that our ops return as arrays of objects.
rows <- function(df) lapply(seq_len(nrow(df)), function(i) as.list(df[i, , drop = FALSE]))

req <- fromJSON(file("stdin"), simplifyVector = FALSE)
f <- get0(paste0("ref_", req$ref), mode = "function")
res <- if (is.null(f)) list(.error = paste0("no reference named ", req$ref)) else
  tryCatch(f(req$columns, if (is.null(req$args)) list() else req$args), error = function(e) list(.error = conditionMessage(e)))
cat(toJSON(res, auto_unbox = TRUE, null = "null", na = "null", digits = NA))
