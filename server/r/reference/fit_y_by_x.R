# Reference for the Y by X analysis: bivariate (ops fit_bivariate, bivariate_extras), oneway (fit_oneway,
# oneway_extras), contingency (fit_contingency), logistic (fit_logistic) and Matched Pairs (matched_pairs,
# matched_pairs_extras). Independent of the ops: lm/anova/aov/TukeyHSD/oneway.test/kruskal.test/t.test/fisher.test/cor.test,
# base R's hat values and Cook's distances, and textbook formulas written here (Newton-Raphson for the logistic fit,
# Passing-Bablok and Deming from the published definitions, the noncentral-t interval for Cohen's d).

cx_xy <- function(cols, args) {
  x <- cnum(cols[[args$x]]); y <- cnum(cols[[args$y]])
  if (isTRUE(args$log_x)) x <- ifelse(x > 0, log10(x), NA)
  if (isTRUE(args$log_y)) y <- ifelse(y > 0, log10(y), NA)
  ok <- !is.na(x) & !is.na(y); list(x = x[ok], y = y[ok], row = which(ok) - 1L)
}

# Lack of fit by comparing the model with the one-mean-per-X model (the classical F test for replicated X).
lof_ref <- function(x, y, fit, p) {
  n <- length(x); fz <- lm(y ~ factor(x)); m <- nlevels(factor(x))
  pe_df <- n - m; lof_df <- m - p
  if (pe_df <= 0 || lof_df <= 0) return(NULL)
  rss <- sum(resid(fit)^2); pe <- sum(resid(fz)^2); lof <- rss - pe; tss <- sum((y - mean(y))^2)
  f <- if (pe > 0) (lof / lof_df) / (pe / pe_df) else NULL
  list(rows = list(list(df = lof_df, ss = lof, ms = lof / lof_df, f_ratio = f, prob_f = if (is.null(f)) NULL else pf(f, lof_df, pe_df, lower.tail = FALSE)),
                   list(df = pe_df, ss = pe, ms = pe / pe_df), list(df = n - p, ss = rss)),
       max_rsq = 1 - pe / tss)
}

poly_block <- function(x, y, d) {
  n <- length(x); mx <- mean(x)
  fit <- if (d == 1) lm(y ~ x) else if (d == 2) lm(y ~ x + I((x - mx)^2)) else lm(y ~ x + I((x - mx)^2) + I((x - mx)^3))
  s <- summary(fit); a <- anova(fit); k <- nrow(a)
  mdf <- sum(a$Df[-k]); mss <- sum(a$`Sum Sq`[-k]); edf <- a$Df[k]; ess <- a$`Sum Sq`[k]; fr <- (mss / mdf) / (ess / edf)
  grid <- seq(min(x), max(x), length.out = 60); nd <- data.frame(x = grid)
  ci <- predict(fit, nd, interval = "confidence"); pi <- predict(fit, nd, interval = "prediction")
  co <- s$coefficients
  list(coefficients = as.numeric(coef(fit)), grid = grid, fitted = unname(ci[, 1]), ci_lower = unname(ci[, 2]), ci_upper = unname(ci[, 3]),
       pi_lower = unname(pi[, 2]), pi_upper = unname(pi[, 3]),
       summary_of_fit = list(rsquare = s$r.squared, rsquare_adj = s$adj.r.squared, rmse = s$sigma, mean_response = mean(y), observations = n),
       anova = list(list(df = mdf, ss = mss, ms = mss / mdf, f_ratio = fr, prob_f = pf(fr, mdf, edf, lower.tail = FALSE)),
                    list(df = edf, ss = ess, ms = ess / edf), list(df = mdf + edf, ss = mss + ess)),
       parameter_estimates = lapply(seq_len(nrow(co)), function(i) list(estimate = co[i, 1], std_error = co[i, 2], t_ratio = co[i, 3], prob_t = co[i, 4])),
       lack_of_fit = lof_ref(x, y, fit, d + 1))
}

# Orthogonal regression slope: the first principal axis of the covariance matrix (the eigenvector route, not the closed form).
pc_slope <- function(x, y) { v <- eigen(cov(cbind(x, y)), symmetric = TRUE)$vectors[, 1]; v[2] / v[1] }
jack_ci <- function(x, y, f, alpha = 0.05) {
  n <- length(x); b <- f(x, y); jk <- vapply(seq_len(n), function(i) f(x[-i], y[-i]), numeric(1))
  se <- sd(n * b - (n - 1) * jk) / sqrt(n); tq <- qt(1 - alpha / 2, n - 2); list(b = b, lo = b - tq * se, hi = b + tq * se, se = se)
}

