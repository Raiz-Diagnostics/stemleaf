# Stemleaf: Differential Expression (per-feature tests between classes on log-scale expression).
# Called by tools/differential_expression.mjs as op "differential_expression"; the JavaScript port is
# ui/kit-r-differential_expression.js and r/compare.mjs differential_expression proves the two agree.
# Two more ops live here and are R-only: "differential_expression_base" (the same statistics written independently with
# lm.fit, splines::ns and uniroot, which the harness holds the op against) and "differential_expression_limma" (limma's
# lmFit, contrasts.fit and eBayes on the same data, used by r/differential-expression-reference.mjs when limma is installed).
#
# Samples are in rows, one column per feature (a gene). Per-feature linear model y = X b + e with one design for all
# features:
#   columns of X: one indicator per class level (cell means, no intercept), then each covariate centered on the rows used,
#   then, for every block factor and for the subject factor, an indicator per level except the first.
# A feature with missing values is fit on its own complete rows (the design is rebuilt for that row set); it is dropped
# (no statistics) when that design is rank deficient or leaves no residual degree of freedom.
# Fit (identical steps in JavaScript): the columns of the design are scaled to unit length, a Householder QR is formed
# (alpha = -sign(x1) |x|, v = x - alpha e1, normalized), the reflectors are applied to the features, the coefficients come
# from back substitution on R, the residual sum of squares is the sum of squares of the rows below the first p, the
# unscaled covariance of the coefficients is R^-1 R^-T (rescaled to the original columns). A column is dependent when its
# remaining norm after the earlier reflectors is below 1e-7 (the columns have unit length).
# Contrast c (weights over the class levels, summing to zero): estimate c'b, unscaled variance v = c'Vc. Omnibus F over the
# class: the k - 1 contrasts (level j minus the first level); q = est' W^-1 est with W = C V C' (Cholesky), r = k - 1.
# Moderation (Smyth 2004, as limma's fitFDist, squeezeVar and eBayes):
#   features with residual df d >= 1 and variance s2; s2 = 0 is offset to 1e-5 * median(s2) (to 1e-5 when the median is 0)
#   z = log(s2), e = z + log(d/2) - digamma(d/2)
#   no trend: emean = mean(e), evar = sum((e - emean)^2) / (m - 1)
#   trend:    emean = fitted values of e on a natural cubic spline of Amean (intercept, df = 1 + (m >= 3) + (m >= 6) +
#             (m >= 30) limited to the number of distinct Amean values, interior knots at the type 7 quantiles of Amean),
#             evar = RSS / (m - df); df < 2 means no trend
#   evar <- evar - mean(trigamma(d/2)); evar > 0: d0 = 2 trigammaInverse(evar), s0 = exp(emean + digamma(d0/2) - log(d0/2));
#   otherwise d0 = Inf and s0 = exp(emean) (no trend: mean of the variances)
#   posterior variance (d s2 + d0 s0) / (d + d0), or s0 when d0 = Inf
#   t = est / (sqrt(v) sqrt(posterior variance)), df = min(d + d0, sum of d over all fitted features), p = 2 pt(-|t|, df)
#   omnibus F = q / (r posterior variance) on (r, d + d0) df
# trigammaInverse: Newton from y = 0.5 + 1/x with y <- y + tri (1 - tri/x) / psigamma(y, 2), until max(-dif / y) < 1e-8
# (x > 1e7: 1/sqrt(x); x < 1e-6: 1/x), as limma does. Above 1e8 degrees of freedom the normal (t) or the chi-square (F) is used.
# With features of unequal residual df (missing values) the same per-feature formulas are used; limma 3.5x and later switch to
# a likelihood fit there (fitFDistUnequalDF1), so the two differ in that case (see the reference script).
# Other methods: ordinary (the same model, no moderation: t = est / sqrt(v s2) on d df; F = q / (r s2)); welch (Welch t on the
# samples of the levels with positive weight against those with negative weight; omnibus: one-way F); wilcoxon (rank sum,
# normal approximation, tie-corrected variance; omnibus: Kruskal-Wallis with the tie correction). Welch and Wilcoxon ignore
# covariates, blocks and the subject; their log fold change is the difference of the two groups' means.

de_sort_levels <- function(s) sort(unique(s), method = "radix")
de_ok <- function(cond) !is.na(cond) & cond

