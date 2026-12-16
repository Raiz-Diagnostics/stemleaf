# Stemleaf: Matched Pairs plus the method-comparison extras a diagnostics lab needs.
# Called by tools/matched_pairs.mjs as op "matched_pairs"; the JavaScript port is ui/kit-r-matched_pairs.js and
# r/compare.mjs matched_pairs proves the two agree.
#   args: pairs = [{y1, y2}, ...] (or y1 and y2), by (column name or null), options (ids), alpha (default 0.05),
#         deming_ratio (variance of the Y2 error over the variance of the Y1 error, default 1),
#         limit_multiplier (Bland-Altman limits are bias +/- this many SD; default 1.96, 2 for the 1986 convention)
#   options: bland_altman, ba_percent (percentage differences; implies bland_altman), passing_bablok, deming,
#            scatter, pairs_plot (frame only, nothing extra is computed)
# Per pair and by level, complete rows only. Difference d = Y2 - Y1 (the convention used here), mean m = (Y1 + Y2) / 2.
# Each report carries row = 0-based positions in the rows handed to the op (the kept rows), so the points link to
# the Rows panel and to the other plots.

mp_zlimit <- 1.96   # Bland and Altman limits of agreement use the rounded 1.96 unless limit_multiplier says otherwise
mp_pb_max <- 3000   # Passing-Bablok pairs: 3000 pairs rank 4.5 million slopes (measured, see docs/validation-published.md)

# Exact binomial test with p = 1/2, through R's binom.test (two-sided: probabilities not exceeding the observed).
mp_sign_test <- function(d) {
  npos <- sum(d > 0); nneg <- sum(d < 0); nzero <- sum(d == 0); n <- npos + nneg
  if (n < 1) return(list(message = "every difference is zero; the sign test is not defined", n_zero = nzero))
  bt <- function(alt) binom.test(npos, n, 0.5, alternative = alt)$p.value
  list(n_positive = npos, n_negative = nneg, n_zero = nzero, n = n, m = (npos - nneg) / 2,
       prob_two = bt("two.sided"), prob_gt = bt("greater"), prob_lt = bt("less"))
}

mp_signed_rank <- function(d) {
  d <- d[d != 0]; nz <- length(d)
  if (nz < 1) return(list(message = "every difference is zero; the signed-rank test is not defined"))
  r <- rank(abs(d)); tplus <- sum(r[d > 0]); exact <- nz < 50 && length(unique(abs(d))) == nz
  pw <- function(alt) suppressWarnings(wilcox.test(d, mu = 0, alternative = alt, exact = exact)$p.value)
  list(statistic = tplus - nz * (nz + 1) / 4, prob_two = pw("two.sided"), prob_gt = pw("greater"), prob_lt = pw("less"),
       exact = exact, n = nz)
}

# Bland and Altman (1986, 1999): bias, limits of agreement bias +/- zl SD (zl = limit_multiplier: 1.96 by default, 2 is the
# 1986 convention), and confidence limits for each; the standard error of a limit uses the same zl.
mp_bland_altman <- function(d, alpha, zl = mp_zlimit) {
  n <- length(d); b <- mean(d); s <- sd(d)
  if (n < 3) return(list(message = "Bland-Altman limits need at least 3 pairs"))
  tq <- qt(1 - alpha / 2, n - 1)
  se_bias <- s / sqrt(n)
  se_lim <- s * sqrt(1 / n + zl^2 / (2 * (n - 1)))
  lo <- b - zl * s; hi <- b + zl * s
  list(n = n, bias = b, sd = s, z = zl, level = 1 - alpha,
       bias_se = se_bias, bias_lower = b - tq * se_bias, bias_upper = b + tq * se_bias,
       lower_limit = lo, lower_se = se_lim, lower_limit_lower = lo - tq * se_lim, lower_limit_upper = lo + tq * se_lim,
       upper_limit = hi, upper_se = se_lim, upper_limit_lower = hi - tq * se_lim, upper_limit_upper = hi + tq * se_lim)
}

