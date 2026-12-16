# Stemleaf: Expression QC, the first look at an expression table (samples in rows, one continuous column per
# feature) before any testing. One op, "expression_qc", called by tools/expression_qc.mjs. The JavaScript port is
# ui/kit-r-expression_qc.js and r/compare.mjs expression_qc proves the two agree (1e-9 relative, advice text exactly).
#
# What it computes (all on the values as given, or on log2(x + 1) when args$log2 is true; nothing is normalized):
#   per sample   count of values, total, mean, detected features (value > detect), minimum, quartiles, median, maximum,
#                box whiskers (last value within 1.5 IQR of the quartiles); relative log expression (RLE): each value minus
#                the median of its feature over the samples, summarized per sample the same way
#   densities    one curve per sample on a shared grid: binned (nearest of 128 grid points) Gaussian kernel density with the
#                bandwidth 0.9 * min(sd, IQR / 1.34) * p^(-1/5) of the pooled values (p = number of features)
#   correlation  between samples over the features present in every sample and not constant (Pearson, or Spearman = Pearson
#                of the within-sample ranks), distance 1 - r, average-linkage hclust order for the heat map, each
#                sample's median correlation with the others
#   components   principal components of the centered (optionally scaled) features, computed from the samples-by-samples
#                cross-product (the dual form: G = X X' / (n - 1) is n x n, so the cost depends on the number of samples,
#                not the number of features); scores = u sqrt((n - 1) lambda), loadings v = X'u / sqrt((n - 1) lambda), each
#                component signed so the first of the (near) largest |loadings| is positive (the rule op_pca uses)
#   association  R square and p of each leading component against each metadata column: one-way analysis of variance for a
#                nominal column, simple linear regression for a continuous one, and Cramer's V of class against batch
# Quantiles are R's type 7, written out here so the JavaScript port repeats the steps exactly.
#
# ADVICE RULES (the same in both languages; { level: ok | note | caution, text, option? }; the option is the id of a view the
# frame can turn on with one click; advice never changes an analysis by itself). k = outlier_mads (default 3); "scaled MAD"
# is 1.4826 times the median absolute deviation.
#   scale        no negative values, >= 95% whole numbers, maximum >= 100 (raw counts)        caution (note once log2 is on); option log2
#                no negative values, maximum >= 100, not counts (TPM or FPKM like)            note (option log2)
#                anything else                                                                 ok (log-like)
#   library      raw counts or TPM-like: largest / smallest sample total > 3                  note
#   outlier      median correlation < median of medians - k scaled MADs (scaled MAD > 0)     caution, sample named
#   detected     detected count < median - k scaled MADs and < 90% of the median              note, samples named
#   RLE          |median RLE - median of median RLEs| > k scaled MADs (scaled MAD > 0)         note, samples named
#   batch        a non-class metadata column with R2 >= 0.25 and p < 0.01 on a leading component (percent >= 3, first five, PC1
#                always) and R2 greater than the class column's R2 on that component         caution (note when class is smaller or absent)
#   class        class given and its best R2 over the leading components is < 0.25            note
#   confounding  Cramer's V of class by batch >= 0.6                                          caution
# Everything that passes is merged into one "ok" line, listed last. Lines are ordered caution, note, ok.
#
# Sources (also in the tool description; see docs/citations.md; the op computes these quantities and does not claim to reproduce the papers): relative log expression is Gandolfo and
# Speed (2018), RLE plots for visualizing unwanted variation in high dimensional data, PLoS ONE 13(2): e0191629;
# the dual form of PCA is standard linear algebra (the nonzero eigenvalues of X X' and X'X coincide); the scaled MAD
# (1.4826 MAD) is the usual consistent estimator of the SD under normality (Rousseeuw and Croux 1993, J Am Stat Assoc 88:
# 1273-1283); the kernel bandwidth rule is Silverman's (1986, Density Estimation, Chapman and Hall).

EQC_MAX_SAMPLES <- 500L
EQC_MAX_FEATURES <- 5000L
EQC_GRID <- 128L
EQC_MAX_PC <- 10L

eqc_g <- function(v, d = 3) trimws(formatC(v, digits = d, format = "g"))
eqc_ptxt <- function(p) if (p < 0.0001) "p < .0001" else sprintf("p = %.4f", p)
eqc_pl <- function(n, one, many) if (n == 1) one else many
eqc_list <- function(v, k = 5) {
  v <- as.character(v)
  if (length(v) <= k) paste(v, collapse = ", ") else paste0(paste(v[seq_len(k)], collapse = ", "), " and ", length(v) - k, " more")
}
eqc_fin <- function(v) ifelse(is.finite(v), v, NA_real_)