# ---- special functions: the same series as the JavaScript port ----
de_digamma <- function(x) {   # x > 0
  s <- 0
  while (x < 15) { s <- s - 1 / x; x <- x + 1 }
  x2 <- 1 / (x * x)
  s + log(x) - 0.5 / x - x2 * (1 / 12 - x2 * (1 / 120 - x2 * (1 / 252 - x2 * (1 / 240 - x2 * (1 / 132 - x2 * (691 / 32760 - x2 / 12))))))
}
de_logmdigamma <- function(x) {   # log(x) - digamma(x), x > 0
  if (x >= 15) {
    x2 <- 1 / (x * x)
    return(0.5 / x + x2 * (1 / 12 - x2 * (1 / 120 - x2 * (1 / 252 - x2 * (1 / 240 - x2 * (1 / 132 - x2 * (691 / 32760 - x2 / 12)))))))
  }
  log(x) - de_digamma(x)
}
de_trigamma <- function(x) {
  s <- 0
  while (x < 15) { s <- s + 1 / (x * x); x <- x + 1 }
  u <- 1 / x; x2 <- u * u
  s + u + x2 / 2 + u * x2 * (1 / 6 - x2 * (1 / 30 - x2 * (1 / 42 - x2 * (1 / 30 - x2 * (5 / 66 - x2 * (691 / 2730 - x2 * 7 / 6))))))
}
de_tetragamma <- function(x) {   # psigamma(x, 2)
  s <- 0
  while (x < 15) { s <- s - 2 / (x * x * x); x <- x + 1 }
  u <- 1 / x; x2 <- u * u
  s - x2 * (1 + u + x2 * (1 / 2 - x2 * (1 / 6 - x2 * (1 / 6 - x2 * (3 / 10 - x2 * (5 / 6 - x2 * (691 / 210 - x2 * 35 / 2)))))))
}
de_trigamma_inverse <- function(x) {   # solves trigamma(y) = x for one x > 0
  if (x > 1e7) return(1 / sqrt(x))
  if (x < 1e-6) return(1 / x)
  y <- 0.5 + 1 / x
  iter <- 0
  repeat {
    iter <- iter + 1
    tri <- de_trigamma(y)
    dif <- tri * (1 - tri / x) / de_tetragamma(y)
    y <- y + dif
    if (-dif / y < 1e-8) break
    if (iter > 50) break
  }
  y
}

# ---- tails (R's own functions, with the two stated cut-offs) ----
de_pt2 <- function(t, df) {   # two-sided, vectors
  out <- rep(NA_real_, length(t)); ok <- !is.na(t) & !is.na(df)
  big <- ok & df > 1e8
  out[ok & !big] <- 2 * pt(-abs(t[ok & !big]), df[ok & !big])
  out[big] <- 2 * pnorm(-abs(t[big]))
  out
}
de_pfup <- function(f, d1, d2) {   # upper tail of F(d1, d2), d2 may be Inf
  out <- rep(NA_real_, length(f)); ok <- !is.na(f) & !is.na(d2)
  big <- ok & d2 > 1e8
  out[ok & !big] <- pf(f[ok & !big], d1, d2[ok & !big], lower.tail = FALSE)
  out[big] <- pchisq(d1 * f[big], d1, lower.tail = FALSE)
  out
}

# ---- Householder QR of a design with unit-length columns ----
# Returns list(ok, dep, V, R, D): V the reflectors (list of vectors), R p x p upper triangular, D the column norms.
de_qr <- function(X) {
  n <- nrow(X); p <- ncol(X)
  D <- sqrt(colSums(X * X))
  if (any(!(D > 0))) return(list(ok = FALSE, dep = which(!(D > 0))[1]))
  A <- sweep(X, 2, D, "/")
  V <- vector("list", p)
  for (k in seq_len(p)) {
    xk <- A[k:n, k]; nx <- sqrt(sum(xk * xk))
    if (!(nx > 1e-7)) return(list(ok = FALSE, dep = k))
    alpha <- if (xk[1] > 0) -nx else nx
    v <- xk; v[1] <- v[1] - alpha
    vn <- sqrt(sum(v * v))
    if (vn > 0) v <- v / vn
    V[[k]] <- v
    if (k < p) for (j in (k + 1):p) A[k:n, j] <- A[k:n, j] - 2 * sum(v * A[k:n, j]) * v
    A[k, k] <- alpha
    if (k < n) A[(k + 1):n, k] <- 0
  }
  list(ok = TRUE, V = V, R = A[seq_len(p), seq_len(p), drop = FALSE], D = D)
}
de_backsolve_cols <- function(R, Z) {   # R upper triangular p x p, Z p x g
  p <- nrow(R); B <- matrix(0, p, ncol(Z))
  for (i in p:1) {
    s <- Z[i, ]
    if (i < p) for (j in (i + 1):p) s <- s - R[i, j] * B[j, ]
    B[i, ] <- s / R[i, i]
  }
  B
}
# Fit a block of features (columns of Y, no missing) with design X. Returns beta (p x g, original column scale),
# rss, V (p x p unscaled covariance of the coefficients, original scale) and the residual df, or NULL when not estimable.
de_fit_block <- function(X, Y) {
  n <- nrow(X); p <- ncol(X)
  if (n <= p) return(NULL)
  q <- de_qr(X)
  if (!q$ok) return(NULL)
  Z <- Y
  for (k in seq_len(p)) {
    v <- q$V[[k]]
    Z[k:n, ] <- Z[k:n, , drop = FALSE] - 2 * (v %o% as.numeric(crossprod(v, Z[k:n, , drop = FALSE])))
  }
  bt <- de_backsolve_cols(q$R, Z[seq_len(p), , drop = FALSE])
  rss <- colSums(Z[(p + 1):n, , drop = FALSE]^2)
  Ri <- de_backsolve_cols(q$R, diag(p))
  Vt <- Ri %*% t(Ri)
  list(beta = bt / q$D, rss = rss, V = Vt / outer(q$D, q$D), df = n - p)
}

de_chol_solve_q <- function(W, E) {   # per column of E (r x g): e' W^-1 e by Cholesky W = L L'
  r <- nrow(W); L <- matrix(0, r, r)
  for (i in seq_len(r)) for (j in seq_len(i)) {
    s <- W[i, j]
    if (j > 1) for (m in seq_len(j - 1)) s <- s - L[i, m] * L[j, m]
    if (i == j) { if (!(s > 0)) return(NULL); L[i, i] <- sqrt(s) } else L[i, j] <- s / L[j, j]
  }
  Zf <- matrix(0, r, ncol(E))
  for (i in seq_len(r)) {
    s <- E[i, ]
    if (i > 1) for (m in seq_len(i - 1)) s <- s - L[i, m] * Zf[m, ]
    Zf[i, ] <- s / L[i, i]
  }
  colSums(Zf * Zf)
}

