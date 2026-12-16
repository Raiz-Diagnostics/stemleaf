# Stemleaf: Sample Size and Power (with the calculators a diagnostics lab plans with).
# One op, one calculator per call (args$calc), solving for one of n, power or the effect (args$solve). No table is used.
# The JavaScript port is ui/kit-r-sample_size.js; r/compare.mjs sample_size proves the two agree (1e-9 relative).
#
# Calculators: mean1 (one-sample t), paired (paired t), mean2 (two-sample t, pooled or Welch, unequal allocation),
# anova (k groups, noncentral F), prop1 (one proportion, exact binomial or normal), prop2 (two proportions, normal),
# tost (equivalence or noninferiority of two means), diag_ci (n for a confidence-interval half-width on sensitivity or
# specificity, Wilson or Clopper-Pearson), diag_test (n to show sensitivity above a threshold), sd_ci (precision of an
# SD or CV estimate, chi-square interval), corr (correlation, Fisher z).
#
# Conventions shared by both implementations (the same arithmetic, step for step):
#   * Noncentral t is base R's pt(ncp =) (Lenth's AS 243); the JavaScript side is kit-r-doe.js's pnt, a port of the same
#     C code. Noncentral F is pf(ncp =): R's pnbeta (AS 226 with R84), ported as pnbetaRaw in the JavaScript file.
#   * Roots (the n or effect that gives a requested power) come from Brent's zeroin, which is what uniroot() runs
#     (R_zeroin2); the JavaScript side is the same iteration (R.algo.zeroin, kit-r-fit.js). tol = 1e-12 absolute.
#     The bracket start and the doubling that widens it are fixed rules written identically below.
#   * n is solved as a continuous root (n_exact, fractional degrees of freedom allowed, as power.t.test does) and
#     reported as n = ceiling(n_exact), so the stated n always reaches the power. The exact binomial test has no
#     continuous n: n is the smallest whole n whose power reaches the target (first crossing; the power of an exact
#     test is a sawtooth in n, so a few larger n can fall below the target again).
#   * Two-sided power adds the far tail unless strict = FALSE (R's power.t.test default ignores it).
#   * A one-sided power assumes the effect lies in the direction of the test. Effects are used as absolute values.
#   * Rounding for curve grids is floor(x + 0.5) on both sides (never R's round half to even).

SS_CALCS <- c("mean1", "paired", "mean2", "anova", "prop1", "prop2", "tost", "diag_ci", "diag_test", "sd_ci", "corr")
SS_NMAX <- 1e7

ss_nz <- function(x, d) if (is.null(x)) d else x
ss_chk <- function(ok, msg) if (!isTRUE(ok)) stop(msg, call. = FALSE)
ss_rnd <- function(x) floor(x + 0.5)
ss_zeroin <- function(f, lo, hi) uniroot(f, c(lo, hi), tol = 1e-12, maxiter = 1000)$root

