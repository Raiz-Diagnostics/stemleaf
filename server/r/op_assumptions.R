# Stemleaf: assumption checks, advice, equivalence tests and effect sizes for Y by X (oneway and bivariate) and
# Matched Pairs. Three ops, called by tools/fit_y_by_x.mjs and tools/matched_pairs.mjs next to the existing ops, which are
# not changed: "oneway_extras", "bivariate_extras", "matched_pairs_extras". The JavaScript port is
# ui/kit-r-assumptions.js and r/compare.mjs assumptions proves the two agree.
#
# ADVICE RULES (the same in both languages; each line is { level: ok | note | caution, text, option? } and the option, when
# present, is the id of a report the frame can turn on with one click; advice never changes a test by itself).
#   oneway   variance   Brown-Forsythe p < 0.05                      caution  Welch's test                  unequal_var
#            normality  Shapiro-Wilk on residuals p < 0.05, n < 30   caution  rank test                     wilcoxon
#                       same, n >= 30                                note     (F test is fairly robust)    wilcoxon
#            outliers   |externally studentized residual| > 3        note     check them
#            sizes      a level with one observation                 caution
#                       levels with n < 5                            note
#                       largest / smallest group size > 3            note                                   unequal_var
#   bivar.   normality  Shapiro-Wilk on residuals p < 0.05, n < 30   caution  nonparametric correlation     nonpar
#                       same, n >= 30                                note
#            variance   studentized Breusch-Pagan p < 0.05           caution  transform Y or weight
#            influence  Cook's distance > 4/n (> 1 is a caution)     note or caution
#            lack of fit  p < 0.05 (X replicated)                    caution  next polynomial degree        poly2 or poly3
#   matched  normality  Shapiro-Wilk on differences p < 0.05, n < 30 caution  (signed-rank is always shown)
#                       same, n >= 30                                note
#            prop. bias slope of difference on mean, p < 0.05        caution  percentage limits, then       ba_percent,
#                                                                              Passing-Bablok, then Deming   passing_bablok, deming
#            size       n < 30                                       note     limits are imprecise          bland_altman
#            spread     every difference the same value              note
# Everything that passes is merged into one "ok" line, listed last. Lines are ordered caution, note, ok.
#
# Methods (name and source are also printed in the reports):
#   Shapiro-Wilk: Royston (1995) as in shapiro.test, n from 3 to 5000, skipped when the values span less than 1e-10.
#   Externally studentized residual: e / (s sqrt(1 - h)) with s from the other observations (Belsley, Kuh and Welsch 1980).
#   Studentized Breusch-Pagan: Koenker (1981): n R^2 of the regression of squared residuals on the model's X terms, chi-square
#     with one df per X term. Cook's distance: Cook (1977), e^2 h / (p s^2 (1 - h)^2), flagged above 4/n (a rule of thumb).
#   Proportional bias: ordinary regression of the difference on the mean of the pair (Bland and Altman 1986, 1999).
#   TOST: Schuirmann (1987), two one-sided t tests; equivalent when both p < alpha, i.e. the 100(1 - 2 alpha)% interval lies
#     inside the margins. Oneway uses the pooled error (Student) or Welch's standard error and Satterthwaite df.
#   Cohen's d with the pooled SD of the two levels; Hedges' g = J d with J = exp(lgamma(m/2) - log(m/2)/2 - lgamma((m-1)/2)),
#     m = df (Hedges 1981). Intervals (args$effect_interval): "noncentral_t" (the default) inverts the noncentral t distribution
#     (Steiger and Fouladi 1997; Cumming and Finch 2001; see asm_nct_interval below), exact under normal errors and equal variances;
#     g takes J times the limits for d. "normal" is the earlier large-sample approximation with var(d) = (n1 + n2)/(n1 n2) +
#     d^2 / (2 (n1 + n2)) (Hedges and Olkin 1985), too narrow for very small n. Paired d_z = mean(d) / sd(d): the same two methods with
#     t = d_z sqrt(n), df = n - 1 and var = 1/n + d_z^2 / (2 n) for the approximation.
#   eta squared = SS(model)/SS(total); omega squared = (SS(model) - df(model) MSE) / (SS(total) + MSE) (Hays 1963; Olejnik and
#     Algina 2003), reported as 0 when negative (the raw value is kept).

