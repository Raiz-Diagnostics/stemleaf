# Stemleaf: Limit of Detection (the detection-capability study of a diagnostic assay). Called by
# tools/limit_of_detection.mjs as op "limit_of_detection"; the JavaScript port is ui/kit-r-limit_of_detection.js and
# r/compare.mjs limit_of_detection proves the two agree. Three modes (args$mode):
#
#  classical   Limit of Blank and Limit of Detection from blank results and low-level samples, after Armbruster and
#              Pry (2008, Clin Biochem Rev 29 Suppl 1: S49-S52).
#                LoB, nonparametric: the 95th percentile of the B blank results at rank position 0.5 + 0.95 B, linear
#                  interpolation between the neighboring ordered values (clamped to the smallest and largest).
#                LoB, parametric:    mean(blank) + 1.645 SD(blank).
#                LoD = LoB + c_p SD_L, SD_L the pooled SD of the J low-level samples (L results, L - J degrees of
#                  freedom), c_p = 1.645 / (1 - 1 / (4 (L - J))).
#              The user picks which LoB enters the LoD (args$lob_method); both are reported. With a reagent-lot column
#              each lot gets its own LoB and LoD from its own results and the maximum is reported. The constant 1.645
#              is the rounded value used in the paper (the exact 95th normal percentile is 1.6449).
#  probit      Hit rate by concentration: Wilson intervals; probit regression of the detected fraction on log10
#              concentration (concentrations above zero only), by iteratively reweighted least squares written as
#              glm.fit does it (mustart = (n y + 0.5) / (n + 1), step: weighted QR, stop when
#              |dev - devold| / (|dev| + 0.1) < 1e-8, at most 25 iterations); the concentration at hit rate p is
#              10^((qnorm(p) - b0) / b1), its interval by the delta method on the log10 scale (the same as
#              MASS::dose.p's standard error); deviance and Pearson chi-square against the saturated model, df = levels - 2.
#  loq         Precision profile (CV by concentration, optional bias against assigned values) and the Limit of
#              Quantitation: the lowest level whose CV (and optionally |bias|) meets the goals. An optional power
#              fit ln CV = ln a + b ln conc by least squares, and the concentration where the fitted CV equals the target.
# op_lod_reference() runs the same probit fit through glm() and MASS::dose.p for the harness (r/lod-reference.mjs).

lod_z <- 1.645

lod_wilson <- function(x, n, z) {
  if (n <= 0) return(c(NA_real_, NA_real_))
  p <- x / n; d <- 1 + z * z / n
  ctr <- (p + z * z / (2 * n)) / d
  hw <- z * sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
  c(if (x == 0) 0 else max(0, ctr - hw), if (x == n) 1 else min(1, ctr + hw))
}

# ---------------------------------------------------------------- classical
lod_lob_np <- function(x, level = 0.95) {
  B <- length(x)
  if (B < 1) return(list(value = NA_real_, rank = NA_real_))
  xs <- sort(x); r <- 0.5 + level * B; lo <- floor(r); fr <- r - lo
  v <- if (lo < 1) xs[1] else if (lo >= B) xs[B] else xs[lo] + fr * (xs[lo + 1] - xs[lo])
  list(value = v, rank = r)
}

# One stratum (all lots together, or one lot): blank = numeric vector, lows = list(sample, y).
lod_stratum <- function(blank, lows, lob_method) {
  B <- length(blank); L <- length(lows$y)
  bm <- if (B >= 1) mean(blank) else NA_real_
  bs <- if (B >= 2) sd(blank) else NA_real_
  np <- lod_lob_np(blank)
  lob_par <- if (B >= 2) bm + lod_z * bs else NA_real_
  lob <- if (lob_method == "parametric") lob_par else np$value
  groups <- sort(unique(lows$sample), method = "radix")
  J <- length(groups)
  samples <- lapply(groups, function(g) {
    v <- lows$y[lows$sample == g]
    list(sample = g, n = length(v), mean = mean(v), sd = if (length(v) >= 2) sd(v) else NA_real_)
  })
  ss <- 0
  for (g in groups) { v <- lows$y[lows$sample == g]; ss <- ss + sum((v - mean(v))^2) }
  df <- L - J
  sdl <- if (df >= 1) sqrt(ss / df) else NA_real_
  cp <- if (df >= 1) lod_z / (1 - 1 / (4 * df)) else NA_real_
  lod_np <- np$value + cp * sdl
  lod_par <- lob_par + cp * sdl
  lod <- if (lob_method == "parametric") lod_par else lod_np
  msg <- NULL
  if (B < 1) msg <- "no blank results"
  else if (L < 1) msg <- "no low-level results"
  else if (df < 1) msg <- "the low-level samples need replicates: L - J must be at least 1 to estimate their SD"
  below <- if (L >= 1 && is.finite(lob)) sum(lows$y <= lob) / L else NA_real_
  list(n_blank = B, blank_mean = bm, blank_sd = bs, lob_rank = np$rank, lob_nonparametric = np$value, lob_parametric = lob_par,
       lob = lob, n_low = L, n_samples = J, df = df, sd_pooled = sdl, c_p = cp, samples = samples,
       lod_nonparametric = lod_np, lod_parametric = lod_par, lod = lod, frac_low_at_or_below_lob = below, message = msg)
}

