# Stemleaf: the Fit Curve analysis for sigmoid and assay curves.
# The JavaScript port is ui/kit-r-dose_response.js; r/compare.mjs dose_response proves the two agree to 1e-9.
#
# Nonlinear least squares is written out here (not nls) so the port can follow it line by line:
#   * Gauss-Newton with the analytic Jacobian of each model, rows scaled by sqrt(weight).
#   * The increment comes from a Householder QR of the weighted Jacobian, as nls does (nls uses LINPACK's dqrdc2).
#   * Convergence is nls's relative-offset criterion, sqrt(||Q1'r||^2 / ||Q2'r||^2) < 1e-5, where Q1'r is the part of
#     the weighted residual inside the column space of the Jacobian and Q2'r the part outside. Zero-residual data
#     (noiseless curves) make the denominator vanish, which nls cannot handle; there the fit counts as converged when
#     ||Q2'r|| <= 1e-12 ||sqrt(w) y|| and ||Q1'r|| <= 1e-10 ||sqrt(w) y||.
#   * Step halving as nls: the factor starts at min(1, 2 * previous factor), halves until the weighted SSE does not
#     increase, and the fit stops (not converged) when the factor falls below 1/1024. At most 50 iterations.
#   * A Jacobian that is rank deficient (a column of the QR with a remaining norm below 1e-10 of the original column
#     norm) or not finite stops the fit at the best point so far with a warning.
# Parameters are estimated in u = log10(x) when the fit is on log x (always for linear_log) and in x otherwise.
# Standard errors: (J'J)^-1 sigma^2 from the R factor of the QR at the estimate, sigma^2 = SSE / (n - p). AICc and BIC
# use -2 log L = n (log(2 pi SSE / n) + 1) - sum(log w) and k = p + 1 (the error standard deviation counts).
# EC values are relative: ECq is the x at which the response is q% of the way from the lower to the upper asymptote.
# Inverse predictions and EC values use the delta method on the fit scale; with log x the limits are exponentiated.

DR_LOGISTIC <- c("logistic4", "logistic5", "logistic3", "logistic2")
DR_ASYMPTOTIC <- c(DR_LOGISTIC, "gompertz3", "michaelis_menten")
DR_INFO <- list(
  logistic4 = list(label = "Logistic 4P", params = c("lower", "upper", "ec50", "slope"),
                   eq = "y = lower + (upper - lower) / (1 + exp(-slope * (u - ec50)))"),
  logistic5 = list(label = "Logistic 5P", params = c("lower", "upper", "inflection", "slope", "asymmetry"),
                   eq = "y = lower + (upper - lower) / (1 + exp(-slope * (u - inflection)))^asymmetry"),
  logistic3 = list(label = "Logistic 3P", params = c("upper", "ec50", "slope"),
                   eq = "y = upper / (1 + exp(-slope * (u - ec50)))"),
  logistic2 = list(label = "Logistic 2P", params = c("ec50", "slope"),
                   eq = "y = 1 / (1 + exp(-slope * (u - ec50)))"),
  exponential2 = list(label = "Exponential 2P", params = c("a", "b"), eq = "y = a * exp(b * u)"),
  exponential3 = list(label = "Exponential 3P", params = c("a", "b", "c"), eq = "y = a + b * exp(c * u)"),
  michaelis_menten = list(label = "Michaelis Menten", params = c("vmax", "km"), eq = "y = vmax * u / (km + u)"),
  gompertz3 = list(label = "Gompertz 3P", params = c("asymptote", "growth", "inflection"),
                   eq = "y = asymptote * exp(-exp(-growth * (u - inflection)))"),
  linear_log = list(label = "Linear on log10 x", params = c("intercept", "slope"), eq = "y = intercept + slope * u, u = log10(x)"))

dr_lg <- function(model, p) {
  switch(model,
    logistic4 = list(lo = p[1], up = p[2], c = p[3], s = p[4], g = 1),
    logistic5 = list(lo = p[1], up = p[2], c = p[3], s = p[4], g = p[5]),
    logistic3 = list(lo = 0, up = p[1], c = p[2], s = p[3], g = 1),
    logistic2 = list(lo = 0, up = 1, c = p[1], s = p[2], g = 1))
}

dr_eval <- function(model, u, p) {
  if (model %in% DR_LOGISTIC) {
    a <- dr_lg(model, p); e <- exp(-a$s * (u - a$c)); tt <- 1 / (1 + e)
    tg <- if (model == "logistic5") tt^a$g else tt
    return(a$lo + (a$up - a$lo) * tg)
  }
  switch(model,
    exponential2 = p[1] * exp(p[2] * u),
    exponential3 = p[1] + p[2] * exp(p[3] * u),
    michaelis_menten = p[1] * u / (p[2] + u),
    gompertz3 = p[1] * exp(-exp(-p[2] * (u - p[3]))),
    linear_log = p[1] + p[2] * u)
}