# Passing and Bablok (1983): slope = median of the pairwise slopes shifted by K (slopes below -1), intercept =
# median of y - b x, limits from the ranked slopes. Pairs with equal Y1 and slopes of exactly -1 are left out.
# The cusum linearity test is not implemented.
mp_passing_bablok <- function(x, y, alpha) {
  n <- length(x)
  if (n > mp_pb_max) return(list(message = sprintf("Passing-Bablok is limited to %d pairs (it ranks all n(n-1)/2 pairwise slopes, %.1f million at the limit); use a subset or turn it off", mp_pb_max, mp_pb_max * (mp_pb_max - 1) / 2e6)))
  s <- numeric(n * (n - 1) / 2); k <- 0   # preallocated: growing the vector with c() is quadratic in the number of slopes
  for (i in seq_len(n - 1)) {
    j <- (i + 1):n; dx <- x[j] - x[i]; dy <- y[j] - y[i]
    keep <- dx != 0; m <- sum(keep)
    if (m > 0) { s[(k + 1):(k + m)] <- dy[keep] / dx[keep]; k <- k + m }
  }
  s <- s[seq_len(k)]
  s <- s[s != -1]
  N <- length(s)
  if (N < 1) return(list(message = "Passing-Bablok needs at least one pair with different Y1 values"))
  s <- sort(s)
  K <- sum(s < -1)
  at <- function(k) if (k >= 1 && k <= N) s[k] else NA_real_
  b <- if (N %% 2 == 1) at((N + 1) / 2 + K) else (at(N / 2 + K) + at(N / 2 + K + 1)) / 2
  if (is.na(b)) return(list(message = "the shifted median is undefined (more than half of the slopes are below -1)", n_slopes = N, k = K))
  a <- median(y - b * x)
  C <- qnorm(1 - alpha / 2) * sqrt(n * (n - 1) * (2 * n + 5) / 18)
  M1 <- round((N - C) / 2); M2 <- N - M1 + 1   # R's round is half to even
  i_lo <- M1 + K; i_hi <- M2 + K
  clamped <- i_lo < 1 || i_hi > N
  i_lo <- min(max(i_lo, 1), N); i_hi <- min(max(i_hi, 1), N)
  bl <- s[i_lo]; bu <- s[i_hi]
  al <- median(y - bu * x); au <- median(y - bl * x)
  list(n = n, n_slopes = N, k = K, level = 1 - alpha, slope = b, slope_lower = bl, slope_upper = bu,
       intercept = a, intercept_lower = al, intercept_upper = au,
       ci_clamped = clamped, slope_includes_1 = (bl <= 1 && bu >= 1), intercept_includes_0 = (al <= 0 && au >= 0))
}

# Deming regression (error variance ratio delta = var(error in Y2) / var(error in Y1); 1 is the orthogonal fit of
# op_fit_extra.R), with jackknife standard errors and t limits on n - 2 degrees of freedom.
mp_deming_slope <- function(x, y, delta) {
  sxx <- var(x); syy <- var(y); sxy <- cov(x, y)
  (syy - delta * sxx + sqrt((syy - delta * sxx)^2 + 4 * delta * sxy^2)) / (2 * sxy)
}
mp_deming <- function(x, y, delta, alpha) {
  n <- length(x)
  if (n < 3) return(list(message = "Deming regression needs at least 3 pairs"))
  if (n > 5000) return(list(message = "Deming regression with jackknife limits is limited to 5000 pairs (it refits the line once per pair); use a subset or turn it off"))
  if (var(x) == 0 || var(y) == 0 || cov(x, y) == 0) return(list(message = "Deming regression needs variation in both columns and a nonzero covariance"))
  b <- mp_deming_slope(x, y, delta); a <- mean(y) - b * mean(x)
  jb <- numeric(n); ja <- numeric(n)
  for (i in seq_len(n)) { bi <- mp_deming_slope(x[-i], y[-i], delta); jb[i] <- bi; ja[i] <- mean(y[-i]) - bi * mean(x[-i]) }
  se_b <- sd(n * b - (n - 1) * jb) / sqrt(n); se_a <- sd(n * a - (n - 1) * ja) / sqrt(n)
  tq <- qt(1 - alpha / 2, n - 2)
  bl <- b - tq * se_b; bu <- b + tq * se_b; al <- a - tq * se_a; au <- a + tq * se_a
  list(n = n, ratio = delta, level = 1 - alpha, slope = b, slope_se = se_b, slope_lower = bl, slope_upper = bu,
       intercept = a, intercept_se = se_a, intercept_lower = al, intercept_upper = au,
       slope_includes_1 = (bl <= 1 && bu >= 1), intercept_includes_0 = (al <= 0 && au >= 0))
}

# Ordinary least squares of Y2 on Y1 (the scatter option's regression line).
mp_ols <- function(x, y, alpha) {
  n <- length(x)
  if (n < 3) return(list(message = "the regression line needs at least 3 pairs"))
  mx <- mean(x); my <- mean(y); sxx <- sum((x - mx)^2); sxy <- sum((x - mx) * (y - my)); syy <- sum((y - my)^2)
  if (sxx == 0) return(list(message = "Y1 is constant; no regression line"))
  b <- sxy / sxx; a <- my - b * mx; rss <- sum((y - a - b * x)^2); sigma <- sqrt(rss / (n - 2))
  se_b <- sigma / sqrt(sxx); se_a <- sigma * sqrt(1 / n + mx^2 / sxx); tq <- qt(1 - alpha / 2, n - 2)
  list(n = n, intercept = a, slope = b, intercept_se = se_a, slope_se = se_b, slope_lower = b - tq * se_b, slope_upper = b + tq * se_b,
       intercept_lower = a - tq * se_a, intercept_upper = a + tq * se_a, rsquare = if (syy > 0) 1 - rss / syy else NA_real_, rmse = sigma)
}

mp_arr <- function(v) I(as.numeric(unname(v)))