# ---- distributions --------------------------------------------------------------------------------------------------
ss_tpow <- function(ncp, nu, alpha, sides, strict) {
  qu <- qt(1 - alpha / sides, nu)
  p <- pt(qu, nu, ncp = ncp, lower.tail = FALSE)
  if (strict && sides == 2) p <- p + pt(-qu, nu, ncp = ncp, lower.tail = TRUE)
  p
}
# near tail and (optionally) far tail of a z test whose statistic has mean m (in standard errors under the null scale s0)
# and standard deviation ratio s1 / s0: power = Phi((m - z s0) / s1) + Phi((-m - z s0) / s1)
ss_zpow <- function(m, s0, s1, z, far) {
  p <- pnorm((m - z * s0) / s1)
  if (far) p <- p + pnorm((-m - z * s0) / s1)
  p
}
ss_pbinom_upper <- function(k, n, p) if (k <= 0) 1 else if (k > n) 0 else pbeta(p, k, n - k + 1)
ss_pbinom_lower <- function(k, n, p) if (k < 0) 0 else if (k >= n) 1 else pbeta(1 - p, n - k, k + 1)
ss_crit_upper <- function(n, p0, a) {   # smallest k in 0..n+1 with P(X >= k) <= a
  lo <- 0; hi <- n + 1
  while (hi - lo > 1) { mid <- floor((lo + hi) / 2); if (ss_pbinom_upper(mid, n, p0) <= a) hi <- mid else lo <- mid }
  hi
}
ss_crit_lower <- function(n, p0, a) {   # largest k in -1..n with P(X <= k) <= a
  lo <- -1; hi <- n
  while (hi - lo > 1) { mid <- floor((lo + hi) / 2); if (ss_pbinom_lower(mid, n, p0) <= a) lo <- mid else hi <- mid }
  lo
}
ss_exact <- function(n, p0, p1, up, alpha, sides, strict) {
  if (sides == 1) {
    if (up) { cu <- ss_crit_upper(n, p0, alpha); return(list(power = ss_pbinom_upper(cu, n, p1), size = ss_pbinom_upper(cu, n, p0), cu = cu, cl = NULL)) }
    cl <- ss_crit_lower(n, p0, alpha)
    return(list(power = ss_pbinom_lower(cl, n, p1), size = ss_pbinom_lower(cl, n, p0), cu = NULL, cl = cl))
  }
  cu <- ss_crit_upper(n, p0, alpha / 2); cl <- ss_crit_lower(n, p0, alpha / 2)
  pu <- ss_pbinom_upper(cu, n, p1); pl <- ss_pbinom_lower(cl, n, p1)
  list(power = if (strict) pu + pl else if (up) pu else pl, size = ss_pbinom_upper(cu, n, p0) + ss_pbinom_lower(cl, n, p0), cu = cu, cl = cl)
}
# Wilson and Clopper-Pearson limits for an expected proportion p at (possibly fractional) n; x = p n is the expected count
ss_ci <- function(p, n, alpha, method) {
  if (method == "wilson") {
    z <- qnorm(1 - alpha / 2); z2 <- z * z
    ctr <- (p + z2 / (2 * n)) / (1 + z2 / n)
    hw <- z / (1 + z2 / n) * sqrt(p * (1 - p) / n + z2 / (4 * n * n))
    return(c(ctr - hw, ctr + hw))
  }
  x <- p * n
  lo <- if (x <= 0) 0 else qbeta(alpha / 2, x, n - x + 1)
  hi <- if (x >= n) 1 else qbeta(1 - alpha / 2, x + 1, n - x)
  c(lo, hi)
}
ss_chi_factors <- function(n, alpha, sides) {   # chi-square interval multipliers for an SD (or CV) estimated from n values
  nu <- n - 1
  if (sides == 2) c(sqrt(nu / qchisq(1 - alpha / 2, nu)), sqrt(nu / qchisq(alpha / 2, nu)))
  else c(0, sqrt(nu / qchisq(alpha, nu)))
}
ss_chi_width <- function(n, alpha, sides) { f <- ss_chi_factors(n, alpha, sides); if (sides == 2) (f[2] - f[1]) / 2 else f[2] - 1 }

# Noncentral F upper tail, by the noncentral beta mixture (pf with ncp)
ss_fpow <- function(n, k, d, sdw, alpha) {
  df1 <- k - 1; df2 <- k * (n - 1)
  lambda <- (k - 1) * n * (d / sdw) * (d / sdw)
  fc <- qf(1 - alpha, df1, df2)
  pf(fc, df1, df2, ncp = lambda, lower.tail = FALSE)
}

# Equivalence by two one-sided tests: exact power by integrating over the sampling distribution of the estimated SD.
#   power = integral over w of P(Dbar inside (-margin + q se u, margin - q se u)) * chi density(w), V = w^2, u = w / sqrt(nu)
# (Dbar normal, se = true standard error, q = t quantile). Composite Simpson, 4000 panels, w from max(0, sqrt(nu) - 10) up to
# min(sqrt(nu) + 10, the point where the interval closes). The density is written in w so that nu = 1 has no singularity.
ss_tost_eq <- function(se, nu, d, margin, alpha) {
  q <- qt(1 - alpha, nu)
  wstar <- sqrt(nu) * margin / (q * se)
  wlo <- max(0, sqrt(nu) - 10); whi <- min(sqrt(nu) + 10, wstar)
  if (!(whi > wlo)) return(0)
  N <- 4000; h <- (whi - wlo) / N
  w <- wlo + h * (0:N)
  u <- w / sqrt(nu)
  P <- pnorm((margin - d - q * se * u) / se) - pnorm((-margin - d + q * se * u) / se)
  P <- pmax(P, 0)
  lg <- lgamma(nu / 2)
  dens <- rep(0, N + 1)
  pos <- w > 0
  dens[pos] <- exp(log(2) + (nu - 1) * log(w[pos]) - w[pos] * w[pos] / 2 - (nu / 2) * log(2) - lg)
  if (!pos[1] && nu == 1) dens[1] <- exp(log(2) - 0.5 * log(2) - lg)
  g <- P * dens
  coef <- rep(c(2, 4), length.out = N + 1); coef[1] <- 1; coef[N + 1] <- 1
  h / 3 * sum(coef * g)
}