ASM_PAIR_LIMIT <- 12L   # pairwise tables (effect sizes, equivalence) are built for up to 12 levels

asm_ptxt <- function(p) if (p < 0.0001) "p < .0001" else sprintf("p = %.4f", p)
asm_g <- function(v, d = 3) trimws(formatC(v, digits = d, format = "g"))
asm_pl <- function(n, one, many) if (n == 1) one else many
asm_list <- function(v, k = 5) {
  v <- as.character(v)
  if (length(v) <= k) paste(v, collapse = ", ") else paste0(paste(v[seq_len(k)], collapse = ", "), " and ", length(v) - k, " more")
}
asm_finite <- function(v) if (length(v) == 1 && is.finite(v)) v else NULL

asm_sw <- function(x) {
  n <- length(x)
  if (n < 3 || n > 5000) return(NULL)
  if (max(x) - min(x) < 1e-10) return(NULL)
  r <- tryCatch(shapiro.test(x), error = function(e) NULL)
  if (is.null(r)) NULL else list(w = unname(r$statistic), p = r$p.value, n = n)
}

asm_sort_advice <- function(lines) {
  if (!length(lines)) return(list())
  rank <- match(vapply(lines, function(l) l$level, character(1)), c("caution", "note", "ok"))
  lines[order(rank)]
}
asm_pusher <- function() {
  env <- new.env(); env$lines <- list(); env$ok <- character(0)
  env$push <- function(level, text, option = NULL) {
    it <- list(level = level, text = text); if (!is.null(option)) it$option <- option
    env$lines[[length(env$lines) + 1]] <- it
  }
  env$pass <- function(text) env$ok <- c(env$ok, text)
  env$done <- function() {
    if (length(env$ok)) env$push("ok", paste0("No problem found with: ", paste(env$ok, collapse = "; "), "."))
    asm_sort_advice(env$lines)
  }
  env
}

# Hedges' correction factor for m degrees of freedom (m >= 2).
asm_hedges_j <- function(m) if (m >= 2) exp(lgamma(m / 2) - 0.5 * log(m / 2) - lgamma((m - 1) / 2)) else NA_real_

# Interval for a standardized difference by inversion of the noncentral t (Steiger and Fouladi 1997; Cumming and Finch 2001).
# The observed t is delta h with h = sqrt(n1 n2 / (n1 + n2)) (two groups) or sqrt(n) (paired differences), df the degrees of freedom
# of t. The limits of the noncentrality ncp are the values with pt(t, df, ncp) = 1 - alpha/2 (lower) and = alpha/2 (upper), found by
# Brent's zeroin (what uniroot runs; tol 1e-12, at most 1000 iterations) in a bracket that starts at t -/+ 8 and is widened, by
# doubling the distance from t, up to six times; the limits for delta are ncp / h. NA when no bracket is found. Hedges' g takes
# J times these limits (the convention of the effectsize package; the interval is not recomputed for g).
asm_nct_root <- function(t, df, p) {
  f <- function(ncp) pt(t, df, ncp = ncp) - p            # decreasing in ncp
  bracketed <- function(lo, hi) isTRUE(f(lo) > 0) && isTRUE(f(hi) < 0)
  lo <- t - 8; hi <- t + 8; step <- 8
  for (k in 1:6) {
    if (bracketed(lo, hi)) break
    step <- step * 2
    if (!isTRUE(f(lo) > 0)) lo <- t - step
    if (!isTRUE(f(hi) < 0)) hi <- t + step
  }
  if (!bracketed(lo, hi)) return(NA_real_)
  uniroot(f, c(lo, hi), tol = 1e-12, maxiter = 1000)$root
}
asm_nct_interval <- function(t, df, h, alpha) c(asm_nct_root(t, df, 1 - alpha / 2), asm_nct_root(t, df, alpha / 2)) / h

