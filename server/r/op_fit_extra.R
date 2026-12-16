# Stemleaf: extras for the Y by X tile. Wraps op_bivariate, op_oneway and op_contingency (ops.R) without changing them.
# Adds what the Bivariate fit report shows beyond the core result:
#   - Lack Of Fit table (Lack Of Fit / Pure Error / Total Error, Max RSq) when X has replicated values
#   - centered polynomial terms labeled like this: Intercept, x, (x-65.3)^2, (x-65.3)^3
#   - the fit equation text for every degree, with Log10() labels when a log transform is on
#   - Fit Mean summary (Mean, Std Dev [RMSE], Std Error, SSE)
# Called by tools/fit_y_by_x.mjs as op "fit_bivariate".

fit_fmt_coef <- function(v) trimws(formatC(v, digits = 7, format = "g"))

fit_equation <- function(y_label, co, term_labels) {
  s <- fit_fmt_coef(co[1])
  for (i in seq_along(term_labels)) {
    b <- co[i + 1]
    s <- paste0(s, if (b < 0) " - " else " + ", fit_fmt_coef(abs(b)), "*", term_labels[i])
  }
  paste0(y_label, " = ", s)
}

# Pure error pooled over replicated X values; lack of fit = model error minus pure error.
fit_lack_of_fit <- function(x, y, err_ss, err_df, ctotal_ss) {
  groups <- split(y, x)
  sizes <- vapply(groups, length, integer(1))
  reps <- groups[sizes > 1]
  if (!length(reps)) return(NULL)
  pe_df <- sum(vapply(reps, length, integer(1)) - 1L)
  pe_ss <- sum(vapply(reps, function(v) sum((v - mean(v))^2), numeric(1)))
  lof_df <- err_df - pe_df
  if (lof_df <= 0 || pe_df <= 0) return(NULL)   # saturated: every X value replicated, no lack of fit test
  lof_ss <- err_ss - pe_ss
  f <- if (pe_ss > 0) (lof_ss / lof_df) / (pe_ss / pe_df) else NULL
  list(rows = list(
         list(source = "Lack Of Fit", df = lof_df, ss = lof_ss, ms = lof_ss / lof_df, f_ratio = f,
              prob_f = if (is.null(f)) NULL else pf(f, lof_df, pe_df, lower.tail = FALSE)),
         list(source = "Pure Error", df = pe_df, ss = pe_ss, ms = pe_ss / pe_df),
         list(source = "Total Error", df = err_df, ss = err_ss)),
       max_rsq = 1 - pe_ss / ctotal_ss)
}

fit_one_degree <- function(cols, args) {
  res <- op_bivariate(cols, args)
  if (!is.null(res$error)) return(res)
  x <- as.numeric(res$points$x); y <- as.numeric(res$points$y)
  degree <- res$degree
  x_label <- if (isTRUE(args$log_x)) paste0("Log10(", args$x, ")") else args$x
  y_label <- if (isTRUE(args$log_y)) paste0("Log10(", args$y, ")") else args$y

  if (degree >= 2) {
    # Refit with centered higher-order terms (the default "Centered Polynomial"); same fitted values and
    # ANOVA as the raw fit, but the intercept, linear term and their tests match the centered Parameter Estimates.
    m <- mean(x); xc <- x - m
    df <- data.frame(y = y, x = x)
    for (d in 2:degree) df[[paste0("c", d)]] <- xc^d
    fit <- lm(as.formula(paste("y ~ x +", paste(paste0("c", 2:degree), collapse = " + "))), data = df)
    co <- unname(coef(fit)); s <- summary(fit)$coefficients
    center <- paste0(if (m < 0) "+" else "-", fit_fmt_coef(abs(m)))   # written (x-65.3)^2 with the raw mean
    labels <- c("Intercept", x_label, paste0("(", x_label, center, ")^", 2:degree))
    res$fit$coefficients <- co
    res$fit$center <- m
    res$fit$parameter_estimates <- lapply(seq_len(nrow(s)), function(i)
      list(term = labels[i], estimate = s[i, 1], std_error = s[i, 2], t_ratio = s[i, 3], prob_t = s[i, 4]))
    res$fit$equation <- fit_equation(y_label, co, labels[-1])
  } else {
    res$fit$parameter_estimates[[1]]$term <- "Intercept"
    res$fit$parameter_estimates[[2]]$term <- x_label
    res$fit$equation <- fit_equation(y_label, as.numeric(res$fit$coefficients), x_label)
  }

  err <- res$fit$anova[[2]]; ctotal <- res$fit$anova[[3]]
  res$fit$lack_of_fit <- fit_lack_of_fit(x, y, err$ss, err$df, ctotal$ss)
  n <- res$n; sd_y <- sqrt(ctotal$ss / (n - 1))
  res$fit_mean <- list(mean = mean(y), std_dev = sd_y, std_error = sd_y / sqrt(n), sse = ctotal$ss)
  res$x_label <- x_label; res$y_label <- y_label
  res
}