mp_report <- function(y1, y2, row, n1, n2, level, n_rows, opts, alpha, delta, zl = mp_zlimit) {
  ok <- !is.na(y1) & !is.na(y2); y1 <- y1[ok]; y2 <- y2[ok]; row <- row[ok]; n <- length(y1)
  rep <- list(y1 = n1, y2 = n2, level = level, n_rows = n_rows, n = n)
  if (n < 2) { rep$message <- sprintf("fewer than 2 complete pairs (%d)", n); return(rep) }
  d <- y2 - y1; m <- (y1 + y2) / 2
  md <- mean(d); sdd <- sd(d); se <- sdd / sqrt(n); df <- n - 1; tq <- qt(1 - alpha / 2, df)
  tr <- md / se
  rep$points <- list(y1 = mp_arr(y1), y2 = mp_arr(y2), mean = mp_arr(m), diff = mp_arr(d), row = I(as.integer(row)))
  rep$difference <- list(mean_y1 = mean(y1), mean_y2 = mean(y2), mean_difference = md, sd_difference = sdd, std_error = se,
    lower = md - tq * se, upper = md + tq * se, level = 1 - alpha, n = n,
    correlation = suppressWarnings(cor(y1, y2)), t_ratio = tr, df = df,
    prob_t = 2 * pt(-abs(tr), df), prob_gt = pt(tr, df, lower.tail = FALSE), prob_lt = pt(tr, df))
  rep$plot <- list(mean_diff = md, ci_lower = md - tq * se, ci_upper = md + tq * se, reference = 0)
  rep$signed_rank <- mp_signed_rank(d)
  rep$sign_test <- mp_sign_test(d)
  if ("bland_altman" %in% opts || "ba_percent" %in% opts) {
    rep$bland_altman <- mp_bland_altman(d, alpha, zl)
    if ("ba_percent" %in% opts) {
      k <- m != 0; dp <- 100 * d[k] / m[k]
      pc <- mp_bland_altman(dp, alpha, zl)
      pc$points <- list(mean = mp_arr(m[k]), diff = mp_arr(dp), row = I(as.integer(row[k])))
      pc$n_dropped <- n - sum(k)
      rep$bland_altman_percent <- pc
    }
  }
  if ("passing_bablok" %in% opts) rep$passing_bablok <- mp_passing_bablok(y1, y2, alpha)
  if ("deming" %in% opts) rep$deming <- mp_deming(y1, y2, delta, alpha)
  if ("scatter" %in% opts) rep$scatter <- list(identity = list(min = min(y1, y2), max = max(y1, y2)), ols = mp_ols(y1, y2, alpha))
  rep
}

op_matched_pairs <- function(cols, args) {
  alpha <- if (is.null(args$alpha)) 0.05 else as.numeric(args$alpha)
  if (!is.finite(alpha) || alpha <= 0 || alpha >= 1) stop("alpha must be between 0 and 1")
  delta <- if (is.null(args$deming_ratio)) 1 else as.numeric(args$deming_ratio)
  if (!is.finite(delta) || delta <= 0) stop("deming_ratio must be positive")
  zl <- if (is.null(args$limit_multiplier)) mp_zlimit else as.numeric(args$limit_multiplier)
  if (!is.finite(zl) || zl < 1 || zl > 3) stop("limit_multiplier must be between 1 and 3 (1.96 or 2 are the usual choices)")
  opts <- unlist(args$options); if (is.null(opts)) opts <- character(0)
  prs <- args$pairs
  if (is.null(prs) || !length(prs)) prs <- list(list(y1 = args$y1, y2 = args$y2))
  by <- if (is.null(args$by) || identical(args$by, "")) NULL else args$by
  g <- if (is.null(by)) NULL else chr(cols[[by]])
  levels_by <- if (is.null(by)) NA_character_ else sort(unique(g[!is.na(g) & g != ""]))
  if (!is.null(by) && !length(levels_by)) stop(sprintf("'%s' has no non-missing levels", by))
  reports <- list()
  for (p in prs) {
    y1 <- num(cols[[p$y1]]); y2 <- num(cols[[p$y2]]); row <- seq_along(y1) - 1L
    for (lv in levels_by) {
      sel <- if (is.null(by)) rep(TRUE, length(y1)) else (!is.na(g) & g == lv)
      reports[[length(reports) + 1]] <- mp_report(y1[sel], y2[sel], row[sel], p$y1, p$y2, if (is.null(by)) NULL else lv, sum(sel), opts, alpha, delta, zl)
    }
  }
  good <- Filter(function(r) is.null(r$message), reports)
  if (!length(good)) stop(reports[[1]]$message)
  list(kind = "matched_pairs", by = by, options = I(as.character(opts)), alpha = alpha, level = 1 - alpha, deming_ratio = delta, limit_multiplier = zl,
       reports = reports, mean_difference = good[[1]]$difference$mean_difference, correlation = good[[1]]$difference$correlation, n = good[[1]]$n)
}
