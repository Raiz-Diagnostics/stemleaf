# Reference for the Control Chart tile (op control_chart): individuals and moving range, Xbar-R and Xbar-S with equal
# subgroup sizes, p, np, c and u charts, EWMA, CUSUM and capability. Shewhart limits are written from the textbook definitions
# (Montgomery, Introduction to Statistical Quality Control, ch. 6-9): the range constants d2 and d3 come from the distribution of
# the range of n standard normals integrated directly with integrate(), c4 from the gamma function.
# qcc is not installed. Nelson and Westgard rule flags are not referenced here; limits, centers, sigma estimates, EWMA, CUSUM
# and capability indices are.

# d2 = E[R], d3 = SD[R] of the range R of n standard normals, by direct numerical integration of the normal distribution:
# E[R] = 2 int_0^inf (1 - Phi(x)^n - Phi(-x)^n) / 2 dx, E[R^2] = int 2 r (1 - F(r)) dr with F(r) = n int phi(x) (Phi(x + r) - Phi(x))^(n - 1) dx.
# (ptukey(r, n, Inf) is the same distribution but R documents only about 1e-8 accuracy for it, which is below what is needed here.)
ccr_d2 <- function(n) 2 * integrate(function(x) 1 - pnorm(x)^n - pnorm(-x)^n, 0, 12, rel.tol = 1e-13, subdivisions = 5000)$value
ccr_d3 <- function(n) {
  Fr <- function(r) vapply(r, function(rr) n * integrate(function(x) dnorm(x) * (pnorm(x + rr) - pnorm(x))^(n - 1), -12, 12, rel.tol = 1e-13, subdivisions = 2000)$value, 0)
  er2 <- integrate(function(r) 2 * r * (1 - Fr(r)), 0, 16, rel.tol = 1e-11, subdivisions = 2000)$value; sqrt(er2 - ccr_d2(n)^2) }
ccr_c4 <- function(n) sqrt(2 / (n - 1)) * gamma(n / 2) / gamma((n - 1) / 2)

ref_control_constants <- function(cols, args) {
  ns <- 2:25; d2 <- sapply(ns, ccr_d2); d3 <- sapply(ns, ccr_d3); c4 <- sapply(ns, ccr_c4); c5 <- sqrt(1 - c4^2)
  list(constants = list(n = ns, d2 = d2, d3 = d3, c4 = c4, A2 = 3 / (d2 * sqrt(ns)), A3 = 3 / (c4 * sqrt(ns)), D3 = pmax(0, 1 - 3 * d3 / d2), D4 = 1 + 3 * d3 / d2, B3 = pmax(0, 1 - 3 * c5 / c4), B4 = 1 + 3 * c5 / c4))
}

ccr_capability <- function(x, sw, args) {
  lsl <- if (is.null(args$lsl)) NA else args$lsl; usl <- if (is.null(args$usl)) NA else args$usl; tg <- if (is.null(args$target)) NA else args$target; level <- if (is.null(args$level)) 0.95 else args$level
  n <- length(x); mu <- mean(x); so <- sd(x); a <- 1 - level
  idx <- function(s) list(cp = if (!is.na(lsl) && !is.na(usl)) (usl - lsl) / (6 * s) else NA, cpu = if (!is.na(usl)) (usl - mu) / (3 * s) else NA, cpl = if (!is.na(lsl)) (mu - lsl) / (3 * s) else NA)
  cpk <- function(i) min(i$cpu, i$cpl, na.rm = TRUE)
  ci_cp <- function(cp) if (is.na(cp)) NULL else list(lower = cp * sqrt(qchisq(a / 2, n - 1) / (n - 1)), upper = cp * sqrt(qchisq(1 - a / 2, n - 1) / (n - 1)))
  ci_k <- function(k) { h <- qnorm(1 - a / 2) * sqrt(1 / (9 * n) + k^2 / (2 * (n - 1))); list(lower = k - h, upper = k + h) }   # Bissell (1990) approximation
  io <- idx(so); iw <- idx(sw)
  expd <- function(s) { b <- if (!is.na(lsl)) pnorm(lsl, mu, s) else 0; u <- if (!is.na(usl)) pnorm(usl, mu, s, lower.tail = FALSE) else 0; list(below = if (!is.na(lsl)) b else NULL, above = if (!is.na(usl)) u else NULL, total = b + u, percent = 100 * (b + u), ppm = 1e6 * (b + u)) }
  list(n = n, mean = mu, sigma_overall = so, sigma_within = sw, pp = io$cp, ppu = io$cpu, ppl = io$cpl, ppk = cpk(io), pp_ci = ci_cp(io$cp), ppk_ci = ci_k(cpk(io)),
       cp = iw$cp, cpu = iw$cpu, cpl = iw$cpl, cpk = cpk(iw), cp_ci = ci_cp(iw$cp), cpk_ci = ci_k(cpk(iw)),
       cpm = if (!is.na(tg) && !is.na(lsl) && !is.na(usl)) (usl - lsl) / (6 * sqrt(so^2 + (mu - tg)^2)) else NULL,
       observed = list(below = if (!is.na(lsl)) sum(x < lsl) else NULL, above = if (!is.na(usl)) sum(x > usl) else NULL, total = sum(x < lsl, na.rm = TRUE) + sum(x > usl, na.rm = TRUE)),
       expected_overall = expd(so), expected_within = expd(sw))
}