# Two one-sided tests for the difference diff with standard error se and df degrees of freedom against +/- margin.
asm_tost <- function(diff, se, df, margin, alpha) {
  tq <- qt(1 - alpha, df)
  if (se > 0) {
    pl <- pt((diff + margin) / se, df, lower.tail = FALSE)   # H0: difference <= -margin
    pu <- pt((diff - margin) / se, df)                       # H0: difference >= +margin
  } else { pl <- if (diff > -margin) 0 else 1; pu <- if (diff < margin) 0 else 1 }
  p <- max(pl, pu)
  list(difference = diff, std_error = se, df = df, lower = diff - tq * se, upper = diff + tq * se, ci_level = 1 - 2 * alpha,
       margin = margin, p_lower = pl, p_upper = pu, p = p, equivalent = p < alpha)
}

# ---------------------------------------------------------------------------------------------------------------
# Oneway
# ---------------------------------------------------------------------------------------------------------------
asm_advice_oneway <- function(a) {
  P <- asm_pusher()
  vp <- a$variance$brown_forsythe_p
  if (!is.null(vp)) {
    if (vp < 0.05) P$push("caution", sprintf("Group variances differ (Brown-Forsythe %s). Student's t and the pooled-variance F test assume equal variances; Welch's test does not.", asm_ptxt(vp)), "unequal_var")
    else P$pass(sprintf("equal variances (Brown-Forsythe %s)", asm_ptxt(vp)))
  }
  sw <- a$normality$residuals
  if (!is.null(sw)) {
    if (sw$p < 0.05) {
      if (a$n < 30) P$push("caution", sprintf("Residuals depart from normality (Shapiro-Wilk %s) and the sample is small (n = %d). The t and F tests may be unreliable; a rank test does not assume normality.", asm_ptxt(sw$p), a$n), "wilcoxon")
      else P$push("note", sprintf("Residuals depart from normality (Shapiro-Wilk %s). With n = %d the F test is fairly robust unless the departure is severe or the group sizes differ a lot.", asm_ptxt(sw$p), a$n), "wilcoxon")
    } else P$pass(sprintf("normal residuals (Shapiro-Wilk %s)", asm_ptxt(sw$p)))
  }
  o <- a$outliers
  if (!is.null(o)) {
    if (o$count > 0) P$push("note", sprintf("%d %s an externally studentized residual above 3 in absolute value (%s %s). Check %s before trusting the means.",
                                           o$count, asm_pl(o$count, "observation has", "observations have"), asm_pl(o$count, "row", "rows"),
                                           asm_list(vapply(o$items, function(i) as.integer(i$row + 1), integer(1)), 3), asm_pl(o$count, "it", "them")))
    else P$pass("no outliers by studentized residual")
  }
  b <- a$balance; flagged <- FALSE
  if (length(b$singletons)) { flagged <- TRUE; P$push("caution", sprintf("Levels with a single observation: %s. They add nothing to the error estimate and have no spread of their own.", asm_list(unlist(b$singletons)))) }
  if (length(b$small)) { flagged <- TRUE; P$push("note", sprintf("Small groups (n < 5): %s. The normality and variance checks have little power here.", asm_list(vapply(b$small, function(s) sprintf("%s (%d)", s$level, s$n), character(1))))) }
  if (b$ratio > 3) { flagged <- TRUE; P$push("note", sprintf("Group sizes are unbalanced (largest / smallest = %s). Unequal variances then distort the pooled tests more.", asm_g(b$ratio, 3)), "unequal_var") }
  if (!flagged) P$pass("group sizes")
  P$done()
}

