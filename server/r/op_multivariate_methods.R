# Stemleaf: Multivariate analysis options beyond the base Correlations report.
#   op_multivariate_methods(cols, args)
#     args$columns  continuous columns (default: every numeric column)
#     args$blocks   character vector of report blocks to compute (anything else is ignored):
#                   covariance, pairwise, nonparametric, inverse, partial, simple, outliers, jackknife, reliability
#     args$alpha    significance level for the pairwise confidence intervals (default 0.05)
# Builds on op_correlations (ops.R, Row-wise: complete rows only) and adds the requested blocks under $blocks.
# Always adds cluster_order (hclust of 1 - |r|) and per-column histogram bins for the scatterplot matrix diagonal.
# Nothing here touches the disk.

mv_finite <- function(x) { x[!is.finite(x)] <- NA; x }
mv_rows <- function(m) unname(lapply(seq_len(nrow(m)), function(i) unname(mv_finite(m[i, ]))))

# Pearson correlations by pairwise deletion with Fisher z confidence limits and the t-based significance test.
mv_pairwise <- function(df, nms, alpha) {
  p <- length(nms); z <- qnorm(1 - alpha / 2); out <- list()
  for (i in seq_len(p - 1)) for (j in (i + 1):p) {
    x <- df[[i]]; y <- df[[j]]; ok <- !is.na(x) & !is.na(y); n <- sum(ok)
    r <- if (n >= 3) cor(x[ok], y[ok]) else NA_real_
    lo <- hi <- prob <- NA_real_
    if (is.finite(r)) {
      if (abs(r) >= 1 - 1e-12) { lo <- hi <- r; prob <- 0 }
      else {
        if (n > 3) { fz <- atanh(r); se <- 1 / sqrt(n - 3); lo <- tanh(fz - z * se); hi <- tanh(fz + z * se) }
        tt <- r * sqrt((n - 2) / (1 - r^2)); prob <- 2 * pt(-abs(tt), n - 2)
      }
    }
    out[[length(out) + 1]] <- list(variable = nms[i], by_variable = nms[j], correlation = r, count = n,
                                   lower = lo, upper = hi, prob = prob)
  }
  list(alpha = alpha, confidence = 1 - alpha, rows = out)
}

# Spearman's rho and Kendall's tau-b (R's cor() applies the tie correction), pairwise deletion, with Prob from cor.test.
mv_nonparametric <- function(df, nms) {
  p <- length(nms); sp <- list(); kd <- list()
  for (i in seq_len(p - 1)) for (j in (i + 1):p) {
    x <- df[[i]]; y <- df[[j]]; ok <- !is.na(x) & !is.na(y); n <- sum(ok); x <- x[ok]; y <- y[ok]
    one <- function(method) {
      if (n < 3) return(list(value = NA_real_, prob = NA_real_))
      v <- suppressWarnings(cor(x, y, method = method))
      pr <- tryCatch(suppressWarnings(cor.test(x, y, method = method, exact = FALSE)$p.value), error = function(e) NA_real_)
      list(value = mv_finite(v), prob = mv_finite(pr))
    }
    s <- one("spearman"); k <- one("kendall")
    sp[[length(sp) + 1]] <- list(variable = nms[i], by_variable = nms[j], rho = s$value, prob = s$prob, count = n)
    kd[[length(kd) + 1]] <- list(variable = nms[i], by_variable = nms[j], tau = k$value, prob = k$prob, count = n)
  }
  list(spearman = sp, kendall = kd)
}

mv_inverse <- function(cm) {
  inv <- tryCatch(solve(cm), error = function(e) NULL)
  if (is.null(inv)) return(list(error = "the correlation matrix is singular (a column is a linear combination of the others); no inverse"))
  list(matrix = mv_rows(inv))
}

# Partial correlations: the negative of the inverse correlation matrix scaled to a unit diagonal.
mv_partial <- function(cm) {
  inv <- tryCatch(solve(cm), error = function(e) NULL)
  if (is.null(inv)) return(list(error = "the correlation matrix is singular; no partial correlations"))
  d <- sqrt(diag(inv)); pc <- -inv / outer(d, d); diag(pc) <- 1
  list(matrix = mv_rows(pc))
}

# Univariate simple statistics: each column on its own non-missing values (the univariate flavor).
mv_simple <- function(df, nms) {
  lapply(nms, function(nm) {
    x <- df[[nm]]; x <- x[!is.na(x)]
    list(column = nm, mean = mean(x), std_dev = if (length(x) > 1) sd(x) else NA_real_, n = length(x),
         min = min(x), max = max(x))
  })
}

