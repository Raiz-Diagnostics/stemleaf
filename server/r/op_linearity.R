# Stemleaf: Linearity (the polynomial method of evaluating linearity in a reportable-range study).
# Called by tools/linearity.mjs as op "linearity"; the JavaScript port is ui/kit-r-linearity.js and
# r/compare.mjs linearity proves the two agree. A second op, "linearity_lm_reference", fits the same polynomials
# with R's lm(y ~ poly(x, degree, raw = TRUE), weights = w) so the harness also proves the hand-written
# least squares against lm.
#   args: x (assigned value), y (measured), by (nominal or null), weighted (1/x^2 weights), allowable_pct (default 5),
#         allowable_abs (default 0), goal_cv (percent, optional), alpha (default 0.05), max_degree (1 to 3, default 3)
# Method per report (complete rows only; one report per level of `by`):
#   * Polynomials of degree 1, 2 and 3 by weighted least squares (weights 1 or 1/x^2), degree d only when there are at
#     least d + 2 distinct levels and a residual degree of freedom. The solver is a Householder QR on the design
#     columns (x / max|x|)^j, written the same way in JavaScript; coefficients are reported on the raw x scale.
#   * t tests of the nonlinear coefficients (terms x^2 and x^3), the best model by the smallest standard error of
#     regression (ties go to the lower degree).
#   * Deviation at each level = best polynomial minus the line; percent = 100 deviation / |line|; allowable =
#     max(allowable_pct / 100 |line|, allowable_abs); a level passes when |deviation| <= allowable.
#   * Repeatability: pooled SD over the levels with replicates, pooled CV = sqrt(sum df_k cv_k^2 / sum df_k).
#   * Lack of fit F test from replicates (pure error from the level means) for every fitted polynomial.
#   * Recovery = 100 mean / assigned per level, with a t interval from the replicates.
#   * Linear range: the widest block of consecutive levels (4 or more) that passes when the polynomial method is refit
#     on the block alone (ties go to the larger span, then the lower start).

lin_wls <- function(xs, y, w, degree) {
  n <- length(y); p <- degree + 1
  A <- matrix(1, n, p)
  if (degree >= 1) for (j in 2:p) A[, j] <- A[, j - 1] * xs
  sw <- sqrt(w)
  A <- A * sw
  b <- y * sw
  b2 <- sum(b * b)
  for (k in seq_len(p)) {
    idx <- k:n
    xk <- A[idx, k]; nx <- sqrt(sum(xk * xk))
    if (!(nx > 0)) return(NULL)
    alpha <- if (xk[1] > 0) -nx else nx
    v <- xk; v[1] <- v[1] - alpha
    vn <- sqrt(sum(v * v))
    if (vn > 0) {
      v <- v / vn
      for (j in k:p) A[idx, j] <- A[idx, j] - 2 * sum(v * A[idx, j]) * v
      b[idx] <- b[idx] - 2 * sum(v * b[idx]) * v
    }
  }
  dg <- abs(diag(A)[seq_len(p)])
  if (min(dg) < 1e-10 * max(dg)) return(NULL)
  beta <- numeric(p)
  for (i in p:1) { s <- b[i]; if (i < p) for (j in (i + 1):p) s <- s - A[i, j] * beta[j]; beta[i] <- s / A[i, i] }
  Ri <- matrix(0, p, p)
  for (cc in 1:p) for (i in p:1) {
    s <- if (i == cc) 1 else 0
    if (i < p) for (j in (i + 1):p) s <- s - A[i, j] * Ri[j, cc]
    Ri[i, cc] <- s / A[i, i]
  }
  dinv <- numeric(p)
  for (a in 1:p) { s <- 0; for (k in 1:p) s <- s + Ri[a, k] * Ri[a, k]; dinv[a] <- s }
  rss <- 0; if (n > p) { r <- b[(p + 1):n]; rss <- sum(r * r) }
  if (rss < 1e-20 * b2) rss <- 0   # an exact fit: the remainder is rounding noise
  list(beta = beta, dinv = dinv, rss = rss, df = n - p, p = p)
}
lin_eval <- function(beta, z) { v <- 0; for (j in length(beta):1) v <- v * z + beta[j]; v }

lin_fit_summary <- function(f, d, s) {
  p <- f$p; sigma <- sqrt(f$rss / f$df)
  sp <- numeric(p); sp[1] <- 1; if (p > 1) for (j in 2:p) sp[j] <- sp[j - 1] * s
  nm <- c("Intercept", "x", "x^2", "x^3")
  terms <- lapply(seq_len(p), function(j) {
    est <- f$beta[j] / sp[j]; se <- sigma * sqrt(f$dinv[j]) / sp[j]
    t <- if (se > 0) est / se else NA_real_
    list(term = nm[j], estimate = est, std_error = se, t_ratio = t,
         prob_t = if (is.na(t)) NA_real_ else 2 * pt(-abs(t), f$df), nonlinear = j >= 3)
  })
  list(degree = d, df = f$df, sse = f$rss, se_regression = sigma, terms = terms)
}