ref_control_chart <- function(cols, args) {
  chart <- if (is.null(args$chart)) (if (!is.null(args$subgroup)) "xbar_r" else "imr") else args$chart; k <- if (is.null(args$sigma_mult)) 3 else args$sigma_mult
  y <- cnum(cols[[args$y]]); ok <- is.finite(y)
  ph <- if (!is.null(args$phase)) cchr(cols[[args$phase]]) else rep("", length(y)); sg <- if (!is.null(args$subgroup)) cchr(cols[[args$subgroup]]) else NULL
  ss <- if (!is.null(args$sample_size)) cnum(cols[[args$sample_size]]) else NULL
  if (!is.null(sg)) ok <- ok & !is.na(sg) & sg != ""
  if (chart %in% c("p", "np", "u")) ok <- ok & is.finite(ss)
  y <- y[ok]; ph <- ph[ok]; ph[is.na(ph)] <- ""; if (!is.null(sg)) sg <- sg[ok]; if (!is.null(ss)) ss <- ss[ok]
  out <- list(); phs <- unique(ph)
  # units: subgroup means and ranges / standard deviations when subgrouped
  if (!is.null(sg) && chart %in% c("xbar_r", "xbar_s", "ewma", "cusum")) {
    ug <- unique(sg); st <- sapply(ug, function(g) mean(y[sg == g])); nn <- sapply(ug, function(g) sum(sg == g)); rg <- sapply(ug, function(g) diff(range(y[sg == g]))); sdv <- sapply(ug, function(g) if (sum(sg == g) > 1) sd(y[sg == g]) else NA)
    uph <- sapply(ug, function(g) ph[sg == g][1])
  } else { st <- y; nn <- rep(1, length(y)); rg <- NA; sdv <- NA; uph <- ph }
  m <- length(st); cl <- ucl <- lcl <- stat2 <- cl2 <- ucl2 <- lcl2 <- ew <- cp <- cm <- rep(NA_real_, m); phases <- list(); cap <- list()
  for (p in phs) {
    ids <- which(uph == p); s <- st[ids]; n <- nn[ids]; d2 <- ccr_d2; ph_out <- list()
    if (chart %in% c("imr", "ewma", "cusum") && all(n == 1) || chart == "levey_jennings") {
      mr <- abs(diff(s)); center <- mean(s); sigma <- if (chart == "levey_jennings") sd(s) else mean(mr) / ccr_d2(2)
      if (!is.null(args[["sigma"]])) sigma <- args[["sigma"]]; if (!is.null(args[["sd"]])) sigma <- args[["sd"]]; if (!is.null(args[["mean"]])) center <- args[["mean"]]
      cl[ids] <- center; ucl[ids] <- center + k * sigma; lcl[ids] <- center - k * sigma; ph_out <- list(center = center, sigma = sigma)
      if (chart == "imr") { cl2[ids] <- ccr_d2(2) * sigma; ucl2[ids] <- cl2[ids] + k * ccr_d3(2) * sigma; lcl2[ids] <- pmax(0, cl2[ids] - k * ccr_d3(2) * sigma); stat2[ids] <- c(NA, mr); ph_out$mrbar <- mean(mr) }
    } else if (chart %in% c("xbar_r", "xbar_s", "ewma", "cusum")) {   # equal subgroup sizes
      nsz <- n[1]; center <- mean(s)
      sigma <- if (chart == "xbar_s") mean(sdv[ids]) / ccr_c4(nsz) else mean(rg[ids]) / ccr_d2(nsz)
      if (!is.null(args[["sigma"]])) sigma <- args[["sigma"]]; if (!is.null(args[["sd"]])) sigma <- args[["sd"]]; if (!is.null(args[["mean"]])) center <- args[["mean"]]
      cl[ids] <- center; ucl[ids] <- center + k * sigma / sqrt(n); lcl[ids] <- center - k * sigma / sqrt(n); ph_out <- list(center = center, sigma = sigma)
      if (chart == "xbar_r") { cl2[ids] <- ccr_d2(nsz) * sigma; ucl2[ids] <- cl2[ids] + k * ccr_d3(nsz) * sigma; lcl2[ids] <- pmax(0, cl2[ids] - k * ccr_d3(nsz) * sigma); stat2[ids] <- rg[ids]; ph_out$rbar <- mean(rg[ids]) }
      if (chart == "xbar_s") { c4 <- ccr_c4(nsz); c5 <- sqrt(1 - c4^2); cl2[ids] <- c4 * sigma; ucl2[ids] <- (c4 + k * c5) * sigma; lcl2[ids] <- pmax(0, (c4 - k * c5) * sigma); stat2[ids] <- sdv[ids]; ph_out$sbar <- mean(sdv[ids]) }
    } else if (chart %in% c("p", "np", "c", "u")) {
      cnt <- y[ids]; sz <- if (!is.null(ss)) ss[ids] else NULL
      if (chart %in% c("p", "np")) { pb <- if (!is.null(args[["mean"]])) args[["mean"]] else sum(cnt) / sum(sz); se <- sqrt(pb * (1 - pb) / sz); if (chart == "p") { cl[ids] <- pb; ucl[ids] <- pmin(1, pb + k * se); lcl[ids] <- pmax(0, pb - k * se); stat2[ids] <- NA; st[ids] <- cnt / sz } else { cl[ids] <- sz * pb; ucl[ids] <- pmin(sz, sz * pb + k * sz * se); lcl[ids] <- pmax(0, sz * pb - k * sz * se) }; ph_out <- list(center = pb) }
      if (chart == "c") { cb <- if (!is.null(args[["mean"]])) args[["mean"]] else mean(cnt); cl[ids] <- cb; ucl[ids] <- cb + k * sqrt(cb); lcl[ids] <- pmax(0, cb - k * sqrt(cb)); ph_out <- list(center = cb, sigma = sqrt(cb)) }
      if (chart == "u") { ub <- if (!is.null(args[["mean"]])) args[["mean"]] else sum(cnt) / sum(sz); se <- sqrt(ub / sz); cl[ids] <- ub; ucl[ids] <- ub + k * se; lcl[ids] <- pmax(0, ub - k * se); st[ids] <- cnt / sz; ph_out <- list(center = ub) }
    }
    if (chart %in% c("ewma", "cusum")) { center <- ph_out$center; sigma <- ph_out$sigma
      if (chart == "ewma") { lam <- if (is.null(args[["lambda"]])) 0.2 else args[["lambda"]]; z <- numeric(length(ids)); zp <- center
        for (j in seq_along(ids)) { zp <- lam * s[j] + (1 - lam) * zp; z[j] <- zp; w <- k * sigma / sqrt(n[j]) * sqrt(lam / (2 - lam) * (1 - (1 - lam)^(2 * j))); ucl[ids[j]] <- center + w; lcl[ids[j]] <- center - w }
        ew[ids] <- z }
      if (chart == "cusum") { kk <- if (is.null(args[["k"]])) 0.5 else args[["k"]]; cpv <- 0; cmv <- 0
        for (j in seq_along(ids)) { zz <- (s[j] - center) / (sigma / sqrt(n[j])); cpv <- max(0, cpv + zz - kk); cmv <- max(0, cmv - zz - kk); cp[ids[j]] <- cpv; cm[ids[j]] <- cmv } } }
    phases[[length(phases) + 1]] <- ph_out
    if (isTRUE(args$capability) && chart %in% c("imr", "xbar_r", "xbar_s", "levey_jennings") && (!is.null(args$lsl) || !is.null(args$usl))) {
      xs <- if (chart %in% c("xbar_r", "xbar_s")) unlist(lapply(unique(sg)[uph == p], function(g) y[sg == g])) else s
      cap[[length(cap) + 1]] <- ccr_capability(xs, ph_out$sigma, args) }
  }
  out$stat <- if (chart %in% c("p", "u")) st else NULL
  out$center <- cl; out$ucl <- ucl; out$lcl <- lcl; out$phases <- phases
  if (chart %in% c("imr", "xbar_r", "xbar_s")) out$secondary <- list(center = cl2, ucl = ucl2, lcl = lcl2)
  if (chart == "ewma") out$ewma <- list(z = ew)
  if (chart == "cusum") out$cusum <- list(plus = cp, minus = cm)
  if (length(cap)) out$capability <- list(phases = cap)
  out
}