op_oneway_extras <- function(cols, args) {
  eint <- if (identical(args$effect_interval, "normal")) "normal" else "noncentral_t"   # interval method for d and g: noncentral t (default) or the large-sample normal approximation
  y <- num(cols[[args$y]]); g <- chr(cols[[args$x]])
  if (isTRUE(args$log_y)) y <- ifelse(y > 0, log10(y), NA)
  ok <- !is.na(y) & !is.na(g) & g != ""; row <- which(ok) - 1L; y <- y[ok]; g <- factor(g[ok])
  n <- length(y); lv <- levels(g); k <- length(lv)
  if (k < 2) return(list(error = "X needs at least 2 levels"))
  ns <- as.numeric(table(g)); ms <- as.numeric(tapply(y, g, mean))
  sds <- vapply(seq_len(k), function(j) if (ns[j] > 1) sd(y[g == lv[j]]) else NA_real_, numeric(1))
  e <- y - ms[as.integer(g)]
  sse <- sum(e^2); dfe <- n - k; sst <- sum((y - mean(y))^2); ssm <- sst - sse
  mse <- if (dfe > 0) sse / dfe else NA_real_
  res <- list(n = n, k = k)

  # ---- assumptions
  gsw <- list()
  for (j in seq_len(k)) if (ns[j] >= 3) { s <- asm_sw(y[g == lv[j]]); gsw[[length(gsw) + 1]] <- list(level = lv[j], n = ns[j], w = if (is.null(s)) NULL else s$w, p = if (is.null(s)) NULL else s$p) }
  vt <- NULL
  if (n > k) vt <- tryCatch(variance_tests(y, g), error = function(e) NULL)
  tp <- function(name) { t <- Filter(function(z) z$test == name, vt$tests); if (length(t)) asm_finite(t[[1]]$prob) else NULL }
  variance <- if (is.null(vt)) NULL else list(brown_forsythe_p = tp("Brown-Forsythe"), levene_p = tp("Levene"), bartlett_p = tp("Bartlett"))
  outl <- NULL
  if (dfe >= 2 && is.finite(mse) && mse > 0) {
    h <- 1 / ns[as.integer(g)]; keep <- which(h < 1)
    r <- e[keep] / sqrt(mse * (1 - h[keep]))
    den <- dfe - r^2
    tt <- ifelse(den > 0, r * sqrt((dfe - 1) / den), sign(r) * Inf)
    flag <- which(abs(tt) > 3)
    flag <- flag[order(-abs(tt[flag]))]
    top <- head(flag, 5)
    outl <- list(threshold = 3, count = length(flag), items = lapply(top, function(q) { i <- keep[q]
      list(row = row[i], level = as.character(g[i]), residual = e[i], studentized = tt[q]) }))
  }
  bal <- list(min_n = min(ns), max_n = max(ns), ratio = max(ns) / min(ns),
              singletons = lapply(lv[ns == 1], function(l) l),
              small = lapply(which(ns >= 2 & ns < 5), function(j) list(level = lv[j], n = ns[j])))
  as <- list(n = n, k = k, normality = list(residuals = asm_sw(e), groups = gsw), variance = variance, outliers = outl, balance = bal)
  res$assumptions <- as
  res$advice <- asm_advice_oneway(as)

  # ---- effect sizes
  om_raw <- if (dfe > 0 && is.finite(mse) && sst + mse > 0) (ssm - (k - 1) * mse) / (sst + mse) else NA_real_
  es <- list(eta_squared = if (sst > 0) ssm / sst else NULL, omega_squared = if (is.finite(om_raw)) max(0, om_raw) else NULL,
             omega_squared_raw = asm_finite(om_raw), interval_method = eint, interval_level = 0.95, pairs = NULL)
  if (k <= ASM_PAIR_LIMIT) {
    pr <- list(); zq <- qnorm(0.975)
    for (i in seq_len(k - 1)) for (j in (i + 1):k) {
      n1 <- ns[i]; n2 <- ns[j]; m <- n1 + n2 - 2; md <- ms[i] - ms[j]
      it <- list(level = lv[i], level2 = lv[j], n1 = n1, n2 = n2, difference = md)
      if (m >= 1) {
        sp <- sqrt(((n1 - 1) * ifelse(n1 > 1, sds[i]^2, 0) + (n2 - 1) * ifelse(n2 > 1, sds[j]^2, 0)) / m)
        if (sp > 0) {
          d <- md / sp
          if (eint == "normal") { sed <- sqrt((n1 + n2) / (n1 * n2) + d^2 / (2 * (n1 + n2))); lim <- c(d - zq * sed, d + zq * sed) }
          else { h <- sqrt(n1 * n2 / (n1 + n2)); lim <- asm_nct_interval(d * h, m, h, 0.05) }
          it$pooled_sd <- sp; it$cohen_d <- d; it$d_lower <- lim[1]; it$d_upper <- lim[2]
          J <- asm_hedges_j(m)
          if (is.finite(J)) { it$hedges_g <- J * d; it$g_lower <- J * lim[1]; it$g_upper <- J * lim[2] }
        }
      }
      pr[[length(pr) + 1]] <- it
    }
    es$pairs <- pr
  } else es$message <- sprintf("pairwise effect sizes are shown for up to %d levels", ASM_PAIR_LIMIT)
  res$effect_sizes <- es

  # ---- equivalence (TOST) for each pair against +/- margin
  mg <- if (is.null(args$equivalence_margin)) NULL else as.numeric(args$equivalence_margin)
  if (!is.null(mg)) {
    if (!is.finite(mg) || mg <= 0) return(list(error = "equivalence_margin must be positive"))
    welch <- isTRUE(args$equivalence_unequal_var); alpha <- 0.05
    eq <- list(margin = mg, alpha = alpha, level = 1 - 2 * alpha, method = if (welch) "Welch" else "pooled")
    if (k > ASM_PAIR_LIMIT) eq$message <- sprintf("equivalence tests are shown for up to %d levels", ASM_PAIR_LIMIT)
    else if (!welch && dfe < 1) eq$message <- "the pooled error needs at least one residual degree of freedom"
    else {
      pr <- list()
      for (i in seq_len(k - 1)) for (j in (i + 1):k) {
        md <- ms[i] - ms[j]; it <- list(level = lv[i], level2 = lv[j])
        if (welch) {
          if (ns[i] < 2 || ns[j] < 2) { it$message <- "Welch's test needs at least 2 observations in each level"; pr[[length(pr) + 1]] <- it; next }
          v1 <- sds[i]^2 / ns[i]; v2 <- sds[j]^2 / ns[j]; se <- sqrt(v1 + v2)
          df <- if (v1 + v2 > 0) (v1 + v2)^2 / (v1^2 / (ns[i] - 1) + v2^2 / (ns[j] - 1)) else ns[i] + ns[j] - 2
        } else { se <- sqrt(mse * (1 / ns[i] + 1 / ns[j])); df <- dfe }
        pr[[length(pr) + 1]] <- c(it, asm_tost(md, se, df, mg, alpha))
      }
      eq$pairs <- pr
    }
    res$equivalence <- eq
  }
  res
}

