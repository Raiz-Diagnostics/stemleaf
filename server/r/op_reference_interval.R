# Stemleaf: Reference Interval (establishing or verifying a reference interval from healthy-subject results).
# Called by tools/reference_interval.mjs as op "reference_interval"; the JavaScript port is ui/kit-r-reference_interval.js and
# r/compare.mjs reference_interval proves the two agree (1e-9 relative), including the seeded bootstrap: one mulberry32
# generator written identically in both (copied from op_doe.R, never R's RNG).
#   args: y (measurement), by (nominal or null), central (0.95), ci_level (0.90), transform ("none", "log", "boxcox"),
#         boot (bootstrap replicates for the robust method, 0 or 50 to 5000, default 500), seed (default 20261109),
#         verify_lower, verify_upper (an existing interval to check the results against)
# Methods per report (complete values only; one report for all rows and one per level of `by`):
#   * Nonparametric: the lower and upper percentiles (default 2.5 and 97.5) by R's quantile(type = 6), the (n+1)p rule.
#     Confidence interval of each percentile from ranks: with B ~ Binomial(n, p), the interval is [x(l), x(u)] with l the
#     largest rank with P(B <= l-1) <= alpha/2 and u the smallest rank with P(B <= u-1) >= 1-alpha/2; an end that does not
#     exist for this n is NA and the report says how many results the ends need. The binomial terms are built by a log
#     recurrence (no lgamma) so both sides agree.
#   * Parametric: mean + z SD on the analysis scale (raw, log, or Box-Cox with lambda from the profile likelihood on the
#     grid -2 to 2 in steps of 0.1, first maximum; lambda = 0 is the log). The interval of each limit is the large-sample
#     approximation limit +/- t(1-alpha/2, n-1) s sqrt(1/n + z^2 / (2 (n-1))), back-transformed to the raw scale.
#   * Robust: Tukey biweight center (c = 6, iterated from the median with the MAD held fixed, at most 50 steps) and the
#     biweight midvariance scale (c = 9) on the analysis scale, limits center + z scale; confidence intervals from the
#     percentile bootstrap of the limits (lambda held fixed; resamples with floor(u n) + 1 from the seeded generator).
#   * Outliers, flagged and never removed: Tukey fences (quartiles by type 6, 1.5 IQR) and the Dixon-Reed one-third rule
#     (the gap to the nearest value at each end against the range, flagged at 1/3 or more).
#   * Partition by `by`: Harris-Boyd style z between each pair of groups on the analysis scale with the pooled lambda,
#     z* = 3 sqrt(mean(n1, n2) / 120), and the ratio of standard deviations against 1.5.
#   * Verification: counts of results outside a given interval with the exact binomial tail; for exactly 20 results the
#     common 2 / 4 rule.

RI_M32 <- 4294967296
ri_xor <- function(a, b) bitwXor(as.integer(a %/% 65536), as.integer(b %/% 65536)) * 65536 + bitwXor(as.integer(a %% 65536), as.integer(b %% 65536))
ri_or <- function(a, b) bitwOr(as.integer(a %/% 65536), as.integer(b %/% 65536)) * 65536 + bitwOr(as.integer(a %% 65536), as.integer(b %% 65536))
ri_imul <- function(a, b) {
  ah <- a %/% 65536; al <- a %% 65536; bh <- b %/% 65536; bl <- b %% 65536
  (((ah * bl + al * bh) %% 65536) * 65536 + al * bl) %% RI_M32
}
ri_rng <- function(seed) {
  st <- seed %% RI_M32
  function() {
    st <<- (st + 1831565813) %% RI_M32
    a <- ri_xor(st, st %/% 32768)
    t <- ri_imul(a, ri_or(st, 1))
    b <- ri_xor(t, t %/% 128)
    t <- ri_xor((t + ri_imul(b, ri_or(t, 61))) %% RI_M32, t)
    ri_xor(t, t %/% 16384) / RI_M32
  }
}