# ---- solvers --------------------------------------------------------------------------------------------------------
ss_solve_n <- function(pw, tg, nlo) {   # continuous n with pw(n) = tg, pw increasing in n
  f <- function(n) pw(n) - tg
  if (f(nlo) >= 0) return(nlo)
  hi <- max(nlo * 2, 16); k <- 0
  while (f(hi) < 0) { hi <- hi * 2; k <- k + 1; ss_chk(hi <= SS_NMAX, "the sample size needed is above 10 million; check the inputs") }
  ss_zeroin(f, nlo, hi)
}
ss_solve_e <- function(pe, tg, elo, estart, ecap) {   # effect e in (elo, ecap) with pe(e) = tg, pe increasing in e
  f <- function(e) pe(e) - tg
  ss_chk(f(elo) < 0, "the requested power is not above the power at no effect; ask for more than the alpha level")
  hi <- min(estart, ecap)
  while (f(hi) < 0) { ss_chk(hi < ecap, "the requested power cannot be reached at this n for any effect"); hi <- min(hi * 2, ecap) }
  ss_zeroin(f, elo, hi)
}
ss_scan_exact <- function(pwf, targets, cap = 20000) {   # first whole n with power >= each target
  res <- rep(NA_real_, length(targets))
  for (n in 1:cap) {
    pv <- pwf(n)
    for (i in seq_along(targets)) if (is.na(res[i]) && pv >= targets[i]) res[i] <- n
    if (!anyNA(res)) break
  }
  res
}
ss_grid <- function(a, b) {
  if (b - a <= 120) return(seq(a, b))
  unique(ss_rnd(a + (b - a) * (0:120) / 120))
}
ss_eff_grid <- function(lo, hi) lo + (hi - lo) * (0:40) / 40

dA <- function(v) as.list(v)

