# Reference for Dose Response / Fit Curve (op dose_response): nonlinear least squares with R's nls() (Gauss-Newton, tight
# tolerance, several starting values, best converged fit kept), standard errors and covariance from nls's own vcov, AICc and BIC
# from logLik(), EC values and inverse predictions by the delta method with a numerical gradient (central differences) of an
# independently derived inverse. Not covered: the F tests that compare curves (compare_parameters), and the confidence band
# (a delta-method function of the covariance already compared).

drr_models <- list(
  logistic4 = list(p = c("lo", "up", "c", "s"), f = "lo + (up - lo) / (1 + exp(-s * (u - c)))"),
  logistic5 = list(p = c("lo", "up", "c", "s", "g"), f = "lo + (up - lo) / (1 + exp(-s * (u - c)))^g"),
  logistic3 = list(p = c("up", "c", "s"), f = "up / (1 + exp(-s * (u - c)))"),
  logistic2 = list(p = c("c", "s"), f = "1 / (1 + exp(-s * (u - c)))"),
  exponential2 = list(p = c("a", "b"), f = "a * exp(b * u)"),
  exponential3 = list(p = c("a", "b", "c"), f = "a + b * exp(c * u)"),
  michaelis_menten = list(p = c("vmax", "km"), f = "vmax * u / (km + u)"),
  gompertz3 = list(p = c("asym", "g", "c"), f = "asym * exp(-exp(-g * (u - c)))"),
  linear_log = list(p = c("a", "b"), f = "a + b * u"))
drr_eval <- function(model, u, p) { e <- as.list(setNames(p, drr_models[[model]]$p)); e$u <- u; eval(parse(text = drr_models[[model]]$f), e) }

drr_starts <- function(model, u, y) {
  rg <- diff(range(y)); lo <- min(y) - 0.05 * rg; up <- max(y) + 0.05 * rg; sg <- if (cor(u, y) >= 0) 1 else -1; ur <- diff(range(u)); out <- list()
  cs <- quantile(u, c(0.2, 0.35, 0.5, 0.65, 0.8), names = FALSE); ss <- sg * c(1, 2, 4, 8) / ur
  switch(model,
    logistic4 = for (c0 in cs) for (s0 in ss) out[[length(out) + 1]] <- c(lo = lo, up = up, c = c0, s = s0),
    logistic5 = for (c0 in cs) for (s0 in ss) out[[length(out) + 1]] <- c(lo = lo, up = up, c = c0, s = s0, g = 1),
    logistic3 = for (c0 in cs) for (s0 in ss) out[[length(out) + 1]] <- c(up = up, c = c0, s = s0),
    logistic2 = for (c0 in cs) for (s0 in ss) out[[length(out) + 1]] <- c(c = c0, s = s0),
    michaelis_menten = for (k in quantile(u, c(0.2, 0.5, 0.8), names = FALSE)) out[[length(out) + 1]] <- c(vmax = up, km = k),
    gompertz3 = for (c0 in cs) for (g0 in ss) out[[length(out) + 1]] <- c(asym = up, g = g0, c = c0),
    exponential2 = { if (all(y > 0)) { f <- coef(lm(log(y) ~ u)); out[[1]] <- c(a = exp(f[[1]]), b = f[[2]]) } else out[[1]] <- c(a = mean(y), b = sg / ur) },
    exponential3 = for (k in c(-4, -2, -1, 1, 2, 4) / ur) for (a0 in c(lo, up)) out[[length(out) + 1]] <- c(a = a0, b = (if (k > 0) max(y) - a0 else y[which.min(u)] - a0) / exp(k * (if (k > 0) max(u) else min(u))), c = k))
  out
}

drr_fit <- function(model, u, y, w) {
  if (model == "linear_log") { f <- lm(y ~ u, weights = w); return(list(fit = f, p = unname(coef(f)), lm = TRUE)) }
  pn <- drr_models[[model]]$p   # analytic gradient from deriv(), so the relative-offset criterion can be driven to 1e-10
  gf <- deriv(as.formula(paste("~", drr_models[[model]]$f)), pn, function.arg = c("u", pn))
  fm <- as.formula(paste("y ~ gf(u,", paste(pn, collapse = ","), ")")); best <- NULL
  for (st in drr_starts(model, u, y)) {
    fit <- NULL; for (tl in c(1e-10, 1e-9, 1e-8, 1e-7)) { fit <- tryCatch(suppressWarnings(nls(fm, data = list(u = u, y = y), start = as.list(st), weights = w, control = nls.control(maxiter = 500, tol = tl, minFactor = 1e-12, warnOnly = TRUE))), error = function(e) NULL); if (!is.null(fit) && isTRUE(fit$convInfo$isConv)) break }
    if (is.null(fit) || !isTRUE(fit$convInfo$isConv)) next
    if (is.null(best) || deviance(fit) < deviance(best$fit) - 1e-12 * abs(deviance(best$fit))) best <- list(fit = fit, p = unname(coef(fit)), lm = FALSE)
  }
  best
}