ri_q6 <- function(xs, p) unname(quantile(xs, p, type = 6))

# Binomial(n, p) probabilities for B = 0..n by a log recurrence.
ri_binom_pmf <- function(n, p) {
  lp <- numeric(n + 1)
  lp[1] <- n * log1p(-p)
  step <- log(p) - log1p(-p)
  if (n >= 1) for (k in 0:(n - 1)) lp[k + 2] <- lp[k + 1] + log((n - k) / (k + 1)) + step
  exp(lp)
}

ri_tf_apply <- function(x, tf) {
  if (tf$kind == "log") log(x) else if (tf$kind == "boxcox") { if (tf$lambda == 0) log(x) else (x^tf$lambda - 1) / tf$lambda } else x
}
ri_tf_inv <- function(v, tf) {
  if (is.na(v)) return(NA_real_)
  if (tf$kind == "log") exp(v)
  else if (tf$kind == "boxcox") { if (tf$lambda == 0) exp(v) else { t <- tf$lambda * v + 1; if (t > 0) t^(1 / tf$lambda) else NA_real_ } }
  else v
}

# Box-Cox lambda by the profile log likelihood on -2..2 by 0.1 (first maximum).
ri_boxcox <- function(x) {
  n <- length(x); slog <- sum(log(x)); lam <- (-20:20) / 10
  ll <- rep(NA_real_, length(lam))
  for (k in seq_along(lam)) {
    z <- if (lam[k] == 0) log(x) else (x^lam[k] - 1) / lam[k]
    v <- sum((z - mean(z))^2) / n
    if (v > 0) ll[k] <- -n / 2 * log(v) + (lam[k] - 1) * slog
  }
  if (all(is.na(ll))) return(NULL)
  best <- NA_integer_
  for (k in seq_along(lam)) if (!is.na(ll[k]) && (is.na(best) || ll[k] > ll[best] + 1e-12)) best <- k
  cut <- ll[best] - qchisq(0.95, 1) / 2
  inside <- which(!is.na(ll) & ll >= cut)
  list(lambda = lam[best], loglik = ll[best], ci_lower = lam[min(inside)], ci_upper = lam[max(inside)], grid = I(lam), profile = I(ll))
}

# Tukey biweight center (c = 6) and midvariance scale (c = 9); NULL when the MAD is 0.
ri_biweight <- function(z) {
  n <- length(z); zs <- sort(z); med <- ri_q6(zs, 0.5); mad <- ri_q6(sort(abs(z - med)), 0.5)
  if (!(mad > 0)) return(NULL)
  m <- med
  for (it in 1:50) {
    u <- (z - m) / (6 * mad); w <- ifelse(abs(u) < 1, (1 - u * u)^2, 0)
    mn <- sum(w * z) / sum(w)
    done <- abs(mn - m) < 1e-10 * mad
    m <- mn
    if (done) break
  }
  u <- (z - m) / (9 * mad); inn <- abs(u) < 1
  num <- n * sum(((z - m)^2 * (1 - u * u)^4)[inn]); den <- sum(((1 - u * u) * (1 - 5 * u * u))[inn])
  if (!(abs(den) > 0)) return(NULL)
  list(center = m, scale = sqrt(num) / abs(den), median = med, mad = mad)
}

ri_nonparam <- function(xs, n, pl, pu, ci) {
  alpha <- 1 - ci
  one <- function(p) {
    h <- p * (n + 1); est <- ri_q6(xs, p)
    cum <- cumsum(ri_binom_pmf(n, p))[1:n]   # cum[j] = P(B <= j - 1) for j = 1..n
    l <- sum(cum <= alpha / 2); u <- which(cum >= 1 - alpha / 2)
    u <- if (length(u)) u[1] else NA_integer_
    lo <- if (l >= 1) xs[l] else NA_real_; hi <- if (!is.na(u)) xs[u] else NA_real_
    list(p = p, estimate = est, estimable = (h >= 1 && h <= n), lower_ci = lo, upper_ci = hi,
         lower_rank = if (l >= 1) l else NA_integer_, upper_rank = u,
         coverage = if (l >= 1 && !is.na(u)) cum[u] - cum[l] else NA_real_)
  }
  need <- ceiling(log(alpha / 2) / log(max(1 - pl, pu)))
  list(lower = one(pl), upper = one(pu), n_needed_for_ci = need, ci_available = (n >= need))
}