dr_jac <- function(model, u, p) {
  n <- length(u)
  cols <- if (model %in% DR_LOGISTIC) {
    a <- dr_lg(model, p); e <- exp(-a$s * (u - a$c)); tt <- 1 / (1 + e); g5 <- model == "logistic5"
    tg <- if (g5) tt^a$g else tt
    wgt <- if (g5) (a$up - a$lo) * a$g * tt^(a$g - 1) else rep(a$up - a$lo, n)
    dlo <- 1 - tg; dup <- tg
    dc <- wgt * (-(tt * tt * e * a$s)); ds <- wgt * (tt * tt * e * (u - a$c)); dg <- (a$up - a$lo) * tg * log(tt)
    switch(model, logistic4 = list(dlo, dup, dc, ds), logistic5 = list(dlo, dup, dc, ds, dg), logistic3 = list(dup, dc, ds), logistic2 = list(dc, ds))
  } else switch(model,
    exponential2 = { E <- exp(p[2] * u); list(E, p[1] * u * E) },
    exponential3 = { E <- exp(p[3] * u); list(rep(1, n), E, p[2] * u * E) },
    michaelis_menten = list(u / (p[2] + u), -p[1] * u / ((p[2] + u) * (p[2] + u))),
    gompertz3 = { E <- exp(-p[2] * (u - p[3])); G <- exp(-E); list(G, p[1] * G * (u - p[3]) * E, -(p[1] * G * p[2] * E)) },
    linear_log = list(rep(1, n), u))
  matrix(unlist(cols), nrow = n)
}

# ---- starting values ----
dr_median <- function(v) { s <- sort(v); n <- length(s); if (n %% 2 == 1) s[(n + 1) / 2] else (s[n / 2] + s[n / 2 + 1]) / 2 }
dr_cross <- function(u, y, level) {
  o <- order(u); su <- u[o]; sy <- y[o]; n <- length(u)
  for (i in 1:(n - 1)) {
    d1 <- sy[i] - level; d2 <- sy[i + 1] - level
    if (d1 == 0) return(su[i])
    if (d1 * d2 < 0) return(su[i] + (level - sy[i]) * (su[i + 1] - su[i]) / (sy[i + 1] - sy[i]))
  }
  if (sy[n] == level) return(su[n])
  NA_real_
}
dr_lm <- function(u, z) {
  n <- length(u); mu <- sum(u) / n; mz <- sum(z) / n
  sxx <- sum((u - mu) * (u - mu)); sxz <- sum((u - mu) * (z - mz))
  if (!(sxx > 0)) return(c(NA_real_, NA_real_))
  b <- sxz / sxx
  c(mz - b * mu, b)
}
dr_logitreg <- function(u, y, lo, up) {
  keep <- y > lo & y < up
  if (sum(keep) < 3) return(NA_real_)
  dr_lm(u[keep], log((y[keep] - lo) / (up - y[keep])))[2]
}
dr_start <- function(model, u, y) {
  n <- length(u); ymin <- min(y); ymax <- max(y); rng <- ymax - ymin
  umin <- min(u); umax <- max(u); urng <- umax - umin
  mu <- sum(u) / n; my <- sum(y) / n
  sgn <- if (sum((u - mu) * (y - my)) >= 0) 1 else -1
  lo0 <- ymin - 0.05 * rng; up0 <- ymax + 0.05 * rng
  med <- dr_median(u)
  pick <- function(v) if (is.na(v)) med else v
  slope_or <- function(b) if (is.finite(b) && b != 0) sgn * abs(b) else sgn * 4 / urng
  switch(model,
    logistic4 = c(lo0, up0, pick(dr_cross(u, y, (lo0 + up0) / 2)), slope_or(dr_logitreg(u, y, lo0, up0))),
    logistic5 = c(lo0, up0, pick(dr_cross(u, y, (lo0 + up0) / 2)), slope_or(dr_logitreg(u, y, lo0, up0)), 1),
    logistic3 = c(up0, pick(dr_cross(u, y, up0 / 2)), slope_or(dr_logitreg(u, y, 0, up0))),
    logistic2 = c(pick(dr_cross(u, y, 0.5)), slope_or(dr_logitreg(u, y, 0, 1))),
    michaelis_menten = c(up0, pick(dr_cross(u, y, up0 / 2))),
    gompertz3 = {
      keep <- y > 0 & y < up0
      b <- if (sum(keep) >= 3) dr_lm(u[keep], -log(-log(y[keep] / up0)))[2] else NA_real_
      c(up0, slope_or(b), pick(dr_cross(u, y, up0 * exp(-1))))
    },
    exponential2 = {
      if (all(y > 0)) { f <- dr_lm(u, log(y)); c(exp(f[1]), f[2]) }
      else if (all(y < 0)) { f <- dr_lm(u, log(-y)); c(-exp(f[1]), f[2]) }
      else c(if (my != 0) my else 1, sgn / urng)
    },
    exponential3 = {
      o <- order(u); sy <- y[o]; n3 <- max(1, n %/% 3); st <- (n - n3) %/% 2 + 1
      yl <- sum(sy[1:n3]) / n3; yh <- sum(sy[(n - n3 + 1):n]) / n3; ym <- sum(sy[st:(st + n3 - 1)]) / n3
      convex <- ym < (yl + yh) / 2; k <- 2 / urng
      if (sgn > 0 && convex) { a0 <- ymin - 0.05 * rng; c(a0, (ymax - a0) / exp(k * umax), k) }
      else if (sgn <= 0 && convex) { a0 <- ymin - 0.05 * rng; c(a0, (ymax - a0) / exp(-k * umin), -k) }
      else if (sgn <= 0) { a0 <- ymax + 0.05 * rng; c(a0, -(a0 - ymin) / exp(k * umax), k) }
      else { a0 <- ymax + 0.05 * rng; c(a0, -(a0 - ymin) / exp(-k * umin), -k) }
    },
    linear_log = c(0, 0))
}

