# Reference for Sample Size and Power (op sample_size). Where base R has the calculator it is used for every power value
# (power.t.test, power.prop.test, power.anova.test) and the roots are found here with uniroot (tol 1e-12), so the op's own
# solver is not involved. Where base R has none, the formula is written out from the literature and shares nothing with the
# op: one-proportion normal approximation and correlation (closed forms), the exact binomial test (the rejection region
# built from pbinom / dbinom, one-sided; two-sided as binom.test defines it), TOST by integrate() over the chi-square
# distribution of the variance estimate, noninferiority, and the Wilson, Clopper-Pearson and chi-square interval formulas.

ssr_root <- function(f, lo, hi) uniroot(f, c(lo, hi), tol = 1e-12, maxiter = 1000)$root
ssr_find_n <- function(f, nlo) { if (f(nlo) >= 0) return(nlo); hi <- max(2 * nlo, 16); while (f(hi) < 0) hi <- hi * 2; ssr_root(f, nlo, hi) }
ssr_t <- function(n, delta, sd, type, sides, strict, alpha, ratio = 1, welch = FALSE, sd2 = sd) {
  alt <- if (sides == 1) "one.sided" else "two.sided"
  if (type != "two.sample" || (ratio == 1 && !welch)) return(power.t.test(n = n, delta = delta, sd = sd, sig.level = alpha, type = type, alternative = alt, strict = strict)$power)
  n2 <- ratio * n
  if (welch) { v1 <- sd^2 / n; v2 <- sd2^2 / n2; se <- sqrt(v1 + v2); nu <- (v1 + v2)^2 / (v1^2 / (n - 1) + v2^2 / (n2 - 1)) } else { se <- sd * sqrt(1 / n + 1 / n2); nu <- n + n2 - 2 }
  q <- qt(1 - alpha / sides, nu); p <- 1 - pt(q, nu, ncp = delta / se); if (strict && sides == 2) p <- p + pt(-q, nu, ncp = delta / se); p
}