# ---------------------------------------------------------------------------------------------------------------
# Several fits at once. args: fits (ids), degree (primary polynomial degree), lambda (spline), ellipses (levels),
# nonpar (bool). res$fit stays the primary polynomial fit (back compatible); res$fits holds one object per
# requested fit id, each with id and name; res$ellipses and res$nonpar carry the other menu items.
# ---------------------------------------------------------------------------------------------------------------
FIT_IDS <- c("fit_mean", "fit_line", "poly2", "poly3", "spline", "orthogonal")
FIT_POLY_DEGREE <- c(fit_line = 1L, poly2 = 2L, poly3 = 3L)

fit_mean_obj <- function(y) {
  n <- length(y); s <- sd(y)
  list(id = "fit_mean", name = "Fit Mean", mean = mean(y), std_dev = s, std_error = s / sqrt(n), sse = sum((y - mean(y))^2))
}

# Smoothing spline. Our lambda is defined on standardized X; R's smooth.spline applies lambda to X scaled to
# the unit interval, and the penalty integral rescales by (sd/range)^3, so lambda_R = lambda * (sd/range)^3.
# [UNVERIFIED] that this lambda parameterization matches other software's.
fit_spline <- function(x, y, lambda) {
  if (length(unique(x)) < 4) return(list(id = "spline", name = "Smoothing Spline Fit", error = "needs at least 4 distinct X values"))
  tryCatch({
    lam_r <- lambda * (sd(x) / diff(range(x)))^3
    sp <- suppressWarnings(smooth.spline(x, y, lambda = lam_r))
    grid <- seq(min(x), max(x), length.out = 60)
    sse <- sum((y - predict(sp, x)$y)^2); sst <- sum((y - mean(y))^2)
    list(id = "spline", name = paste0("Smoothing Spline Fit, lambda=", format(lambda, digits = 6)), lambda = lambda,
         grid = grid, fitted = predict(sp, grid)$y, rsquare = 1 - sse / sst, sse = sse, df = sp$df)
  }, error = function(e) list(id = "spline", name = "Smoothing Spline Fit", error = conditionMessage(e)))
}

# Orthogonal (Deming) fit with variance ratio 1: minimizes perpendicular distances. The slope limits come from a
# jackknife [UNVERIFIED against other implementations' confidence limit formulas].
deming_slope <- function(x, y) {
  sxx <- var(x); syy <- var(y); sxy <- cov(x, y)
  (syy - sxx + sqrt((syy - sxx)^2 + 4 * sxy^2)) / (2 * sxy)
}
fit_orthogonal <- function(x, y) {
  n <- length(x); b <- deming_slope(x, y); a <- mean(y) - b * mean(x)
  jk <- vapply(seq_len(n), function(i) deming_slope(x[-i], y[-i]), numeric(1))
  se <- sd(n * b - (n - 1) * jk) / sqrt(n); tq <- qt(0.975, n - 2)
  grid <- seq(min(x), max(x), length.out = 60)
  list(id = "orthogonal", name = "Orthogonal Fit Ratio = 1", ratio = 1, mean_x = mean(x), mean_y = mean(y), sd_x = sd(x), sd_y = sd(y),
       correlation = cor(x, y), intercept = a, slope = b, slope_lower = b - tq * se, slope_upper = b + tq * se, alpha = 0.05,
       grid = grid, fitted = a + b * grid)
}