ref_fit_bivariate <- function(cols, args) {
  d <- cx_xy(cols, args); x <- d$x; y <- d$y; n <- length(x)
  degree <- if (is.null(args$degree)) 1 else args$degree
  out <- list(n = n, correlation = cor(x, y), fit = poly_block(x, y, degree))
  sy <- sd(y); out$fit_mean <- list(mean = mean(y), std_dev = sy, std_error = sy / sqrt(n), sse = sum((y - mean(y))^2))
  fits <- list()
  for (id in unlist(args$fits)) fits[[length(fits) + 1]] <- switch(id,
    fit_mean = list(mean = mean(y), std_dev = sy, std_error = sy / sqrt(n), sse = sum((y - mean(y))^2)),
    fit_line = poly_block(x, y, 1), poly2 = poly_block(x, y, 2), poly3 = poly_block(x, y, 3),
    orthogonal = { ji <- jack_ci(x, y, pc_slope); b <- ji$b; grid <- seq(min(x), max(x), length.out = 60)
      list(mean_x = mean(x), mean_y = mean(y), sd_x = sd(x), sd_y = sd(y), correlation = cor(x, y), slope = b, intercept = mean(y) - b * mean(x),
           slope_lower = ji$lo, slope_upper = ji$hi, grid = grid, fitted = mean(y) - b * mean(x) + b * grid) },
    list())
  out$fits <- fits
  out$ellipses <- lapply(as.numeric(unlist(args$ellipses)), function(p) list(p = p, mean_x = mean(x), mean_y = mean(y), sd_x = sd(x), sd_y = sd(y),
                                                                              correlation = cor(x, y), signif_prob = cor.test(x, y)$p.value, number = n))
  if (isTRUE(args$nonpar)) { sp <- suppressWarnings(cor.test(x, y, method = "spearman", exact = FALSE)); kd <- suppressWarnings(cor.test(x, y, method = "kendall", exact = FALSE))
    out$nonpar <- list(spearman = list(rho = unname(sp$estimate), p = sp$p.value), kendall = list(tau = unname(kd$estimate), p = kd$p.value)) }
  out
}