ri_report <- function(x, row, level, n_rows, a, tf) {
  ok <- !is.na(x); x <- x[ok]; row <- row[ok]; n <- length(x)
  rep <- list(level = level, n_rows = n_rows, n = n)
  if (n < 8) { rep$message <- sprintf("needs at least 8 results (found %d)", n); return(rep) }
  alpha <- 1 - a$ci_level; pl <- (1 - a$central) / 2; pu <- 1 - pl; zl <- qnorm(pl); zu <- qnorm(pu)
  xs <- sort(x); z <- ri_tf_apply(x, tf)
  rep$summary <- list(n = n, mean = mean(x), sd = sd(x), median = ri_q6(xs, 0.5), min = xs[1], max = xs[n])
  # outliers
  q1 <- ri_q6(xs, 0.25); q3 <- ri_q6(xs, 0.75); iqr <- q3 - q1; lof <- q1 - 1.5 * iqr; hif <- q3 + 1.5 * iqr
  tk <- x < lof | x > hif
  rng <- xs[n] - xs[1]
  dlo <- xs[2] - xs[1]; dhi <- xs[n] - xs[n - 1]
  drl <- rng > 0 && 3 * dlo >= rng; drh <- rng > 0 && 3 * dhi >= rng
  rep$outliers <- list(
    tukey = list(q1 = q1, q3 = q3, iqr = iqr, lower_fence = lof, upper_fence = hif, n_flagged = sum(tk), rows = I(as.integer(row[tk])), values = I(x[tk])),
    dixon_reed = list(range = rng,
      low = list(value = xs[1], gap = dlo, ratio = if (rng > 0) dlo / rng else NA_real_, flagged = drl),
      high = list(value = xs[n], gap = dhi, ratio = if (rng > 0) dhi / rng else NA_real_, flagged = drh)))
  # nonparametric
  np <- ri_nonparam(xs, n, pl, pu, a$ci_level)
  rep$nonparametric <- np
  # parametric on the analysis scale
  m <- mean(z); s <- sd(z); tq <- qt(1 - alpha / 2, n - 1)
  plim <- function(zq) {
    e <- m + zq * s; se <- s * sqrt(1 / n + zq^2 / (2 * (n - 1)))
    list(scale_estimate = e, estimate = ri_tf_inv(e, tf), ci_lower = ri_tf_inv(e - tq * se, tf), ci_upper = ri_tf_inv(e + tq * se, tf), std_error = se)
  }
  sw <- if (n >= 3 && n <= 5000 && (max(z) - min(z)) >= 1e-10) tryCatch(shapiro.test(z), error = function(e) NULL) else NULL
  rep$parametric <- list(mean = m, sd = s, lower = plim(zl), upper = plim(zu),
    shapiro = if (is.null(sw)) NULL else list(w = unname(sw$statistic), p = sw$p.value))
  # robust
  bw <- ri_biweight(z)
  if (is.null(bw)) {
    rep$robust <- list(message = "the biweight needs a MAD above 0 (more than half the values are identical)")
  } else {
    el <- bw$center + zl * bw$scale; eh <- bw$center + zu * bw$scale
    rob <- list(center = bw$center, scale = bw$scale, mad = bw$mad, lower = list(scale_estimate = el, estimate = ri_tf_inv(el, tf), ci_lower = NA_real_, ci_upper = NA_real_),
                upper = list(scale_estimate = eh, estimate = ri_tf_inv(eh, tf), ci_lower = NA_real_, ci_upper = NA_real_), boot_used = 0L, boot_valid = 0L)
    B <- a$boot_used
    if (B >= 50) {
      r <- ri_rng(a$seed); bl <- numeric(0); bh <- numeric(0); u <- numeric(n)
      for (b in seq_len(B)) {
        for (i in seq_len(n)) u[i] <- r()
        zb <- z[floor(u * n) + 1]
        w <- ri_biweight(zb)
        if (!is.null(w)) { bl <- c(bl, w$center + zl * w$scale); bh <- c(bh, w$center + zu * w$scale) }
      }
      rob$boot_used <- as.integer(B); rob$boot_valid <- length(bl)
      if (length(bl) >= 20) {
        sl <- sort(bl); sh <- sort(bh)
        rob$lower$ci_lower <- ri_tf_inv(ri_q6(sl, alpha / 2), tf); rob$lower$ci_upper <- ri_tf_inv(ri_q6(sl, 1 - alpha / 2), tf)
        rob$upper$ci_lower <- ri_tf_inv(ri_q6(sh, alpha / 2), tf); rob$upper$ci_upper <- ri_tf_inv(ri_q6(sh, 1 - alpha / 2), tf)
      }
    }
    rep$robust <- rob
  }
  # verification
  if (!is.null(a$verify_lower) || !is.null(a$verify_upper)) {
    both <- !is.null(a$verify_lower) && !is.null(a$verify_upper)
    lo_out <- if (is.null(a$verify_lower)) 0L else sum(x < a$verify_lower)
    hi_out <- if (is.null(a$verify_upper)) 0L else sum(x > a$verify_upper)
    k <- lo_out + hi_out
    pexp <- if (both) 1 - a$central else (1 - a$central) / 2
    pm <- ri_binom_pmf(n, pexp)
    ptail <- sum(pm[(k + 1):(n + 1)])
    rule <- NA_character_
    if (both && n == 20) rule <- if (k <= 2) "accept" else if (k <= 4) "test 20 more" else "reject"
    rep$verification <- list(lower = a$verify_lower, upper = a$verify_upper, n_below = lo_out, n_above = hi_out, n_outside = k,
      expected_fraction = pexp, expected_outside = n * pexp, p_tail = ptail, rule = rule)
  }
  rep$points <- list(x = I(as.numeric(x)), z = I(as.numeric(z)), row = I(as.integer(row)), tukey = I(as.integer(tk)))
  rep
}