# ---------------------------------------------------------------------------------------------------------------
# Bivariate
# ---------------------------------------------------------------------------------------------------------------
asm_advice_bivariate <- function(a) {
  P <- asm_pusher()
  sw <- a$residual_normality
  if (!is.null(sw)) {
    if (sw$p < 0.05) {
      if (a$n < 30) P$push("caution", sprintf("Residuals depart from normality (Shapiro-Wilk %s) and n = %d is small. The t tests, F test and prediction limits may be unreliable; the nonparametric correlation (Spearman, Kendall) does not assume normality.", asm_ptxt(sw$p), a$n), "nonpar")
      else P$push("note", sprintf("Residuals depart from normality (Shapiro-Wilk %s). With n = %d the tests and confidence limits are fairly robust; prediction limits are not.", asm_ptxt(sw$p), a$n))
    } else P$pass(sprintf("normal residuals (Shapiro-Wilk %s)", asm_ptxt(sw$p)))
  }
  bp <- a$breusch_pagan
  if (!is.null(bp)) {
    if (bp$p < 0.05) P$push("caution", sprintf("Residual spread changes with X (studentized Breusch-Pagan %s). Standard errors, confidence limits and prediction limits assume constant variance; consider a log transform of Y or a weighted fit.", asm_ptxt(bp$p)))
    else P$pass(sprintf("constant variance (Breusch-Pagan %s)", asm_ptxt(bp$p)))
  }
  inf <- a$influence
  if (!is.null(inf)) {
    if (inf$count > 0) P$push(if (inf$max > 1) "caution" else "note",
      sprintf("%d %s Cook's distance above 4/n = %s (largest %s at row %d). Exclude %s in the Rows panel to see how much the fit moves.",
              inf$count, asm_pl(inf$count, "point has", "points have"), asm_g(inf$threshold, 3), asm_g(inf$max, 3), inf$items[[1]]$row + 1, asm_pl(inf$count, "it", "them")))
    else P$pass("no influential points (Cook's distance)")
  }
  lf <- a$lack_of_fit
  if (!is.null(lf) && !is.null(lf$prob_f)) {
    if (lf$prob_f < 0.05) {
      nxt <- if (a$degree == 1) "poly2" else if (a$degree == 2) "poly3" else NULL
      P$push("caution", sprintf("Lack of fit is significant (%s): %s may not describe the relation between X and Y.", asm_ptxt(lf$prob_f), if (a$degree == 1) "a straight line" else "this polynomial"), nxt)
    } else P$pass(sprintf("no lack of fit (%s)", asm_ptxt(lf$prob_f)))
  }
  P$done()
}

