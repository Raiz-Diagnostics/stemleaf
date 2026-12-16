# Reads a SAS, SPSS or Stata data file with the haven package and writes it as CSV for load_table (local mode only: the user's own
# file, on the user's own machine). Run as: Rscript import_stats.R <data file> <csv to write>. haven is optional: without it this
# exits with status 3 and the server tells the user how to install it.
# Value labels become the text of the label (a column coded 1/2 with labels Male/Female loads as Male/Female); dates and times load
# as ISO text; the special missing values of SAS and SPSS load as missing.
args <- commandArgs(trailingOnly = TRUE)
if (length(args) < 2) { cat("usage: import_stats.R <data file> <csv to write>", file = stderr()); quit(status = 2) }
path <- args[1]; out <- args[2]
if (!requireNamespace("haven", quietly = TRUE)) { cat("STEMLEAF_NEEDS_HAVEN", file = stderr()); quit(status = 3) }
ext <- tolower(sub("^.*\\.", "", path))
df <- tryCatch(switch(ext,
  sas7bdat = haven::read_sas(path),
  xpt = haven::read_xpt(path),
  sav = haven::read_sav(path),
  zsav = haven::read_sav(path),
  por = haven::read_por(path),
  dta = haven::read_dta(path),
  stop(paste0("no reader for .", ext))
), error = function(e) { cat(paste0("STEMLEAF_READ_FAILED ", conditionMessage(e)), file = stderr()); quit(status = 4) })
labelled <- 0L
cols <- lapply(df, function(v) {
  if (inherits(v, "haven_labelled")) { labelled <<- labelled + 1L; v <- haven::as_factor(v, levels = "default") }
  if (is.factor(v)) return(as.character(v))
  if (inherits(v, c("Date", "POSIXt", "hms", "difftime"))) return(as.character(v))
  attributes(v) <- NULL
  v
})
names(cols) <- names(df)
res <- as.data.frame(cols, check.names = FALSE, stringsAsFactors = FALSE)
con <- file(out, open = "wb", encoding = "UTF-8")
write.csv(res, con, row.names = FALSE, na = "")
close(con)
cat(paste0("STEMLEAF_OK rows=", nrow(res), " cols=", ncol(res), " labelled=", labelled), file = stderr())