# ---- natural cubic spline basis (the space of splines::ns(x, df, intercept = TRUE)) ----
de_quantile7 <- function(x, p) {
  s <- sort(x); n <- length(s); h <- (n - 1) * p; lo <- floor(h); hi <- min(lo + 1, n - 1)
  s[lo + 1] + (h - lo) * (s[hi + 1] - s[lo + 1])
}
de_ns_basis <- function(x, df) {
  lo <- min(x); hi <- max(x); u <- (x - lo) / (hi - lo)
  if (df < 2) return(NULL)
  nk <- df - 2
  kn <- c(0, if (nk > 0) vapply(seq_len(nk) / (nk + 1), function(p) de_quantile7(u, p), 0) else NULL, 1)
  K <- length(kn)
  B <- matrix(1, length(u), df); B[, 2] <- u
  if (K > 2) {
    cube <- function(z) pmax(z, 0)^3
    dk <- function(k) (cube(u - kn[k]) - cube(u - kn[K])) / (kn[K] - kn[k])
    dl <- dk(K - 1)
    for (k in seq_len(K - 2)) B[, 2 + k] <- dk(k) - dl
  }
  B
}

# ---- empirical Bayes hyperparameters (fitFDist and squeezeVar, equal-formula path) ----
# s2, d: variance and residual df of the features that were fitted; amean the average expression.
de_hyper <- function(s2, d, amean, trend) {
  m <- length(s2)
  out <- list(d0 = 0, s0 = rep(NA_real_, m), note = NULL, trend = FALSE, trend_df = 0, zero = 0L)
  if (m < 3) { out$s0 <- s2; out$note <- "fewer than 3 features: no moderation (prior degrees of freedom 0)"; return(out) }
  x <- pmax(s2, 0)
  med <- median(x)
  out$zero <- sum(x == 0)
  mm <- if (med == 0) 1 else med
  x <- pmax(x, 1e-5 * mm)
  if (med == 0) out$note <- "more than half of the residual variances are exactly zero: the prior is unreliable"
  z <- log(x)
  e <- z + vapply(d / 2, de_logmdigamma, 0)
  sdf <- 0
  if (trend) {
    sdf <- 1 + (m >= 3) + (m >= 6) + (m >= 30)
    sdf <- min(sdf, length(unique(amean)))
  }
  emean <- NULL; evar <- NULL
  if (trend && sdf >= 2) {
    B <- de_ns_basis(amean, sdf)
    q <- de_qr(B)
    if (q$ok) {
      Z <- e
      for (k in seq_len(sdf)) { v <- q$V[[k]]; Z[k:m] <- Z[k:m] - 2 * v * sum(v * Z[k:m]) }
      bt <- de_backsolve_cols(q$R, matrix(Z[seq_len(sdf)], ncol = 1))
      emean <- as.numeric(sweep(B, 2, q$D, "/") %*% bt)
      rss <- sum(Z[(sdf + 1):m]^2)
      evar <- rss / (m - sdf)
      out$trend <- TRUE; out$trend_df <- sdf
    } else out$note <- "the spline basis for the trend is singular (too few distinct average expression values): no trend was fitted"
  } else if (trend) out$note <- "too few distinct average expression values for a trend: no trend was fitted"
  if (is.null(emean)) { emean <- mean(e); evar <- sum((e - emean)^2) / (m - 1) }
  evar <- evar - mean(vapply(d / 2, de_trigamma, 0))
  if (evar > 0) {
    d0 <- 2 * de_trigamma_inverse(evar)
    s0 <- exp(emean - de_logmdigamma(d0 / 2))
  } else {
    d0 <- Inf
    s0 <- if (out$trend) exp(emean) else mean(x)
  }
  out$d0 <- d0; out$s0 <- if (length(s0) == 1) rep(s0, m) else s0
  out
}

de_padjust <- function(p, method) {
  out <- rep(NA_real_, length(p)); i <- which(!is.na(p)); if (!length(i)) return(out)
  out[i] <- p.adjust(p[i], method = method)
  out
}