op_sample_size <- function(cols, args) {
  calc <- ss_nz(args$calc, "mean2")
  ss_chk(calc %in% SS_CALCS, "unknown calculator; use mean1, paired, mean2, anova, prop1, prop2, tost, diag_ci, diag_test, sd_ci or corr")
  solve <- ss_nz(args$solve, "n")
  ss_chk(solve %in% c("n", "power", "effect"), "solve must be n, power or effect")
  ci_calc <- calc %in% c("diag_ci", "sd_ci")
  ss_chk(!(ci_calc && solve == "power"), "this calculator solves for n or for the interval width; use solve n or effect")
  strict <- !identical(args$strict, FALSE)
  sides <- ss_nz(args$sides, 2); ss_chk(sides %in% c(1, 2), "sides must be 1 or 2")
  if (ci_calc) {
    conf <- ss_nz(args$confidence, 0.95); ss_chk(conf > 0.5 && conf < 1, "confidence must be between 0.5 and 1")
    alpha <- 1 - conf
  } else alpha <- ss_nz(args$alpha, 0.05)
  ss_chk(alpha > 0 && alpha < 0.5, "alpha must be between 0 and 0.5")
  target <- if (solve == "power" || ci_calc) NULL else ss_nz(args$power, 0.8)
  if (!is.null(target)) ss_chk(target > 0 && target < 1, "power must be between 0 and 1")
  n_in <- args$n
  if (solve != "n") { ss_chk(!is.null(n_in), "n is required when solving for power or the effect"); ss_chk(n_in >= 2 && n_in <= SS_NMAX, "n must be between 2 and 10 million") }
  ratio <- ss_nz(args$ratio, 1); ss_chk(ratio >= 0.1 && ratio <= 10, "ratio (n2 / n1) must be between 0.1 and 10")
  sdv <- args$sd
  need_sd <- calc %in% c("mean1", "paired", "mean2", "anova", "tost")
  if (need_sd) ss_chk(!is.null(sdv) && sdv > 0, "sd (the standard deviation of the measurement) is required and must be positive")
  dir <- if (identical(args$direction, "less")) -1 else 1
  S <- list()   # the calculator: pw(n, e, n2), nlo, effect bracket, labels
  pieces <- list()
  e0 <- NULL    # the effect in the calculator's own coordinate (what pw takes), when given
  two <- FALSE; n2f <- function(n) NA_real_
  extra <- list()

  if (calc %in% c("mean1", "paired")) {
    S$nlo <- 2; S$effect_name <- if (calc == "paired") "Mean difference to detect" else "Difference to detect"
    S$pw <- function(n, e, n2 = NULL) ss_tpow(sqrt(n) * e / sdv, n - 1, alpha, sides, strict)
    S$elo <- 1e-9 * sdv; S$estart <- sdv; S$ecap <- Inf; S$ecur <- 0
    if (solve != "effect") { ss_chk(!is.null(args$delta) && args$delta != 0, "delta (the difference to detect) is required and must not be zero"); e0 <- abs(args$delta) }
    S$method <- "Noncentral t (Lenth's AS 243, as R's pt with ncp); n is the number of subjects (pairs)"
    extra_fn <- function(n, e, n2) list(df = n - 1, ncp = sqrt(n) * e / sdv)
  } else if (calc == "mean2") {
    two <- TRUE; n2f <- function(n) ceiling(ratio * n)
    welch <- identical(args$variance, "welch"); sd2 <- ss_nz(args$sd2, sdv); ss_chk(sd2 > 0, "sd2 must be positive")
    if (!welch) sd2 <- sdv
    S$nlo <- max(2, 2 / ratio); S$effect_name <- "Difference in means to detect"
    mk <- function(n, n2) {
      if (!welch) return(list(nu = n + n2 - 2, se = sdv * sqrt(1 / n + 1 / n2)))
      v1 <- sdv * sdv / n; v2 <- sd2 * sd2 / n2
      list(nu = (v1 + v2) * (v1 + v2) / (v1 * v1 / (n - 1) + v2 * v2 / (n2 - 1)), se = sqrt(v1 + v2))
    }
    S$pw <- function(n, e, n2 = NULL) { if (is.null(n2)) n2 <- ratio * n; m <- mk(n, n2); ss_tpow(e / m$se, m$nu, alpha, sides, strict) }
    S$elo <- 1e-9 * sdv; S$estart <- sdv; S$ecap <- Inf; S$ecur <- 0
    if (solve != "effect") { ss_chk(!is.null(args$delta) && args$delta != 0, "delta (the difference to detect) is required and must not be zero"); e0 <- abs(args$delta) }
    S$method <- if (welch) "Noncentral t with Welch-Satterthwaite degrees of freedom from the planning SDs (an approximation)" else "Noncentral t, pooled variance (Lenth's AS 243, as R's pt with ncp)"
    extra_fn <- function(n, e, n2) { m <- mk(n, n2); list(df = m$nu, ncp = e / m$se) }
  } else if (calc == "anova") {
    k <- args$k; ss_chk(!is.null(k) && k >= 2 && k <= 50 && k == floor(k), "k (the number of groups) must be a whole number from 2 to 50")
    S$nlo <- 2; S$effect_name <- "SD of the group means"
    S$pw <- function(n, e, n2 = NULL) ss_fpow(n, k, e, sdv, alpha)
    S$elo <- 1e-9 * sdv; S$estart <- sdv; S$ecap <- Inf; S$ecur <- 0
    if (solve != "effect") { ss_chk(!is.null(args$delta) && args$delta > 0, "delta (the standard deviation of the group means, k - 1 divisor) is required and must be positive"); e0 <- args$delta }
    S$method <- "Noncentral F (R's pnbeta, AS 226 with R84); lambda = (k - 1) n delta^2 / sd^2 as in power.anova.test; n is per group"
    extra_fn <- function(n, e, n2) list(df = k - 1, df_error = k * (n - 1), ncp = (k - 1) * n * (e / sdv) * (e / sdv), cohen_f = e * sqrt((k - 1) / k) / sdv)
  } else if (calc %in% c("prop1", "diag_test")) {
    p0 <- args$p0; ss_chk(!is.null(p0) && p0 > 0 && p0 < 1, "p0 (the proportion under the null hypothesis) must be between 0 and 1")
    if (calc == "diag_test") { sides <- ss_nz(args$sides, 1); ss_chk(sides %in% c(1, 2), "sides must be 1 or 2") }
    exact <- !identical(args$method, "normal")
    S$nlo <- if (exact) 1 else 2; S$effect_name <- "Difference from the null proportion"
    if (solve != "effect") {
      ss_chk(!is.null(args$p1) && args$p1 > 0 && args$p1 < 1 && args$p1 != p0, "p1 (the true proportion) must be between 0 and 1 and differ from p0")
      dir <- if (args$p1 > p0) 1 else -1; e0 <- abs(args$p1 - p0)
    }
    z <- qnorm(1 - alpha / sides)
    S$pw <- if (exact) function(n, e, n2 = NULL) ss_exact(n, p0, p0 + dir * e, dir > 0, alpha, sides, strict)$power
            else function(n, e, n2 = NULL) { p1 <- p0 + dir * e; ss_zpow(e * sqrt(n), sqrt(p0 * (1 - p0)), sqrt(p1 * (1 - p1)), z, strict && sides == 2) }
    S$elo <- 1e-9; S$estart <- 0.05; S$ecap <- (if (dir > 0) 1 - p0 else p0) - 1e-9; S$ecur <- 0
    S$method <- if (exact) "Exact binomial test, equal-tail rejection region; power is the binomial probability of the region at p1" else "Normal approximation, variance p0 q0 under the null and p1 q1 under the alternative"
    S$exact <- exact
    extra_fn <- function(n, e, n2) { if (exact) { r <- ss_exact(n, p0, p0 + dir * e, dir > 0, alpha, sides, strict); list(crit_upper = r$cu, crit_lower = r$cl, size = r$size) } else list() }
    extra$p0 <- p0
  } else if (calc == "prop2") {
    two <- TRUE; n2f <- function(n) ceiling(ratio * n)
    p1 <- args$p1; ss_chk(!is.null(p1) && p1 > 0 && p1 < 1, "p1 (the proportion in group 1) must be between 0 and 1")
    S$nlo <- max(2, 2 / ratio); S$effect_name <- "Difference in proportions to detect"
    if (solve != "effect") {
      ss_chk(!is.null(args$p2) && args$p2 > 0 && args$p2 < 1 && args$p2 != p1, "p2 (the proportion in group 2) must be between 0 and 1 and differ from p1")
      dir <- if (args$p2 > p1) 1 else -1; e0 <- abs(args$p2 - p1)
    }
    z <- qnorm(1 - alpha / sides)
    S$pw <- function(n, e, n2 = NULL) {
      p2 <- p1 + dir * e; r <- if (is.null(n2)) ratio else n2 / n
      pbar <- (p1 + r * p2) / (1 + r)
      ss_zpow(e * sqrt(n), sqrt((1 + 1 / r) * pbar * (1 - pbar)), sqrt(p1 * (1 - p1) + p2 * (1 - p2) / r), z, strict && sides == 2)
    }
    S$elo <- 1e-9; S$estart <- 0.05; S$ecap <- (if (dir > 0) 1 - p1 else p1) - 1e-9; S$ecur <- 0
    S$method <- "Normal approximation, pooled variance under the null and unpooled under the alternative (as power.prop.test, with unequal allocation)"
    extra_fn <- function(n, e, n2) list()
    extra$p1 <- p1
  } else if (calc == "tost") {
    two <- identical(args$design, "paired") == FALSE; n2f <- function(n) if (two) ceiling(ratio * n) else NA_real_
    paired <- !two
    noninf <- identical(args$kind, "noninferiority")
    dtrue <- ss_nz(args$delta, 0)
    S$nlo <- if (paired) 2 else max(2, 2 / ratio); S$effect_name <- "Margin"
    se_nu <- function(n, n2) if (paired) list(se = sdv / sqrt(n), nu = n - 1) else list(se = sdv * sqrt(1 / n + 1 / n2), nu = n + n2 - 2)
    S$pw <- function(n, e, n2 = NULL) {
      if (is.null(n2)) n2 <- ratio * n
      m <- se_nu(n, n2)
      if (noninf) { q <- qt(1 - alpha, m$nu); return(pt(q, m$nu, ncp = (dtrue + e) / m$se, lower.tail = FALSE)) }
      ss_tost_eq(m$se, m$nu, dtrue, e, alpha)
    }
    S$elo <- (if (noninf) max(-dtrue, 0) else abs(dtrue)) + 1e-9 * sdv; S$estart <- 2 * sdv; S$ecap <- Inf; S$ecur <- S$elo
    if (solve != "effect") { ss_chk(!is.null(args$margin) && args$margin > 0, "margin (the equivalence or noninferiority margin) is required and must be positive"); e0 <- args$margin
      ss_chk(if (noninf) dtrue > -e0 else abs(dtrue) < e0, "the true difference must lie inside the margin") }
    S$method <- if (noninf) "One-sided t test against the margin: noncentral t power" else "Two one-sided t tests (TOST, Schuirmann 1987): power by numerical integration over the estimated SD (Simpson, 4000 panels); alpha is the level of each one-sided test"
    extra_fn <- function(n, e, n2) { m <- se_nu(n, n2); list(df = m$nu, se = m$se) }
    extra$true_difference <- dtrue; extra$kind <- if (noninf) "noninferiority" else "equivalence"
  } else if (calc == "corr") {
    r0 <- ss_nz(args$rho0, 0); ss_chk(r0 > -1 && r0 < 1, "rho0 must be between -1 and 1")
    S$nlo <- 4; S$effect_name <- "Correlation to detect"
    if (solve != "effect") { ss_chk(!is.null(args$rho) && args$rho > -1 && args$rho < 1 && args$rho != r0, "rho (the true correlation) must be between -1 and 1 and differ from rho0"); dir <- if (args$rho > r0) 1 else -1; e0 <- abs(atanh(args$rho) - atanh(r0)) }
    z <- qnorm(1 - alpha / sides)
    S$pw <- function(n, e, n2 = NULL) ss_zpow(e * sqrt(n - 3), 1, 1, z, strict && sides == 2)
    S$elo <- 1e-9; S$estart <- 0.1; S$ecap <- Inf; S$ecur <- 0
    S$method <- "Fisher z transformation: atanh(r) is approximately normal with SD 1 / sqrt(n - 3)"
    extra_fn <- function(n, e, n2) list(rho = tanh(atanh(r0) + dir * e))
    extra$rho0 <- r0
  } else if (calc == "diag_ci") {
    method <- ss_nz(args$ci_method, "wilson"); ss_chk(method %in% c("wilson", "clopper_pearson"), "ci_method must be wilson or clopper_pearson")
    pe <- args$p; ss_chk(!is.null(pe) && pe > 0 && pe < 1, "p (the expected sensitivity or specificity) must be between 0 and 1")
    S$nlo <- 2; S$effect_name <- "Half-width of the interval"
    width <- function(n) { ci <- ss_ci(pe, n, alpha, method); (ci[2] - ci[1]) / 2 }
    extra$p <- pe
  } else if (calc == "sd_ci") {
    sides <- ss_nz(args$ci_sides, 2); ss_chk(sides %in% c(1, 2), "ci_sides must be 1 (upper limit only) or 2")
    S$nlo <- 2; S$effect_name <- if (sides == 2) "Relative half-width of the interval" else "Relative excess of the upper limit"
    width <- function(n) ss_chi_width(n, alpha, sides)
  }

  # ---- confidence-interval calculators: width against n ----
  if (ci_calc) {
    h <- args$halfwidth
    if (solve == "n") {
      ss_chk(!is.null(h) && h > 0, "halfwidth (the target half-width) is required and must be positive")
      f <- function(n) width(n) - h
      hi <- 16; if (f(S$nlo) <= 0) n_exact <- S$nlo else { while (f(hi) > 0) { hi <- hi * 2; ss_chk(hi <= SS_NMAX, "the sample size needed is above 10 million; check the inputs") }; n_exact <- ss_zeroin(f, S$nlo, hi) }
      n1 <- ceiling(n_exact)
    } else { n_exact <- NULL; n1 <- n_in }
    wd <- width(n1)
    out <- list(calc = calc, solve = solve, method = if (calc == "diag_ci") (if (method == "wilson") "Wilson score interval at the expected proportion (x = p n, fractional)" else "Clopper-Pearson (beta quantile) interval at the expected count x = p n, fractional") else "Chi-square interval for a standard deviation (or a coefficient of variation) from n replicates",
      n = n1, n_exact = n_exact, n2 = NULL, effect = wd, effect_name = S$effect_name, power = NULL, target_power = NULL, alpha = alpha, confidence = 1 - alpha, sides = sides)
    if (calc == "diag_ci") {
      ci <- ss_ci(pe, n1, alpha, method); out$lower <- ci[1]; out$upper <- ci[2]; out$ci_method <- method; out$p <- pe
      prev <- args$prevalence
      if (!is.null(prev)) {
        ss_chk(prev > 0 && prev < 1, "prevalence must be between 0 and 1")
        pos <- !identical(args$target, "specificity")
        out$prevalence <- prev; out$total_subjects <- ceiling(n1 / (if (pos) prev else 1 - prev)); out$target <- if (pos) "sensitivity" else "specificity"
      }
    } else {
      f <- ss_chi_factors(n1, alpha, sides); out$factor_lower <- f[1]; out$factor_upper <- f[2]; out$df <- n1 - 1
    }
    rows <- lapply(c(0.5, 0.75, 1, 1.5, 2), function(m) { nn <- max(ceiling(S$nlo), ceiling(m * n1)); list(n = nn, width = width(nn)) })
    out$by_n <- rows
    a <- max(ceiling(S$nlo), floor(0.4 * n1)); b <- max(a + 4, ceiling(2 * n1)); xs <- ss_grid(a, b)
    out$curve_n <- list(x = dA(xs), y = dA(vapply(xs, width, numeric(1))), y_label = "Half-width", marker_x = n1, marker_y = wd, target_y = h)
    if (calc == "diag_ci") {
      ps <- 0.5 + (0.995 - 0.5) * (0:40) / 40
      out$curve_effect <- list(x = dA(ps), y = dA(vapply(ps, function(pp) { ci <- ss_ci(pp, n1, alpha, method); (ci[2] - ci[1]) / 2 }, numeric(1))), x_label = "Expected proportion", y_label = "Half-width", marker_x = pe, marker_y = wd, target_y = NULL)
    } else out$curve_effect <- NULL
    if (solve == "n") {
      tg <- c(0.5, 0.3, 0.2, 0.1, 0.05)
      if (calc == "diag_ci") tg <- c(0.15, 0.1, 0.075, 0.05, 0.025)
      out$by_target <- lapply(tg, function(t0) { ff <- function(n) width(n) - t0; if (ff(S$nlo) <= 0) nn <- S$nlo else { hi <- 16; while (ff(hi) > 0) hi <- hi * 2; nn <- ss_zeroin(ff, S$nlo, hi) }; list(target = t0, n = ceiling(nn)) })
    }
    return(out)
  }

  # ---- power calculators ----
  e_ref <- e0
  exact <- isTRUE(S$exact)
  if (solve == "n") {
    if (exact) {
      sc <- ss_scan_exact(function(n) S$pw(n, e0), c(target, 0.7, 0.8, 0.9, 0.95))
      ss_chk(!is.na(sc[1]), "no sample size up to 20000 reaches this power for the exact test; use the normal approximation or ask for less")
      n_exact <- sc[1]; n1 <- n_exact
    } else {
      n_exact <- ss_solve_n(function(n) S$pw(n, e0), target, S$nlo); n1 <- ceiling(n_exact)
    }
    n_ref <- n1
  } else { n_exact <- NULL; n1 <- n_in; if (exact) ss_chk(n1 == floor(n1), "n must be a whole number for the exact test"); n_ref <- n1 }
  n2 <- if (two) n2f(n1) else NA_real_
  if (solve == "effect") {
    pe <- function(e) S$pw(n1, e, if (two) n2 else NULL)
    e_ref <- ss_solve_e(pe, target, S$elo, S$estart, S$ecap)
  }
  pw_final <- S$pw(n1, e_ref, if (two) n2 else NULL)
  out <- list(calc = calc, solve = solve, method = S$method, n = n1, n_exact = n_exact, n2 = if (two) n2 else NULL, n_total = if (two) n1 + n2 else n1,
    power = pw_final, target_power = target, effect = e_ref, effect_name = S$effect_name, alpha = alpha, sides = sides, strict = strict)
  if (calc == "mean2") { out$ratio <- ratio; out$variance <- if (welch) "welch" else "pooled" }
  if (calc == "prop2" || calc == "tost") out$ratio <- ratio
  ex <- extra_fn(n1, e_ref, if (two) n2 else NULL); for (nm in names(ex)) out[[nm]] <- ex[[nm]]
  for (nm in names(extra)) out[[nm]] <- extra[[nm]]
  if (calc %in% c("prop1", "diag_test")) { out$p1 <- extra$p0 + dir * e_ref; out$direction <- if (dir > 0) "greater" else "less"; out$exact <- exact }
  if (calc == "prop2") { out$p2 <- extra$p1 + dir * e_ref; out$direction <- if (dir > 0) "greater" else "less" }
  if (calc == "corr") out$direction <- if (dir > 0) "greater" else "less"
  if (calc == "diag_test") {
    prev <- args$prevalence
    if (!is.null(prev)) {
      ss_chk(prev > 0 && prev < 1, "prevalence must be between 0 and 1")
      pos <- !identical(args$target, "specificity")
      out$prevalence <- prev; out$total_subjects <- ceiling(n1 / (if (pos) prev else 1 - prev)); out$target <- if (pos) "sensitivity" else "specificity"
    }
  }
  # power at neighbouring n
  pwn <- function(n) S$pw(n, e_ref, if (two) n2f(n) else NULL)
  out$by_n <- lapply(c(0.5, 0.75, 1, 1.5, 2), function(m) { nn <- max(ceiling(S$nlo), ceiling(m * n_ref)); list(n = nn, n2 = if (two) n2f(nn) else NULL, power = pwn(nn)) })
  if (solve == "n") {
    tgs <- c(0.7, 0.8, 0.9, 0.95)
    nn <- if (exact) sc[2:5] else vapply(tgs, function(t0) ceiling(ss_solve_n(function(n) S$pw(n, e_ref), t0, S$nlo)), numeric(1))
    out$by_target <- lapply(seq_along(tgs), function(i) list(target = tgs[i], n = if (is.na(nn[i])) NULL else nn[i], n2 = if (is.na(nn[i]) || !two) NULL else n2f(nn[i])))
  }
  a <- max(ceiling(S$nlo), floor(0.4 * n_ref)); b <- max(a + 4, ceiling(2 * n_ref)); xs <- ss_grid(a, b)
  out$curve_n <- list(x = dA(xs), y = dA(vapply(xs, pwn, numeric(1))), y_label = "Power", marker_x = n_ref, marker_y = pw_final, target_y = target)
  elo <- S$ecur; ehi <- min(2 * e_ref, S$ecap); if (!(ehi > elo)) ehi <- elo + 1
  es <- ss_eff_grid(elo, ehi)
  out$curve_effect <- list(x = dA(es), y = dA(vapply(es, function(e) S$pw(n1, e, if (two) n2 else NULL), numeric(1))), x_label = S$effect_name, y_label = "Power", marker_x = e_ref, marker_y = pw_final, target_y = target)
  out
}