# R quantile type 7 of an ascending vector, written out (no fuzz) so that JavaScript repeats it.
eqc_q7 <- function(xs, p) {
  n <- length(xs); h <- (n - 1) * p; lo <- floor(h)
  if (lo >= n - 1) return(xs[n])
  xs[lo + 1] + (h - lo) * (xs[lo + 2] - xs[lo + 1])
}
eqc_median <- function(x) eqc_q7(sort(x), 0.5)
eqc_mad <- function(x) { m <- eqc_median(x); 1.4826 * eqc_median(abs(x - m)) }

# Quartiles, median, whiskers and the counts beyond them for one vector (type 7 quartiles, fences at 1.5 IQR).
eqc_box <- function(x) {
  xs <- sort(x); q1 <- eqc_q7(xs, 0.25); md <- eqc_q7(xs, 0.5); q3 <- eqc_q7(xs, 0.75)
  iqr <- q3 - q1; lo <- q1 - 1.5 * iqr; hi <- q3 + 1.5 * iqr
  inside <- xs[xs >= lo & xs <= hi]
  list(minimum = xs[1], q1 = q1, median = md, q3 = q3, maximum = xs[length(xs)], whisker_low = min(inside), whisker_high = max(inside),
       n_low = sum(xs < lo), n_high = sum(xs > hi))
}

# Eigenvalues (descending) and eigenvectors (columns) of a symmetric matrix. R uses LAPACK; the JavaScript port uses a
# Householder reduction and the implicit QL algorithm. Both are accurate to rounding, so agreement is at 1e-12 or better for
# eigenvalues and for eigenvectors whose eigenvalue is separated from its neighbors.
eqc_eigen <- function(G) { e <- eigen(G, symmetric = TRUE); list(values = e$values, vectors = e$vectors) }