# The standard error of an exact fit is rounding noise, which differs between platforms and must not choose the degree: at or
# below 1e-9 of the root mean square of the (weighted) responses it counts as zero, so the lowest exact degree wins.
lin_se0 <- function(se, y, w) if (se <= 1e-9 * sqrt(sum(w * y * y) / length(y))) 0 else se

# The polynomial method re-evaluated on the consecutive levels ia..ib: TRUE when every level in the block is within
# its allowable nonlinearity (best polynomial of the block minus the block's own line).
lin_block_passes <- function(x, y, w, lv, ia, ib, a) {
  keep <- x >= lv[ia] & x <= lv[ib]; xb <- x[keep]; yb <- y[keep]; wb <- w[keep]
  lb <- lv[ia:ib]; Lb <- length(lb); nb <- length(yb)
  sb <- max(abs(xb)); zb <- xb / sb
  betas <- list(); ses <- numeric(0)
  for (d in seq_len(a$max_degree)) {
    if (Lb < d + 2 || nb - (d + 1) < 1) next
    f <- lin_wls(zb, yb, wb, d); if (is.null(f)) next
    betas[[length(betas) + 1]] <- f$beta; ses <- c(ses, sqrt(f$rss / f$df))
  }
  if (!length(betas)) return(FALSE)
  best <- 1
  ses <- vapply(ses, lin_se0, 0, y = yb, w = wb)
  for (i in seq_along(betas)) if (ses[i] < ses[best] * (1 - 1e-12)) best <- i
  for (k in seq_len(Lb)) {
    ln <- lin_eval(betas[[1]], lb[k] / sb); bs <- lin_eval(betas[[best]], lb[k] / sb)
    if (abs(bs - ln) > max(a$allowable_pct / 100 * abs(ln), a$allowable_abs)) return(FALSE)
  }
  TRUE
}
# Linear range: the widest block of consecutive levels (at least 4 levels, or all of them when there are fewer) that
# passes when the polynomial method is refit on the block; ties go to the larger span, then the lower start.
lin_range_search <- function(x, y, w, lv, a) {
  L <- length(lv)
  for (size in L:min(4, L)) {
    bs <- 0; bspan <- -1
    for (st in 1:(L - size + 1)) {
      if (lin_block_passes(x, y, w, lv, st, st + size - 1, a)) { sp <- lv[st + size - 1] - lv[st]; if (sp > bspan) { bs <- st; bspan <- sp } }
    }
    if (bs > 0) return(list(from = lv[bs], to = lv[bs + size - 1], n_levels = size, all = (size == L)))
  }
  NULL
}