# ---- Gauss-Newton ----
# Householder QR of the weighted Jacobian J (n x m) together with the weighted residual r. Returns the R factor and Q'r.
dr_qr <- function(J, r) {
  n <- nrow(J); m <- ncol(J); b <- r
  norm0 <- sqrt(colSums(J * J))
  for (j in 1:m) {
    idx <- j:n; x <- J[idx, j]
    nrm <- sqrt(sum(x * x))
    if (!is.finite(nrm) || norm0[j] == 0 || nrm <= 1e-10 * norm0[j]) return(list(ok = FALSE))
    alpha <- if (x[1] > 0) -nrm else nrm
    v <- x; v[1] <- v[1] - alpha
    vv <- sum(v * v)
    if (j < m) for (cc in (j + 1):m) { d <- sum(v * J[idx, cc]); J[idx, cc] <- J[idx, cc] - (2 * d / vv) * v }
    d <- sum(v * b[idx]); b[idx] <- b[idx] - (2 * d / vv) * v
    J[j, j] <- alpha
  }
  Rm <- J[1:m, 1:m, drop = FALSE]; Rm[lower.tri(Rm)] <- 0
  list(ok = TRUE, R = Rm, qtr = b)
}
dr_backsolve <- function(Rm, b) {
  m <- nrow(Rm); out <- numeric(m)
  for (i in m:1) { s <- b[i]; if (i < m) for (k in (i + 1):m) s <- s - Rm[i, k] * out[k]; out[i] <- s / Rm[i, i] }
  out
}
dr_cov_unscaled <- function(Rm) {
  m <- nrow(Rm); Ri <- matrix(0, m, m)
  for (cc in 1:m) for (i in m:1) {
    s <- if (i == cc) 1 else 0
    if (i < m) for (k in (i + 1):m) s <- s - Rm[i, k] * Ri[k, cc]
    Ri[i, cc] <- s / Rm[i, i]
  }
  out <- matrix(0, m, m)
  for (i in 1:m) for (j in 1:m) { s <- 0; for (k in 1:m) s <- s + Ri[i, k] * Ri[j, k]; out[i, j] <- s }
  out
}
dr_gn <- function(fun, jac, start, y, w, maxit = 50, tol = 1e-5, minfac = 1 / 1024) {
  n <- length(y); sw <- sqrt(w); p <- start; m <- length(p)
  f <- fun(p)
  if (!all(is.finite(f))) return(list(error = "the model could not be evaluated at the starting values"))
  res <- y - f; ssr <- sum(w * res * res)
  ysc <- sqrt(sum(w * y * y))
  fac <- 1; iter <- 0; conv <- FALSE; warn <- NULL
  repeat {
    Jm <- jac(p)
    if (!all(is.finite(Jm))) { warn <- "the gradient is not finite at the current estimate"; break }
    q <- dr_qr(Jm * sw, sw * res)
    if (!q$ok) { warn <- "singular gradient: the parameters are not all identified by the data"; break }
    num <- sum(q$qtr[1:m] * q$qtr[1:m]); den <- sum(q$qtr[(m + 1):n] * q$qtr[(m + 1):n])
    if (sqrt(den) <= 1e-12 * ysc) cv <- sqrt(num) <= 1e-10 * ysc else cv <- sqrt(num / den) < tol
    if (cv) { conv <- TRUE; break }
    if (iter >= maxit) { warn <- "no convergence in 50 iterations"; break }
    incr <- dr_backsolve(q$R, q$qtr[1:m])
    fac <- min(2 * fac, 1); ok <- FALSE
    repeat {
      pn <- p + fac * incr; fn <- fun(pn); ssn <- sum(w * (y - fn) * (y - fn))
      if (all(is.finite(fn)) && is.finite(ssn) && ssn <= ssr) { ok <- TRUE; break }
      fac <- fac / 2
      if (fac < minfac) break
    }
    if (!ok) { warn <- "step factor reduced below 1/1024 without a decrease in the sum of squares"; break }
    p <- pn; res <- y - fn; ssr <- ssn; iter <- iter + 1
  }
  list(p = p, ssr = ssr, conv = conv, iter = iter, warn = warn)
}