ri_args <- function(args) {
  num1 <- function(v, d) if (is.null(v)) d else as.numeric(v)
  a <- list(central = num1(args$central, 0.95), ci_level = num1(args$ci_level, 0.90), transform = if (is.null(args$transform)) "none" else as.character(args$transform),
            boot = as.integer(num1(args$boot, 200)), seed = num1(args$seed, 20261109),
            verify_lower = if (is.null(args$verify_lower)) NULL else as.numeric(args$verify_lower),
            verify_upper = if (is.null(args$verify_upper)) NULL else as.numeric(args$verify_upper))
  if (!is.finite(a$central) || a$central < 0.5 || a$central > 0.999) stop("central must be between 0.5 and 0.999")
  if (!is.finite(a$ci_level) || a$ci_level < 0.5 || a$ci_level > 0.999) stop("ci_level must be between 0.5 and 0.999")
  if (!(a$transform %in% c("none", "log", "boxcox"))) stop("transform must be none, log or boxcox")
  if (is.na(a$boot) || !(a$boot == 0 || (a$boot >= 50 && a$boot <= 5000))) stop("boot must be 0 or between 50 and 5000")
  if (!is.finite(a$seed) || a$seed < 0 || a$seed > 4294967295 || a$seed != floor(a$seed)) stop("seed must be an integer from 0 to 4294967295")
  if (!is.null(a$verify_lower) && !is.finite(a$verify_lower)) stop("verify_lower must be a number")
  if (!is.null(a$verify_upper) && !is.finite(a$verify_upper)) stop("verify_upper must be a number")
  if (!is.null(a$verify_lower) && !is.null(a$verify_upper) && a$verify_lower >= a$verify_upper) stop("verify_lower must be below verify_upper")
  a
}