# ---- Oneway
ow_data <- function(cols, args) {
  y <- cnum(cols[[args$y]]); g <- cchr(cols[[args$x]])
  if (isTRUE(args$log_y)) y <- ifelse(y > 0, log10(y), NA)
  ok <- !is.na(y) & !is.na(g) & g != ""; list(y = y[ok], g = factor(g[ok], levels = sort(unique(g[ok]), method = "radix")), row = which(ok) - 1L)
}
# Compact letters: maximal runs of the levels (sorted by mean, largest first) within which no pair differs.
letters_ref <- function(ms, sig) {
  ord <- order(ms, decreasing = TRUE); k <- length(ord); runs <- list()
  for (i in seq_len(k)) { j <- i; while (j < k && !any(sig[ord[i:(j + 1)], ord[i:(j + 1)]])) j <- j + 1; runs[[length(runs) + 1]] <- c(i, j) }
  keep <- Filter(function(r) !any(vapply(runs, function(o) !identical(o, r) && o[1] <= r[1] && o[2] >= r[2], logical(1))), runs)
  keep <- keep[!duplicated(keep)]
  vapply(seq_len(k), function(p) paste(LETTERS[which(vapply(keep, function(r) r[1] <= p && r[2] >= p, logical(1)))], collapse = " "), character(1))
}
ref_fit_oneway <- function(cols, args) {
  dd <- ow_data(cols, args); y <- dd$y; g <- dd$g; n <- length(y); lv <- levels(g); k <- length(lv)
  fit <- lm(y ~ g); a <- anova(fit); s <- summary(fit)
  rmse <- s$sigma; edf <- a$Df[2]; tq <- qt(0.975, edf); ns <- as.numeric(table(g)); ms <- as.numeric(tapply(y, g, mean)); sds <- as.numeric(tapply(y, g, sd))
  out <- list(n = n,
    groups = lapply(seq_len(k), function(j) list(n = ns[j], mean = ms[j], std_dev = sds[j], std_err = rmse / sqrt(ns[j]), lower_95 = ms[j] - tq * rmse / sqrt(ns[j]), upper_95 = ms[j] + tq * rmse / sqrt(ns[j]))),
    summary_of_fit = list(rsquare = s$r.squared, rsquare_adj = s$adj.r.squared, rmse = rmse, mean_response = mean(y), observations = n),
    anova = list(list(df = a$Df[1], ss = a$`Sum Sq`[1], ms = a$`Mean Sq`[1], f_ratio = a$`F value`[1], prob_f = a$`Pr(>F)`[1]), list(df = edf, ss = a$`Sum Sq`[2], ms = a$`Mean Sq`[2]),
                 list(df = a$Df[1] + edf, ss = sum(a$`Sum Sq`))))
  if (k == 2) { tt <- t.test(y ~ g); out$welch_t <- list(difference = ms[2] - ms[1], t_ratio = -unname(tt$statistic), df = unname(tt$parameter), prob_t = tt$p.value, lower_95 = -tt$conf.int[2], upper_95 = -tt$conf.int[1]) }
  ids <- unlist(args$options)
  if ("means_sd" %in% ids) out$means_sd <- lapply(seq_len(k), function(j) { se <- sds[j] / sqrt(ns[j]); q <- qt(0.975, ns[j] - 1); list(n = ns[j], mean = ms[j], std_dev = sds[j], std_err_mean = se, lower_95 = ms[j] - q * se, upper_95 = ms[j] + q * se) })
  cmp <- function(kind) {
    mse <- a$`Mean Sq`[2]; crit <- if (kind == "tukey") qtukey(0.95, k, edf) / sqrt(2) else tq
    sig <- matrix(FALSE, k, k); prs <- list()
    tk <- if (kind == "tukey") TukeyHSD(aov(y ~ g)) else NULL
    for (i in seq_len(k - 1)) for (j in (i + 1):k) {
      dif <- ms[i] - ms[j]; se <- sqrt(mse * (1 / ns[i] + 1 / ns[j]))
      p <- if (kind == "tukey") tk$g[paste0(lv[j], "-", lv[i]), "p adj"] else 2 * pt(-abs(dif / se), edf)
      sig[i, j] <- sig[j, i] <- p < 0.05
      dd <- abs(dif); prs[[length(prs) + 1]] <- list(level = lv[if (dif >= 0) i else j], level2 = lv[if (dif >= 0) j else i], difference = dd, std_err_dif = se,
        lower_cl = if (kind == "tukey") { r <- tk$g[paste0(lv[j], "-", lv[i]), ]; if (dif >= 0) -r[["upr"]] else r[["lwr"]] } else dd - crit * se,
        upper_cl = if (kind == "tukey") { r <- tk$g[paste0(lv[j], "-", lv[i]), ]; if (dif >= 0) -r[["lwr"]] else r[["upr"]] } else dd + crit * se, p_value = p)
    }
    prs <- prs[order(-vapply(prs, function(p) p$difference, numeric(1)))]
    ord <- order(ms, decreasing = TRUE); lt <- letters_ref(ms, sig)
    list(quantile = crit, alpha = 0.05, letters = lapply(seq_len(k), function(q) list(level = lv[ord[q]], letters = lt[q], number = ns[ord[q]], mean = ms[ord[q]])), pairs = prs)
  }
  if ("student" %in% ids) out$student <- cmp("student")
  if ("tukey" %in% ids) out$tukey <- cmp("tukey")
  if ("unequal_var" %in% ids) {
    mg <- ave(y, g, FUN = mean); md <- ave(y, g, FUN = median)
    av <- function(z) { s <- summary(aov(z ~ g))[[1]]; list(f_ratio = s$`F value`[1], df_num = s$Df[1], df_den = s$Df[2], prob = s$`Pr(>F)`[1]) }
    bt <- bartlett.test(y, g); ow <- oneway.test(y ~ g, var.equal = FALSE)
    tests <- list(c(list(test = "Brown-Forsythe"), av(abs(y - md))), c(list(test = "Levene"), av(abs(y - mg))),
                  list(test = "Bartlett", f_ratio = unname(bt$statistic) / unname(bt$parameter), df_num = unname(bt$parameter), prob = bt$p.value))
    if (k == 2) { vt <- var.test(y ~ g); tests[[4]] <- list(test = "F Test 2-sided", f_ratio = unname(vt$statistic), df_num = unname(vt$parameter[1]), df_den = unname(vt$parameter[2]), prob = vt$p.value) }
    out$variance_tests <- list(levels = lapply(seq_len(k), function(j) { i <- g == lv[j]; list(count = sum(i), std_dev = sds[j], mean_abs_dif_mean = mean(abs(y[i] - mean(y[i]))), mean_abs_dif_median = mean(abs(y[i] - median(y[i])))) }),
      tests = tests, welch_anova = list(f_ratio = unname(ow$statistic), df_num = unname(ow$parameter[1]), df_den = unname(ow$parameter[2]), prob = ow$p.value))
  }
  if ("wilcoxon" %in% ids) {
    N <- n; r <- rank(y); kt <- kruskal.test(y ~ g); s2 <- sum((r - mean(r))^2) / N
    lev <- lapply(seq_len(k), function(j) { i <- g == lv[j]; nn <- sum(i); ss <- sum(r[i]); e <- nn * (N + 1) / 2; v <- nn * s2 * (N - nn) / (N - 1); list(count = nn, score_sum = ss, expected = e, score_mean = ss / nn, std_score = (ss - e) / sqrt(v)) })
    out$rank_sums <- list(levels = lev, kruskal = list(chisq = unname(kt$statistic), df = unname(kt$parameter), prob = kt$p.value))
    if (k == 2) out$rank_sums$two_sample <- list(s = lev[[1]]$score_sum, z = lev[[1]]$std_score, prob = 2 * pnorm(-abs(lev[[1]]$std_score)))
  }
  out
}