drr_inv <- function(model, p, y0, rel) {   # u at response y0 (or at the fraction y0 of the asymptote range)
  switch(model,
    logistic4 = , logistic5 = , logistic3 = , logistic2 = {
      lo <- if (model %in% c("logistic4", "logistic5")) p[1] else 0; up <- if (model %in% c("logistic4", "logistic5")) p[2] else if (model == "logistic3") p[1] else 1
      c0 <- p[length(p) - (if (model == "logistic5") 2 else 1)]; s <- p[length(p) - (if (model == "logistic5") 1 else 0)]; g <- if (model == "logistic5") p[5] else 1
      q <- if (rel) y0 else (y0 - lo) / (up - lo); if (!(q > 0 && q < 1) || s == 0) return(NA_real_)
      Tt <- q^(1 / g); c0 + log(Tt / (1 - Tt)) / s },
    gompertz3 = { fr <- if (rel) y0 else y0 / p[1]; if (!(fr > 0 && fr < 1)) return(NA_real_); p[3] - log(-log(fr)) / p[2] },
    michaelis_menten = { fr <- if (rel) y0 else y0 / p[1]; if (!(fr > 0 && fr < 1)) return(NA_real_); fr * p[2] / (1 - fr) },
    exponential2 = { if (rel) return(NA_real_); r <- y0 / p[1]; if (!(r > 0)) NA_real_ else log(r) / p[2] },
    exponential3 = { if (rel) return(NA_real_); r <- (y0 - p[1]) / p[2]; if (!(r > 0)) NA_real_ else log(r) / p[3] },
    linear_log = { if (rel) return(NA_real_); (y0 - p[1]) / p[2] })
}
drr_numgrad <- function(f, p) vapply(seq_along(p), function(i) {   # five-point central difference, error O(h^4)
  h <- 1e-4 * max(abs(p[i]), 1e-3); at <- function(k) { q <- p; q[i] <- q[i] + k * h; f(q) }
  (-at(2) + 8 * at(1) - 8 * at(-1) + at(-2)) / (12 * h) }, numeric(1))