ri_partition <- function(groups, tf, a) {
  # groups: list of list(level, z); pairwise Harris-Boyd style comparison on the analysis scale
  pairs <- list(); flagged <- character(0)
  g <- Filter(function(q) length(q$z) >= 2, groups)
  if (length(g) >= 2) for (i in 1:(length(g) - 1)) for (j in (i + 1):length(g)) {
    z1 <- g[[i]]$z; z2 <- g[[j]]$z; n1 <- length(z1); n2 <- length(z2)
    s1 <- sd(z1); s2 <- sd(z2); se <- sqrt(s1^2 / n1 + s2^2 / n2)
    zz <- if (se > 0) (mean(z1) - mean(z2)) / se else NA_real_
    zstar <- 3 * sqrt((n1 + n2) / 2 / 120)
    ratio <- if (min(s1, s2) > 0) max(s1, s2) / min(s1, s2) else NA_real_
    fz <- !is.na(zz) && abs(zz) > zstar; fr <- !is.na(ratio) && ratio >= 1.5
    pairs[[length(pairs) + 1]] <- list(a = g[[i]]$level, b = g[[j]]$level, n_a = n1, n_b = n2, mean_a = mean(z1), mean_b = mean(z2), sd_a = s1, sd_b = s2,
      z = zz, z_critical = zstar, sd_ratio = ratio, flag_z = fz, flag_sd = fr, partition = (fz || fr))
    if (fz || fr) flagged <- c(flagged, paste0(g[[i]]$level, " and ", g[[j]]$level))
  }
  small <- vapply(groups, function(q) length(q$z) < 40, logical(1))
  list(pairs = pairs, any_partition = length(flagged) > 0, flagged = I(as.character(flagged)), small_groups = I(as.character(vapply(groups[small], function(q) q$level, character(1)))))
}

op_reference_interval <- function(cols, args) {
  a <- ri_args(args)
  yn <- args$y; by <- if (is.null(args$by) || identical(args$by, "")) NULL else args$by
  x <- num(cols[[yn]]); row <- seq_along(x) - 1L
  g <- if (is.null(by)) NULL else chr(cols[[by]])
  nn <- sum(!is.na(x))
  if (nn < 8) stop(sprintf("needs at least 8 results (found %d)", nn))
  if (a$transform != "none" && any(!is.na(x) & x <= 0)) stop(sprintf("transform %s needs every value above 0 (found %d at or below 0)", a$transform, sum(!is.na(x) & x <= 0)))
  tf <- list(kind = a$transform, lambda = NA_real_)
  bc <- NULL
  if (a$transform == "boxcox") {
    bc <- ri_boxcox(x[!is.na(x)]); if (is.null(bc)) stop("the Box-Cox profile is undefined (the values are constant)")
    tf$lambda <- bc$lambda
  }
  cap <- 100000
  bu <- if (a$boot == 0) 0L else as.integer(min(a$boot, floor(cap / nn)))
  a$boot_used <- bu
  notes <- character(0)
  if (a$boot > 0 && bu < 50) { notes <- c(notes, "too many results for the bootstrap cap: robust limits are given without bootstrap intervals"); a$boot_used <- 0L }
  else if (a$boot > 0 && bu < a$boot) notes <- c(notes, sprintf("bootstrap replicates lowered from %d to %d (cap of 100000 draws per report)", a$boot, bu))
  reports <- list(ri_report(x, row, NULL, length(x), a, tf))
  levels_by <- NULL
  if (!is.null(by)) {
    levels_by <- sort(unique(g[!is.na(g) & g != ""]))
    if (!length(levels_by)) stop(sprintf("'%s' has no non-missing levels", by))
    if (length(levels_by) > 6) stop(sprintf("'%s' has more than 6 levels; pick a column with fewer", by))
    for (lv in levels_by) { sel <- !is.na(g) & g == lv; reports[[length(reports) + 1]] <- ri_report(x[sel], row[sel], lv, sum(sel), a, tf) }
  }
  if (!is.null(reports[[1]]$message)) stop(reports[[1]]$message)
  partition <- NULL
  if (!is.null(by) && length(levels_by) >= 2) {
    groups <- lapply(levels_by, function(lv) { sel <- !is.na(g) & g == lv & !is.na(x); list(level = lv, z = ri_tf_apply(x[sel], tf)) })
    partition <- ri_partition(groups, tf, a)
  }
  list(kind = "reference_interval", y = yn, by = by, central = a$central, ci_level = a$ci_level, transform = a$transform, lambda = tf$lambda,
       boxcox = if (is.null(bc)) NULL else list(lambda = bc$lambda, ci_lower = bc$ci_lower, ci_upper = bc$ci_upper, grid = bc$grid, profile = bc$profile),
       boot = a$boot, boot_used = a$boot_used, seed = a$seed, notes = I(as.character(notes)), reports = reports, partition = partition, n = reports[[1]]$n)
}