lin_report <- function(x, y, row, yname, xname, level, n_rows, a) {
  ok <- !is.na(x) & !is.na(y); x <- x[ok]; y <- y[ok]; row <- row[ok]; n <- length(y)
  lv <- sort(unique(x)); L <- length(lv)
  rep <- list(y = yname, x = xname, level = level, n_rows = n_rows, n = n, n_levels = L)
  if (n < 4 || L < 3) { rep$message <- sprintf("needs at least 3 distinct assigned levels and 4 complete rows (found %d levels, %d rows)", L, n); return(rep) }
  if (a$weighted && any(x <= 0)) { rep$message <- "1/x^2 weights need every assigned value above 0"; return(rep) }
  s <- max(abs(x))
  w <- if (a$weighted) 1 / (x * x) else rep(1, n)
  xs <- x / s
  fits <- list(); raw <- list()
  for (d in seq_len(a$max_degree)) {
    if (L < d + 2 || n - (d + 1) < 1) next
    f <- lin_wls(xs, y, w, d); if (is.null(f)) next
    raw[[length(raw) + 1]] <- f
    fits[[length(fits) + 1]] <- lin_fit_summary(f, d, s)
  }
  if (!length(fits) || fits[[1]]$degree != 1) { rep$message <- "the straight-line fit is singular"; return(rep) }
  # pure error from the level means (weights are constant within a level)
  pe_ss <- 0
  for (k in seq_len(L)) { yk <- y[x == lv[k]]; wk <- if (a$weighted) 1 / (lv[k] * lv[k]) else 1; pe_ss <- pe_ss + wk * sum((yk - mean(yk))^2) }
  pe_df <- n - L
  best <- 1
  for (i in seq_along(fits)) if (lin_se0(fits[[i]]$se_regression, y, w) < lin_se0(fits[[best]]$se_regression, y, w) * (1 - 1e-12)) best <- i
  nonlin_p <- NULL
  for (i in seq_along(fits)) {
    ft <- fits[[i]]; lof_df <- ft$df - pe_df; lof_ss <- ft$sse - pe_ss
    lof <- list(df = lof_df, ss = lof_ss, pe_df = pe_df, pe_ss = pe_ss, ms = NA_real_, f_ratio = NA_real_, prob_f = NA_real_)
    if (pe_df > 0 && lof_df > 0 && pe_ss > 0) {
      fr <- (lof_ss / lof_df) / (pe_ss / pe_df)
      lof$ms <- lof_ss / lof_df; lof$f_ratio <- fr; lof$prob_f <- pf(fr, lof_df, pe_df, lower.tail = FALSE)
    }
    fits[[i]]$lack_of_fit <- lof
    if (ft$degree >= 2) for (tm in ft$terms) if (tm$nonlinear && !is.na(tm$prob_t)) nonlin_p <- c(nonlin_p, tm$prob_t)
  }
  nonlinear_significant <- !is.null(nonlin_p) && any(nonlin_p < a$alpha)
  grid <- seq(min(lv), max(lv), length.out = 60)
  for (i in seq_along(fits)) {
    bt <- raw[[i]]$beta
    fits[[i]]$grid_y <- I(vapply(grid, function(g) lin_eval(bt, g / s), numeric(1)))
    fits[[i]]$fitted_levels <- I(vapply(lv, function(g) lin_eval(bt, g / s), numeric(1)))
    fits[[i]]$best <- (i == best)
  }
  line_lv <- as.numeric(fits[[1]]$fitted_levels); best_lv <- as.numeric(fits[[best]]$fitted_levels)
  levels_out <- list(); pass <- logical(L)
  for (k in seq_len(L)) {
    yk <- y[x == lv[k]]; nk <- length(yk); mk <- mean(yk); sk <- if (nk > 1) sd(yk) else NA_real_
    dev <- best_lv[k] - line_lv[k]
    allow <- max(a$allowable_pct / 100 * abs(line_lv[k]), a$allowable_abs)
    pass[k] <- abs(dev) <= allow
    rec <- NA_real_; rlo <- NA_real_; rhi <- NA_real_
    if (lv[k] != 0) {
      rec <- 100 * mk / lv[k]
      if (nk > 1) { half <- qt(1 - a$alpha / 2, nk - 1) * sk / sqrt(nk); u <- 100 * (mk - half) / lv[k]; v <- 100 * (mk + half) / lv[k]; rlo <- min(u, v); rhi <- max(u, v) }
    }
    cv <- if (nk > 1 && mk != 0) 100 * sk / abs(mk) else NA_real_
    levels_out[[k]] <- list(x = lv[k], n = nk, mean = mk, sd = sk, cv = cv,
      cv_exceeds = if (is.na(cv) || is.null(a$goal_cv)) NA else cv > a$goal_cv,
      line = line_lv[k], best = best_lv[k], deviation = dev,
      deviation_pct = if (line_lv[k] != 0) 100 * dev / abs(line_lv[k]) else NA_real_,
      allowable = allow, pass = pass[k],
      recovery = rec, recovery_lower = rlo, recovery_upper = rhi,
      recovery_includes_100 = if (is.na(rlo)) NA else (rlo <= 100 && rhi >= 100))
  }
  lin_range <- lin_range_search(x, y, w, lv, a)
  # repeatability
  rd <- 0; rss_sd <- 0; cd <- 0; css <- 0
  for (k in seq_len(L)) {
    yk <- y[x == lv[k]]; nk <- length(yk)
    if (nk > 1) {
      dfk <- nk - 1; sk <- sd(yk); rd <- rd + dfk; rss_sd <- rss_sd + dfk * sk * sk
      mk <- mean(yk); if (mk != 0) { cd <- cd + dfk; css <- css + dfk * (sk / mk)^2 }
    }
  }
  repeat_out <- NULL
  if (rd > 0) {
    pcv <- if (cd > 0) 100 * sqrt(css / cd) else NA_real_
    repeat_out <- list(df = rd, pooled_sd = sqrt(rss_sd / rd), pooled_cv = pcv,
      goal_cv = a$goal_cv, exceeds_goal = if (is.null(a$goal_cv) || is.na(pcv)) NA else pcv > a$goal_cv)
  }
  resid_line <- y - vapply(x, function(g) lin_eval(raw[[1]]$beta, g / s), numeric(1))
  resid_best <- y - vapply(x, function(g) lin_eval(raw[[best]]$beta, g / s), numeric(1))
  rep$weighted <- a$weighted
  rep$points <- list(x = I(as.numeric(x)), y = I(as.numeric(y)), row = I(as.integer(row)), resid_line = I(resid_line), resid_best = I(resid_best))
  rep$grid <- I(grid)
  rep$fits <- fits
  rep$best_degree <- fits[[best]]$degree
  rep$nonlinear_significant <- nonlinear_significant
  rep$levels <- levels_out
  rep$verdict <- list(linear = all(pass), n_fail = sum(!pass), failing = I(as.numeric(lv[!pass])), allowable_pct = a$allowable_pct, allowable_abs = a$allowable_abs)
  rep$range <- lin_range
  rep$repeatability <- repeat_out
  rep$notes <- I(as.character(if (L < 5) "fewer than 5 levels: a linearity study usually uses five or more" else character(0)))
  rep
}