ref_sample_size <- function(cols, args) {
  calc <- args$calc; solve <- if (is.null(args$solve)) "n" else args$solve; sides <- if (is.null(args$sides)) 2 else args$sides
  strict <- !identical(args$strict, FALSE); alpha <- if (is.null(args$alpha)) 0.05 else args$alpha; ratio <- if (is.null(args$ratio)) 1 else args$ratio
  target <- if (is.null(args$power)) 0.8 else args$power; sd <- args$sd; n_in <- args$n
  out <- list()
  finish <- function(pw, nlo, e0, elo, estart, two = FALSE, ecap = Inf) {   # pw(n, e): solve for n or e (continuous), report n = ceiling
    if (solve == "n") { ne <- ssr_find_n(function(n) pw(n, e0) - target, nlo); n1 <- ceiling(ne); out$n_exact <<- ne; out$n <<- n1; out$power <<- pw(n1, e0); out$effect <<- e0 }
    else if (solve == "power") { out$n <<- n_in; out$power <<- pw(n_in, e0); out$effect <<- e0 }
    else { hi <- min(estart, ecap); while (pw(n_in, hi) < target) hi <- min(hi * 2, ecap); e <- ssr_root(function(e) pw(n_in, e) - target, elo, hi); out$n <<- n_in; out$effect <<- e; out$power <<- pw(n_in, e) }
    if (two) out$n2 <<- ceiling(ratio * out$n)
  }
  d <- if (!is.null(args$delta)) abs(args$delta) else NULL
  if (calc %in% c("mean1", "paired")) {
    type <- if (calc == "mean1") "one.sample" else "paired"
    finish(function(n, e) ssr_t(n, e, sd, type, sides, strict, alpha), 2, d, 1e-9 * sd, sd)
  } else if (calc == "mean2") {
    welch <- identical(args$variance, "welch"); sd2 <- if (is.null(args$sd2)) sd else args$sd2
    finish(function(n, e) ssr_t(n, e, sd, "two.sample", sides, strict, alpha, ratio, welch, sd2), max(2, 2 / ratio), d, 1e-9 * sd, sd, TRUE)
  } else if (calc == "anova") {
    k <- args$k
    finish(function(n, e) power.anova.test(groups = k, n = n, between.var = e^2, within.var = sd^2, sig.level = alpha)$power, 2, d, 1e-9 * sd, sd)
  } else if (calc == "prop2") {
    p1 <- args$p1; dir <- if (!is.null(args$p2) && args$p2 < p1) -1 else 1; alt <- if (sides == 1) "one.sided" else "two.sided"
    if (is.null(args$p2) && solve == "effect") dir <- 1
    e0 <- if (!is.null(args$p2)) abs(args$p2 - p1) else NULL
    pw <- function(n, e) { p2 <- p1 + dir * e
      if (ratio == 1) return(power.prop.test(n = n, p1 = p1, p2 = p2, sig.level = alpha, alternative = alt, strict = strict)$power)
      pbar <- (p1 + ratio * p2) / (1 + ratio); z <- qnorm(1 - alpha / sides); s0 <- sqrt((1 + 1 / ratio) * pbar * (1 - pbar)); s1 <- sqrt(p1 * (1 - p1) + p2 * (1 - p2) / ratio); m <- e * sqrt(n)
      pnorm((m - z * s0) / s1) + (if (strict && sides == 2) pnorm((-m - z * s0) / s1) else 0) }
    finish(pw, max(2, 2 / ratio), e0, 1e-9, 0.05, TRUE, (if (dir > 0) 1 - p1 else p1) - 1e-9)
  } else if (calc %in% c("prop1", "diag_test")) {
    p0 <- args$p0; sd_sides <- if (calc == "diag_test" && is.null(args$sides)) 1 else sides; exact <- !identical(args$method, "normal")
    dir <- if (!is.null(args$p1) && args$p1 < p0) -1 else 1; e0 <- if (!is.null(args$p1)) abs(args$p1 - p0) else NULL
    if (!exact) {   # closed form: Z = (|p1 - p0| sqrt(n) - z sqrt(p0 q0)) / sqrt(p1 q1)  (e.g. Chow, Shao, Wang, Sample Size Calculations in Clinical Research, ch. 4)
      z <- qnorm(1 - alpha / sd_sides)
      pw <- function(n, e) { p1 <- p0 + dir * e; m <- e * sqrt(n); pnorm((m - z * sqrt(p0 * (1 - p0))) / sqrt(p1 * (1 - p1))) + (if (strict && sd_sides == 2) pnorm((-m - z * sqrt(p0 * (1 - p0))) / sqrt(p1 * (1 - p1))) else 0) }
      finish(pw, 2, e0, 1e-9, 0.05, FALSE, (if (dir > 0) 1 - p0 else p0) - 1e-9)
    } else {
      pwx <- function(n, e) {
        p1 <- p0 + dir * e; k <- 0:n; d0 <- dbinom(k, n, p0)
        if (sd_sides == 1) { rej <- if (dir > 0) (1 - pbinom(k - 1, n, p0)) <= alpha else pbinom(k, n, p0) <= alpha; return(sum(dbinom(k, n, p1)[rej])) }
        # equal-tail two-sided region: each tail at most alpha / 2
        up <- (1 - pbinom(k - 1, n, p0)) <= alpha / 2; lo <- pbinom(k, n, p0) <= alpha / 2
        pu <- sum(dbinom(k, n, p1)[up]); pl <- sum(dbinom(k, n, p1)[lo]); if (strict) pu + pl else if (dir > 0) pu else pl }
      if (solve == "n") { n <- 1; repeat { if (pwx(n, e0) >= target) break; n <- n + 1; if (n > 20000) stop("no n") }; out$n <- n; out$n_exact <- n; out$power <- pwx(n, e0); out$effect <- e0 }
      else if (solve == "power") { out$n <- n_in; out$power <- pwx(n_in, e0); out$effect <- e0 }
      else { cap <- (if (dir > 0) 1 - p0 else p0) - 1e-9; hi <- min(0.05, cap); while (pwx(n_in, hi) < target) hi <- min(hi * 2, cap); e <- ssr_root(function(e) pwx(n_in, e) - target, 1e-9, hi); out$n <- n_in; out$effect <- e; out$power <- pwx(n_in, e) }
    }
  } else if (calc == "corr") {   # Fisher z: atanh(r) ~ N(atanh(rho), 1/(n - 3)); n = ((z_a + z_b) / (atanh(rho) - atanh(rho0)))^2 + 3
    r0 <- if (is.null(args$rho0)) 0 else args$rho0; z <- qnorm(1 - alpha / sides); dir <- if (!is.null(args$rho) && args$rho < r0) -1 else 1
    e0 <- if (!is.null(args$rho)) abs(atanh(args$rho) - atanh(r0)) else NULL
    pw <- function(n, e) { m <- e * sqrt(n - 3); pnorm(m - z) + (if (strict && sides == 2) pnorm(-m - z) else 0) }
    finish(pw, 4, e0, 1e-9, 0.1)
  } else if (calc == "tost") {
    paired <- identical(args$design, "paired"); noninf <- identical(args$kind, "noninferiority"); dtrue <- if (is.null(args$delta)) 0 else args$delta
    two <- !paired
    se_nu <- function(n) if (paired) list(se = sd / sqrt(n), nu = n - 1) else list(se = sd * sqrt(1 / n + 1 / (ratio * n)), nu = n + ratio * n - 2)
    pw <- function(n, e) { m <- se_nu(n); q <- qt(1 - alpha, m$nu)
      if (noninf) return(1 - pt(q, m$nu, ncp = (dtrue + e) / m$se))
      # TOST: reject when |Dbar| + q se_hat < margin, se_hat = se sqrt(V / nu), V ~ chisq(nu): integrate over V
      f <- function(V) { u <- sqrt(V / m$nu); hw <- e - q * m$se * u; ifelse(hw > 0, pmax(pnorm((e - q * m$se * u - dtrue) / m$se) - pnorm((-e + q * m$se * u - dtrue) / m$se), 0), 0) * dchisq(V, m$nu) }
      vmax <- m$nu * (e / (q * m$se))^2
      integrate(f, 0, min(vmax, qchisq(1 - 1e-14, m$nu) * 1.5), subdivisions = 2000, rel.tol = 1e-12, abs.tol = 0)$value }
    elo <- (if (noninf) max(-dtrue, 0) else abs(dtrue)) + 1e-9 * sd
    finish(pw, if (paired) 2 else max(2, 2 / ratio), args$margin, elo, 2 * sd, two)
  }
  out
}