lod_classical <- function(cols, args) {
  if (is.null(args$y) || is.null(cols[[args$y]])) return(list(error = "classical mode needs a result column (y)"))
  if (is.null(args$type) || is.null(cols[[args$type]])) return(list(error = "classical mode needs a column that tells blank results from low-level samples (type)"))
  y <- num(cols[[args$y]]); ty <- chr(cols[[args$type]])
  lot <- if (!is.null(args$lot)) chr(cols[[args$lot]]) else NULL
  sm <- if (!is.null(args$sample)) chr(cols[[args$sample]]) else NULL
  row <- seq_along(y) - 1L   # position of each row among the rows passed in (the plots' data-i)
  ok <- !is.na(y) & !is.na(ty) & ty != ""
  if (!is.null(lot)) ok <- ok & !is.na(lot) & lot != ""
  levs <- sort(unique(ty[ok]), method = "radix")
  bl <- args$blank_level
  if (is.null(bl) || !(bl %in% levs)) return(list(error = paste0("blank level '", if (is.null(bl)) "" else bl, "' is not a value of '", args$type, "'; the values are: ", paste(levs, collapse = ", "))))
  isb <- ty == bl
  key <- if (!is.null(sm)) sm else ty
  ok <- ok & (isb | (!is.na(key) & key != ""))
  y <- y[ok]; isb <- isb[ok]; key <- key[ok]; row <- row[ok]; lot <- if (!is.null(lot)) lot[ok] else NULL
  lm <- if (!is.null(args$lob_method) && args$lob_method == "parametric") "parametric" else "nonparametric"
  if (sum(isb) < 1) return(list(error = "there are no blank results among the complete rows"))
  if (sum(!isb) < 1) return(list(error = "there are no low-level results among the complete rows"))
  mk <- function(sel) lod_stratum(y[sel & isb], list(sample = key[sel & !isb], y = y[sel & !isb]), lm)
  overall <- mk(rep(TRUE, length(y)))
  lots <- list(); mx <- NULL
  if (!is.null(lot)) {
    lv <- sort(unique(lot), method = "radix")
    if (length(lv) >= 2) {
      lots <- lapply(lv, function(l) { s <- mk(lot == l); s$lot <- l; s })
      best <- NA_real_; who <- NA_character_
      for (s in lots) if (is.finite(s$lod) && (is.na(best) || s$lod > best)) { best <- s$lod; who <- s$lot }
      mx <- list(lot = who, lod = best)
      mb <- NA_real_; mw <- NA_character_
      for (s in lots) if (is.finite(s$lob) && (is.na(mb) || s$lob > mb)) { mb <- s$lob; mw <- s$lot }
      mx$lob_lot <- mw; mx$lob <- mb
    }
  }
  list(kind = "lod", mode = "classical", y = args$y, type = args$type, blank_level = bl, lob_method = lm,
       lot = args$lot, sample = args$sample, z = lod_z, n = length(y), overall = overall, lots = lots, max_lot = mx,
       blank = list(value = as.list(y[isb]), lot = if (!is.null(lot)) as.list(lot[isb]) else NULL, row = as.list(row[isb])),
       low = list(value = as.list(y[!isb]), sample = as.list(key[!isb]), lot = if (!is.null(lot)) as.list(lot[!isb]) else NULL, row = as.list(row[!isb])))
}