# ---- Contingency
ref_fit_contingency <- function(cols, args) {
  x <- cchr(cols[[args$x]]); y <- cchr(cols[[args$y]]); ok <- !is.na(x) & !is.na(y) & x != "" & y != ""; tb <- table(x[ok], y[ok]); n <- sum(tb)
  ct <- suppressWarnings(chisq.test(tb, correct = FALSE)); e <- ct$expected; o <- as.matrix(tb); df <- (nrow(tb) - 1) * (ncol(tb) - 1)
  g2 <- 2 * sum(o[o > 0] * log(o[o > 0] / e[o > 0]))
  out <- list(n = n, row_totals = as.numeric(rowSums(tb)), col_totals = as.numeric(colSums(tb)),
              counts = lapply(seq_len(nrow(tb)), function(i) as.numeric(o[i, ])),
              tests = list(list(chisq = g2, df = df, prob = 1 - pchisq(g2, df)), list(chisq = unname(ct$statistic), df = df, prob = ct$p.value)))
  ids <- unlist(args$options)
  if (nrow(tb) == 2 && ncol(tb) == 2) {
    if ("fisher" %in% ids) out$fisher <- list(left = fisher.test(o, alternative = "less")$p.value, right = fisher.test(o, alternative = "greater")$p.value, two_tail = fisher.test(o)$p.value)
    if ("oddsratio" %in% ids) {   # Woolf's logit interval, with 0.5 added to every cell if any cell is zero
      cc <- o; if (any(cc == 0)) cc <- cc + 0.5; est <- cc[1, 1] * cc[2, 2] / (cc[1, 2] * cc[2, 1]); se <- sqrt(sum(1 / cc)); ft <- fisher.test(o)
      out$odds_ratio <- list(estimate = est, lower_95 = exp(log(est) - qnorm(0.975) * se), upper_95 = exp(log(est) + qnorm(0.975) * se),
                             conditional_mle = unname(ft$estimate), conditional_lower = ft$conf.int[1], conditional_upper = ft$conf.int[2])
    }
    if ("relrisk" %in% ids) out$relative_risk <- lapply(1:2, function(j) {   # Katz log-method interval
      a <- o[1, j]; b <- o[2, j]; r1 <- sum(o[1, ]); r2 <- sum(o[2, ]); rr <- (a / r1) / (b / r2); se <- sqrt(1 / a - 1 / r1 + 1 / b - 1 / r2)
      list(relative_risk = rr, lower_95 = exp(log(rr) - qnorm(0.975) * se), upper_95 = exp(log(rr) + qnorm(0.975) * se)) })
  }
  out
}

# ---- Logistic: Newton-Raphson on the log likelihood, run to a gradient norm below 1e-12 (the op uses glm's default stopping rule)
ref_fit_logistic <- function(cols, args) {
  x <- cnum(cols[[args$x]]); yv <- cchr(cols[[args$y]]); ok <- !is.na(x) & !is.na(yv) & yv != ""; x <- x[ok]; yv <- yv[ok]
  lv <- sort(unique(yv), method = "radix"); y1 <- as.numeric(yv == lv[1]); n <- length(x)
  X <- cbind(1, x); mu_x <- mean(x); sx <- sd(x); Xs <- cbind(1, (x - mu_x) / sx); b <- c(0, 0)
  ll <- function(b) { eta <- Xs %*% b; sum(y1 * eta - log1p(exp(eta))) }
  for (it in 1:200) {
    p <- as.numeric(1 / (1 + exp(-(Xs %*% b)))); gr <- crossprod(Xs, y1 - p); H <- crossprod(Xs * (p * (1 - p)), Xs)
    st <- solve(H, gr); b <- b + as.numeric(st); if (max(abs(st)) < 1e-13) break
  }
  # back to the raw X scale
  b1 <- b[2] / sx; b0 <- b[1] - b[2] * mu_x / sx; est <- c(b0, b1)
  p <- as.numeric(1 / (1 + exp(-(X %*% est)))); Hr <- crossprod(X * (p * (1 - p)), X); V <- solve(Hr); se <- sqrt(diag(V))
  full <- -sum(y1 * log(p) + (1 - y1) * log(1 - p)); p0 <- mean(y1); reduced <- -n * (p0 * log(p0) + (1 - p0) * log(1 - p0)); dif <- reduced - full
  chi <- (est / se)^2
  g <- match(x, sort(unique(x))); m <- max(g)
  lof <- NULL
  if (m > 2 && n > m) {
    s <- as.numeric(tapply(y1, g, sum)); ng <- as.numeric(table(g)); xl <- function(u, v) ifelse(u > 0, u * log(u / v), 0)
    pure <- -sum(xl(s, ng) + xl(ng - s, ng))
    lof <- list(rows = list(list(df = m - 2, neg_loglik = full - pure, chisq = 2 * (full - pure), prob = pchisq(2 * (full - pure), m - 2, lower.tail = FALSE)), list(df = n - m, neg_loglik = pure), list(df = n - 2, neg_loglik = full)), max_rsq = (reduced - pure) / reduced)
  }
  list(n = n, counts = as.numeric(table(factor(yv, levels = lv))),
       whole_model = list(neg_loglik_difference = dif, neg_loglik_full = full, neg_loglik_reduced = reduced, chisq = 2 * dif, df = 1, prob = pchisq(2 * dif, 1, lower.tail = FALSE),
                          rsquare_u = dif / reduced, aicc = 2 * full + 4 + 12 / (n - 3), bic = 2 * full + 2 * log(n), observations = n),
       parameter_estimates = list(list(estimate = est[1], std_error = se[1], chisq = chi[1], prob = pchisq(chi[1], 1, lower.tail = FALSE)), list(estimate = est[2], std_error = se[2], chisq = chi[2], prob = pchisq(chi[2], 1, lower.tail = FALSE))),
       lack_of_fit = lof)
}