# Rows used, class levels and the design matrix (shared by the op and the two R-only reference ops).
de_design <- function(cols, args) {
  cn <- args$class
  covs <- as.character(unlist(args$covariates)); blocks <- as.character(unlist(args$blocks))
  subj <- args$subject; if (!is.null(subj) && identical(subj, "")) subj <- NULL
  nall <- length(cols[[cn]])
  # ---- rows ----
  g <- chr(cols[[cn]]); keep <- !is.na(g) & g != ""
  cov_vals <- lapply(covs, function(nm) num(cols[[nm]])); for (v in cov_vals) keep <- keep & !is.na(v)
  blk_vals <- lapply(blocks, function(nm) chr(cols[[nm]])); for (v in blk_vals) keep <- keep & !is.na(v) & v != ""
  sub_vals <- NULL
  if (!is.null(subj)) { sub_vals <- chr(cols[[subj]]); keep <- keep & !is.na(sub_vals) & sub_vals != "" }
  rows <- which(keep); nr <- length(rows)
  n_dropped <- nall - nr
  lev <- de_sort_levels(g[rows]); k <- length(lev)
  if (k < 2) return(list(error = paste0("class '", cn, "' needs 2 levels or more (it has ", k, " among the rows with every design value)")))
  gi <- match(g[rows], lev)

  # ---- design ----
  X <- matrix(0, nr, k); X[cbind(seq_len(nr), gi)] <- 1
  dn <- paste0(cn, "=", lev)
  for (i in seq_along(covs)) { v <- cov_vals[[i]][rows]; X <- cbind(X, v - mean(v)); dn <- c(dn, covs[i]) }
  fac_cols <- function(vals, nm) {
    v <- vals[rows]; lv <- de_sort_levels(v)
    if (length(lv) < 2) return(list(error = paste0("'", nm, "' has only one level among the rows used")))
    M <- matrix(0, nr, length(lv) - 1)
    for (j in 2:length(lv)) M[, j - 1] <- as.numeric(v == lv[j])
    list(M = M, names = paste0(nm, "=", lv[-1]))
  }
  for (i in seq_along(blocks)) { r <- fac_cols(blk_vals[[i]], blocks[i]); if (!is.null(r$error)) return(r); X <- cbind(X, r$M); dn <- c(dn, r$names) }
  if (!is.null(subj)) { r <- fac_cols(sub_vals, subj); if (!is.null(r$error)) return(r); X <- cbind(X, r$M); dn <- c(dn, r$names) }
  p <- ncol(X)
  if (nr <= p) return(list(error = paste0("the model has ", p, " columns but only ", nr, " rows; it needs more rows than columns")))
  q0 <- de_qr(X)
  if (!q0$ok) return(list(error = paste0("the design is not full rank: column '", dn[q0$dep], "' cannot be separated from the columns before it (is it confounded with the class, constant or a copy of another column?)")))

  list(rows = rows, nr = nr, nall = nall, n_dropped = n_dropped, lev = lev, k = k, gi = gi, X = X, dn = dn, p = p, covs = covs, blocks = blocks, subj = subj)
}