# ---------------------------------------------------------------- probit
lod_probit_fit <- function(x, y, wt) {
  eps <- .Machine$double.eps; thresh <- -qnorm(eps)
  linkinv <- function(eta) pnorm(pmin(pmax(eta, -thresh), thresh))
  mu_eta <- function(eta) pmax(dnorm(eta), eps)
  yly <- function(a, b) ifelse(a != 0, a * log(a / b), 0)
  devres <- function(y, mu, wt) 2 * wt * (yly(y, mu) + yly(1 - y, 1 - mu))
  X <- cbind(1, x)
  mustart <- (wt * y + 0.5) / (wt + 1)
  eta <- qnorm(mustart); mu <- linkinv(eta)
  devold <- sum(devres(y, mu, wt)); dev <- devold
  conv <- FALSE; iter <- 0L; beta <- NULL; Rm <- NULL
  for (iter in 1:25) {
    me <- mu_eta(eta); z <- eta + (y - mu) / me
    w <- sqrt(wt * me^2 / (mu * (1 - mu)))
    q <- qr(X * w)
    if (q$rank < 2) return(list(error = "singular"))
    beta <- as.numeric(qr.coef(q, z * w)); Rm <- qr.R(q)
    eta <- as.numeric(X %*% beta); mu <- linkinv(eta)
    dev <- sum(devres(y, mu, wt))
    if (!is.finite(dev)) return(list(error = "non-finite deviance"))
    if (abs(dev - devold) / (abs(dev) + 0.1) < 1e-8) { conv <- TRUE; break }
    devold <- dev
  }
  wtdmu <- sum(wt * y) / sum(wt)
  nulldev <- sum(devres(y, rep(wtdmu, length(y)), wt))
  cv <- chol2inv(Rm)
  list(beta = beta, cov = cv, eta = eta, mu = mu, dev = dev, nulldev = nulldev, conv = conv, iter = if (conv) iter else 25L)
}

# Levels of a hit-rate study from either a detected column (+ the level that counts as detected) or hits and trials.
lod_levels <- function(cols, args) {
  if (is.null(args$conc) || is.null(cols[[args$conc]])) return(list(error = "probit mode needs a concentration column (conc)"))
  conc <- num(cols[[args$conc]])
  row <- seq_along(conc) - 1L   # position of each row among the rows passed in (the plots' data-i)
  if (!is.null(args$hits) && !is.null(args$trials)) {
    h <- num(cols[[args$hits]]); tr <- num(cols[[args$trials]])
    ok <- !is.na(conc) & !is.na(h) & !is.na(tr)
    conc <- conc[ok]; h <- h[ok]; tr <- tr[ok]; row <- row[ok]
    if (any(tr < 1 | h < 0 | h > tr | h != round(h) | tr != round(tr))) return(list(error = "hits and trials must be whole numbers with 0 <= hits <= trials and trials >= 1"))
  } else if (!is.null(args$detected)) {
    d <- chr(cols[[args$detected]])
    ok <- !is.na(conc) & !is.na(d) & d != ""
    conc <- conc[ok]; d <- d[ok]; row <- row[ok]
    dl <- args$detected_level
    vals <- sort(unique(d), method = "radix")
    if (length(vals) > 2) return(list(error = paste0("'", args$detected, "' has ", length(vals), " distinct values; a detected column has two (detected and not detected)")))
    if (is.null(dl) || !(dl %in% vals)) return(list(error = paste0("the detected level '", if (is.null(dl)) "" else dl, "' is not a value of '", args$detected, "'; the values are: ", paste(vals, collapse = ", "))))
    h <- as.numeric(d == dl); tr <- rep(1, length(d))
  } else return(list(error = "probit mode needs a detected column (detected) or hits and trials columns"))
  if (length(conc) < 1) return(list(error = "there are no complete rows"))
  if (any(conc < 0)) return(list(error = "concentrations must not be negative"))
  lv <- sort(unique(conc))
  nl <- vapply(lv, function(c) sum(tr[conc == c]), numeric(1))
  hl <- vapply(lv, function(c) sum(h[conc == c]), numeric(1))
  list(conc = lv, n = nl, hits = hl, point_row = row, point_conc = conc, point_rate = h / tr)   # one point per row: its hit rate (0 or 1 for a detected column)
}