# ---- Assumption checks and effect sizes
sw_ref <- function(z) if (length(z) >= 3 && length(z) <= 5000 && diff(range(z)) >= 1e-10) { s <- shapiro.test(z); list(w = unname(s$statistic), p = s$p.value, n = length(z)) } else NULL
# Cohen's d interval by inverting the noncentral t (Hedges and Olkin 1985, ch. 4; the exact interval) for comparison with our large-sample interval.
nct_ci_d <- function(d, n1, n2, level = 0.95) {
  df <- n1 + n2 - 2; tobs <- d * sqrt(n1 * n2 / (n1 + n2)); a <- 1 - level
  f <- function(ncp, pr) pt(tobs, df, ncp) - pr
  lo <- uniroot(function(nc) pt(tobs, df, nc) - (1 - a / 2), c(tobs - 40, tobs + 40), tol = 1e-12)$root
  hi <- uniroot(function(nc) pt(tobs, df, nc) - a / 2, c(tobs - 40, tobs + 40), tol = 1e-12)$root
  c(lo, hi) / sqrt(n1 * n2 / (n1 + n2))
}
ref_oneway_extras <- function(cols, args) {
  dd <- ow_data(cols, args); y <- dd$y; g <- dd$g; n <- length(y); lv <- levels(g); k <- length(lv)
  fit <- lm(y ~ g); a <- anova(fit); e <- resid(fit); ns <- as.numeric(table(g)); ms <- as.numeric(tapply(y, g, mean)); sds <- as.numeric(tapply(y, g, sd)); dfe <- n - k
  mse <- a$`Mean Sq`[2]; ssm <- a$`Sum Sq`[1]; sst <- sum(a$`Sum Sq`)
  out <- list(n = n, k = k)
  gsw <- list(); for (j in seq_len(k)) if (ns[j] >= 3) { s <- sw_ref(y[g == lv[j]]); gsw[[length(gsw) + 1]] <- list(level = lv[j], n = ns[j], w = s$w, p = s$p) }
  mg <- ave(y, g, FUN = mean); md <- ave(y, g, FUN = median)
  pbf <- summary(aov(abs(y - md) ~ g))[[1]]$`Pr(>F)`[1]; plev <- summary(aov(abs(y - mg) ~ g))[[1]]$`Pr(>F)`[1]
  as <- list(n = n, k = k, normality = list(residuals = sw_ref(as.numeric(e)), groups = gsw),
             variance = list(brown_forsythe_p = pbf, levene_p = plev, bartlett_p = bartlett.test(y, g)$p.value))
  rs <- rstudent(fit); h <- hatvalues(fit); flag <- unname(which(abs(rs) > 3 & h < 1)); flag <- flag[order(-abs(rs[flag]))]
  as$outliers <- list(threshold = 3, count = length(flag), items = lapply(head(flag, 5), function(i) list(row = dd$row[i], residual = as.numeric(e[i]), studentized = as.numeric(rs[i]))))
  as$balance <- list(min_n = min(ns), max_n = max(ns), ratio = max(ns) / min(ns))
  out$assumptions <- as
  om <- (ssm - (k - 1) * mse) / (sst + mse)
  es <- list(eta_squared = ssm / sst, omega_squared = max(0, om), omega_squared_raw = om)
  pr <- list()
  for (i in seq_len(k - 1)) for (j in (i + 1):k) {
    n1 <- ns[i]; n2 <- ns[j]; m <- n1 + n2 - 2; md2 <- ms[i] - ms[j]
    it <- list(n1 = n1, n2 = n2, difference = md2)
    if (m >= 1) {
      sp <- sqrt(((n1 - 1) * sds[i]^2 + (n2 - 1) * sds[j]^2) / m)
      if (is.finite(sp) && sp > 0) {
        dv <- md2 / sp; J <- gamma(m / 2) / (sqrt(m / 2) * gamma((m - 1) / 2))
        it$pooled_sd <- sp; it$cohen_d <- dv; it$hedges_g <- J * dv
        nc <- nct_ci_d(dv, n1, n2); it$d_lower <- nc[1]; it$d_upper <- nc[2]; it$g_lower <- J * nc[1]; it$g_upper <- J * nc[2]
      }
    }
    pr[[length(pr) + 1]] <- it
  }
  es$pairs <- pr; out$effect_sizes <- es
  mgn <- args$equivalence_margin
  if (!is.null(mgn)) {
    welch <- isTRUE(args$equivalence_unequal_var); V <- mse / ns; prs <- list()
    for (i in seq_len(k - 1)) for (j in (i + 1):k) {
      dif <- ms[i] - ms[j]
      if (welch) { if (ns[i] < 2 || ns[j] < 2) { prs[[length(prs) + 1]] <- list(); next }
        pl <- t.test(y[g == lv[i]], y[g == lv[j]], mu = -mgn, alternative = "greater")$p.value; pu <- t.test(y[g == lv[i]], y[g == lv[j]], mu = mgn, alternative = "less")$p.value
        tt <- t.test(y[g == lv[i]], y[g == lv[j]], conf.level = 0.9); se <- unname(tt$stderr); df <- unname(tt$parameter); lo <- tt$conf.int[1]; hi <- tt$conf.int[2]
      } else { se <- sqrt(mse * (1 / ns[i] + 1 / ns[j])); df <- dfe; pl <- pt((dif + mgn) / se, df, lower.tail = FALSE); pu <- pt((dif - mgn) / se, df); lo <- dif - qt(0.95, df) * se; hi <- dif + qt(0.95, df) * se }
      prs[[length(prs) + 1]] <- list(difference = dif, std_error = se, df = df, lower = lo, upper = hi, p_lower = pl, p_upper = pu, p = max(pl, pu), equivalent = max(pl, pu) < 0.05)
    }
    out$equivalence <- list(margin = mgn, alpha = 0.05, level = 0.9, pairs = prs)
  }
  out
}