op_bivariate_extras <- function(cols, args) {
  x <- num(cols[[args$x]]); y <- num(cols[[args$y]])
  if (isTRUE(args$log_x)) x <- ifelse(x > 0, log10(x), NA)
  if (isTRUE(args$log_y)) y <- ifelse(y > 0, log10(y), NA)
  ok <- !is.na(x) & !is.na(y); row <- which(ok) - 1L; x <- x[ok]; y <- y[ok]; n <- length(x)
  if (n < 3) return(list(error = "fewer than 3 complete pairs"))
  degree <- if (is.null(args$degree)) 1L else as.integer(args$degree)
  p <- degree + 1L; dfe <- n - p
  msg <- function(text) list(assumptions = list(n = n, degree = degree, message = text), advice = list(list(level = "note", text = text)))
  sx <- sd(x)
  if (!(sx > 0)) return(msg("X has no variation, so no fit can be checked."))
  if (dfe < 1) return(msg(sprintf("n = %d leaves no residual degrees of freedom for a degree %d fit, so the assumptions cannot be checked.", n, degree)))
  z <- (x - mean(x)) / sx
  X <- cbind(1, outer(z, seq_len(degree), "^"))
  XtXi <- tryCatch(solve(crossprod(X)), error = function(e) NULL)
  if (is.null(XtXi)) return(msg("The X terms are collinear (too few distinct X values for this degree), so the assumptions cannot be checked."))
  beta <- XtXi %*% crossprod(X, y)
  e <- as.numeric(y - X %*% beta); rss <- sum(e^2); tss <- sum((y - mean(y))^2)
  if (rss <= 1e-18 * tss) return(msg("The fit is exact to rounding error, so the residual checks do not apply."))
  s2 <- rss / dfe
  hat <- rowSums((X %*% XtXi) * X)
  e2 <- e^2; tss2 <- sum((e2 - mean(e2))^2)
  bp <- NULL
  if (tss2 > 0) {
    b2 <- solve(crossprod(X), crossprod(X, e2)); rss2 <- sum((e2 - X %*% b2)^2)
    lm_stat <- n * (1 - rss2 / tss2)
    bp <- list(lm = lm_stat, df = degree, p = pchisq(lm_stat, degree, lower.tail = FALSE))
  }
  D <- ifelse(1 - hat > 1e-10, e2 * hat / (p * s2 * (1 - hat)^2), NA_real_)
  thr <- 4 / n
  flag <- which(!is.na(D) & D > thr)
  flag <- flag[order(-D[flag])]
  infl <- list(threshold = thr, count = length(flag), max = if (any(!is.na(D))) max(D, na.rm = TRUE) else NULL,
               items = lapply(head(flag, 5), function(i) list(row = row[i], x = x[i], y = y[i], cooks = D[i], leverage = hat[i])))
  if (!length(flag)) infl$items <- list()
  lof <- fit_lack_of_fit(x, y, rss, dfe, tss)
  lof_row <- if (is.null(lof)) NULL else lof$rows[[1]]
  as <- list(n = n, degree = degree, residual_normality = asm_sw(e), breusch_pagan = bp, influence = infl,
             lack_of_fit = if (is.null(lof_row)) NULL else list(df = lof_row$df, df_pure_error = lof$rows[[2]]$df, f_ratio = lof_row$f_ratio, prob_f = lof_row$prob_f, max_rsq = lof$max_rsq))
  list(assumptions = as, advice = asm_advice_bivariate(as))
}