drr_one <- function(model, d, islog, args) {
  u <- if (islog) log10(d$x) else d$x; y <- d$y; w <- d$w; n <- length(y); m <- length(drr_models[[model]]$p)
  B <- drr_fit(model, u, y, w); if (is.null(B)) stop("reference nls did not converge for ", model)
  fit <- B$fit; p <- B$p; df <- n - m; sse <- sum(w * (y - drr_eval(model, u, p))^2); mse <- sse / df
  V <- if (B$lm) vcov(fit) else vcov(fit); se <- sqrt(diag(V)); tq <- qt(0.975, df)
  ll <- as.numeric(logLik(fit)); k <- m + 1; ybar <- sum(w * y) / sum(w); sst <- sum(w * (y - ybar)^2)
  o <- list(n = n, df = df, estimates = p,
    parameters = lapply(seq_len(m), function(j) list(estimate = p[j], std_error = se[j], t_ratio = p[j] / se[j], prob_t = 2 * pt(-abs(p[j] / se[j]), df), lower_95 = p[j] - tq * se[j], upper_95 = p[j] + tq * se[j])),
    summary_of_fit = list(sse = sse, mse = mse, rmse = sqrt(mse), rsquare = 1 - sse / sst, aicc = -2 * ll + 2 * k + 2 * k * (k + 1) / (n - k - 1), bic = -2 * ll + k * log(n), mean_response = ybar, sum_weights = sum(w), df = df),
    cov = lapply(seq_len(m), function(i) as.numeric(V[i, ])), correlation = lapply(seq_len(m), function(i) as.numeric(V[i, ] / (se[i] * se))))
  ox <- function(u0, s) if (islog) list(x = 10^u0, lower = 10^(u0 - tq * s), upper = 10^(u0 + tq * s)) else list(x = u0, lower = u0 - tq * s, upper = u0 + tq * s)
  if (length(args$ec) && model %in% c("logistic4", "logistic5", "logistic3", "logistic2", "gompertz3", "michaelis_menten")) o$ec <- lapply(as.numeric(unlist(args$ec)), function(pc) {
    fr <- pc / 100; u0 <- drr_inv(model, p, fr, TRUE); if (is.na(u0)) return(list(percent = pc))
    g <- drr_numgrad(function(pp) drr_inv(model, pp, fr, TRUE), p); s <- sqrt(as.numeric(t(g) %*% V %*% g)); r <- ox(u0, s)
    list(percent = pc, x = r$x, std_error = s, lower = r$lower, upper = r$upper) })
  if (length(args$inverse)) o$inverse <- lapply(as.numeric(unlist(args$inverse)), function(y0) {
    u0 <- drr_inv(model, p, y0, FALSE); if (is.na(u0)) return(list(y = y0))
    g <- drr_numgrad(function(pp) drr_inv(model, pp, y0, FALSE), p); s <- sqrt(as.numeric(t(g) %*% V %*% g)); r <- ox(u0, s)
    list(y = y0, x = r$x, std_error = s, lower = r$lower, upper = r$upper, extrapolated = is.finite(r$x) && (r$x < min(d$x) || r$x > max(d$x))) })
  if (model == "linear_log") { b <- p[2]; e <- 10^(-1 / b) - 1; sb <- se[2]; o$efficiency <- list(slope = b, intercept = p[1], efficiency = e, efficiency_percent = 100 * e, rsquare = 1 - sse / sst, std_error = abs(10^(-1 / b) * log(10) / b^2) * sb) }
  o$fit <- NULL; o$sse <- sse; o$p <- p; o
}

ref_dose_response <- function(cols, args) {
  xv <- cnum(cols[[args$x]]); yv <- cnum(cols[[args$y]]); ok <- is.finite(xv) & is.finite(yv)
  gn <- if (!is.null(args$group) && nzchar(args$group)) args$group else NULL; wn <- if (!is.null(args$weight) && nzchar(args$weight)) args$weight else NULL
  g <- if (is.null(gn)) rep("", length(xv)) else cchr(cols[[gn]]); if (!is.null(gn)) ok <- ok & !is.na(g) & g != ""
  w <- if (is.null(wn)) rep(1, length(xv)) else cnum(cols[[wn]]); if (!is.null(wn)) ok <- ok & is.finite(w) & w > 0
  x <- xv[ok]; y <- yv[ok]; w <- w[ok]; g <- g[ok]; model <- if (is.null(args$model)) "logistic4" else args$model
  models <- unique(c(model, as.character(unlist(args$models)))); lv <- sort(unique(g), method = "radix")
  islog <- function(mm) isTRUE(args$log_x) || mm == "linear_log"
  fits <- lapply(lv, function(l) { s <- g == l; drr_one(model, list(x = x[s], y = y[s], w = w[s]), islog(model), args) })
  fits_out <- lapply(fits, function(f) { f$sse <- NULL; f$p <- NULL; f })
  ybar <- sum(w * y) / sum(w); sst <- sum(w * (y - ybar)^2); n <- length(y)
  cmp <- lapply(models, function(mm) {
    fl <- if (mm == model) fits else lapply(lv, function(l) { s <- g == l; drr_one(mm, list(x = x[s], y = y[s], w = w[s]), islog(mm), list()) })
    sse <- sum(vapply(fl, function(f) f$sse, numeric(1))); npar <- length(lv) * length(drr_models[[mm]]$p); dfr <- n - npar
    n2ll <- n * (log(2 * pi * sse / n) + 1) - sum(log(w)); kk <- npar + 1
    list(n_params = npar, sse = sse, mse = sse / dfr, rmse = sqrt(sse / dfr), rsquare = 1 - sse / sst, aicc = n2ll + 2 * kk + 2 * kk * (kk + 1) / (n - kk - 1), bic = n2ll + kk * log(n))
  })
  out <- list(n = n, fits = fits_out, comparison = cmp)
  if (is.null(gn)) { s <- fits[[1]]; u <- if (islog(model)) log10(x) else x; fv <- drr_eval(model, u, s$p); r <- y - fv
    out$residuals <- list(fitted = fv, residual = r, std_residual = sqrt(w) * r / sqrt(s$sse / s$df)) }
  out
}