lod_probit <- function(cols, args) {
  lev <- lod_levels(cols, args)
  if (!is.null(lev$error)) return(lev)
  alpha <- if (is.null(args$alpha)) 0.05 else args$alpha
  if (!is.numeric(alpha) || alpha <= 0 || alpha >= 1) return(list(error = "alpha must be between 0 and 1"))
  p0 <- if (is.null(args$hit_level)) 0.95 else args$hit_level
  if (!is.numeric(p0) || p0 <= 0.5 || p0 >= 1) return(list(error = "the detection level must be between 0.5 and 1 (for example 0.95)"))
  lv <- lev$conc; nl <- lev$n; hl <- lev$hits; K <- length(lv)
  pos <- lv > 0
  if (sum(pos) < 2) return(list(error = "the probit fit needs at least two concentrations above zero"))
  A <- lv[pos & hl > 0]; Bm <- lv[pos & hl < nl]
  if (length(A) < 1) return(list(error = "nothing was detected at any concentration above zero, so there is no curve to fit"))
  if (length(Bm) < 1) return(list(error = "everything was detected at every concentration above zero, so the 95 percent point cannot be placed; add lower concentrations"))
  if (max(Bm) <= min(A) || max(A) <= min(Bm)) return(list(error = "the hit rates are 0 at the lower concentrations and 1 at the higher ones with no level in between (complete or quasi-complete separation): the probit fit does not exist. Add concentrations near the detection limit, so that at least one level has a hit rate between 0 and 1"))
  x <- log10(lv[pos]); y <- hl[pos] / nl[pos]; wt <- nl[pos]
  fit <- lod_probit_fit(x, y, wt)
  if (!is.null(fit$error)) return(list(error = paste0("The probit fit failed: ", fit$error)))
  if (!isTRUE(fit$conv)) return(list(error = "The probit fit did not converge in 25 iterations; the estimates are unstable"))
  eps <- 10 * .Machine$double.eps
  if (any(fit$mu > 1 - eps | fit$mu < eps)) return(list(error = "The probit fit produced fitted probabilities of 0 or 1 (separation); the estimates are unstable"))
  b <- fit$beta; V <- fit$cov
  se <- c(sqrt(V[1, 1]), sqrt(V[2, 2]))
  zc <- qnorm(1 - alpha / 2); zw <- b / se
  m <- sum(pos); dfr <- m - 2L
  # Pearson residual (h - n p) / sqrt(n p q) written as (h q - (n - h) p) / sqrt(n p q) with q = pnorm(-eta), so a hit rate
  # of 0 or 1 at a fitted probability near 1 or 0 does not lose its digits to cancellation.
  pp <- pnorm(fit$eta); qq <- pnorm(-fit$eta); hp <- hl[pos]
  pres <- (hp * qq - (wt - hp) * pp) / sqrt(wt * pp * qq)
  pear <- sum(pres^2)
  zw_ci <- zc
  rows <- vector("list", K); j <- 0L
  for (i in seq_len(K)) {
    ci <- lod_wilson(hl[i], nl[i], zc)
    r <- list(conc = lv[i], n = nl[i], hits = hl[i], rate = hl[i] / nl[i], lower = ci[1], upper = ci[2], in_fit = pos[i])
    if (pos[i]) { j <- j + 1L; r$fitted <- fit$mu[j]; r$pearson_resid <- pres[j] }
    else { r$fitted <- NA_real_; r$pearson_resid <- NA_real_ }
    rows[[i]] <- r
  }
  levels_out <- unique(c(0.95, p0)); levels_out <- sort(levels_out)
  lod_msg <- NULL
  lods <- lapply(levels_out, function(p) {
    if (!(b[2] > 0)) return(list(level = p, log10 = NA_real_, conc = NA_real_, lower = NA_real_, upper = NA_real_, se_log10 = NA_real_))
    g <- (qnorm(p) - b[1]) / b[2]
    gr <- c(-1 / b[2], -g / b[2])
    v <- sum(gr * as.numeric(V %*% gr))
    s <- sqrt(v)
    list(level = p, log10 = g, conc = 10^g, lower = 10^(g - zc * s), upper = 10^(g + zc * s), se_log10 = s)
  })
  if (!(b[2] > 0)) lod_msg <- "the fitted slope is not positive, so the hit rate does not rise with concentration and no detection limit can be placed"
  # A nearly flat fit puts the limit at 10^388 or so: the number overflows and the curve would be drawn with infinite coordinates. No limit then.
  lod_ok <- b[2] > 0 && all(vapply(lods, function(l) is.finite(l$log10) && is.finite(l$se_log10) && abs(l$log10) + zc * l$se_log10 <= 300, logical(1)))
  if (b[2] > 0 && !lod_ok) {
    lod_msg <- "the fitted slope is so shallow that a detection limit or its interval would lie beyond 1e300 or below 1e-300 times the units; no detection limit can be placed"
    lods <- lapply(lods, function(l) list(level = l$level, log10 = NA_real_, conc = NA_real_, lower = NA_real_, upper = NA_real_, se_log10 = NA_real_))
  }
  # fitted curve with a pointwise band (delta method on the linear predictor)
  lg <- c(x, if (lod_ok) vapply(lods, function(l) l$log10, numeric(1)) else numeric(0))
  lo <- min(lg); hi <- max(lg); sp <- hi - lo
  if (!(sp > 0)) { lo <- lo - 0.5; hi <- hi + 0.5 } else { lo <- lo - 0.05 * sp; hi <- hi + 0.05 * sp }
  G <- 80L; grid <- lo + (hi - lo) * (0:(G - 1)) / (G - 1)
  eta <- b[1] + b[2] * grid
  seta <- sqrt(V[1, 1] + 2 * grid * V[1, 2] + grid^2 * V[2, 2])
  list(kind = "lod", mode = "probit", conc = args$conc, n = sum(nl), alpha = alpha, level = p0,
       levels = rows,
       points = list(row = as.list(lev$point_row), conc = as.list(lev$point_conc), rate = as.list(lev$point_rate)),
       fit = list(intercept = b[1], slope = b[2], se_intercept = se[1], se_slope = se[2], z_intercept = zw[1], z_slope = zw[2],
                  p_intercept = 2 * pnorm(-abs(zw[1])), p_slope = 2 * pnorm(-abs(zw[2])),
                  cov = list(v00 = V[1, 1], v01 = V[1, 2], v11 = V[2, 2]),
                  deviance = fit$dev, null_deviance = fit$nulldev, df = dfr, pearson = pear,
                  p_deviance = if (dfr >= 1) pchisq(fit$dev, dfr, lower.tail = FALSE) else NA_real_,
                  p_pearson = if (dfr >= 1) pchisq(pear, dfr, lower.tail = FALSE) else NA_real_,
                  iterations = fit$iter, n_levels = m, zcrit = zc),
       lod = lods, lod_message = lod_msg,
       curve = list(log10 = as.list(grid), conc = as.list(10^grid), p = as.list(pnorm(eta)), lower = as.list(pnorm(eta - zc * seta)), upper = as.list(pnorm(eta + zc * seta))))
}