# ---------------------------------------------------------------------------------------------------------------
# Matched pairs
# ---------------------------------------------------------------------------------------------------------------
asm_advice_mp <- function(a, opts) {
  P <- asm_pusher()
  sw <- a$normality
  if (!is.null(sw)) {
    if (sw$p < 0.05) {
      if (a$n < 30) P$push("caution", sprintf("Differences depart from normality (Shapiro-Wilk %s) and n = %d is small. The paired t test and the limits of agreement assume normal differences; the signed-rank test does not.", asm_ptxt(sw$p), a$n))
      else P$push("note", sprintf("Differences depart from normality (Shapiro-Wilk %s). With n = %d the paired t test is fairly robust, but limits of agreement of the form bias +/- 1.96 SD may not cover 95%% of the differences.", asm_ptxt(sw$p), a$n))
    } else P$pass(sprintf("normal differences (Shapiro-Wilk %s)", asm_ptxt(sw$p)))
  }
  pb <- a$proportional_bias
  if (!is.null(pb) && !is.null(pb$prob_t)) {
    if (pb$prob_t < 0.05) {
      cand <- setdiff(c("ba_percent", "passing_bablok", "deming"), opts)
      P$push("caution", sprintf("The difference changes with the size of the measurement (slope of difference on mean = %s, %s). One bias and fixed limits of agreement may mislead; use limits on percentage differences (or the log scale), or a regression approach (Passing-Bablok, Deming).", asm_g(pb$slope, 3), asm_ptxt(pb$prob_t)),
             if (length(cand)) cand[1] else NULL)
    } else P$pass(sprintf("no proportional bias (%s)", asm_ptxt(pb$prob_t)))
  }
  if (isTRUE(a$constant)) P$push("note", "Every difference is the same value, so normality cannot be assessed and the t test is not defined.")
  if (a$n < 30) P$push("note", sprintf("Small sample (n = %d): the limits of agreement are imprecise; read them with their confidence limits.", a$n),
                       if (!("bland_altman" %in% opts) && !("ba_percent" %in% opts)) "bland_altman" else NULL)
  P$done()
}