ref_bivariate_extras <- function(cols, args) {
  d <- cx_xy(cols, args); x <- d$x; y <- d$y; n <- length(x); degree <- if (is.null(args$degree)) 1 else args$degree; p <- degree + 1
  z <- (x - mean(x)) / sd(x)
  fit <- lm(y ~ poly(z, degree, raw = TRUE)); e <- resid(fit); e2 <- e^2
  bp_fit <- lm(e2 ~ poly(z, degree, raw = TRUE)); lmstat <- n * summary(bp_fit)$r.squared   # Koenker (1981): n R^2
  D <- cooks.distance(fit); h <- hatvalues(fit); thr <- 4 / n; flag <- unname(which(D > thr)); flag <- flag[order(-D[flag])]
  lof <- lof_ref(x, y, fit, p)
  out <- list(n = n, degree = degree, residual_normality = sw_ref(as.numeric(e)), breusch_pagan = list(lm = lmstat, df = degree, p = pchisq(lmstat, degree, lower.tail = FALSE)),
       influence = list(threshold = thr, count = length(flag), max = max(D), items = lapply(head(flag, 5), function(i) list(row = d$row[i], x = x[i], y = y[i], cooks = as.numeric(D[i]), leverage = as.numeric(h[i])))))
  if (!is.null(lof)) out$lack_of_fit <- list(df = lof$rows[[1]]$df, df_pure_error = lof$rows[[2]]$df, f_ratio = lof$rows[[1]]$f_ratio, prob_f = lof$rows[[1]]$prob_f, max_rsq = lof$max_rsq)
  list(assumptions = out)
}