# ---------------------------------------------------------------- limit of quantitation
lod_loq <- function(cols, args) {
  if (is.null(args$conc) || is.null(cols[[args$conc]])) return(list(error = "loq mode needs a concentration column (conc)"))
  if (is.null(args$y) || is.null(cols[[args$y]])) return(list(error = "loq mode needs a result column (y)"))
  conc <- num(cols[[args$conc]]); y <- num(cols[[args$y]])
  asg <- if (!is.null(args$assigned)) num(cols[[args$assigned]]) else NULL
  target <- if (is.null(args$cv_target)) 20 else args$cv_target
  goal <- args$bias_goal
  if (!is.numeric(target) || !(target > 0)) return(list(error = "the CV target must be a positive percentage"))
  if (!is.null(goal) && (!is.numeric(goal) || !(goal > 0))) return(list(error = "the bias goal must be a positive percentage"))
  if (!is.null(goal) && is.null(asg)) return(list(error = "a bias goal needs the assigned-value column"))
  row <- seq_along(conc) - 1L   # position of each row among the rows passed in (the plots' data-i)
  ok <- !is.na(conc) & !is.na(y)
  if (!is.null(asg)) ok <- ok & !is.na(asg)
  conc <- conc[ok]; y <- y[ok]; row <- row[ok]; asg <- if (!is.null(asg)) asg[ok] else NULL
  if (length(y) < 2) return(list(error = "fewer than 2 complete rows"))
  lv <- sort(unique(conc)); K <- length(lv)
  if (K < 2) return(list(error = "the precision profile needs at least two concentration levels"))
  rows <- vector("list", K); meets <- logical(K)
  for (i in seq_len(K)) {
    sel <- conc == lv[i]; v <- y[sel]; n <- length(v); m <- mean(v)
    s <- if (n >= 2) sd(v) else NA_real_
    cv <- if (n >= 2 && m > 0) 100 * s / m else NA_real_
    a <- if (!is.null(asg)) mean(asg[sel]) else NA_real_
    bias <- if (!is.null(asg)) m - a else NA_real_
    bp <- if (!is.null(asg) && a != 0) 100 * bias / a else NA_real_
    mc <- !is.na(cv) && cv <= target
    mb <- if (is.null(goal)) NA else (!is.na(bp) && abs(bp) <= goal)
    meets[i] <- mc && (is.na(mb) || mb)
    rows[[i]] <- list(conc = lv[i], n = n, mean = m, sd = s, cv = cv, assigned = a, bias = bias, bias_pct = bp, meets_cv = mc, meets_bias = mb, meets = meets[i])
  }
  idx <- which(meets)
  loq <- NULL
  if (length(idx)) { k <- idx[1]; loq <- list(conc = lv[k], index = k, all_higher_meet = all(meets[k:K])) }
  cvs <- vapply(rows, function(r) r$cv, numeric(1))
  usefit <- is.null(args$power_fit) || isTRUE(args$power_fit)
  pf <- !is.na(cvs) & cvs > 0 & lv > 0
  pwr <- NULL
  if (usefit && sum(pf) >= 3) {
    lx <- log(lv[pf]); ly <- log(cvs[pf]); mx <- mean(lx); my <- mean(ly)
    sxx <- sum((lx - mx)^2); sl <- sum((lx - mx) * (ly - my)) / sxx; ic <- my - sl * mx
    syy <- sum((ly - my)^2)
    r2 <- if (syy > 0) 1 - sum((ly - ic - sl * lx)^2) / syy else NA_real_
    lo <- min(lx); hi <- max(lx); G <- 60L
    gx <- lo + (hi - lo) * (0:(G - 1)) / (G - 1)
    at <- if (sl < 0) exp((log(target) - ic) / sl) else NA_real_
    pwr <- list(a = exp(ic), b = sl, rsquare = r2, n_levels = sum(pf),
                conc_at_target = at, extrapolated = if (is.na(at)) NA else (at < min(lv[pf]) || at > max(lv[pf])),
                curve = list(conc = as.list(exp(gx)), cv = as.list(exp(ic) * exp(gx)^sl)))
  }
  list(kind = "lod", mode = "loq", conc = args$conc, y = args$y, assigned = args$assigned, n = length(y), cv_target = target, bias_goal = goal,
       levels = rows, loq = loq, power = pwr, points = list(row = as.list(row), conc = as.list(conc), y = as.list(y)))
}