asm_mp_report <- function(y1, y2, opts, alpha, margin, eint = "noncentral_t") {
  ok <- !is.na(y1) & !is.na(y2); y1 <- y1[ok]; y2 <- y2[ok]; n <- length(y1)
  if (n < 2) return(list(message = sprintf("fewer than 2 complete pairs (%d)", n)))
  d <- y2 - y1; m <- (y1 + y2) / 2; md <- mean(d); sdd <- sd(d)
  out <- list()
  # proportional bias: regression of the difference on the mean
  pb <- NULL
  if (n >= 3) {
    mm <- mean(m); sxx <- sum((m - mm)^2)
    if (sxx > 0) {
      sxy <- sum((m - mm) * (d - md)); syy <- sum((d - md)^2); b <- sxy / sxx; a0 <- md - b * mm
      rss <- sum((d - a0 - b * m)^2); df <- n - 2; se <- sqrt(rss / df) / sqrt(sxx); tq <- qt(1 - alpha / 2, df)
      pb <- list(n = n, slope = b, intercept = a0, std_error = se, level = 1 - alpha, lower = b - tq * se, upper = b + tq * se,
                 rsquare = if (syy > 0) sxy^2 / (sxx * syy) else NULL)
      if (syy > 0) {
        if (rss <= 1e-18 * syy) pb$prob_t <- 0
        else { tr <- b / se; pb$t_ratio <- tr; pb$prob_t <- 2 * pt(-abs(tr), df) }
      }
    }
  }
  constant <- sdd == 0
  a <- list(n = n, normality = if (constant) NULL else asm_sw(d), proportional_bias = pb, constant = constant)
  out$assumptions <- a
  out$advice <- asm_advice_mp(a, opts)
  if (!constant) {
    dz <- md / sdd
    if (eint == "normal") { sed <- sqrt(1 / n + dz^2 / (2 * n)); zq <- qnorm(1 - alpha / 2); lim <- c(dz - zq * sed, dz + zq * sed) }
    else lim <- asm_nct_interval(dz * sqrt(n), n - 1, sqrt(n), alpha)
    es <- list(n = n, d_z = dz, lower = lim[1], upper = lim[2], level = 1 - alpha, interval_method = eint)
    J <- asm_hedges_j(n - 1)
    if (is.finite(J)) { es$g_z <- J * dz; es$g_lower <- J * lim[1]; es$g_upper <- J * lim[2] }
    out$effect_size <- es
  } else out$effect_size <- list(n = n, message = "every difference is the same value, so the standardized difference is not defined")
  if (!is.null(margin)) out$equivalence <- c(list(alpha = alpha), asm_tost(md, sdd / sqrt(n), n - 1, margin, alpha))
  out
}

op_matched_pairs_extras <- function(cols, args) {
  alpha <- if (is.null(args$alpha)) 0.05 else as.numeric(args$alpha)
  if (!is.finite(alpha) || alpha <= 0 || alpha >= 1) stop("alpha must be between 0 and 1")
  margin <- if (is.null(args$equivalence_margin)) NULL else as.numeric(args$equivalence_margin)
  if (!is.null(margin) && (!is.finite(margin) || margin <= 0)) stop("equivalence_margin must be positive")
  opts <- unlist(args$options); if (is.null(opts)) opts <- character(0)
  eint <- if (identical(args$effect_interval, "normal")) "normal" else "noncentral_t"   # interval method for d_z and g_z
  prs <- args$pairs
  if (is.null(prs) || !length(prs)) prs <- list(list(y1 = args$y1, y2 = args$y2))
  by <- if (is.null(args$by) || identical(args$by, "")) NULL else args$by
  g <- if (is.null(by)) NULL else chr(cols[[by]])
  levels_by <- if (is.null(by)) NA_character_ else sort(unique(g[!is.na(g) & g != ""]))
  reports <- list()
  for (p in prs) {
    y1 <- num(cols[[p$y1]]); y2 <- num(cols[[p$y2]])
    for (lv in levels_by) {
      sel <- if (is.null(by)) rep(TRUE, length(y1)) else (!is.na(g) & g == lv)
      reports[[length(reports) + 1]] <- asm_mp_report(y1[sel], y2[sel], opts, alpha, margin, eint)
    }
  }
  list(kind = "matched_pairs_extras", reports = reports)
}