# ---- Matched pairs
mp_levels <- function(cols, args) {
  prs <- args$pairs; if (is.null(prs) || !length(prs)) prs <- list(list(y1 = args$y1, y2 = args$y2))
  by <- if (is.null(args$by) || identical(args$by, "")) NULL else args$by
  g <- if (is.null(by)) NULL else cchr(cols[[by]]); lvs <- if (is.null(by)) NA_character_ else sort(unique(g[!is.na(g) & g != ""]))
  res <- list()
  for (p in prs) { y1 <- cnum(cols[[p$y1]]); y2 <- cnum(cols[[p$y2]])
    for (lv in lvs) { sel <- if (is.null(by)) rep(TRUE, length(y1)) else (!is.na(g) & g == lv); ok <- sel & !is.na(y1) & !is.na(y2); res[[length(res) + 1]] <- list(y1 = y1[ok], y2 = y2[ok]) } }
  res
}
# Passing and Bablok (1983, Journal of Clinical Chemistry and Clinical Biochemistry 21:709-720) [the algorithm was not compared against the paper]
# written with outer(): all pairwise slopes, those equal to -1 and those with equal x removed, offset K = number below -1.
pb_ref <- function(x, y, alpha) {
  n <- length(x); S <- outer(y, y, "-") / outer(x, x, "-"); s <- S[upper.tri(S)]; s <- s[is.finite(s) & s != -1]; s <- sort(s); N <- length(s); K <- sum(s < -1)
  b <- if (N %% 2 == 1) s[(N + 1) / 2 + K] else (s[N / 2 + K] + s[N / 2 + K + 1]) / 2
  if (is.na(b)) return(list(n_slopes = N, k = K))   # more than half the slopes are below -1: the shifted median does not exist
  C <- qnorm(1 - alpha / 2) * sqrt(n * (n - 1) * (2 * n + 5) / 18); M1 <- floor((N - C) / 2 + 0.5); M2 <- N - M1 + 1
  lo <- max(1, M1 + K); hi <- min(N, M2 + K); bl <- s[lo]; bu <- s[hi]
  list(n = n, n_slopes = N, k = K, slope = b, slope_lower = bl, slope_upper = bu, intercept = median(y - b * x), intercept_lower = median(y - bu * x), intercept_upper = median(y - bl * x))
}
# Deming regression with error variance ratio delta (Linnet 1990); slope from the quadratic, jackknife standard errors.
dem_slope <- function(delta) function(x, y) { sxx <- var(x); syy <- var(y); sxy <- cov(x, y); (syy - delta * sxx + sqrt((syy - delta * sxx)^2 + 4 * delta * sxy^2)) / (2 * sxy) }
ref_matched_pairs <- function(cols, args) {
  alpha <- if (is.null(args$alpha)) 0.05 else args$alpha; delta <- if (is.null(args$deming_ratio)) 1 else args$deming_ratio; opts <- unlist(args$options); zl <- if (is.null(args$limit_multiplier)) 1.96 else args$limit_multiplier
  reps <- lapply(mp_levels(cols, args), function(r) {
    x <- r$y1; y <- r$y2; n <- length(x); if (n < 2) return(NULL)
    d <- y - x; m <- (x + y) / 2; tt <- t.test(y, x, paired = TRUE, conf.level = 1 - alpha)
    o <- list(n = n, difference = list(mean_y1 = mean(x), mean_y2 = mean(y), mean_difference = mean(d), sd_difference = sd(d), std_error = sd(d) / sqrt(n), lower = tt$conf.int[1], upper = tt$conf.int[2],
        n = n, correlation = cor(x, y), t_ratio = unname(tt$statistic), df = unname(tt$parameter), prob_t = tt$p.value,
        prob_gt = t.test(y, x, paired = TRUE, alternative = "greater")$p.value, prob_lt = t.test(y, x, paired = TRUE, alternative = "less")$p.value),
      points = list(y1 = x, y2 = y, mean = m, diff = d))
    nz <- d[d != 0]; if (length(nz)) { ex <- length(nz) < 50 && length(unique(abs(nz))) == length(nz); w <- function(a) suppressWarnings(wilcox.test(nz, mu = 0, alternative = a, exact = ex)$p.value)
      o$signed_rank <- list(statistic = sum(rank(abs(nz))[nz > 0]) - length(nz) * (length(nz) + 1) / 4, prob_two = w("two.sided"), prob_gt = w("greater"), prob_lt = w("less"), exact = ex, n = length(nz))
      np <- sum(d > 0); nn <- sum(d < 0)
      o$sign_test <- list(n_positive = np, n_negative = nn, n_zero = sum(d == 0), n = np + nn, m = (np - nn) / 2, prob_two = binom.test(np, np + nn)$p.value, prob_gt = binom.test(np, np + nn, alternative = "greater")$p.value, prob_lt = binom.test(np, np + nn, alternative = "less")$p.value) }
    ba <- function(dd) { nn <- length(dd); b <- mean(dd); s <- sd(dd); q <- qt(1 - alpha / 2, nn - 1); sl <- s * sqrt(1 / nn + zl^2 / (2 * (nn - 1)))
      list(n = nn, z = zl, bias = b, sd = s, bias_se = s / sqrt(nn), bias_lower = b - q * s / sqrt(nn), bias_upper = b + q * s / sqrt(nn), lower_limit = b - zl * s, lower_se = sl, lower_limit_lower = b - zl * s - q * sl, lower_limit_upper = b - zl * s + q * sl,
           upper_limit = b + zl * s, upper_se = sl, upper_limit_lower = b + zl * s - q * sl, upper_limit_upper = b + zl * s + q * sl) }
    if (n >= 3 && any(c("bland_altman", "ba_percent") %in% opts)) o$bland_altman <- ba(d)
    if (n >= 3 && "ba_percent" %in% opts) { k <- m != 0; o$bland_altman_percent <- c(ba(100 * d[k] / m[k]), list(n_dropped = n - sum(k), points = list(mean = m[k], diff = 100 * d[k] / m[k]))) }
    if (n >= 3 && "passing_bablok" %in% opts) o$passing_bablok <- pb_ref(x, y, alpha)
    if (n >= 3 && "deming" %in% opts) { ji <- jack_ci(x, y, dem_slope(delta), alpha); sl <- dem_slope(delta)(x, y)
      jka <- vapply(seq_len(n), function(i) mean(y[-i]) - dem_slope(delta)(x[-i], y[-i]) * mean(x[-i]), numeric(1)); a <- mean(y) - sl * mean(x); sea <- sd(n * a - (n - 1) * jka) / sqrt(n); tq <- qt(1 - alpha / 2, n - 2)
      o$deming <- list(n = n, ratio = delta, slope = sl, slope_se = ji$se, slope_lower = ji$lo, slope_upper = ji$hi, intercept = a, intercept_se = sea, intercept_lower = a - tq * sea, intercept_upper = a + tq * sea) }
    if (n >= 3 && "scatter" %in% opts) { f <- lm(y ~ x); s <- summary(f)$coefficients; ci <- confint(f, level = 1 - alpha)
      o$scatter <- list(identity = list(min = min(x, y), max = max(x, y)), ols = list(n = n, intercept = s[1, 1], slope = s[2, 1], intercept_se = s[1, 2], slope_se = s[2, 2], slope_lower = ci[2, 1], slope_upper = ci[2, 2], intercept_lower = ci[1, 1], intercept_upper = ci[1, 2], rsquare = summary(f)$r.squared, rmse = summary(f)$sigma)) }
    o })
  list(reports = lapply(reps, function(r) if (is.null(r)) list() else r))
}

