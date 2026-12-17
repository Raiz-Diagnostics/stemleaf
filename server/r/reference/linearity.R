# Reference for Linearity (op linearity): the polynomial method of evaluating linearity (the approach of CLSI EP06-style studies;
# no claim of compliance is made). Weighted polynomial fits by lm(y ~ poly(x, d, raw = TRUE), weights), the t tests of the
# nonlinear coefficients from summary(), the lack-of-fit F test from the pure error of the level means (anova of the
# polynomial against the one-mean-per-level model), recovery with a t interval, deviation from the line at each level, and the
# pooled repeatability from the levels with replicates. The widest-linear-range search is not referenced.

lnr_reports <- function(cols, args) {
  x <- cnum(cols[[args$x]]); y <- cnum(cols[[args$y]]); ok <- is.finite(x) & is.finite(y)
  by <- if (!is.null(args$by) && nzchar(args$by)) cchr(cols[[args$by]]) else NULL; if (!is.null(by)) ok <- ok & !is.na(by) & by != ""
  x <- x[ok]; y <- y[ok]; g <- if (is.null(by)) rep("", length(x)) else by[ok]
  lapply(sort(unique(g), method = "radix"), function(l) list(x = x[g == l], y = y[g == l]))
}
ref_linearity <- function(cols, args) {
  maxd <- if (is.null(args$max_degree)) 3 else args$max_degree; pct <- if (is.null(args$allowable_pct)) 5 else args$allowable_pct; ab <- if (is.null(args$allowable_abs)) 0 else args$allowable_abs
  alpha <- if (is.null(args$alpha)) 0.05 else args$alpha; wt <- isTRUE(args$weighted)
  reps <- lapply(lnr_reports(cols, args), function(r) {
    x <- r$x; y <- r$y; n <- length(y); lv <- sort(unique(x)); nl <- length(lv); w <- if (wt) 1 / x^2 else rep(1, n); fits <- list(); coefs <- list()
    for (d in 1:maxd) {
      if (nl < d + 2 || n - (d + 1) < 1) next
      f <- lm(y ~ poly(x, d, raw = TRUE), weights = w); s <- summary(f); sse <- sum(w * resid(f)^2); df <- n - d - 1; co <- s$coefficients
      fz <- lm(y ~ factor(x), weights = w); pe <- sum(w * resid(fz)^2); pdf <- n - nl; lof_df <- df - pdf
      it <- list(degree = d, df = df, sse = sse, se_regression = sqrt(sse / df), terms = lapply(seq_len(nrow(co)), function(i) list(estimate = co[i, 1], std_error = co[i, 2], t_ratio = co[i, 3], prob_t = co[i, 4])))
      if (pdf > 0 && lof_df > 0 && pe > 0) { ss <- sse - pe; fr <- (ss / lof_df) / (pe / pdf); it$lack_of_fit <- list(df = lof_df, ss = ss, pe_df = pdf, pe_ss = pe, ms = ss / lof_df, f_ratio = fr, prob_f = pf(fr, lof_df, pdf, lower.tail = FALSE)) }
      fits[[length(fits) + 1]] <- it; coefs[[d]] <- coef(f)
    }
    sees <- vapply(fits, function(f) f$se_regression, numeric(1))
    sees[sees <= 1e-9 * sqrt(mean(y^2))] <- 0   # an exact fit leaves rounding noise, which must not pick the degree
    bi <- which.min(sees); bd <- fits[[bi]]$degree   # which.min takes the first, the lower degree, on ties
    ev <- function(cf, xv) sapply(xv, function(v) sum(cf * v^(seq_along(cf) - 1)))
    line <- ev(coefs[[1]], lv); best <- ev(coefs[[bd]], lv)
    # recovery limits are sorted below: a negative assigned value reverses their order
    levels <- lapply(seq_len(nl), function(i) { v <- y[x == lv[i]]; m <- mean(v); k <- length(v); dev <- best[i] - line[i]; al <- max(pct / 100 * abs(line[i]), ab)
      l <- list(n = k, mean = m, sd = if (k > 1) sd(v) else NULL, cv = if (k > 1) 100 * sd(v) / abs(m) else NULL, line = line[i], best = best[i], deviation = dev, deviation_pct = 100 * dev / abs(line[i]), allowable = al, pass = abs(dev) <= al, recovery = 100 * m / lv[i])
      if (k > 1) { tq <- qt(1 - alpha / 2, k - 1); h <- tq * sd(v) / sqrt(k); r2 <- 100 * c(m - h, m + h) / lv[i]; l$recovery_lower <- min(r2); l$recovery_upper <- max(r2) }; l })
    rp <- NULL; dfs <- sapply(lv, function(l) sum(x == l) - 1); sds <- sapply(lv, function(l) if (sum(x == l) > 1) sd(y[x == l]) else NA); cvs <- 100 * sds / abs(sapply(lv, function(l) mean(y[x == l]))); ok2 <- dfs > 0
    if (any(ok2)) rp <- list(df = sum(dfs[ok2]), pooled_sd = sqrt(sum(dfs[ok2] * sds[ok2]^2) / sum(dfs[ok2])), pooled_cv = sqrt(sum(dfs[ok2] * cvs[ok2]^2) / sum(dfs[ok2])))
    nonlin <- any(vapply(fits, function(f) f$degree >= 2 && any(vapply(f$terms[-(1:2)], function(t) t$prob_t < alpha, logical(1))), logical(1)))
    list(n = n, n_levels = nl, fits = fits, best_degree = bd, levels = levels, repeatability = rp,
         verdict = list(n_fail = sum(!vapply(levels, function(l) l$pass, logical(1)))))
  })
  list(reports = reps)
}