fit_ellipse <- function(x, y, p) {
  list(p = p, mean_x = mean(x), mean_y = mean(y), sd_x = sd(x), sd_y = sd(y), correlation = cor(x, y),
       signif_prob = cor.test(x, y)$p.value, number = length(x))
}

fit_nonpar <- function(x, y) {
  sp <- suppressWarnings(cor.test(x, y, method = "spearman", exact = FALSE))
  kd <- suppressWarnings(cor.test(x, y, method = "kendall", exact = FALSE))
  list(spearman = list(rho = unname(sp$estimate), p = sp$p.value), kendall = list(tau = unname(kd$estimate), p = kd$p.value))
}

op_fit_bivariate <- function(cols, args) {
  ids <- as.character(unlist(args$fits)); ids <- ids[ids %in% FIT_IDS]
  primary <- if (is.null(args$degree)) 1L else as.integer(args$degree)
  args$degree <- primary
  res <- fit_one_degree(cols, args)
  if (!is.null(res$error)) return(res)
  x <- as.numeric(res$points$x); y <- as.numeric(res$points$y)
  fits <- list()
  for (id in ids) {
    f <- switch(id,
      fit_mean = fit_mean_obj(y),
      fit_line = , poly2 = , poly3 = {
        d <- FIT_POLY_DEGREE[[id]]
        o <- if (d == primary) res$fit else { a2 <- args; a2$degree <- d; fit_one_degree(cols, a2)$fit }
        c(list(id = id, name = if (d == 1L) "Linear Fit" else paste0("Polynomial Fit Degree=", d), degree = d), o)
      },
      spline = fit_spline(x, y, if (is.null(args$lambda)) 1 else as.numeric(args$lambda)),
      orthogonal = fit_orthogonal(x, y))
    fits[[length(fits) + 1]] <- f
  }
  res$fits <- fits
  res$ellipses <- lapply(as.numeric(unlist(args$ellipses)), function(p) fit_ellipse(x, y, p))
  if (isTRUE(args$nonpar)) res$nonpar <- fit_nonpar(x, y)
  res
}

# ---------------------------------------------------------------------------------------------------------------
# Oneway. op_oneway (ops.R) reports the Welch t ratio as difference / Welch standard error (same sign as the
# difference, mean(level 2) - mean(level 1)). This wrapper adds the optional reports named in args$options: means_sd, student, tukey, unequal_var, wilcoxon, densities.
# ---------------------------------------------------------------------------------------------------------------
conn_letters <- function(ord, sig) {
  k <- length(ord); starts <- integer(0); ends <- integer(0); last_end <- 0L
  for (i in seq_len(k)) {
    j <- i
    while (j < k && !any(sig[ord[i:(j + 1)], ord[i:(j + 1)]])) j <- j + 1L
    if (j > last_end) { starts <- c(starts, i); ends <- c(ends, j); last_end <- j }
  }
  vapply(seq_len(k), function(p) paste(LETTERS[which(starts <= p & ends >= p)], collapse = " "), character(1))
}

compare_means <- function(y, g, mse, dfe, kind) {
  lv <- levels(g); k <- length(lv); ns <- as.numeric(table(g)); ms <- as.numeric(tapply(y, g, mean))
  crit <- if (kind == "tukey") qtukey(0.95, k, dfe) / sqrt(2) else qt(0.975, dfe)
  sig <- matrix(FALSE, k, k); pairs <- list()
  for (i in seq_len(k - 1)) for (j in (i + 1):k) {
    d <- ms[i] - ms[j]; se <- sqrt(mse * (1 / ns[i] + 1 / ns[j]))
    p <- if (kind == "tukey") ptukey(abs(d) / se * sqrt(2), k, dfe, lower.tail = FALSE) else 2 * pt(-abs(d) / se, dfe)
    sig[i, j] <- sig[j, i] <- p < 0.05
    hi <- if (d >= 0) i else j; lo <- if (d >= 0) j else i; dd <- abs(d)
    pairs[[length(pairs) + 1]] <- list(level = lv[hi], level2 = lv[lo], difference = dd, std_err_dif = se,
                                       lower_cl = dd - crit * se, upper_cl = dd + crit * se, p_value = p)
  }
  pairs <- pairs[order(-vapply(pairs, function(p) p$difference, numeric(1)))]
  ord <- order(ms, decreasing = TRUE); lt <- conn_letters(ord, sig)
  list(name = if (kind == "tukey") "All Pairs Tukey HSD" else "Each Pair Student's t", quantile = crit, alpha = 0.05,
       letters = lapply(seq_len(k), function(p) list(level = lv[ord[p]], letters = lt[p], number = ns[ord[p]], mean = ms[ord[p]])),
       pairs = pairs)
}