ref_matched_pairs_extras <- function(cols, args) {
  alpha <- if (is.null(args$alpha)) 0.05 else args$alpha; mgn <- args$equivalence_margin
  reps <- lapply(mp_levels(cols, args), function(r) {
    x <- r$y1; y <- r$y2; n <- length(x); if (n < 2) return(list()); d <- y - x; m <- (x + y) / 2; md <- mean(d); sdd <- sd(d); o <- list()
    pb <- NULL
    if (n >= 3 && var(m) > 0) { f <- lm(d ~ m); s <- summary(f)$coefficients; ci <- confint(f, level = 1 - alpha)
      pb <- list(n = n, slope = s[2, 1], intercept = s[1, 1], std_error = s[2, 2], lower = ci[2, 1], upper = ci[2, 2], rsquare = summary(f)$r.squared, t_ratio = s[2, 3], prob_t = s[2, 4]) }
    const <- sdd == 0
    o$assumptions <- list(n = n, normality = if (const) NULL else sw_ref(d), proportional_bias = pb, constant = const)
    if (!const) {
      dz <- md / sdd; J <- gamma((n - 1) / 2) / (sqrt((n - 1) / 2) * gamma((n - 2) / 2)); tobs <- dz * sqrt(n); a <- alpha
      lo <- uniroot(function(nc) pt(tobs, n - 1, nc) - (1 - a / 2), c(tobs - 40, tobs + 40), tol = 1e-12)$root / sqrt(n); hi <- uniroot(function(nc) pt(tobs, n - 1, nc) - a / 2, c(tobs - 40, tobs + 40), tol = 1e-12)$root / sqrt(n)
      o$effect_size <- list(n = n, d_z = dz, lower = lo, upper = hi, g_z = J * dz, g_lower = J * lo, g_upper = J * hi)
    }
    if (!is.null(mgn)) { pl <- t.test(d, mu = -mgn, alternative = "greater")$p.value; pu <- t.test(d, mu = mgn, alternative = "less")$p.value; tt <- t.test(d, conf.level = 1 - 2 * alpha)
      o$equivalence <- list(difference = md, std_error = sdd / sqrt(n), df = n - 1, lower = tt$conf.int[1], upper = tt$conf.int[2], p_lower = pl, p_upper = pu, p = max(pl, pu), equivalent = max(pl, pu) < alpha) }
    o })
  list(reports = reps)
}