op_differential_expression <- function(cols, args) {
  cn <- args$class
  if (is.null(cn) || is.null(cols[[cn]])) return(list(error = "class column is required"))
  feats <- as.character(unlist(args$features))
  covs <- as.character(unlist(args$covariates)); blocks <- as.character(unlist(args$blocks))
  subj <- args$subject; if (!is.null(subj) && identical(subj, "")) subj <- NULL
  method <- if (!is.null(args$method)) args$method else "moderated"
  if (!method %in% c("moderated", "ordinary", "welch", "wilcoxon")) return(list(error = paste0("unknown method '", method, "'")))
  trend <- isTRUE(args$trend)
  fdr_method <- if (!is.null(args$fdr_method)) args$fdr_method else "BH"
  if (!fdr_method %in% c("BH", "BY", "holm", "bonferroni")) return(list(error = paste0("unknown FDR method '", fdr_method, "'")))
  alpha <- if (!is.null(args$alpha)) as.numeric(args$alpha) else 0.05
  lfc_thr <- if (!is.null(args$lfc_threshold)) as.numeric(args$lfc_threshold) else 1
  omnibus <- !isFALSE(args$omnibus)
  G <- length(feats)
  if (G < 1) return(list(error = "no feature columns to test"))
  nall <- length(cols[[cn]])

  d <- de_design(cols, args)
  if (!is.null(d$error)) return(d)
  rows <- d$rows; nr <- d$nr; nall <- d$nall; n_dropped <- d$n_dropped; lev <- d$lev; k <- d$k; gi <- d$gi; X <- d$X; dn <- d$dn; p <- d$p; covs <- d$covs; blocks <- d$blocks; subj <- d$subj

  # ---- contrasts ----
  cl <- args$contrasts
  if (is.null(cl) || !length(cl)) return(list(error = "at least one contrast is required"))
  cw <- list(); cnames <- character(0)
  for (ct in cl) {
    w <- numeric(k); wl <- ct$weights
    for (nm in names(wl)) {
      j <- match(nm, lev)
      if (is.na(j)) return(list(error = paste0("contrast '", ct$name, "' names '", nm, "', which is not a level of ", cn, " (levels: ", paste(lev, collapse = ", "), ")")))
      w[j] <- as.numeric(wl[[nm]])
    }
    if (abs(sum(w)) > 1e-9) return(list(error = paste0("contrast '", ct$name, "' weights sum to ", format(sum(w), digits = 6), "; a contrast must sum to zero")))
    if (!any(w != 0)) return(list(error = paste0("contrast '", ct$name, "' has no nonzero weight")))
    cw[[length(cw) + 1]] <- w; cnames <- c(cnames, as.character(ct$name))
  }
  nC <- length(cw)
  if (method %in% c("welch", "wilcoxon")) for (w in cw) if (!any(w > 0) || !any(w < 0)) return(list(error = "Welch and Wilcoxon contrasts need levels with positive and with negative weights"))

  # ---- feature matrix ----
  Yall <- matrix(unlist(lapply(feats, function(nm) num(cols[[nm]]))), nrow = nall, ncol = G)
  Y <- Yall[rows, , drop = FALSE]
  Y[!is.finite(Y)] <- NA
  M <- !is.na(Y)
  nobs <- colSums(M)
  amean <- ifelse(nobs > 0, colSums(ifelse(M, Y, 0)) / nobs, NA_real_)
  # scale rule: count-like when every row has at least one value, 95% or more of the cells are whole numbers >= 0 and the maximum is over 100
  vals <- Y[M]
  scale_kind <- "unknown"
  if (length(vals)) {
    vmin <- min(vals); vmax <- max(vals); whole <- mean(vals == round(vals))
    scale_kind <- if (vmin >= 0 && whole >= 0.95 && vmax > 100) "count-like" else if (vmax <= 40) "log-like" else "unknown"
  }
  scale <- list(kind = scale_kind, min = if (length(vals)) min(vals) else NULL, max = if (length(vals)) max(vals) else NULL)

  # ---- per-feature linear model (only for moderated and ordinary) ----
  est <- matrix(NA_real_, nC, G); vv <- matrix(NA_real_, nC, G)
  fq <- rep(NA_real_, G); s2 <- rep(NA_real_, G); dres <- rep(NA_real_, G)
  Cm <- NULL; r_om <- k - 1L
  if (omnibus) { Cm <- matrix(0, r_om, p); for (j in 2:k) { Cm[j - 1, j] <- 1; Cm[j - 1, 1] <- -1 } }
  Cw <- matrix(0, nC, p); for (i in seq_len(nC)) Cw[i, seq_len(k)] <- cw[[i]]
  if (method %in% c("moderated", "ordinary")) {
    haveNA <- which(nobs < nr)
    complete <- setdiff(seq_len(G), haveNA)
    groups <- list()
    if (length(complete)) groups[["all"]] <- list(use = seq_len(nr), idx = complete)
    if (length(haveNA)) {
      keys <- vapply(haveNA, function(j) paste(which(!M[, j]), collapse = ","), "")
      for (key in unique(keys)) { idx <- haveNA[keys == key]; groups[[paste0("m", key)]] <- list(use = which(M[, idx[1]]), idx = idx) }
    }
    for (grp in groups) {
      use <- grp$use; idx <- grp$idx
      Yu <- Y[use, idx, drop = FALSE]
      f <- de_fit_block(X[use, , drop = FALSE], Yu)
      if (is.null(f)) next
      # A feature the model fits exactly (a constant row, say) has a residual sum of squares that is rounding noise, and the noise
      # differs between platforms. Noise is taken as zero: below 1e-22 of the feature's sum of squares.
      f$rss[f$rss <= 1e-22 * colSums(Yu^2)] <- 0
      dres[idx] <- f$df; s2[idx] <- f$rss / f$df
      # A feature with one value on every row is fitted exactly by any class means: its contrasts, its omnibus statistic and its
      # residual sum of squares are exactly zero, whatever rounding the arithmetic leaves.
      flat <- apply(Yu, 2, function(v) max(v) == min(v))
      s2[idx[flat]] <- 0
      E <- Cw %*% f$beta
      E[, flat] <- 0
      est[, idx] <- E
      for (i in seq_len(nC)) vv[i, idx] <- as.numeric(Cw[i, ] %*% f$V %*% Cw[i, ])
      if (omnibus) {
        W <- Cm %*% f$V %*% t(Cm)
        qq <- de_chol_solve_q(W, Cm %*% f$beta)
        if (!is.null(qq)) { qq[flat] <- 0; fq[idx] <- qq }
      }
    }
  }
  ok <- de_ok(!is.na(dres) & dres >= 1)

  # ---- moderation ----
  hyper <- list(d0 = NA_real_, trend = FALSE, trend_df = 0, note = NULL, zero = 0L, n_used = 0L, df_pooled = NA_real_, prior_var = NA_real_)
  s2post <- rep(NA_real_, G); dtot <- rep(NA_real_, G)
  if (method == "moderated") {
    iu <- which(ok)
    if (length(iu) < 1) return(list(error = "no feature has a residual degree of freedom; the model leaves nothing to estimate the variance"))
    h <- de_hyper(s2[iu], dres[iu], amean[iu], trend)
    hyper <- list(d0 = h$d0, trend = h$trend, trend_df = h$trend_df, note = h$note, zero = h$zero, n_used = length(iu), df_pooled = sum(dres[iu]))
    s0full <- rep(NA_real_, G); s0full[iu] <- h$s0
    hyper$prior_var <- median(h$s0)
    if (is.finite(h$d0)) s2post[iu] <- (dres[iu] * s2[iu] + h$d0 * h$s0) / (dres[iu] + h$d0) else s2post[iu] <- h$s0
    dtot[iu] <- pmin(dres[iu] + h$d0, hyper$df_pooled)
    hyper$s0_feature <- s0full
  } else if (method == "ordinary") {
    hyper$n_used <- sum(ok)
  }

  # ---- statistics per contrast ----
  pos_idx <- lapply(cw, function(w) which(w[gi] > 0)); neg_idx <- lapply(cw, function(w) which(w[gi] < 0))
  contrasts <- vector("list", nC)
  # rank-based helpers are only needed for wilcoxon
  for (ci in seq_len(nC)) {
    logfc <- rep(NA_real_, G); stat <- rep(NA_real_, G); pv <- rep(NA_real_, G); dfs <- rep(NA_real_, G)
    t_ord <- rep(NA_real_, G); p_ord <- rep(NA_real_, G)
    if (method %in% c("moderated", "ordinary")) {
      logfc[ok] <- est[ci, ok]
      sd_ord <- sqrt(vv[ci, ] * s2)
      t_o <- ifelse(de_ok(ok & sd_ord > 0), est[ci, ] / sd_ord, NA_real_)
      if (method == "moderated") {
        t_ord <- t_o; p_ord <- de_pt2(t_o, dres)
        sd_m <- sqrt(vv[ci, ] * s2post)
        stat <- ifelse(de_ok(ok & sd_m > 0), est[ci, ] / sd_m, NA_real_)
        dfs <- dtot; pv <- de_pt2(stat, dfs)
      } else { stat <- t_o; dfs <- dres; pv <- de_pt2(stat, dfs) }
    } else {
      pi <- pos_idx[[ci]]; ni <- neg_idx[[ci]]
      for (j in seq_len(G)) {
        yp <- Y[pi, j]; yn <- Y[ni, j]; yp <- yp[!is.na(yp)]; yn <- yn[!is.na(yn)]
        n1 <- length(yp); n2 <- length(yn)
        if (n1 > 0 && n2 > 0) logfc[j] <- mean(yp) - mean(yn)
        if (method == "welch") {
          if (n1 >= 2 && n2 >= 2) {
            v1 <- sum((yp - mean(yp))^2) / (n1 - 1) / n1; v2 <- sum((yn - mean(yn))^2) / (n2 - 1) / n2; se2 <- v1 + v2
            if (se2 > 0) {
              tt <- (mean(yp) - mean(yn)) / sqrt(se2); df <- se2^2 / (v1^2 / (n1 - 1) + v2^2 / (n2 - 1))
              stat[j] <- tt; dfs[j] <- df; pv[j] <- de_pt2(tt, df)
            }
          }
        } else if (n1 >= 1 && n2 >= 1) {
          N <- n1 + n2; rr <- rank(c(yp, yn)); S <- sum(rr[seq_len(n1)]); mr <- (N + 1) / 2
          sig2 <- sum((rr - mr)^2) / N; e <- n1 * (N + 1) / 2; vw <- n1 * sig2 * (N - n1) / (N - 1)
          if (vw > 0) { z <- (S - e) / sqrt(vw); stat[j] <- z; pv[j] <- 2 * pnorm(-abs(z)) }
        }
      }
    }
    fdr <- de_padjust(pv, fdr_method)
    sig <- de_ok(fdr < alpha)
    both <- sig & de_ok(abs(logfc) >= lfc_thr)
    cls <- ifelse(is.na(pv), NA_integer_, ifelse(both & logfc > 0, 2L, ifelse(both & logfc < 0, 3L, ifelse(sig, 1L, 0L))))
    nlp <- -log10(pmax(pv, 1e-300)); nlf <- -log10(pmax(fdr, 1e-300))
    contrasts[[ci]] <- list(name = cnames[ci], weights = as.list(setNames(cw[[ci]], lev)), logfc = logfc, stat = stat, p = pv, fdr = fdr, df = dfs, t_ordinary = t_ord, p_ordinary = p_ord,
                            neglog10_p = nlp, neglog10_fdr = nlf, class = cls,
                            counts = list(tested = sum(!is.na(pv)), significant_raw = sum(de_ok(pv < alpha)), significant_fdr = sum(sig), up = sum(de_ok(cls == 2L)), down = sum(de_ok(cls == 3L))))
  }

  # ---- omnibus over the class ----
  om <- NULL
  if (omnibus) {
    fs <- rep(NA_real_, G); pf_ <- rep(NA_real_, G); df2 <- rep(NA_real_, G); df1 <- r_om; label <- NULL
    if (method %in% c("moderated", "ordinary")) {
      if (method == "moderated") { fs <- ifelse(ok, fq / (r_om * s2post), NA_real_); df2 <- ifelse(ok, dres + hyper$d0, NA_real_); fs[!de_ok(s2post > 0)] <- NA_real_ }
      else { fs <- ifelse(de_ok(ok & s2 > 0), fq / (r_om * s2), NA_real_); df2 <- dres }
      pf_ <- de_pfup(fs, r_om, df2)
      label <- if (method == "moderated") "moderated F" else "F (ordinary, from the model)"
    } else {
      for (j in seq_len(G)) {
        w <- M[, j]; yv <- Y[w, j]; gg <- gi[w]; N <- length(yv); cnt <- tabulate(gg, k); m <- sum(cnt > 0)
        if (m < 2) next
        if (method == "welch") {
          mn <- tapply(yv, factor(gg, levels = seq_len(k)), mean); mall <- mean(yv)
          ssb <- sum(cnt[cnt > 0] * (mn[cnt > 0] - mall)^2); ssw <- sum((yv - mn[gg])^2)
          if (N - m >= 1 && ssw > 0) { f <- (ssb / (m - 1)) / (ssw / (N - m)); fs[j] <- f; df1 <- m - 1; df2[j] <- N - m; pf_[j] <- de_pfup(f, m - 1, N - m) }
        } else {
          rr <- rank(yv); S <- tapply(rr, factor(gg, levels = seq_len(k)), sum); S[is.na(S)] <- 0; mr <- (N + 1) / 2
          sig2 <- sum((rr - mr)^2) / N; Cc <- sig2 * 12 / (N * N - 1)
          if (Cc > 0) { H <- (12 * sum(S[cnt > 0]^2 / cnt[cnt > 0]) / (N * (N + 1)) - 3 * (N + 1)) / Cc; fs[j] <- H; df2[j] <- m - 1; pf_[j] <- pchisq(H, m - 1, lower.tail = FALSE) }
        }
      }
      label <- if (method == "welch") "one-way F" else "Kruskal-Wallis H"
    }
    fdr <- de_padjust(pf_, fdr_method)
    om <- list(label = label, df1 = r_om, stat = fs, df2 = df2, p = pf_, fdr = fdr, neglog10_p = -log10(pmax(pf_, 1e-300)), neglog10_fdr = -log10(pmax(fdr, 1e-300)),
               counts = list(tested = sum(!is.na(pf_)), significant_raw = sum(de_ok(pf_ < alpha)), significant_fdr = sum(de_ok(fdr < alpha))))
  }

  rg <- rep(NA_integer_, nall); rg[rows] <- gi
  out <- list(class = cn, levels = as.list(lev), n_rows = nr, n_dropped_rows = n_dropped, n_features = G, method = method, trend = trend, fdr_method = fdr_method, alpha = alpha, lfc_threshold = lfc_thr,
              design = list(columns = as.list(dn), p = p, df_residual = nr - p, covariates = as.list(covs), blocks = as.list(blocks), subject = subj),
              scale = scale, hyper = list(d0 = if (is.finite(hyper$d0)) hyper$d0 else NULL, d0_infinite = isTRUE(is.infinite(hyper$d0)), prior_var = if (is.finite(hyper$prior_var)) hyper$prior_var else NULL,
                                          trend = hyper$trend, trend_df = hyper$trend_df, note = hyper$note, zero_variance = hyper$zero, n_used = hyper$n_used, df_pooled = if (is.finite(hyper$df_pooled)) hyper$df_pooled else NULL),
              feature = list(n = nobs, ave_expr = amean, sigma = ifelse(ok, sqrt(s2), NA_real_), df_residual = dres, s2_post = s2post, df_total = dtot, prior_var = if (method == "moderated") hyper$s0_feature else NULL),
              contrasts = contrasts, omnibus = om, row_group = as.list(rg))
  out
}