variance_tests <- function(y, g) {
  lv <- levels(g); k <- length(lv)
  mean_g <- ave(y, g, FUN = mean); med_g <- ave(y, g, FUN = median)
  lev_tab <- lapply(lv, function(l) { i <- g == l; list(level = l, count = sum(i), std_dev = if (sum(i) > 1) sd(y[i]) else NA_real_,
    mean_abs_dif_mean = mean(abs(y[i] - mean_g[i])), mean_abs_dif_median = mean(abs(y[i] - med_g[i]))) })
  anova_f <- function(z) { a <- anova(lm(z ~ g)); list(f_ratio = a$`F value`[1], df_num = a$Df[1], df_den = a$Df[2], prob = a$`Pr(>F)`[1]) }
  tests <- list(c(list(test = "Brown-Forsythe"), anova_f(abs(y - med_g))), c(list(test = "Levene"), anova_f(abs(y - mean_g))))
  bt <- tryCatch(bartlett.test(y, g), error = function(e) NULL)
  if (!is.null(bt)) tests <- c(tests, list(list(test = "Bartlett", f_ratio = unname(bt$statistic) / unname(bt$parameter), df_num = unname(bt$parameter), df_den = NULL, prob = bt$p.value)))
  if (k == 2) { vt <- var.test(y ~ g); tests <- c(tests, list(list(test = "F Test 2-sided", f_ratio = unname(vt$statistic), df_num = unname(vt$parameter[1]), df_den = unname(vt$parameter[2]), prob = vt$p.value))) }
  ow <- tryCatch(oneway.test(y ~ g, var.equal = FALSE), error = function(e) NULL)
  list(levels = lev_tab, tests = tests,
       welch_anova = if (is.null(ow)) NULL else list(f_ratio = unname(ow$statistic), df_num = unname(ow$parameter[1]), df_den = unname(ow$parameter[2]), prob = ow$p.value))
}

rank_sums <- function(y, g) {
  N <- length(y); r <- rank(y); sig2 <- mean((r - mean(r))^2); lv <- levels(g)
  rows <- lapply(lv, function(l) { i <- g == l; n <- sum(i); s <- sum(r[i]); e <- n * (N + 1) / 2; v <- n * sig2 * (N - n) / (N - 1)
    list(level = l, count = n, score_sum = s, expected = e, score_mean = s / n, std_score = if (v > 0) (s - e) / sqrt(v) else NA_real_) })
  out <- list(levels = rows)
  if (length(lv) == 2) { z <- rows[[1]]$std_score; out$two_sample <- list(level = lv[1], s = rows[[1]]$score_sum, z = z, prob = 2 * pnorm(-abs(z))) }
  kt <- tryCatch(kruskal.test(y ~ g), error = function(e) NULL)
  if (!is.null(kt)) out$kruskal <- list(chisq = unname(kt$statistic), df = unname(kt$parameter), prob = kt$p.value)
  out
}

level_densities <- function(y, g) {
  rng <- range(y); pad <- 0.15 * diff(rng); lo <- rng[1] - pad; hi <- rng[2] + pad
  curves <- lapply(levels(g), function(l) { v <- y[g == l]; if (length(v) < 2 || sd(v) == 0) return(list(level = l)); d <- density(v, n = 128, from = lo, to = hi); list(level = l, y = d$y) })
  list(x = seq(lo, hi, length.out = 128), curves = curves)
}