dr_ic <- function(sse, n, k, sumlogw) {
  if (!(sse > 0)) return(list(aicc = NA_real_, bic = NA_real_))
  n2ll <- n * (log(2 * pi * sse / n) + 1) - sumlogw
  kk <- k + 1
  list(aicc = if (n - kk - 1 > 0) n2ll + 2 * kk + 2 * kk * (kk + 1) / (n - kk - 1) else NA_real_, bic = n2ll + kk * log(n))
}
dr_seq <- function(from, to, len) from + (to - from) * (0:(len - 1)) / (len - 1)
dr_quad <- function(grad, cov) {
  m <- length(grad); tot <- 0
  for (i in 1:m) { s <- 0; for (j in 1:m) s <- s + grad[i] * cov[i, j] * grad[j]; tot <- tot + s }
  tot
}

# One curve: starting values, Gauss-Newton, covariance, tables. d has u, y, w, x.
dr_fit_one <- function(model, d, islog, opts) {
  info <- DR_INFO[[model]]; m <- length(info$params); n <- length(d$u)
  if (n <= m) return(list(error = "needs more complete rows than parameters"))
  fun <- function(p) dr_eval(model, d$u, p); jac <- function(p) dr_jac(model, d$u, p)
  start <- dr_start(model, d$u, d$y)
  if (!all(is.finite(start))) return(list(error = "starting values could not be computed from these data"))
  gn <- dr_gn(fun, jac, start, d$y, d$w)
  if (!is.null(gn$error)) return(list(error = gn$error))
  p <- gn$p; df <- n - m; sse <- gn$ssr
  fit <- list(model = model, n = n, df = df, converged = gn$conv, iterations = gn$iter, estimates = p)
  warns <- if (is.null(gn$warn)) list() else list(gn$warn)
  sw <- sqrt(d$w); wsum <- sum(d$w); ybar <- sum(d$w * d$y) / wsum
  sst <- sum(d$w * (d$y - ybar) * (d$y - ybar))
  mse <- sse / df
  ic <- dr_ic(sse, n, m, sum(log(d$w)))
  fit$summary_of_fit <- list(sse = sse, mse = mse, rmse = sqrt(mse), rsquare = 1 - sse / sst, aicc = ic$aicc, bic = ic$bic,
                             mean_response = ybar, observations = n, sum_weights = wsum, df = df)
  q <- NULL; cov <- NULL
  Jf <- jac(p)
  if (all(is.finite(Jf))) q <- dr_qr(Jf * sw, numeric(n))
  if (!is.null(q) && q$ok) cov <- mse * dr_cov_unscaled(q$R)
  else warns <- c(warns, list("standard errors are not available: the gradient is singular at the estimate"))
  tq <- qt(0.975, df)
  fit$tcrit <- tq
  fit$parameters <- lapply(seq_len(m), function(j) {
    est <- p[j]; se <- if (is.null(cov)) NA_real_ else sqrt(cov[j, j])
    tr <- est / se
    list(term = info$params[j], estimate = est, std_error = se, t_ratio = tr, prob_t = 2 * pt(-abs(tr), df),
         lower_95 = est - tq * se, upper_95 = est + tq * se)
  })
  if (!is.null(cov)) {
    fit$cov <- lapply(seq_len(m), function(i) cov[i, ])
    fit$correlation <- lapply(seq_len(m), function(i) sapply(seq_len(m), function(j) cov[i, j] / (sqrt(cov[i, i]) * sqrt(cov[j, j]))))
  }
  fitted <- fun(p); res <- d$y - fitted
  fit$fitted <- fitted; fit$resid <- res
  fit$std_resid <- sw * res / sqrt(mse)
  # curve on a fine grid over this curve's data range, with the delta-method confidence band
  xs <- d$x; ng <- 80
  if (islog) { ug <- dr_seq(log10(min(xs)), log10(max(xs)), ng); xg <- 10^ug } else { xg <- dr_seq(min(xs), max(xs), ng); ug <- xg }
  fg <- dr_eval(model, ug, p)
  curve <- list(x = xg, fit = fg)
  if (isTRUE(opts$ci_band) && !is.null(cov)) {
    Gm <- dr_jac(model, ug, p); v <- numeric(ng)
    for (i in 1:m) { s <- numeric(ng); for (j in 1:m) s <- s + Gm[, i] * cov[i, j] * Gm[, j]; v <- v + s }
    se <- sqrt(v)
    curve$lower <- fg - tq * se; curve$upper <- fg + tq * se
  }
  fit$curve <- curve; fit$xg <- xg
  if (model == "linear_log") {
    b <- p[2]; effv <- 10^(-1 / b) - 1
    ef <- list(slope = b, intercept = p[1], efficiency = effv, efficiency_percent = 100 * effv, rsquare = fit$summary_of_fit$rsquare)
    if (!is.null(cov)) {
      seb <- sqrt(cov[2, 2]); ef$std_error <- abs(10^(-1 / b) * log(10) / (b * b)) * seb
      bl <- b - tq * seb; bu <- b + tq * seb
      if ((bl < 0 && bu < 0) || (bl > 0 && bu > 0)) {
        e1 <- 10^(-1 / bl) - 1; e2 <- 10^(-1 / bu) - 1
        ef$lower_95 <- min(e1, e2); ef$upper_95 <- max(e1, e2)
      } else { ef$lower_95 <- NA_real_; ef$upper_95 <- NA_real_ }
    }
    fit$efficiency <- ef
  }
  # EC values and inverse predictions
  xr <- range(xs)
  out_x <- function(u0, se) {
    if (islog) list(x = 10^u0, lower = 10^(u0 - tq * se), upper = 10^(u0 + tq * se))
    else list(x = u0, lower = u0 - tq * se, upper = u0 + tq * se)
  }
  if (model %in% DR_ASYMPTOTIC && length(opts$ec) && !is.null(cov)) {
    fit$ec <- lapply(opts$ec, function(pc) {
      fr <- pc / 100; r <- dr_inv(model, p, fr, TRUE)
      if (is.null(r)) return(list(percent = pc, y = NA_real_, x = NA_real_, std_error = NA_real_, lower = NA_real_, upper = NA_real_, note = "no solution"))
      se <- sqrt(dr_quad(r$grad, cov))
      ox <- out_x(r$u, se)
      lev <- switch(model, gompertz3 = p[1] * fr, michaelis_menten = p[1] * fr, { a <- dr_lg(model, p); a$lo + fr * (a$up - a$lo) })
      list(percent = pc, y = lev, x = ox$x, std_error = se, lower = ox$lower, upper = ox$upper, note = "")
    })
  }
  if (length(opts$inverse) && !is.null(cov)) {
    fit$inverse <- lapply(opts$inverse, function(y0) {
      r <- dr_inv(model, p, y0, FALSE)
      if (is.null(r)) return(list(y = y0, x = NA_real_, std_error = NA_real_, lower = NA_real_, upper = NA_real_, extrapolated = FALSE, note = "no solution at this response"))
      se <- sqrt(dr_quad(r$grad, cov))
      ox <- out_x(r$u, se)
      ex <- is.finite(ox$x) && (ox$x < xr[1] || ox$x > xr[2])
      list(y = y0, x = ox$x, std_error = se, lower = ox$lower, upper = ox$upper, extrapolated = ex, note = if (ex) "outside the range of the data" else "")
    })
  }
  fit$warnings <- warns
  fit
}