# The same inputs through base R's own functions, for the harness (r/compare.mjs) to judge the conventions. R only.
op_sample_size_base <- function(cols, args) {
  calc <- args$calc; sides <- ss_nz(args$sides, 2); alpha <- ss_nz(args$alpha, 0.05); strict <- !identical(args$strict, FALSE)
  ratio <- ss_nz(args$ratio, 1)
  if (calc %in% c("mean1", "paired", "mean2")) {
    type <- if (calc == "mean1") "one.sample" else if (calc == "paired") "paired" else "two.sample"
    r <- if (!is.null(args$n)) power.t.test(n = args$n, delta = args$delta, sd = args$sd, sig.level = alpha, type = type, alternative = if (sides == 1) "one.sided" else "two.sided", strict = strict, tol = 1e-10)
         else power.t.test(power = ss_nz(args$power, 0.8), delta = args$delta, sd = args$sd, sig.level = alpha, type = type, alternative = if (sides == 1) "one.sided" else "two.sided", strict = strict, tol = 1e-10)
    return(list(n = r$n, power = r$power))
  }
  if (calc == "prop2") {
    r <- if (!is.null(args$n)) power.prop.test(n = args$n, p1 = args$p1, p2 = args$p2, sig.level = alpha, alternative = if (sides == 1) "one.sided" else "two.sided", strict = strict, tol = 1e-10)
         else power.prop.test(power = ss_nz(args$power, 0.8), p1 = args$p1, p2 = args$p2, sig.level = alpha, alternative = if (sides == 1) "one.sided" else "two.sided", strict = strict, tol = 1e-10)
    return(list(n = r$n, power = r$power))
  }
  if (calc == "anova") {
    r <- if (!is.null(args$n)) power.anova.test(groups = args$k, n = args$n, between.var = args$delta^2, within.var = args$sd^2, sig.level = alpha)
         else power.anova.test(groups = args$k, between.var = args$delta^2, within.var = args$sd^2, sig.level = alpha, power = ss_nz(args$power, 0.8))
    return(list(n = r$n, power = r$power))
  }
  stop("no base R function for this calculator")
}