op_fit_oneway <- function(cols, args) {
  res <- op_oneway(cols, args)
  if (!is.null(res$error)) return(res)
  ids <- as.character(unlist(args$options))
  if (!length(ids)) return(res)
  y <- num(cols[[args$y]]); g <- chr(cols[[args$x]])
  if (isTRUE(args$log_y)) y <- ifelse(y > 0, log10(y), NA)
  ok <- !is.na(y) & !is.na(g) & g != ""; y <- y[ok]; g <- factor(g[ok], levels = fit_levels(g[ok]))
  mse <- res$anova[[2]]$ms; dfe <- res$anova[[2]]$df
  if ("means_sd" %in% ids) res$means_sd <- lapply(levels(g), function(l) {
    v <- y[g == l]; n <- length(v); m <- mean(v); s <- if (n > 1) sd(v) else NA_real_; se <- s / sqrt(n); tq <- if (n > 1) qt(0.975, n - 1) else NA_real_
    list(level = l, n = n, mean = m, std_dev = s, std_err_mean = se, lower_95 = m - tq * se, upper_95 = m + tq * se) })
  if ("student" %in% ids) res$student <- compare_means(y, g, mse, dfe, "student")
  if ("tukey" %in% ids) res$tukey <- compare_means(y, g, mse, dfe, "tukey")
  if ("unequal_var" %in% ids) res$variance_tests <- variance_tests(y, g)
  if ("wilcoxon" %in% ids) res$rank_sums <- rank_sums(y, g)
  if ("densities" %in% ids) res$densities <- level_densities(y, g)
  res
}

# ---------------------------------------------------------------------------------------------------------------
# Contingency: 2 x 2 extras (Fisher's exact test, Relative Risk, Odds Ratio) when args$options asks for them.
# ---------------------------------------------------------------------------------------------------------------
# Normal quantile for the interval level (args$level, default 0.95; the fields keep their lower_95 names), not the rounded 1.96.
fit_ci_z <- function(args) { lv <- if (is.numeric(args$level) && args$level > 0 && args$level < 1) args$level else 0.95; qnorm(1 - (1 - lv) / 2) }

# Formats numbers with formatC(v, digits, format = "g"); the JavaScript port's fmtG is tested against it.
op_fit_fmtg <- function(cols, args) list(text = as.list(vapply(as.numeric(unlist(args$values)), function(v) trimws(formatC(v, digits = if (is.null(args$digits)) 7 else args$digits, format = "g")), character(1))))

op_fit_contingency <- function(cols, args) {
  res <- op_contingency(cols, args)
  if (!is.null(res$error)) return(res)
  ids <- as.character(unlist(args$options))
  if (!any(ids %in% c("fisher", "relrisk", "oddsratio"))) return(res)
  cnt <- do.call(rbind, lapply(res$counts, function(r) as.numeric(unlist(r))))
  if (!all(dim(cnt) == c(2, 2))) { res$twobytwo <- FALSE; return(res) }
  res$twobytwo <- TRUE
  if ("fisher" %in% ids) res$fisher <- list(left = fisher.test(cnt, alternative = "less")$p.value, right = fisher.test(cnt, alternative = "greater")$p.value, two_tail = fisher.test(cnt)$p.value)
  z <- fit_ci_z(args)
  if ("oddsratio" %in% ids) {
    cc <- cnt; corrected <- any(cc == 0); if (corrected) cc <- cc + 0.5
    est <- (cc[1, 1] * cc[2, 2]) / (cc[1, 2] * cc[2, 1]); se <- sqrt(sum(1 / cc))
    ft <- fisher.test(cnt)
    res$odds_ratio <- list(estimate = est, lower_95 = exp(log(est) - z * se), upper_95 = exp(log(est) + z * se), corrected = corrected,
                           conditional_mle = unname(ft$estimate), conditional_lower = ft$conf.int[1], conditional_upper = ft$conf.int[2])
  }
  if ("relrisk" %in% ids) {
    r1 <- sum(cnt[1, ]); r2 <- sum(cnt[2, ])
    res$relative_risk <- lapply(seq_len(2), function(j) {
      a <- cnt[1, j]; b <- cnt[2, j]
      if (a == 0 || b == 0) return(list(level = res$y_levels[j], relative_risk = NA_real_, lower_95 = NA_real_, upper_95 = NA_real_))
      rr <- (a / r1) / (b / r2); se <- sqrt(1 / a - 1 / r1 + 1 / b - 1 / r2)
      list(level = res$y_levels[j], relative_risk = rr, lower_95 = exp(log(rr) - z * se), upper_95 = exp(log(rr) + z * se))
    })
  }
  res
}