# Solves the model for u at a response (y0, or the fraction fr of the asymptote range when rel is TRUE) and returns the
# gradient of u with respect to the parameters. NULL when the response cannot be reached.
dr_inv <- function(model, p, y0, rel) {
  if (model %in% DR_LOGISTIC) {
    a <- dr_lg(model, p)
    if (a$s == 0 || a$up == a$lo) return(NULL)
    if (rel) { q <- y0; dqlo <- 0; dqup <- 0 } else { q <- (y0 - a$lo) / (a$up - a$lo); dqlo <- -(1 - q) / (a$up - a$lo); dqup <- -q / (a$up - a$lo) }
    if (!(q > 0 && q < 1)) return(NULL)
    g5 <- model == "logistic5"
    tt <- if (g5) q^(1 / a$g) else q
    L <- log(tt / (1 - tt)); u <- a$c + L / a$s
    dudt <- (1 / a$s) / (tt * (1 - tt))
    dtdq <- if (g5) tt / (a$g * q) else 1
    dtdg <- if (g5) -tt * log(q) / (a$g * a$g) else 0
    dudq <- dudt * dtdq
    dlo <- dudq * dqlo; dup <- dudq * dqup; dc <- 1; ds <- -L / (a$s * a$s); dg <- dudt * dtdg
    grad <- switch(model, logistic4 = c(dlo, dup, dc, ds), logistic5 = c(dlo, dup, dc, ds, dg), logistic3 = c(dup, dc, ds), logistic2 = c(dc, ds))
    return(list(u = u, grad = grad))
  }
  switch(model,
    gompertz3 = {
      a <- p[1]; b <- p[2]; cc <- p[3]
      if (b == 0 || a == 0) return(NULL)
      fr <- if (rel) y0 else y0 / a
      if (!(fr > 0 && fr < 1)) return(NULL)
      E <- -log(fr); u <- cc - log(E) / b
      dudfr <- 1 / (b * E * fr); dfrda <- if (rel) 0 else -fr / a
      list(u = u, grad = c(dudfr * dfrda, log(E) / (b * b), 1))
    },
    michaelis_menten = {
      V <- p[1]; K <- p[2]
      if (V == 0) return(NULL)
      if (rel) { fr <- y0; if (!(fr > 0 && fr < 1)) return(NULL); list(u = fr * K / (1 - fr), grad = c(0, fr / (1 - fr))) }
      else { fr <- y0 / V; if (!(fr > 0 && fr < 1)) return(NULL); list(u = K * y0 / (V - y0), grad = c(-K * y0 / ((V - y0) * (V - y0)), y0 / (V - y0))) }
    },
    exponential2 = {
      if (rel || p[2] == 0 || p[1] == 0) return(NULL)
      ratio <- y0 / p[1]; if (!(ratio > 0)) return(NULL)
      list(u = log(ratio) / p[2], grad = c(-1 / (p[1] * p[2]), -log(ratio) / (p[2] * p[2])))
    },
    exponential3 = {
      if (rel || p[3] == 0 || p[2] == 0) return(NULL)
      ratio <- (y0 - p[1]) / p[2]; if (!(ratio > 0)) return(NULL)
      list(u = log(ratio) / p[3], grad = c(-1 / ((y0 - p[1]) * p[3]), -1 / (p[2] * p[3]), -log(ratio) / (p[3] * p[3])))
    },
    linear_log = {
      if (rel || p[2] == 0) return(NULL)
      list(u = (y0 - p[1]) / p[2], grad = c(-1 / p[2], -(y0 - p[1]) / (p[2] * p[2])))
    })
}