op_expression_qc <- function(cols, args) {
  features <- as.character(unlist(args[["features"]]))
  if (length(features) < 3) stop("need at least 3 feature columns")
  if (length(features) > EQC_MAX_FEATURES) stop(sprintf("at most %d features per call; got %d. Filter to the top-variance or expressed features with the matrix tools first.", EQC_MAX_FEATURES, length(features)))
  for (nm in features) if (is.null(cols[[nm]])) stop(paste0("unknown column '", nm, "'"))
  detect <- if (is.null(args[["detect"]])) 0 else as.numeric(args[["detect"]])
  cor_method <- if (is.null(args[["cor_method"]])) "pearson" else as.character(args[["cor_method"]])
  if (!(cor_method %in% c("pearson", "spearman"))) stop(paste0("unknown correlation method '", cor_method, "'"))
  do_scale <- isTRUE(args[["scale"]]); do_log2 <- isTRUE(args[["log2"]])
  kmad <- if (is.null(args[["outlier_mads"]])) 3 else as.numeric(args[["outlier_mads"]])
  if (!is.finite(kmad) || kmad <= 0) stop("outlier_mads must be above 0")
  ncomp <- if (is.null(args[["n_components"]])) 5L else as.integer(args[["n_components"]])
  if (is.na(ncomp) || ncomp < 2L) ncomp <- 2L
  if (ncomp > EQC_MAX_PC) ncomp <- EQC_MAX_PC

  M <- do.call(cbind, lapply(features, function(nm) num(cols[[nm]])))
  M[!is.finite(M)] <- NA_real_
  n <- nrow(M); p <- ncol(M)
  if (n < 4) stop(sprintf("need at least 4 samples (rows); got %d", n))
  if (n > EQC_MAX_SAMPLES) stop(sprintf("at most %d samples per call; got %d. Use the Data Filter or a subset.", EQC_MAX_SAMPLES, n))
  nn <- sum(!is.na(M))
  if (nn == 0) stop("every feature value is missing")
  allv <- M[!is.na(M)]

  # labels
  lab <- if (!is.null(args[["sample"]]) && !is.null(cols[[args[["sample"]]]])) chr(cols[[args[["sample"]]]]) else rep(NA_character_, n)
  lab <- ifelse(is.na(lab) | lab == "", paste0("row ", seq_len(n)), lab)

  # scale of the values as given
  neg <- sum(allv < 0); whole <- sum(allv >= 0 & allv == floor(allv)) / nn; mx <- max(allv); mn <- min(allv)
  kind <- if (neg == 0 && whole >= 0.95 && mx >= 100) "counts" else if (neg == 0 && mx >= 100) "linear" else "log"
  lib_ratio <- NULL
  if (kind != "log") {
    tot <- rowSums(M, na.rm = TRUE)
    if (min(tot) > 0) lib_ratio <- max(tot) / min(tot)
  }
  scale_info <- list(kind = kind, whole_fraction = whole, minimum = mn, maximum = mx, n_negative = neg, library_ratio = lib_ratio)
  if (do_log2) {
    if (neg > 0) stop(sprintf("log2(x + 1) needs non-negative values; found %d negative", neg))
    M <- log2(M + 1); allv <- M[!is.na(M)]
  }

  # per sample summaries and RLE
  fmed <- vapply(seq_len(p), function(j) { v <- M[, j]; v <- v[!is.na(v)]; if (length(v)) eqc_median(v) else NA_real_ }, numeric(1))
  per <- lapply(seq_len(n), function(i) {
    v <- M[i, ]; v <- v[!is.na(v)]
    if (!length(v)) return(NULL)
    b <- eqc_box(v)
    r <- M[i, ] - fmed; r <- r[!is.na(r)]
    rb <- eqc_box(r)
    c(list(n_values = length(v), total = sum(v), mean = mean(v), detected = sum(v > detect)), b,
      list(rle_q1 = rb$q1, rle_median = rb$median, rle_q3 = rb$q3, rle_whisker_low = rb$whisker_low, rle_whisker_high = rb$whisker_high, rle_n_low = rb$n_low, rle_n_high = rb$n_high))
  })
  if (any(vapply(per, is.null, logical(1)))) stop(sprintf("sample %s has no values", lab[which(vapply(per, is.null, logical(1)))[1]]))
  pcol <- function(key) vapply(per, function(s) as.numeric(s[[key]]), numeric(1))

  # density curves on a shared grid
  srt <- sort(allv); sdv <- sd(allv); iq <- eqc_q7(srt, 0.75) - eqc_q7(srt, 0.25)
  bw <- 0.9 * min(sdv, iq / 1.34) * p^(-0.2)
  if (!is.finite(bw) || bw <= 0) bw <- 0.9 * sdv * p^(-0.2)
  if (!is.finite(bw) || bw <= 0) bw <- 1
  glo <- srt[1] - 3 * bw; ghi <- srt[length(srt)] + 3 * bw; dx <- (ghi - glo) / (EQC_GRID - 1)
  gx <- glo + (seq_len(EQC_GRID) - 1) * dx
  kern <- exp(-0.5 * ((seq_len(EQC_GRID) - 1) * dx / bw)^2) / (bw * sqrt(2 * pi))
  KM <- matrix(kern[abs(outer(seq_len(EQC_GRID), seq_len(EQC_GRID), "-")) + 1], EQC_GRID, EQC_GRID)
  dens <- lapply(seq_len(n), function(i) {
    v <- M[i, ]; v <- v[!is.na(v)]
    idx <- pmin(EQC_GRID, pmax(1, floor((v - glo) / dx + 0.5) + 1))
    cnt <- tabulate(idx, EQC_GRID)
    as.numeric(cnt %*% KM) / length(v)
  })

  # features present in every sample and not constant: correlation and components
  cc <- vapply(seq_len(p), function(j) { v <- M[, j]; !anyNA(v) && max(v) > min(v) }, logical(1))
  q <- sum(cc)
  if (q < 3) stop(sprintf("need at least 3 features with a value in every sample and some variation; found %d", q))
  C0 <- M[, cc, drop = FALSE]
  fnames <- features[cc]
  W <- if (cor_method == "spearman") t(apply(C0, 1, rank, ties.method = "average")) else C0
  if (n == 1) W <- matrix(W, 1)
  Z <- t(apply(W, 1, function(r) { r <- r - mean(r); s <- sqrt(sum(r * r)); if (s <= 0) rep(NA_real_, length(r)) else r / s }))
  if (anyNA(Z)) stop(sprintf("sample %s has the same value in every feature; correlations are undefined", lab[which(apply(is.na(Z), 1, any))[1]]))
  Cm <- tcrossprod(Z)
  Cm[lower.tri(Cm)] <- t(Cm)[lower.tri(Cm)]
  Cm[] <- pmin(1, pmax(-1, Cm)); diag(Cm) <- 1
  hc <- hclust(as.dist(1 - Cm), method = "average")
  medcor <- vapply(seq_len(n), function(i) eqc_median(Cm[i, -i]), numeric(1))
  mm <- eqc_median(medcor); madc <- eqc_mad(medcor); cutoff <- mm - kmad * madc
  flag_cor <- if (madc > 0) medcor < cutoff else rep(FALSE, n)

  # principal components, dual form
  X <- sweep(C0, 2, colMeans(C0), "-")
  if (do_scale) X <- sweep(X, 2, apply(C0, 2, sd), "/")
  G <- tcrossprod(X) / (n - 1); G <- (G + t(G)) / 2
  ev <- eqc_eigen(G)
  total_var <- sum(diag(G))
  lam <- ev$values
  K <- min(ncomp, n - 1L, q)
  while (K > 1L && !(lam[K] > 1e-10 * lam[1])) K <- K - 1L
  lam <- lam[seq_len(K)]
  scores <- vector("list", K); loadl <- vector("list", K)
  for (j in seq_len(K)) {
    u <- ev$vectors[, j]; s <- sqrt((n - 1) * lam[j])
    v <- as.numeric(crossprod(X, u)) / s
    a <- abs(v); i1 <- which(a >= max(a) - 1e-9)[1]
    if (v[i1] < 0) { v <- -v; u <- -u }
    scores[[j]] <- u * s; loadl[[j]] <- v
  }
  pct <- 100 * lam / total_var
  eig <- lapply(seq_len(K), function(j) list(number = j, eigenvalue = lam[j], percent = pct[j], cum_percent = sum(pct[seq_len(j)])))
  topl <- lapply(seq_len(min(K, 3L)), function(j) {
    v <- loadl[[j]]; o <- order(-abs(v), seq_along(v))[seq_len(min(5L, length(v)))]
    list(component = j, features = as.list(fnames[o]), loadings = as.list(v[o]))
  })

  # association of the components with metadata
  mnames <- as.character(unlist(args[["metadata"]])); mtypes <- as.character(unlist(args[["metadata_types"]]))
  if (length(mnames) != length(mtypes)) stop("metadata and metadata_types must have the same length")
  meta <- list(); skipped <- list()
  for (a in seq_along(mnames)) {
    nm <- mnames[a]; tp <- mtypes[a]
    if (is.null(cols[[nm]])) stop(paste0("unknown column '", nm, "'"))
    if (tp == "nominal") {
      x <- chr(cols[[nm]]); x[!is.na(x) & x == ""] <- NA
      ok <- !is.na(x); nu <- sum(ok); lv <- sort(unique(x[ok]), method = "radix")
      if (length(lv) < 2) { skipped[[length(skipped) + 1]] <- list(name = nm, reason = "fewer than 2 levels"); next }
      if (length(lv) > 30 || length(lv) > nu / 2) { skipped[[length(skipped) + 1]] <- list(name = nm, reason = sprintf("%d levels for %d samples", length(lv), nu)); next }
      g <- match(x, lv)
      r2 <- rep(NA_real_, K); pv <- rep(NA_real_, K); fv <- rep(NA_real_, K)
      for (j in seq_len(K)) {
        y <- scores[[j]][ok]; gg <- g[ok]; ym <- mean(y); sst <- sum((y - ym)^2)
        gm <- vapply(seq_along(lv), function(l) mean(y[gg == l]), numeric(1)); gn <- tabulate(gg, length(lv))
        ssb <- sum(gn * (gm - ym)^2); ssw <- sst - ssb; if (ssw < 0) ssw <- 0
        if (sst > 0 && nu - length(lv) >= 1) {
          r2[j] <- ssb / sst
          if (ssw > 0) { fv[j] <- (ssb / (length(lv) - 1)) / (ssw / (nu - length(lv))); pv[j] <- pf(fv[j], length(lv) - 1, nu - length(lv), lower.tail = FALSE) } else pv[j] <- 0
        }
      }
      meta[[length(meta) + 1]] <- list(name = nm, type = "nominal", n = nu, levels = as.list(lv), counts = as.list(tabulate(g[ok], length(lv))), r2 = r2, f = fv, p = pv)
    } else {
      x <- num(cols[[nm]]); ok <- is.finite(x); nu <- sum(ok)
      if (nu < 3 || max(x[ok]) <= min(x[ok])) { skipped[[length(skipped) + 1]] <- list(name = nm, reason = "fewer than 3 values or constant"); next }
      r2 <- rep(NA_real_, K); pv <- rep(NA_real_, K); fv <- rep(NA_real_, K)
      for (j in seq_len(K)) {
        y <- scores[[j]][ok]; xx <- x[ok]; xm <- mean(xx); ym <- mean(y)
        sxy <- sum((xx - xm) * (y - ym)); sxx <- sum((xx - xm)^2); syy <- sum((y - ym)^2)
        if (syy > 0) {
          r2[j] <- sxy * sxy / (sxx * syy)
          if (r2[j] < 1) { fv[j] <- r2[j] * (nu - 2) / (1 - r2[j]); pv[j] <- pf(fv[j], 1, nu - 2, lower.tail = FALSE) } else pv[j] <- 0
        }
      }
      meta[[length(meta) + 1]] <- list(name = nm, type = "continuous", n = nu, levels = list(), counts = list(), r2 = r2, f = fv, p = pv)
    }
  }
  # class by batch
  cls <- args[["class"]]; bat <- args[["batch"]]
  conf <- NULL
  if (!is.null(cls) && !is.null(bat) && cls != bat) {
    xa <- chr(cols[[cls]]); xb <- chr(cols[[bat]]); ok <- !is.na(xa) & !is.na(xb) & xa != "" & xb != ""
    la <- sort(unique(xa[ok]), method = "radix"); lb <- sort(unique(xb[ok]), method = "radix")
    if (length(la) >= 2 && length(lb) >= 2 && sum(ok) >= 2) {
      tb <- matrix(0, length(la), length(lb)); ia <- match(xa[ok], la); ib <- match(xb[ok], lb)
      for (t in seq_along(ia)) tb[ia[t], ib[t]] <- tb[ia[t], ib[t]] + 1
      nt <- sum(tb); ex <- outer(rowSums(tb), colSums(tb)) / nt; chi <- sum((tb - ex)^2 / ex)
      dfc <- (length(la) - 1) * (length(lb) - 1)
      conf <- list(class = cls, batch = bat, n = nt, chisq = chi, df = dfc, p = pchisq(chi, dfc, lower.tail = FALSE), cramers_v = sqrt(chi / (nt * (min(length(la), length(lb)) - 1))))
    }
  }

  # advice
  P <- list(lines = list(), ok = character(0)); push <- function(level, text, option = NULL) {
    it <- list(level = level, text = text); if (!is.null(option)) it$option <- option
    P$lines[[length(P$lines) + 1]] <<- it
  }
  pass <- function(text) P$ok <<- c(P$ok, text)
  ktxt <- eqc_g(kmad, 3)
  if (kind == "counts") {
    if (!do_log2) push("caution", sprintf("Values look like raw counts (%s%% whole numbers, none negative, maximum %s). Correlations, distances and principal components on raw counts are dominated by the most highly expressed features and by sequencing depth. Normalize first, or look at the log2(x + 1) scale.", eqc_g(100 * whole, 3), eqc_g(mx, 4)), "log2")
    else push("note", sprintf("The values as given look like raw counts (maximum %s); they are shown on the log2(x + 1) scale, which does not correct for sequencing depth. Normalize for library size before comparing samples if depth differs.", eqc_g(mx, 4)))
  } else if (kind == "linear") {
    if (!do_log2) push("note", sprintf("Values are non-negative with a maximum of %s and are not whole numbers, which is typical of unlogged TPM or FPKM values. Correlations and components on a linear scale are dominated by the largest values; the log2(x + 1) scale is usual.", eqc_g(mx, 4)), "log2")
    else pass("values shown on the log2(x + 1) scale")
  } else pass(sprintf("values look log-scale (maximum %s)", eqc_g(mx, 4)))
  if (!is.null(lib_ratio)) {
    if (lib_ratio > 3) push("note", sprintf("Library sizes (sample totals of the values as given) differ by a factor of %s between the smallest and the largest sample. Low-depth samples carry less information and need normalization before comparison.", eqc_g(lib_ratio, 3)))
    else pass(sprintf("library sizes within a factor of %s", eqc_g(lib_ratio, 3)))
  }
  nf <- sum(flag_cor)
  if (nf > 0) {
    o <- which(flag_cor); o <- o[order(medcor[o], o)]
    push("caution", sprintf("%s %s: median correlation with the other samples %s, against %s for the typical sample (cutoff %s, %s scaled MADs below the median of the medians; scaled MAD %s). Check %s for a failed assay, degradation or a swapped label, and exclude %s in the Rows panel if it is bad.",
      eqc_pl(nf, "Sample", "Samples"), paste0(eqc_list(lab[o]), eqc_pl(nf, " looks", " look"), " like ", eqc_pl(nf, "an outlier", "outliers")),
      eqc_list(eqc_g(medcor[o], 3)), eqc_g(mm, 3), eqc_g(cutoff, 3), ktxt, eqc_g(madc, 3), eqc_pl(nf, "it", "them"), eqc_pl(nf, "it", "them")))
  } else if (madc > 0) pass(sprintf("no sample stands out by median correlation (cutoff %s)", eqc_g(cutoff, 3)))
  det <- pcol("detected"); dmed <- eqc_median(det); dmad <- eqc_mad(det)
  flag_det <- if (dmad > 0) (det < dmed - kmad * dmad & det < 0.9 * dmed) else rep(FALSE, n)
  if (any(flag_det)) {
    o <- which(flag_det); o <- o[order(det[o], o)]
    push("note", sprintf("%s with few detected features (value above %s): %s; the typical sample has %s (cutoff %s). A low count can mean low input or a failed library.", eqc_pl(length(o), "Sample", "Samples"), eqc_g(detect, 3), eqc_list(paste0(lab[o], " (", det[o], ")")), eqc_g(dmed, 4), eqc_g(dmed - kmad * dmad, 4)))
  } else if (dmad > 0) pass("detected feature counts alike")
  rmed <- pcol("rle_median"); rm0 <- eqc_median(rmed); rmad <- eqc_mad(rmed)
  flag_rle <- if (rmad > 0) abs(rmed - rm0) > kmad * rmad else rep(FALSE, n)
  if (any(flag_rle)) {
    o <- which(flag_rle); o <- o[order(-abs(rmed[o] - rm0), o)]
    push("note", sprintf("%s with a median relative log expression (RLE, value minus the feature median) far from the others: %s; the typical median is %s (more than %s scaled MADs, scaled MAD %s). A whole-sample shift of this kind often means a difference in depth or normalization.", eqc_pl(length(o), "Sample", "Samples"), eqc_list(paste0(lab[o], " (", eqc_g(rmed[o], 3), ")")), eqc_g(rm0, 3), ktxt, eqc_g(rmad, 3)))
  } else if (rmad > 0) pass("sample RLE medians alike")
  lead <- which(pct[seq_len(min(K, 5L))] >= 3); if (!length(lead)) lead <- 1L
  cm <- NULL; others <- list()
  for (m in meta) if (!is.null(cls) && m$name == cls) cm <- m else others[[length(others) + 1]] <- m
  nl <- length(lead)
  for (m in others) {
    ok <- lead[!is.na(m$r2[lead]) & m$r2[lead] >= 0.25 & !is.na(m$p[lead]) & m$p[lead] < 0.01]
    if (length(ok)) {
      j <- ok[order(-m$r2[ok], ok)][1]
      if (!is.null(cm) && !is.na(cm$r2[j]) && m$r2[j] > cm$r2[j]) {
        push("caution", sprintf("'%s' explains %s%% of the variation in PC%d (R2 %s, %s; PC%d carries %s%% of all variance), more than '%s' does (R2 %s). A batch-like effect can look like a difference between classes; check the design and consider correcting for it before testing for class differences.", m$name, eqc_g(100 * m$r2[j], 3), j, eqc_g(m$r2[j], 3), eqc_ptxt(m$p[j]), j, eqc_g(pct[j], 3), cls, eqc_g(cm$r2[j], 3)))
      } else {
        push("note", sprintf("'%s' is associated with PC%d (R2 %s, %s)%s.", m$name, j, eqc_g(m$r2[j], 3), eqc_ptxt(m$p[j]), if (!is.null(cm) && !is.na(cm$r2[j])) sprintf(", less than '%s' (R2 %s)", cls, eqc_g(cm$r2[j], 3)) else ""))
      }
    } else pass(sprintf("'%s' not strongly associated with the leading components", m$name))
  }
  if (!is.null(cm)) {
    r2c <- cm$r2[lead]; bestj <- lead[order(-ifelse(is.na(r2c), -1, r2c), lead)][1]
    if (is.na(cm$r2[bestj]) || cm$r2[bestj] < 0.25) push("note", sprintf("'%s' does not explain any of the %d leading %s (best: PC%d, R2 %s). The classes may not be the main structure in these features, or the features that separate them are few.", cls, nl, eqc_pl(nl, "component", "components"), bestj, if (is.na(cm$r2[bestj])) "NA" else eqc_g(cm$r2[bestj], 3)))
    else pass(sprintf("'%s' explains PC%d (R2 %s)", cls, bestj, eqc_g(cm$r2[bestj], 3)))
  }
  if (!is.null(conf)) {
    if (conf$cramers_v >= 0.6) push("caution", sprintf("'%s' and '%s' are strongly associated (Cramer's V %s, %s). A batch effect cannot be separated from a class difference when they overlap this much.", cls, bat, eqc_g(conf$cramers_v, 3), eqc_ptxt(conf$p)))
    else pass(sprintf("'%s' and '%s' not confounded (Cramer's V %s)", cls, bat, eqc_g(conf$cramers_v, 3)))
  }
  lines <- P$lines
  if (length(P$ok)) lines[[length(lines) + 1]] <- list(level = "ok", text = paste0("No problem found with: ", paste(P$ok, collapse = "; "), "."))
  if (length(lines)) lines <- lines[order(match(vapply(lines, function(l) l$level, character(1)), c("caution", "note", "ok")))]

  facts <- list(list(check = "Value scale", statistic = sprintf("%s (%s%% whole numbers, minimum %s, maximum %s, %d negative)", kind, eqc_g(100 * whole, 3), eqc_g(mn, 4), eqc_g(mx, 4), neg)))
  facts[[length(facts) + 1]] <- list(check = "Median correlation cutoff", statistic = sprintf("median of medians %s, scaled MAD %s, cutoff %s (%s scaled MADs)", eqc_g(mm, 3), eqc_g(madc, 3), eqc_g(cutoff, 3), ktxt))
  if (!is.null(conf)) facts[[length(facts) + 1]] <- list(check = sprintf("%s by %s", cls, bat), statistic = sprintf("chi-square %s on %d df, Cramer's V %s", eqc_g(conf$chisq, 4), conf$df, eqc_g(conf$cramers_v, 3)), p = conf$p)

  meta_out <- lapply(meta, function(m) list(name = m$name, type = m$type, n = m$n, levels = m$levels, counts = m$counts, r2 = as.list(m$r2), f = as.list(m$f), p = as.list(m$p)))
  list(kind = "expression_qc", n = n, n_features = p, n_features_complete = q, n_features_pca = q, transform = if (do_log2) "log2(x + 1)" else "none",
       detect = detect, scale_info = scale_info, labels = as.list(lab),
       per_sample = list(n_values = pcol("n_values"), total = pcol("total"), mean = pcol("mean"), detected = det, minimum = pcol("minimum"), q1 = pcol("q1"),
                         median = pcol("median"), q3 = pcol("q3"), maximum = pcol("maximum"), whisker_low = pcol("whisker_low"), whisker_high = pcol("whisker_high"),
                         n_low = pcol("n_low"), n_high = pcol("n_high"), rle_q1 = pcol("rle_q1"), rle_median = rmed, rle_q3 = pcol("rle_q3"),
                         rle_whisker_low = pcol("rle_whisker_low"), rle_whisker_high = pcol("rle_whisker_high"), rle_n_low = pcol("rle_n_low"), rle_n_high = pcol("rle_n_high"),
                         median_correlation = medcor, flag_correlation = flag_cor, flag_detected = flag_det, flag_rle = flag_rle),
       density = list(x = gx, y = dens, bandwidth = bw),
       correlation = list(method = cor_method, matrix = lapply(seq_len(n), function(i) Cm[i, ]), order = hc$order - 1L,
                          merge = lapply(seq_len(nrow(hc$merge)), function(i) as.list(hc$merge[i, ])), height = hc$height,
                          median_of_medians = mm, mad = madc, cutoff = cutoff, k = kmad, n_flagged = nf),
       pca = list(scale = do_scale, n_features = q, total_variance = total_var, eigenvalues = eig, scores = lapply(scores, function(s) s), top_loadings = topl),
       association = list(components = K, metadata = meta_out, skipped = skipped, confounding = conf),
       advice = lines, facts = facts)
}