ref_sample_size_ci <- function(cols, args) {
  calc <- args$calc; solve <- if (is.null(args$solve)) "n" else args$solve; conf <- if (is.null(args$confidence)) 0.95 else args$confidence; alpha <- 1 - conf; out <- list()
  if (calc == "diag_ci") {
    p <- args$p; method <- if (is.null(args$ci_method)) "wilson" else args$ci_method
    lim <- function(n) { if (method == "wilson") { z <- qnorm(1 - alpha / 2); (z * sqrt(p * (1 - p) / n + z^2 / (4 * n^2))) / (1 + z^2 / n) } else { x <- p * n; (qbeta(1 - alpha / 2, x + 1, n - x) - qbeta(alpha / 2, x, n - x + 1)) / 2 } }
    half <- function(n) lim(n)
  } else {
    sides <- if (is.null(args$ci_sides)) 2 else args$ci_sides
    half <- function(n) { nu <- n - 1; if (sides == 2) (sqrt(nu / qchisq(alpha / 2, nu)) - sqrt(nu / qchisq(1 - alpha / 2, nu))) / 2 else sqrt(nu / qchisq(alpha, nu)) - 1 }
  }
  if (solve == "n") { h <- args$halfwidth; f <- function(n) half(n) - h; hi <- 16; while (f(hi) > 0) hi <- hi * 2; ne <- if (f(2) <= 0) 2 else ssr_root(f, 2, hi); out$n_exact <- ne; out$n <- ceiling(ne); out$effect <- half(ceiling(ne)) }
  else { out$n <- args$n; out$effect <- half(args$n) }
  if (calc == "diag_ci") { n1 <- out$n; p <- args$p
    if (method == "wilson") { z <- qnorm(1 - alpha / 2); ctr <- (p + z^2 / (2 * n1)) / (1 + z^2 / n1); out$lower <- ctr - half(n1); out$upper <- ctr + half(n1) } else { x <- p * n1; out$lower <- qbeta(alpha / 2, x, n1 - x + 1); out$upper <- qbeta(1 - alpha / 2, x + 1, n1 - x) }
    if (!is.null(args$prevalence)) out$total_subjects <- ceiling(n1 / (if (identical(args$target, "specificity")) 1 - args$prevalence else args$prevalence)) }
  out
}