# The model with some parameters shared across the curves (one parameter vector for the stacked data).
dr_shared <- function(model, groups, est, shared) {
  G <- length(groups); m <- ncol(est)
  idx <- matrix(0L, G, m); k <- 0L
  for (j in 1:m) {
    if (shared[j]) { k <- k + 1L; idx[, j] <- k } else for (g in 1:G) { k <- k + 1L; idx[g, j] <- k }
  }
  start <- numeric(k)
  for (j in 1:m) {
    if (shared[j]) start[idx[1, j]] <- sum(est[, j]) / G else for (g in 1:G) start[idx[g, j]] <- est[g, j]
  }
  u <- unlist(lapply(groups, function(d) d$u)); y <- unlist(lapply(groups, function(d) d$y)); w <- unlist(lapply(groups, function(d) d$w))
  sizes <- sapply(groups, function(d) length(d$u)); ends <- cumsum(sizes); starts <- ends - sizes + 1
  betas <- function(th, g) th[idx[g, ]]
  fun <- function(th) unlist(lapply(1:G, function(g) dr_eval(model, groups[[g]]$u, betas(th, g))))
  jac <- function(th) {
    J <- matrix(0, length(u), k)
    for (g in 1:G) { Jg <- dr_jac(model, groups[[g]]$u, betas(th, g)); rows <- starts[g]:ends[g]; for (j in 1:m) J[rows, idx[g, j]] <- Jg[, j] }
    J
  }
  gn <- dr_gn(fun, jac, start, y, w)
  if (!is.null(gn$error)) return(list(ok = FALSE))
  list(ok = gn$conv, sse = gn$ssr, npar = k)
}

dr_ftest <- function(sse_c, df_c, sse_s, df_s) {
  ndf <- df_c - df_s
  f <- ((sse_c - sse_s) / ndf) / (sse_s / df_s)
  if (!(f > 0)) f <- 0
  list(f_ratio = f, df_num = ndf, df_den = df_s, prob = pf(f, ndf, df_s, lower.tail = FALSE), sse_constrained = sse_c, sse_separate = sse_s)
}