op_limit_of_detection <- function(cols, args) {
  mode <- if (is.null(args$mode)) "classical" else args$mode
  if (mode == "classical") lod_classical(cols, args)
  else if (mode == "probit") lod_probit(cols, args)
  else if (mode == "loq") lod_loq(cols, args)
  else list(error = paste0("unknown mode '", mode, "'; use classical, probit or loq"))
}

# Reference for r/lod-reference.mjs: the same probit fit through glm() and MASS::dose.p (grouped binomial, response cbind(hits, misses)).
op_lod_reference <- function(cols, args) {
  lev <- lod_levels(cols, args)
  if (!is.null(lev$error)) return(lev)
  pos <- lev$conc > 0
  d <- data.frame(x = log10(lev$conc[pos]), h = lev$hits[pos], m = lev$n[pos] - lev$hits[pos])
  g <- glm(cbind(h, m) ~ x, family = binomial(link = "probit"), data = d)
  gt <- glm(cbind(h, m) ~ x, family = binomial(link = "probit"), data = d, control = glm.control(epsilon = 1e-14, maxit = 200))
  s <- summary(g); V <- s$cov.unscaled
  out <- list(intercept = unname(coef(g)[1]), slope = unname(coef(g)[2]), se_intercept = unname(s$coefficients[1, 2]), se_slope = unname(s$coefficients[2, 2]),
              v01 = V[1, 2], deviance = g$deviance, null_deviance = g$null.deviance, df = g$df.residual,
              pearson = sum(residuals(g, "pearson")^2), tight_intercept = unname(coef(gt)[1]), tight_slope = unname(coef(gt)[2]))
  ps <- if (is.null(args$levels)) c(0.95) else unlist(args$levels)
  if (requireNamespace("MASS", quietly = TRUE)) {
    out$dose_p <- lapply(ps, function(p) { dp <- MASS::dose.p(g, p = p); list(level = p, log10 = as.numeric(dp), se = as.numeric(attr(dp, "SE"))) })
  } else out$dose_p <- NULL
  out
}