# ---------------------------------------------------------------------------------------------------------------------
# R-only references. Neither is called by the tile.
# ---------------------------------------------------------------------------------------------------------------------

de_contrast_matrix <- function(cl, lev, p) {
  k <- length(lev); Cm <- matrix(0, p, length(cl))
  for (i in seq_along(cl)) { w <- numeric(k); for (nm in names(cl[[i]]$weights)) w[match(nm, lev)] <- as.numeric(cl[[i]]$weights[[nm]]); Cm[seq_len(k), i] <- w }
  Cm
}

# The same statistics written with R's own building blocks: lm.fit for the per-feature fits (complete rows of each feature),
# digamma, trigamma and uniroot for the prior, splines::ns for the trend. Moderated and ordinary methods only.
op_differential_expression_base <- function(cols, args) {
  d <- de_design(cols, args); if (!is.null(d$error)) return(d)
  feats <- as.character(unlist(args$features)); G <- length(feats)
  trend <- isTRUE(args$trend); k <- d$k; p <- d$p
  Y <- matrix(unlist(lapply(feats, function(nm) num(cols[[nm]]))), nrow = d$nall)[d$rows, , drop = FALSE]
  Cm <- de_contrast_matrix(args$contrasts, d$lev, p)
  Co <- matrix(0, p, k - 1); for (j in 2:k) { Co[j, j - 1] <- 1; Co[1, j - 1] <- -1 }
  est <- matrix(NA_real_, ncol(Cm), G); vu <- est; s2 <- rep(NA_real_, G); dr <- s2; am <- s2; fq <- s2
  for (g in seq_len(G)) {
    w <- !is.na(Y[, g]); am[g] <- mean(Y[w, g])
    if (sum(w) <= p) next
    f <- lm.fit(d$X[w, , drop = FALSE], Y[w, g])
    if (f$rank < p) next
    R <- qr.R(f$qr); V <- chol2inv(R)[order(f$qr$pivot), order(f$qr$pivot)]
    dr[g] <- sum(w) - p; s2[g] <- sum(f$residuals^2) / dr[g]
    b <- f$coefficients
    est[, g] <- as.numeric(crossprod(Cm, b)); vu[, g] <- diag(crossprod(Cm, V %*% Cm))
    W <- crossprod(Co, V %*% Co); e <- as.numeric(crossprod(Co, b)); fq[g] <- sum(e * solve(W, e))
  }
  ok <- !is.na(dr) & dr >= 1; m <- sum(ok)
  x <- pmax(s2[ok], 0); med <- median(x); x <- pmax(x, 1e-5 * if (med == 0) 1 else med)
  dd <- dr[ok]; e <- log(x) - digamma(dd / 2) + log(dd / 2)
  emean <- NULL; evar <- NA_real_
  if (m >= 3 && trend) {
    sdf <- min(1 + (m >= 3) + (m >= 6) + (m >= 30), length(unique(am[ok])))
    if (sdf >= 2) { des <- splines::ns(am[ok], df = sdf, intercept = TRUE); fit <- lm.fit(des, e); emean <- fit$fitted.values; evar <- sum(fit$residuals^2) / (m - sdf) }
  }
  if (m >= 3 && is.null(emean)) { emean <- mean(e); evar <- sum((e - emean)^2) / (m - 1) }
  if (m >= 3) evar <- evar - mean(trigamma(dd / 2))
  if (m < 3) { d0 <- 0; s0 <- s2[ok] }   # limma's squeezeVar: fewer than 3 variances are not moderated
  else if (evar > 0) {
    d0 <- 2 * uniroot(function(y) trigamma(y) - evar, c(1e-8, 1e12), tol = 1e-14, extendInt = "no")$root
    s0 <- exp(emean + digamma(d0 / 2) - log(d0 / 2))
  } else { d0 <- Inf; s0 <- if (length(emean) > 1) exp(emean) else mean(x) }
  s2p <- rep(NA_real_, G)
  s2p[ok] <- if (is.finite(d0)) (dd * s2[ok] + d0 * s0) / (dd + d0) else rep(s0, length.out = m)
  dtot <- pmin(dr + d0, sum(dr[ok]))
  tm <- est / sqrt(vu * rep(s2p, each = nrow(est))); to <- est / sqrt(vu * rep(s2, each = nrow(est)))
  Fm <- fq / ((k - 1) * s2p); Fo <- fq / ((k - 1) * s2)
  list(d0 = if (is.finite(d0)) d0 else NULL, d0_infinite = is.infinite(d0), est = lapply(seq_len(nrow(est)), function(i) est[i, ]),
       t_moderated = lapply(seq_len(nrow(tm)), function(i) tm[i, ]), p_moderated = lapply(seq_len(nrow(tm)), function(i) 2 * pt(-abs(tm[i, ]), dtot)),
       t_ordinary = lapply(seq_len(nrow(to)), function(i) to[i, ]), p_ordinary = lapply(seq_len(nrow(to)), function(i) 2 * pt(-abs(to[i, ]), dr)),
       f_moderated = Fm, p_f_moderated = pf(Fm, k - 1, dr + d0, lower.tail = FALSE), f_ordinary = Fo, p_f_ordinary = pf(Fo, k - 1, dr, lower.tail = FALSE), sigma = sqrt(s2), s2_post = s2p, ave_expr = am)
}