op_dose_response <- function(cols, args) {
  xn <- args$x; yn <- args$y
  gn <- if (!is.null(args$group) && nzchar(args$group)) args$group else NULL
  wn <- if (!is.null(args$weight) && nzchar(args$weight)) args$weight else NULL
  model <- if (is.null(args$model)) "logistic4" else args$model
  if (is.null(DR_INFO[[model]])) return(list(error = paste0("unknown model '", model, "'")))
  models <- if (is.null(args$models)) character(0) else as.character(unlist(args$models))
  models <- unique(c(model, models))
  for (mm in models) if (is.null(DR_INFO[[mm]])) return(list(error = paste0("unknown model '", mm, "'")))
  xv <- num(cols[[xn]]); yv <- num(cols[[yn]])
  ok <- is.finite(xv) & is.finite(yv)
  gv <- NULL; wv <- NULL
  if (!is.null(gn)) { gv <- chr(cols[[gn]]); ok <- ok & !is.na(gv) & gv != "" }
  if (!is.null(wn)) {
    wv <- num(cols[[wn]]); ok <- ok & is.finite(wv)
    if (any(wv[ok] < 0)) return(list(error = paste0("weight column '", wn, "' has negative values")))
    ok <- ok & wv > 0
  }
  rows <- which(ok) - 1L
  x <- xv[ok]; y <- yv[ok]; n <- length(x)
  w <- if (is.null(wv)) rep(1, n) else wv[ok]
  g <- if (is.null(gv)) rep("", n) else gv[ok]
  needlog <- isTRUE(args$log_x) || ("linear_log" %in% models)
  if (needlog && any(x <= 0)) return(list(error = paste0("x must be positive to fit on log10 x (", sum(x <= 0), " values are zero or negative); turn log_x off or remove those rows")))
  levels <- if (is.null(gn)) "" else sort(unique(g), method = "radix")
  G <- length(levels)
  if (G > 12) return(list(error = paste0("group '", gn, "' has ", G, " levels; at most 12 curves are supported")))
  p1 <- length(DR_INFO[[model]]$params)
  if (is.null(gn) && n <= p1) return(list(error = paste0("needs more complete rows than parameters (", n, " rows, ", p1, " parameters)")))
  if (n < 3) return(list(error = "fewer than 3 complete rows"))
  if (!(max(y) > min(y))) return(list(error = "the response has no variation"))
  logx_for <- function(mm) isTRUE(args$log_x) || mm == "linear_log"
  opts <- list(ci_band = !identical(args$ci_band, FALSE),
               ec = if (is.null(args$ec)) numeric(0) else as.numeric(unlist(args$ec)),
               inverse = if (is.null(args$inverse)) numeric(0) else as.numeric(unlist(args$inverse)))
  gdata <- lapply(seq_len(G), function(k) {
    sel <- if (is.null(gn)) rep(TRUE, n) else g == levels[k]
    list(x = x[sel], y = y[sel], w = w[sel], idx = which(sel))
  })
  mkdata <- function(d, islog) { d$u <- if (islog) log10(d$x) else d$x; d }
  fit_model <- function(mm, mopts) {
    islog <- logx_for(mm)
    lapply(gdata, function(d) {
      if (length(d$x) <= length(DR_INFO[[mm]]$params)) return(list(error = "needs more complete rows than parameters"))
      if (!(max(d$y) > min(d$y)) || !(max(d$x) > min(d$x))) return(list(error = "needs variation in both x and y"))
      # A curve with more parameters than distinct x values is not identified (rows tied at a few x values): R and the port would stop at different degenerate fits.
      kx <- length(unique(d$x)); pm <- length(DR_INFO[[mm]]$params)
      if (kx < pm) return(list(error = paste0(DR_INFO[[mm]]$label, " needs at least ", pm, " distinct x values; found ", kx)))
      dr_fit_one(mm, mkdata(d, islog), islog, mopts)
    })
  }
  primary <- fit_model(model, opts)
  good <- !sapply(primary, function(f) !is.null(f$error))
  if (!any(good)) return(list(error = paste0("the fit failed: ", primary[[1]]$error)))
  islog <- logx_for(model)
  warnings <- list()
  fits <- lapply(seq_len(G), function(k) {
    f <- primary[[k]]
    lab <- if (is.null(gn)) NA_character_ else levels[k]
    if (!is.null(f$error)) return(list(group = lab, error = f$error, n = length(gdata[[k]]$x)))
    o <- list(group = lab, n = f$n, df = f$df, converged = f$converged, iterations = f$iterations, tcrit = f$tcrit,
              parameters = f$parameters, estimates = f$estimates, summary_of_fit = f$summary_of_fit, curve = f$curve,
              warnings = f$warnings)
    for (nm in c("cov", "correlation", "ec", "inverse", "efficiency")) if (!is.null(f[[nm]])) o[[nm]] <- f[[nm]]
    o
  })
  for (k in seq_len(G)) for (wm in primary[[k]]$warnings) warnings <- c(warnings, list(if (is.null(gn)) wm else paste0(levels[k], ": ", wm)))
  for (k in seq_len(G)) if (!is.null(primary[[k]]$error)) warnings <- c(warnings, list(paste0(levels[k], ": ", primary[[k]]$error)))
  # Model Comparison: each model fit to every curve separately; sums of squares add across curves
  ybar_all <- sum(w * y) / sum(w); sst_all <- sum(w * (y - ybar_all) * (y - ybar_all))
  cmp <- lapply(models, function(mm) {
    fl <- if (mm == model) primary else fit_model(mm, list(ci_band = FALSE, ec = numeric(0), inverse = numeric(0)))
    bad <- which(sapply(fl, function(f) !is.null(f$error)))
    if (length(bad)) return(list(model = mm, label = DR_INFO[[mm]]$label, error = fl[[bad[1]]]$error))
    sse <- sum(sapply(fl, function(f) f$summary_of_fit$sse)); npar <- G * length(DR_INFO[[mm]]$params)
    dfr <- n - npar; ic <- dr_ic(sse, n, npar, sum(log(w)))
    row <- list(model = mm, label = DR_INFO[[mm]]$label, n_params = npar, sse = sse, mse = sse / dfr, rmse = sqrt(sse / dfr), rsquare = 1 - sse / sst_all,
                aicc = ic$aicc, bic = ic$bic, converged = all(sapply(fl, function(f) f$converged)), iterations = max(sapply(fl, function(f) f$iterations)))
    if (is.null(gn)) {
      xg <- primary[[1]]$xg
      row$curve_fit <- dr_eval(mm, if (logx_for(mm)) log10(xg) else xg, fl[[1]]$estimates)
    }
    row
  })
  res <- list(kind = "dose_response", x = xn, y = yn, group = if (is.null(gn)) NA_character_ else gn, weight = if (is.null(wn)) NA_character_ else wn,
              model = model, model_label = DR_INFO[[model]]$label, equation = DR_INFO[[model]]$eq,
              param_names = as.list(DR_INFO[[model]]$params), log_x = islog, u_label = if (islog) "log10(x)" else "x", n = n,
              levels = if (is.null(gn)) NULL else as.list(levels),
              points = list(x = x, y = y, w = w, group = if (is.null(gn)) NULL else match(g, levels) - 1L, row = rows),
              fits = fits, comparison = cmp)
  if (!isFALSE(args$residuals)) {
    fitted <- rep(NA_real_, n); resid <- rep(NA_real_, n); sres <- rep(NA_real_, n)
    for (k in seq_len(G)) if (is.null(primary[[k]]$error)) { ii <- gdata[[k]]$idx; fitted[ii] <- primary[[k]]$fitted; resid[ii] <- primary[[k]]$resid; sres[ii] <- primary[[k]]$std_resid }
    res$residuals <- list(row = rows, fitted = fitted, residual = resid, std_residual = sres)
  }
  # Comparisons across curves
  if (G >= 2 && !isFALSE(args$compare) && all(good)) {
    m <- length(DR_INFO[[model]]$params); N <- n
    groups <- lapply(gdata, function(d) mkdata(d, islog))
    est <- do.call(rbind, lapply(primary, function(f) f$estimates))
    sse_s <- sum(sapply(primary, function(f) f$summary_of_fit$sse)); df_s <- N - G * m
    cw <- list(); cres <- NULL
    if (df_s > 0) {
      test <- function(shared) {
        s <- dr_shared(model, groups, est, shared)
        if (!s$ok) return(NULL)
        dr_ftest(s$sse, N - s$npar, sse_s, df_s)
      }
      eq <- test(rep(TRUE, m))
      if (is.null(eq)) cw <- c(cw, list("the pooled fit did not converge; the test of equal parameters is not available"))
      par <- NULL; pfree <- NULL
      if (model %in% DR_LOGISTIC) {
        free <- if (model == "logistic3") 2 else if (model == "logistic2") 1 else 3
        sh <- rep(TRUE, m); sh[free] <- FALSE
        par <- test(sh); pfree <- DR_INFO[[model]]$params[free]
        if (is.null(par)) cw <- c(cw, list("the fit with common slope and asymptotes did not converge; the parallelism test is not available"))
      }
      byp <- lapply(seq_len(m), function(j) {
        sh <- rep(FALSE, m); sh[j] <- TRUE
        r <- test(sh)
        if (is.null(r)) list(term = DR_INFO[[model]]$params[j], note = "did not converge") else c(list(term = DR_INFO[[model]]$params[j]), r)
      })
      cres <- list(sse_separate = sse_s, df_separate = df_s, equal = eq, parallel = par, parallel_free = pfree, by_parameter = byp, warnings = cw)
    } else cres <- list(warnings = list("too few rows to compare the curves (each curve uses every degree of freedom)"))
    res$compare_parameters <- cres
  }
  res$warnings <- warnings
  res
}