# Mahalanobis distances from the pooled (sample) covariance of the complete rows, and the jackknife distances where
# each row is measured against the mean and covariance of the other rows (closed form through Sherman-Morrison, so no
# n refits). The UCL is the square root of the 0.95 chi-square quantile with p degrees of freedom; an alternative is an
# F-based limit instead, which is close for large n.
mv_outliers <- function(d, want_jackknife) {
  X <- as.matrix(d); n <- nrow(X); p <- ncol(X)
  S <- cov(X); Sinv <- tryCatch(solve(S), error = function(e) NULL)
  if (is.null(Sinv)) return(list(error = "the covariance matrix is singular; no distances"))
  D2 <- mahalanobis(X, colMeans(X), Sinv, inverted = TRUE)
  ucl <- sqrt(qchisq(0.95, p))
  out <- list(mahalanobis = list(distances = mv_finite(sqrt(pmax(D2, 0))), ucl = ucl, n = n, p = p,
                                 n_over = sum(sqrt(pmax(D2, 0)) > ucl),
                                 note = "Distances use the sample mean and covariance of the complete rows. UCL = sqrt of the 0.95 chi-square quantile with p df."))
  if (want_jackknife) {
    if (n <= p + 2) out$jackknife <- list(error = "jackknife distances need more rows than columns plus two")
    else {
      denom <- (n - 1) * ((n - 1)^2 - n * D2)
      J2 <- n^2 * (n - 2) * D2 / denom
      J2[!is.finite(J2) | denom <= 0] <- NA
      jd <- sqrt(pmax(J2, 0))
      out$jackknife <- list(distances = mv_finite(jd), ucl = ucl, n = n, p = p, n_over = sum(jd > ucl, na.rm = TRUE),
                            note = "Each row is measured against the mean and covariance of the other rows (leave-one-out). UCL as for Mahalanobis.")
    }
  }
  out
}

# Cronbach's alpha for the set of columns as items, overall and with each item deleted, plus the standardized alpha
# (from the mean inter-item correlation).
mv_reliability <- function(d, cm) {
  X <- as.matrix(d); k <- ncol(X)
  alpha_of <- function(M) { kk <- ncol(M); if (kk < 2) return(NA_real_); vt <- var(rowSums(M)); if (!is.finite(vt) || vt <= 0) return(NA_real_); kk / (kk - 1) * (1 - sum(apply(M, 2, var)) / vt) }
  std_of <- function(C) { kk <- ncol(C); if (kk < 2) return(NA_real_); rbar <- mean(C[upper.tri(C)]); kk * rbar / (1 + (kk - 1) * rbar) }
  items <- lapply(seq_len(k), function(j) list(column = colnames(X)[j],
                                               alpha = mv_finite(alpha_of(X[, -j, drop = FALSE])),
                                               alpha_std = mv_finite(std_of(cm[-j, -j, drop = FALSE]))))
  list(entire = mv_finite(alpha_of(X)), entire_std = mv_finite(std_of(cm)), k = k, items = items)
}

op_multivariate_methods <- function(cols, args) {
  base <- op_correlations(cols, args)
  if (!is.null(base$error)) return(base)
  nms <- base$columns; p <- length(nms)
  df <- numeric_frame(cols, nms); d <- df[complete.cases(df), , drop = FALSE]
  cm <- cor(d)
  blocks <- as.character(unlist(args$blocks)); alpha <- if (is.null(args$alpha)) 0.05 else as.numeric(args$alpha)
  if (!is.finite(alpha) || alpha <= 0 || alpha >= 1) alpha <- 0.05
  want <- function(b) b %in% blocks
  out <- list()
  if (want("covariance")) out$covariance <- list(matrix = mv_rows(cov(d)))
  if (want("pairwise")) out$pairwise <- mv_pairwise(df, nms, alpha)
  if (want("nonparametric")) out$nonparametric <- mv_nonparametric(df, nms)
  if (want("inverse")) out$inverse <- mv_inverse(cm)
  if (want("partial")) out$partial <- mv_partial(cm)
  if (want("simple")) out$simple <- mv_simple(df, nms)
  if (want("outliers") || want("jackknife")) {
    o <- mv_outliers(d, want("jackknife"))
    if (!is.null(o$error)) { if (want("outliers")) out$outliers <- o; if (want("jackknife")) out$jackknife <- o }
    else { if (want("outliers")) out$outliers <- o$mahalanobis; if (want("jackknife")) out$jackknife <- o$jackknife }
  }
  if (want("reliability")) out$reliability <- mv_reliability(d, cm)
  order0 <- if (p >= 3) hclust(as.dist(1 - abs(cm)), method = "average")$order - 1 else seq_len(p) - 1
  c(base, list(blocks = out, alpha = alpha, cluster_order = as.integer(order0),
               hists = lapply(nms, function(nm) hist_bins(d[[nm]]))))
}