# limma on the same design, when the package is installed.
op_differential_expression_limma <- function(cols, args) {
  if (!requireNamespace("limma", quietly = TRUE)) return(list(available = FALSE))
  d <- de_design(cols, args); if (!is.null(d$error)) return(d)
  feats <- as.character(unlist(args$features)); k <- d$k; p <- d$p; trend <- isTRUE(args$trend)
  Y <- t(matrix(unlist(lapply(feats, function(nm) num(cols[[nm]]))), nrow = d$nall)[d$rows, , drop = FALSE]); rownames(Y) <- feats
  fit <- limma::lmFit(Y, d$X)
  Cm <- de_contrast_matrix(args$contrasts, d$lev, p)
  legacy <- if (!is.null(args$legacy)) isTRUE(args$legacy) else NULL
  f1 <- limma::eBayes(limma::contrasts.fit(fit, Cm), trend = trend, legacy = legacy)
  Co <- matrix(0, p, k - 1); for (j in 2:k) { Co[j, j - 1] <- 1; Co[1, j - 1] <- -1 }
  f2 <- limma::eBayes(limma::contrasts.fit(fit, Co), trend = trend, legacy = legacy)
  col <- function(m) lapply(seq_len(ncol(m)), function(i) as.numeric(m[, i]))
  # The contrasts written into the design (a reparametrized design whose first coefficients are the contrasts), so that each feature's
  # own standard error is used: contrasts.fit assumes the correlation of the coefficients is the same for every feature, which is
  # only approximately true when features have missing values.
  exact <- qr(Cm)$rank == ncol(Cm)   # the reparametrization needs independent contrasts
  t_ord_exact <- NULL; f3 <- NULL; ex <- seq_len(ncol(Cm))
  if (exact) {
    Mf <- Cm; for (j in seq_len(p)) { e <- numeric(p); e[j] <- 1; Mt <- cbind(Mf, e); if (qr(Mt)$rank > ncol(Mf)) Mf <- Mt; if (ncol(Mf) == p) break }
    X2 <- d$X %*% solve(t(Mf)); f3 <- limma::eBayes(limma::lmFit(Y, X2), trend = trend, legacy = legacy)
    f3o <- limma::lmFit(Y, X2); t_ord_exact <- lapply(ex, function(i) as.numeric(f3o$coefficients[, i] / f3o$stdev.unscaled[, i] / f3o$sigma))
  }
  list(available = TRUE, t_ordinary_exact = t_ord_exact, t_moderated_exact = if (exact) col(f3$t[, ex, drop = FALSE]) else NULL, p_moderated_exact = if (exact) col(f3$p.value[, ex, drop = FALSE]) else NULL, version = as.character(utils::packageVersion("limma")), d0 = if (is.finite(f1$df.prior[1])) f1$df.prior[1] else NULL, d0_infinite = is.infinite(f1$df.prior[1]),
       est = col(f1$coefficients), t_moderated = col(f1$t), p_moderated = col(f1$p.value), df_total = as.numeric(f1$df.total), s2_post = as.numeric(f1$s2.post), s2_prior = as.numeric(f1$s2.prior),
       sigma = as.numeric(f1$sigma), ave_expr = as.numeric(f1$Amean), f_moderated = as.numeric(f2$F), p_f_moderated = as.numeric(f2$F.p.value),
       t_ordinary = lapply(seq_len(ncol(f1$coefficients)), function(i) as.numeric(f1$coefficients[, i] / f1$stdev.unscaled[, i] / f1$sigma)))
}