lin_args <- function(args) {
  num1 <- function(v, d) if (is.null(v)) d else as.numeric(v)
  a <- list(weighted = isTRUE(args$weighted), allowable_pct = num1(args$allowable_pct, 5), allowable_abs = num1(args$allowable_abs, 0),
            goal_cv = if (is.null(args$goal_cv)) NULL else as.numeric(args$goal_cv), alpha = num1(args$alpha, 0.05),
            max_degree = as.integer(num1(args$max_degree, 3)))
  if (!is.finite(a$alpha) || a$alpha <= 0 || a$alpha >= 1) stop("alpha must be between 0 and 1")
  if (!is.finite(a$allowable_pct) || a$allowable_pct < 0 || a$allowable_pct > 100) stop("allowable_pct must be between 0 and 100")
  if (!is.finite(a$allowable_abs) || a$allowable_abs < 0) stop("allowable_abs must be 0 or more")
  if (!is.null(a$goal_cv) && (!is.finite(a$goal_cv) || a$goal_cv <= 0)) stop("goal_cv must be positive")
  if (!(a$max_degree %in% 1:3)) stop("max_degree must be 1, 2 or 3")
  a
}

op_linearity <- function(cols, args) {
  a <- lin_args(args)
  xn <- args$x; yn <- args$y
  by <- if (is.null(args$by) || identical(args$by, "")) NULL else args$by
  x <- num(cols[[xn]]); y <- num(cols[[yn]]); row <- seq_along(x) - 1L
  g <- if (is.null(by)) NULL else chr(cols[[by]])
  levels_by <- if (is.null(by)) NA_character_ else sort(unique(g[!is.na(g) & g != ""]))
  if (!is.null(by) && !length(levels_by)) stop(sprintf("'%s' has no non-missing levels", by))
  reports <- list()
  for (lv in levels_by) {
    sel <- if (is.null(by)) rep(TRUE, length(x)) else (!is.na(g) & g == lv)
    reports[[length(reports) + 1]] <- lin_report(x[sel], y[sel], row[sel], yn, xn, if (is.null(by)) NULL else lv, sum(sel), a)
  }
  good <- Filter(function(r) is.null(r$message), reports)
  if (!length(good)) stop(reports[[1]]$message)
  list(kind = "linearity", x = xn, y = yn, by = by, weighted = a$weighted, allowable_pct = a$allowable_pct, allowable_abs = a$allowable_abs,
       goal_cv = a$goal_cv, alpha = a$alpha, level = 1 - a$alpha, max_degree = a$max_degree, reports = reports,
       n = good[[1]]$n, best_degree = good[[1]]$best_degree, linear = good[[1]]$verdict$linear)
}

# Test-only: the same polynomials by R's lm, for the harness. Returns what the op's fit summaries hold.
op_linearity_lm_reference <- function(cols, args) {
  a <- lin_args(args)
  x <- num(cols[[args$x]]); y <- num(cols[[args$y]]); ok <- !is.na(x) & !is.na(y); x <- x[ok]; y <- y[ok]
  n <- length(y); L <- length(unique(x)); w <- if (a$weighted) 1 / (x * x) else rep(1, n)
  out <- list()
  for (d in seq_len(a$max_degree)) {
    if (L < d + 2 || n - (d + 1) < 1) next
    if (is.null(lin_wls(x / max(abs(x)), y, w, d))) next
    fit <- lm(y ~ poly(x, d, raw = TRUE), weights = w); sm <- summary(fit); co <- sm$coefficients
    out[[length(out) + 1]] <- list(degree = d, df = fit$df.residual, sse = sum(w * residuals(fit)^2), se_regression = sm$sigma,
      estimate = I(unname(co[, 1])), std_error = I(unname(co[, 2])), t_ratio = I(unname(co[, 3])), prob_t = I(unname(co[, 4])),
      fitted = I(unname(fitted(fit))))
  }
  list(kind = "linearity_lm_reference", fits = out)
}
