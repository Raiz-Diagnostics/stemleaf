# Reference for Limit of Detection (op limit_of_detection), classical and probit modes. Classical: after Armbruster and Pry (2008,
# Clin Biochem Rev 29 Suppl 1:S49-S52); the nonparametric LoB is R's quantile(type = 5) (rank 0.5 + 0.95 B, linear interpolation),
# the SD of the low-level samples is pooled from the within-sample sums of squares, c_p = 1.645 / (1 - 1 / (4 (L - J))).
# Probit: glm(cbind(hits, misses) ~ log10(conc), binomial(probit)) at its default stopping rule and MASS::dose.p for the
# concentration at each hit rate with its standard error, Wilson intervals from prop.test. The precision-profile (loq) mode is not referenced.

lodr_stratum <- function(blank, y, smp) {
  B <- length(blank); L <- length(y); J <- length(unique(smp)); z <- 1.645
  lobn <- unname(quantile(blank, 0.95, type = 5)); lobp <- mean(blank) + z * sd(blank)
  ssw <- sum(tapply(y, smp, function(v) sum((v - mean(v))^2))); df <- L - J; sdp <- if (df >= 1) sqrt(ssw / df) else NA_real_; cp <- if (df >= 1) z / (1 - 1 / (4 * df)) else NA_real_   # L - J = 0: the pooled SD and c_p are not defined (R's formula would give c_p = 0 through 1/0 = Inf)
  list(n_blank = B, blank_mean = mean(blank), blank_sd = sd(blank), lob_rank = 0.5 + 0.95 * B, lob_nonparametric = lobn, lob_parametric = lobp, n_low = L, n_samples = J, df = df, sd_pooled = sdp, c_p = cp,
       lod_nonparametric = lobn + cp * sdp, lod_parametric = lobp + cp * sdp)
}
ref_lod_classical <- function(cols, args) {
  y <- cnum(cols[[args$y]]); ty <- cchr(cols[[args$type]]); ok <- is.finite(y) & !is.na(ty) & ty != ""
  lot <- if (!is.null(args$lot)) cchr(cols[[args$lot]]) else NULL; sm <- if (!is.null(args$sample)) cchr(cols[[args$sample]]) else ty
  y <- y[ok]; ty <- ty[ok]; sm <- sm[ok]; lot <- if (is.null(lot)) NULL else lot[ok]
  isb <- ty == args$blank_level; lobm <- if (is.null(args$lob_method)) "nonparametric" else args$lob_method
  pick <- function(s) { st <- lodr_stratum(y[isb & s], y[!isb & s], sm[!isb & s]); st$lob <- if (lobm == "parametric") st$lob_parametric else st$lob_nonparametric; st$lod <- if (lobm == "parametric") st$lod_parametric else st$lod_nonparametric; st }
  out <- list(n = length(y), overall = pick(rep(TRUE, length(y))))
  if (!is.null(lot)) { lv <- sort(unique(lot[!is.na(lot) & lot != ""]), method = "radix"); out$lots <- lapply(lv, function(l) pick(!is.na(lot) & lot == l))
    lods <- vapply(out$lots, function(r) r$lod, numeric(1)); out$max_lot <- list(lod = max(lods)) }
  out
}

ref_lod_probit <- function(cols, args) {   # hits and trials: a row with a missing concentration, hit count or trial count is skipped
  conc <- cnum(cols[[args$conc]])
  if (!is.null(args$hits)) { h <- cnum(cols[[args$hits]]); n <- cnum(cols[[args$trials]]); okh <- is.finite(conc) & is.finite(h) & is.finite(n); conc <- conc[okh]; h <- h[okh]; n <- n[okh]; u <- sort(unique(conc)); d <- data.frame(c = u, h = sapply(u, function(v) sum(h[conc == v])), n = sapply(u, function(v) sum(n[conc == v]))) }
  else { det <- cchr(cols[[args$detected]]) == args$detected_level; ok <- is.finite(conc) & !is.na(det); u <- sort(unique(conc[ok])); d <- data.frame(c = u, h = sapply(u, function(v) sum(det[ok & conc == v])), n = sapply(u, function(v) sum(ok & conc == v))) }
  d <- d[order(d$c), ]; fitd <- d[d$c > 0, ]; x <- log10(fitd$c)
  g <- glm(cbind(fitd$h, fitd$n - fitd$h) ~ x, family = binomial(link = "probit")); s <- summary(g); V <- s$cov.unscaled
  alpha <- if (is.null(args$alpha)) 0.05 else args$alpha; zc <- qnorm(1 - alpha / 2); lvl <- if (is.null(args$hit_level)) 0.95 else args$hit_level
  levels <- lapply(seq_len(nrow(d)), function(i) { w <- prop.test(d$h[i], d$n[i], correct = FALSE, conf.level = 1 - alpha)$conf.int; l <- list(conc = d$c[i], n = d$n[i], hits = d$h[i], rate = d$h[i] / d$n[i], lower = if (d$h[i] == 0) 0 else max(0, w[1]), upper = if (d$h[i] == d$n[i]) 1 else min(1, w[2])); l })
  pr <- residuals(g, "pearson"); df <- g$df.residual
  fit <- list(intercept = unname(coef(g)[1]), slope = unname(coef(g)[2]), se_intercept = s$coefficients[1, 2], se_slope = s$coefficients[2, 2], z_intercept = s$coefficients[1, 3], z_slope = s$coefficients[2, 3],
              p_intercept = s$coefficients[1, 4], p_slope = s$coefficients[2, 4], cov = list(v00 = V[1, 1], v01 = V[1, 2], v11 = V[2, 2]), deviance = g$deviance, null_deviance = g$null.deviance, df = df, pearson = sum(pr^2), n_levels = nrow(fitd), zcrit = zc)
  if (df > 0) { fit$p_deviance <- pchisq(g$deviance, df, lower.tail = FALSE); fit$p_pearson <- pchisq(sum(pr^2), df, lower.tail = FALSE) }
  lods <- lapply(sort(unique(c(0.95, lvl))), function(p) { dp <- MASS::dose.p(g, p = p); lg <- as.numeric(dp); se <- as.numeric(attr(dp, "SE")); list(level = p, log10 = lg, se_log10 = se, conc = 10^lg, lower = 10^(lg - zc * se), upper = 10^(lg + zc * se)) })   # the report always lists 95 percent and the chosen level
  # convention: a limit whose 95 percent interval would lie beyond 1e300 or below 1e-300 times the units (a nearly flat fit) is not placed, and neither is one from a slope that is not positive; all levels then give no limit
  if (!(coef(g)[2] > 0) || !all(vapply(lods, function(l) is.finite(l$log10) && is.finite(l$se_log10) && abs(l$log10) + zc * l$se_log10 <= 300, logical(1))))
    lods <- lapply(lods, function(l) list(level = l$level, log10 = NA_real_, se_log10 = NA_real_, conc = NA_real_, lower = NA_real_, upper = NA_real_))
  list(n = sum(d$n), levels = levels, fit = fit, lod = lods)
}
