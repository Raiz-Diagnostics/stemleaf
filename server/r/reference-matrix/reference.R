# Reference computations for the matrix tools (server/r/matrix-reference.mjs runs this and compares with lib/matrix.mjs).
# Never calls our code. Each method uses the real package function when that package is installed and otherwise a base R
# implementation of the published definition; the route taken is reported per method.
#   edgeR (cpm, calcNormFactors) and DESeq2 (estimateSizeFactorsForMatrix) are used when present, limma::normalizeQuantiles likewise.
# Input (stdin, JSON): { matrices: { name: [ column arrays, null = missing ] }, jobs: [ { id, matrix, op, args } ] }
# Output (stdout, JSON): { routes: { op: "package::function" or "base R from the definition" }, versions, results: { id: ... } }
suppressPackageStartupMessages(library(jsonlite))
inp <- fromJSON(file("stdin"), simplifyVector = FALSE)
have <- function(p) requireNamespace(p, quietly = TRUE)
HAVE <- list(edgeR = have("edgeR"), limma = have("limma"), DESeq2 = have("DESeq2"))

tomat <- function(cols) do.call(cbind, lapply(cols, function(cl) vapply(cl, function(v) if (is.null(v)) NA_real_ else as.numeric(v), numeric(1))))

# ---- counts per million -------------------------------------------------------------------------------------------
cpm_ref <- function(X, lib = colSums(X)) {
  if (HAVE$edgeR) return(edgeR::cpm(X, lib.size = lib))
  out <- X; for (j in seq_len(ncol(X))) out[, j] <- X[, j] / lib[j] * 1e6; out
}
# log CPM with the prior count scaled by library size: log2((x + p_j) / ((lib_j + 2 p_j) / 1e6)), p_j = prior * lib_j / mean(lib)
logcpm_ref <- function(X, lib = colSums(X), prior = 0.5) {
  if (HAVE$edgeR) return(edgeR::cpm(X, lib.size = lib, log = TRUE, prior.count = prior))
  p <- prior * lib / mean(lib)
  out <- X; for (j in seq_len(ncol(X))) out[, j] <- log2((X[, j] + p[j]) / ((lib[j] + 2 * p[j]) / 1e6)); out
}

# ---- normalization factors ----------------------------------------------------------------------------------------
tmm_base <- function(X, lib, refcol = NULL, trim = 0.3, sumtrim = 0.05, weighting = TRUE, acut = -1e10) {
  Xn <- X[rowSums(X > 0) > 0, , drop = FALSE]
  q75 <- apply(Xn, 2, quantile, probs = 0.75) / lib
  if (is.null(refcol)) refcol <- if (median(q75) < 1e-20) which.max(colSums(sqrt(Xn))) else which.min(abs(q75 - mean(q75)))
  f <- numeric(ncol(Xn))
  for (j in seq_len(ncol(Xn))) {
    o <- Xn[, j]; r <- Xn[, refcol]; no <- lib[j]; nr <- lib[refcol]
    M <- log2((o / no) / (r / nr)); A <- (log2(o / no) + log2(r / nr)) / 2
    v <- (no - o) / (no * o) + (nr - r) / (nr * r)
    use <- is.finite(M) & is.finite(A) & A > acut
    M <- M[use]; A <- A[use]; v <- v[use]
    if (length(M) == 0 || max(abs(M)) < 1e-6) { f[j] <- 1; next }
    n <- length(M); lo <- floor(n * trim) + 1; hi <- n + 1 - lo; slo <- floor(n * sumtrim) + 1; shi <- n + 1 - slo
    rm <- rank(M); ra <- rank(A)
    k <- rm >= lo & rm <= hi & ra >= slo & ra <= shi
    est <- if (weighting) sum(M[k] / v[k]) / sum(1 / v[k]) else mean(M[k])
    f[j] <- if (is.na(est)) 1 else 2^est
  }
  list(f = f / exp(mean(log(f))), ref = refcol)
}
tmm_ref <- function(X, lib, ...) {
  if (HAVE$edgeR) { y <- edgeR::calcNormFactors(X, lib.size = lib, method = "TMM", ...); return(list(f = as.numeric(y), ref = NA)) }
  tmm_base(X, lib, ...)
}
uq_ref <- function(X, lib, p = 0.75) {
  if (HAVE$edgeR) return(as.numeric(edgeR::calcNormFactors(X, lib.size = lib, method = "upperquartile", p = p)))
  Xn <- X[rowSums(X > 0) > 0, , drop = FALSE]
  f <- apply(Xn, 2, quantile, probs = p) / lib
  f / exp(mean(log(f)))
}
mr_ref <- function(X, type = "ratio") {
  if (HAVE$DESeq2) return(as.numeric(DESeq2::estimateSizeFactorsForMatrix(X, type = type)))
  if (type == "ratio") lg <- rowMeans(log(X)) else { lc <- log(X); lc[!is.finite(lc)] <- 0; lg <- rowMeans(lc); lg[rowSums(X) == 0] <- -Inf }
  apply(X, 2, function(x) exp(median((log(x) - lg)[is.finite(lg) & x > 0])))
}
quantile_ref <- function(X) {
  if (HAVE$limma) return(limma::normalizeQuantiles(X, ties = TRUE))
  n <- nrow(X); m <- ncol(X); grid <- (0:(n - 1)) / (n - 1)
  S <- sapply(seq_len(m), function(j) { s <- sort(X[, j]); if (length(s) == n) s else approx((0:(length(s) - 1)) / (length(s) - 1), s, grid)$y })
  ref <- rowMeans(S); out <- X
  for (j in seq_len(m)) { ok <- !is.na(X[, j]); r <- rank(X[ok, j]); out[ok, j] <- approx(grid, ref, (r - 1) / (sum(ok) - 1))$y }
  out
}