# Test-only: the same headline numbers by base R's own functions (quantile, pbinom, qnorm, shapiro.test, MASS::boxcox when
# installed), for the harness `base` check. Overall report only.
op_reference_interval_base_reference <- function(cols, args) {
  a <- ri_args(args); x <- num(cols[[args$y]]); x <- x[!is.na(x)]; n <- length(x)
  pl <- (1 - a$central) / 2; pu <- 1 - pl; alpha <- 1 - a$ci_level
  rk <- function(p) {
    l <- 0; for (j in 1:n) if (pbinom(j - 1, n, p) <= alpha / 2) l <- j
    u <- NA_integer_; for (j in 1:n) if (pbinom(j - 1, n, p) >= 1 - alpha / 2) { u <- j; break }
    list(estimate = unname(quantile(x, p, type = 6)), lower_rank = if (l >= 1) l else NA_integer_, upper_rank = u)
  }
  out <- list(kind = "reference_interval_base_reference", lower = rk(pl), upper = rk(pu))
  z <- x; lam <- NA_real_
  if (a$transform == "log") z <- log(x)
  if (a$transform == "boxcox") {
    if (requireNamespace("MASS", quietly = TRUE)) {
      bc <- MASS::boxcox(x ~ 1, data = data.frame(x = x), lambda = seq(-2, 2, by = 0.1), plotit = FALSE)
      lam <- bc$x[which.max(bc$y)]
    }
    out$lambda <- lam
    z <- if (is.na(lam)) NULL else if (abs(lam) < 1e-12) log(x) else (x^lam - 1) / lam
  }
  if (!is.null(z)) {
    inv <- function(v) if (a$transform == "log") exp(v) else if (a$transform == "boxcox") { if (abs(lam) < 1e-12) exp(v) else (lam * v + 1)^(1 / lam) } else v
    out$param_lower <- inv(mean(z) + qnorm(pl) * sd(z)); out$param_upper <- inv(mean(z) + qnorm(pu) * sd(z))
    if (n >= 3 && n <= 5000 && diff(range(z)) >= 1e-10) out$shapiro_p <- shapiro.test(z)$p.value
  }
  if (!is.null(a$verify_lower) || !is.null(a$verify_upper)) {
    both <- !is.null(a$verify_lower) && !is.null(a$verify_upper)
    k <- (if (is.null(a$verify_lower)) 0 else sum(x < a$verify_lower)) + (if (is.null(a$verify_upper)) 0 else sum(x > a$verify_upper))
    out$n_outside <- k; out$p_tail <- if (k == 0) 1 else pbinom(k - 1, n, if (both) 1 - a$central else (1 - a$central) / 2, lower.tail = FALSE)
  }
  out
}