routes <- list(
  cpm = if (HAVE$edgeR) "edgeR::cpm" else "base R from the definition",
  log_cpm = if (HAVE$edgeR) "edgeR::cpm(log = TRUE)" else "base R from the definition",
  tmm = if (HAVE$edgeR) "edgeR::calcNormFactors(method = 'TMM')" else "base R from the published definition (Robinson and Oshlack 2010)",
  upper_quartile = if (HAVE$edgeR) "edgeR::calcNormFactors(method = 'upperquartile')" else "base R from the definition",
  median_ratio = if (HAVE$DESeq2) "DESeq2::estimateSizeFactorsForMatrix" else "base R from the published definition (Anders and Huber 2010)",
  quantile = if (HAVE$limma) "limma::normalizeQuantiles(ties = TRUE)" else "base R from the definition",
  zscore_rows = "base R: t(scale(t(x)))", center_rows = "base R: sweep with rowMeans / apply median", impute = "base R: per-row median", top_variance = "base R: order(-var, row)", chain_edger = "composition of the methods above", chain_deseq = "composition of the methods above"
)
versions <- list(R = R.version.string, edgeR = if (HAVE$edgeR) as.character(packageVersion("edgeR")) else NULL, limma = if (HAVE$limma) as.character(packageVersion("limma")) else NULL, DESeq2 = if (HAVE$DESeq2) as.character(packageVersion("DESeq2")) else NULL)

num <- function(x) ifelse(is.na(x), NA, x)
res <- list()
for (job in inp$jobs) {
  X <- tomat(inp$matrices[[job$matrix]]); a <- job$args; out <- NULL
  if (job$op == "cpm") out <- cpm_ref(X)
  else if (job$op == "log_cpm") out <- logcpm_ref(X, prior = if (is.null(a$prior)) 0.5 else a$prior)
  else if (job$op == "tmm") { r <- tmm_ref(X, colSums(X), refcol = if (is.null(a$ref)) NULL else a$ref + 1, weighting = if (is.null(a$weighting)) TRUE else a$weighting); out <- list(factors = r$f, ref = r$ref) }
  else if (job$op == "upper_quartile") out <- list(factors = uq_ref(X, colSums(X), if (is.null(a$p)) 0.75 else a$p))
  else if (job$op == "median_ratio") out <- list(factors = mr_ref(X, if (is.null(a$type)) "ratio" else a$type))
  else if (job$op == "quantile") out <- quantile_ref(X)
  else if (job$op == "zscore_rows") out <- t(scale(t(X)))
  else if (job$op == "center_rows") out <- if (identical(a$by, "median")) X - apply(X, 1, median, na.rm = TRUE) else X - rowMeans(X, na.rm = TRUE)
  else if (job$op == "impute") { out <- X; for (i in seq_len(nrow(X))) { k <- is.na(X[i, ]); if (any(k) && !all(k)) out[i, k] <- median(X[i, ], na.rm = TRUE) } }
  else if (job$op == "top_variance") { v <- apply(X, 1, var, na.rm = TRUE); v[is.na(v)] <- -1; out <- list(keep = sort(order(-v, seq_along(v))[seq_len(min(a$n, nrow(X)))])) }
  else if (job$op == "chain_edger") {
    # filter (at least a$min_count in a$k samples), TMM on the filtered counts, then log CPM with effective library sizes
    keep <- rowSums(X >= a$min_count) >= a$k; Xf <- X[keep, , drop = FALSE]; lib <- colSums(Xf)
    r <- tmm_ref(Xf, lib); out <- list(keep = which(keep), values = logcpm_ref(Xf, lib * r$f, prior = 0.5), factors = r$f)
    # divide-by-factor chain of the tool: (x / f) with library size lib and prior scaled by lib * f
  }
  else if (job$op == "chain_deseq") {
    keep <- rowSums(X >= a$min_count) >= a$k; Xf <- X[keep, , drop = FALSE]; s <- mr_ref(Xf)
    out <- list(keep = which(keep), values = log2(sweep(Xf, 2, s, "/") + 1), factors = s)
  }
  res[[job$id]] <- out
}
cat(toJSON(list(routes = routes, versions = versions, results = res), auto_unbox = TRUE, digits = NA, na = "null", matrix = "columnmajor", force = TRUE))
