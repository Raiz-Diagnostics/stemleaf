# Stemleaf: diagnostic test performance (the ROC Curve and Partition style tables, plus the
# clinical-chemistry tables). The JavaScript port is ui/kit-r-diagnostic.js; r/compare.mjs diagnostic proves the two agree.
#
# Conventions (kept identical in the port):
#  - Rows with a missing or blank truth, score, predicted or by value are dropped together (complete cases over every
#    column used), so every curve and every DeLong comparison uses the same rows. `rows$i` gives their positions among
#    the rows the server kept (0-based), which is what the plots' data-i means.
#  - truth has two levels; `positive` names the positive one (default the second level, C collation). direction "lower"
#    means a lower score is more positive; the score is negated internally and thresholds are reported in original units.
#  - The ROC curve is empirical with every distinct cutoff, thresholds are the midpoints between distinct values plus
#    -Inf and +Inf (pROC's convention, reported as null at the two ends). AUC is the trapezoidal rule, which equals the
#    Mann-Whitney statistic. A chosen cutoff c classifies a row positive when score >= c (direction higher) or
#    score <= c (direction lower); the midpoint thresholds never coincide with a data value, so this agrees with pROC.
#  - Variance and CI of the AUC are DeLong's (placement values V10 over the positives and V01 over the negatives);
#    DeLong's test for two correlated AUCs uses their covariance; CIs are normal and clipped to [0, 1].
#  - Proportion CIs are Wilson or Clopper-Pearson (95%); likelihood ratios and the diagnostic odds ratio use the log
#    method; PPV and NPV at another prevalence come from the likelihood ratios (post-test odds = LR x prior odds), with
#    the CI from the CI of the likelihood ratio.
#  - Cohen's kappa: SE per Fleiss, Cohen and Everitt (1969); z test with the SE under H0.
#  - Calibration: rows sorted by probability (stable), cut into g equal-size groups (g = 10 for n >= 50, else n %/% 5),
#    Hosmer-Lemeshow chi-square with g - 2 df.

diag_z <- function() qnorm(0.975)
diag_fin <- function(v) if (length(v) == 1 && is.finite(v)) v else NA_real_

diag_wilson <- function(x, n) {
  if (n <= 0) return(c(NA_real_, NA_real_))
  z <- diag_z(); p <- x / n; d <- 1 + z * z / n
  ctr <- (p + z * z / (2 * n)) / d
  hw <- z * sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
  c(max(0, ctr - hw), min(1, ctr + hw))
}
diag_cp <- function(x, n) {
  if (n <= 0) return(c(NA_real_, NA_real_))
  c(if (x == 0) 0 else qbeta(0.025, x, n - x + 1), if (x == n) 1 else qbeta(0.975, x + 1, n - x))
}
diag_prop <- function(x, n, method) {
  ci <- if (method == "clopper_pearson") diag_cp(x, n) else diag_wilson(x, n)
  list(estimate = if (n > 0) x / n else NA_real_, lower = ci[1], upper = ci[2])
}
diag_logci <- function(est, se) {
  if (!is.finite(est) || est <= 0 || !is.finite(se)) return(c(NA_real_, NA_real_))
  z <- diag_z(); c(exp(log(est) - z * se), exp(log(est) + z * se))
}

# Every proportion, ratio and index at one confusion matrix.
diag_metrics <- function(tp, fp, fn, tn, method, prev = NULL) {
  n1 <- tp + fn; n0 <- tn + fp; N <- n1 + n0
  sens <- diag_prop(tp, n1, method); spec <- diag_prop(tn, n0, method)
  ppv <- diag_prop(tp, tp + fp, method); npv <- diag_prop(tn, tn + fn, method); acc <- diag_prop(tp + tn, N, method)
  se <- sens$estimate; sp <- spec$estimate
  plr <- diag_fin(se / (1 - sp)); nlr <- diag_fin((1 - se) / sp); dor <- diag_fin((tp * tn) / (fp * fn))
  plr_ci <- if (tp > 0 && fp > 0) diag_logci(plr, sqrt(1 / tp - 1 / n1 + 1 / fp - 1 / n0)) else c(NA_real_, NA_real_)
  nlr_ci <- if (fn > 0 && tn > 0) diag_logci(nlr, sqrt(1 / fn - 1 / n1 + 1 / tn - 1 / n0)) else c(NA_real_, NA_real_)
  dor_ci <- if (tp > 0 && fp > 0 && fn > 0 && tn > 0) diag_logci(dor, sqrt(1 / tp + 1 / fp + 1 / fn + 1 / tn)) else c(NA_real_, NA_real_)
  one <- function(est, ci = c(NA_real_, NA_real_)) list(estimate = diag_fin(est), lower = ci[1], upper = ci[2])
  out <- list(
    confusion = list(tp = tp, fp = fp, fn = fn, tn = tn),
    sensitivity = sens, specificity = spec, ppv = ppv, npv = npv, accuracy = acc,
    balanced_accuracy = one((se + sp) / 2),
    f1 = one(if (2 * tp + fp + fn > 0) 2 * tp / (2 * tp + fp + fn) else NA_real_),
    plr = one(plr, plr_ci), nlr = one(nlr, nlr_ci), dor = one(dor, dor_ci),
    sample_prevalence = if (N > 0) n1 / N else NA_real_)
  if (!is.null(prev)) {
    o0 <- prev / (1 - prev)
    ppv_a <- diag_fin(se * prev / (se * prev + (1 - sp) * (1 - prev)))
    npv_a <- diag_fin(sp * (1 - prev) / (sp * (1 - prev) + (1 - se) * prev))
    pa <- function(l) if (is.finite(l)) l * o0 / (1 + l * o0) else NA_real_
    na <- function(l) if (is.finite(l)) 1 / (1 + l * o0) else NA_real_
    out$prevalence <- prev
    out$ppv_prevalence <- list(estimate = ppv_a, lower = pa(plr_ci[1]), upper = pa(plr_ci[2]))
    out$npv_prevalence <- list(estimate = npv_a, lower = na(nlr_ci[2]), upper = na(nlr_ci[1]))
  }
  out
}

diag_counts <- function(s, y, cutoff, direction) {
  pp <- if (direction == "lower") s <= cutoff else s >= cutoff
  c(tp = sum(pp & y == 1), fp = sum(pp & y == 0), fn = sum(!pp & y == 1), tn = sum(!pp & y == 0))
}

# Empirical ROC for a score in which higher is more positive; returns the curve with every distinct cutoff.
diag_roc <- function(s, y) {
  u <- sort(unique(s), decreasing = TRUE); k <- length(u)
  m <- sum(y == 1); n <- sum(y == 0)
  idx <- match(s, u)
  tp <- c(0, cumsum(tabulate(idx[y == 1], k))); fp <- c(0, cumsum(tabulate(idx[y == 0], k)))
  thr <- c(Inf, (u[-k] + u[-1]) / 2, -Inf)
  list(thr = thr, tp = tp, fp = fp, tpr = tp / m, fpr = fp / n, m = m, n = n)
}
diag_auc_trap <- function(fpr, tpr) { j <- 2:length(fpr); sum((fpr[j] - fpr[j - 1]) * (tpr[j] + tpr[j - 1]) / 2) }

# DeLong placement values: V10 over the positives, V01 over the negatives.
diag_placement <- function(s, y) {
  p <- s[y == 1]; q <- s[y == 0]; sp <- sort(p); sn <- sort(q); m <- length(p); n <- length(q)
  lt <- findInterval(p, sn, left.open = TRUE); le <- findInterval(p, sn)
  v10 <- (lt + 0.5 * (le - lt)) / n
  hi <- findInterval(q, sp); lo <- findInterval(q, sp, left.open = TRUE)
  v01 <- ((m - hi) + 0.5 * (hi - lo)) / m
  list(v10 = v10, v01 = v01, m = m, n = n)
}
diag_var <- function(a) { n <- length(a); if (n < 2) return(NA_real_); mu <- mean(a); sum((a - mu) * (a - mu)) / (n - 1) }
diag_cov <- function(a, b) { n <- length(a); if (n < 2) return(NA_real_); sum((a - mean(a)) * (b - mean(b))) / (n - 1) }

diag_curve <- function(label, score, group, s_orig, y, direction, cutoff, youden, method, prev) {
  s <- if (direction == "lower") -s_orig else s_orig
  r <- diag_roc(s, y); k <- length(r$thr) - 1L
  pl <- diag_placement(s, y)
  auc <- diag_auc_trap(r$fpr, r$tpr)
  va <- if (pl$m > 1 && pl$n > 1) diag_var(pl$v10) / pl$m + diag_var(pl$v01) / pl$n else NA_real_
  se <- if (is.finite(va)) sqrt(va) else NA_real_
  z <- diag_z()
  ci <- if (is.finite(se)) c(max(0, auc - z * se), min(1, auc + z * se)) else c(NA_real_, NA_real_)
  J <- r$tpr - r$fpr; D <- (1 - r$tpr)^2 + r$fpr^2
  inner <- 2:k
  jy <- inner[which.max(J[inner])]; jc <- inner[which.min(D[inner])]
  orig <- function(t) if (direction == "lower") -t else t
  opt <- function(j) list(threshold = orig(r$thr[j]), sensitivity = r$tpr[j], specificity = 1 - r$fpr[j], youden = J[j], distance = sqrt(D[j]))
  src <- if (!is.null(cutoff)) "given" else if (youden) "youden" else "closest"
  cut <- if (!is.null(cutoff)) cutoff else orig(r$thr[if (youden) jy else jc])
  cn <- diag_counts(s_orig, y, cut, direction)
  out <- list(id = label, score = score, n = length(y), n_pos = r$m, n_neg = r$n,
       roc = list(thr = ifelse(is.finite(r$thr), orig(r$thr), NA_real_), tp = r$tp, fp = r$fp, fpr = r$fpr, tpr = r$tpr,
                  ppv = ifelse(r$tp + r$fp > 0, r$tp / (r$tp + r$fp), NA_real_),
                  npv = ifelse((r$n - r$fp) + (r$m - r$tp) > 0, (r$n - r$fp) / ((r$n - r$fp) + (r$m - r$tp)), NA_real_),
                  youden = J),
       auc = auc, auc_se = se, auc_lower = ci[1], auc_upper = ci[2],
       youden = opt(jy), closest = opt(jc),
       cutoff = cut, cutoff_source = src,
       at_cutoff = diag_metrics(cn[["tp"]], cn[["fp"]], cn[["fn"]], cn[["tn"]], method, prev),
       .pl = pl)
  if (!is.null(group)) out$group <- group
  out
}

diag_kappa <- function(tp, fp, fn, tn) {
  N <- tp + fp + fn + tn
  P <- matrix(c(tp, fp, fn, tn), 2, 2) / N   # rows: truth (positive, negative); columns: predicted (positive, negative)
  r <- rowSums(P); cc <- colSums(P)
  po <- P[1, 1] + P[2, 2]; pe <- sum(r * cc)
  if (!(1 - pe > 0)) return(list(kappa = NA_real_, se = NA_real_, lower = NA_real_, upper = NA_real_, se_null = NA_real_, z = NA_real_, prob = NA_real_, po = po, pe = pe))
  kap <- (po - pe) / (1 - pe)
  s1 <- 0; s2 <- 0
  for (i in 1:2) s1 <- s1 + P[i, i] * (1 - (r[i] + cc[i]) * (1 - kap))^2
  for (i in 1:2) for (j in 1:2) if (i != j) s2 <- s2 + P[i, j] * (cc[i] + r[j])^2
  v <- (s1 + (1 - kap)^2 * s2 - (kap - pe * (1 - kap))^2) / (N * (1 - pe)^2)
  se <- if (is.finite(v) && v >= 0) sqrt(v) else NA_real_
  v0 <- (pe + pe * pe - sum(r * cc * (r + cc))) / (N * (1 - pe)^2)
  se0 <- if (is.finite(v0) && v0 > 0) sqrt(v0) else NA_real_
  z <- diag_z(); zz <- if (is.finite(se0)) kap / se0 else NA_real_
  list(kappa = kap, se = se, lower = kap - z * se, upper = kap + z * se, se_null = se0, z = zz,
       prob = if (is.finite(zz)) 2 * pnorm(-abs(zz)) else NA_real_, po = po, pe = pe)
}

diag_mcnemar <- function(a, b) {
  b1 <- sum(a & !b); c1 <- sum(!a & b)
  if (b1 + c1 == 0) return(list(b = b1, c = c1, chisq = NA_real_, df = 1L, prob = NA_real_))
  yates <- if (b1 != c1) 1 else 0
  st <- (abs(b1 - c1) - yates)^2 / (b1 + c1)
  list(b = b1, c = c1, chisq = st, df = 1L, prob = pchisq(st, 1, lower.tail = FALSE))
}

diag_calibration <- function(name, p, y, method) {
  n <- length(p)
  if (any(p < 0 | p > 1)) return(list(score = name, error = paste0("score '", name, "' has values outside [0, 1]; calibration needs probabilities of the positive level")))
  g <- if (n >= 50) 10L else n %/% 5L
  if (g < 3) return(list(score = name, error = paste0("calibration needs at least 15 complete rows (have ", n, ")")))
  o <- order(p, seq_len(n)); grp <- ((seq_len(n) - 1L) * g) %/% n + 1L
  gi <- integer(n); gi[o] <- grp
  rows <- lapply(seq_len(g), function(q) {
    ix <- gi == q; ng <- sum(ix); mp <- sum(p[ix]) / ng; ob <- sum(y[ix]); ci <- diag_wilson(ob, ng)
    list(group = q, n = ng, mean_predicted = mp, observed = ob, expected = ng * mp, observed_rate = ob / ng, lower = ci[1], upper = ci[2])
  })
  terms <- vapply(rows, function(q) { d <- q$n * q$mean_predicted * (1 - q$mean_predicted); if (d > 0) (q$observed - q$expected)^2 / d else NA_real_ }, numeric(1))
  chi <- if (all(is.finite(terms))) sum(terms) else NA_real_
  list(score = name, n = n, groups = rows, brier = sum((p - y)^2) / n,
       hosmer_lemeshow = list(chisq = chi, df = g - 2L, prob = if (is.finite(chi)) pchisq(chi, g - 2L, lower.tail = FALSE) else NA_real_))
}

op_diagnostic <- function(cols, args) {
  scores <- as.character(unlist(args$scores)); preds <- as.character(unlist(args$predicted))
  if (is.null(args$truth) || !nzchar(args$truth)) return(list(error = "truth (the nominal column with the true class) is required"))
  if (length(scores) == 0 && length(preds) == 0) return(list(error = "give at least one score column (continuous) or a predicted column (nominal)"))
  if (length(preds) > 2) return(list(error = "at most two predicted columns can be compared"))
  if (length(scores) > 8) return(list(error = "at most 8 score columns can be overlaid"))
  direction <- if (identical(args$direction, "lower")) "lower" else "higher"
  method <- if (identical(args$ci_method, "clopper_pearson")) "clopper_pearson" else "wilson"
  youden <- !identical(args$youden, FALSE)
  prev <- if (is.null(args$prevalence)) NULL else as.numeric(args$prevalence)
  if (!is.null(prev) && !(is.finite(prev) && prev > 0 && prev < 1)) return(list(error = "prevalence must be strictly between 0 and 1"))
  cutoff <- if (is.null(args$cutoff)) NULL else as.numeric(args$cutoff)
  if (!is.null(cutoff) && !is.finite(cutoff)) return(list(error = "cutoff must be a number"))
  by <- if (is.null(args$by) || !nzchar(args$by)) NULL else args$by
  for (s in scores) if (!is_numeric_col(cols[[s]])) return(list(error = paste0("score '", s, "' is not a continuous column; a score must be numeric (use predicted for a nominal prediction)")))

  tv <- chr(cols[[args$truth]]); ok <- !is.na(tv) & tv != ""
  sv <- lapply(scores, function(s) num(cols[[s]])); names(sv) <- scores
  for (s in scores) ok <- ok & !is.na(sv[[s]])
  pv <- lapply(preds, function(s) chr(cols[[s]])); names(pv) <- preds
  for (s in preds) ok <- ok & !is.na(pv[[s]]) & pv[[s]] != ""
  bv <- if (is.null(by)) NULL else chr(cols[[by]])
  if (!is.null(bv)) ok <- ok & !is.na(bv) & bv != ""
  total <- length(tv); ix <- which(ok); n <- length(ix)
  levels <- sort(unique(tv[ix]), method = "radix")
  if (length(levels) < 2) return(list(error = paste0("truth '", args$truth, "' has only one level among the complete rows; a diagnostic evaluation needs two")))
  if (length(levels) > 2) return(list(error = paste0("truth '", args$truth, "' has ", length(levels), " levels; only two levels are supported (name the positive one in positive)")))
  pos <- if (is.null(args$positive) || !nzchar(args$positive)) levels[2] else as.character(args$positive)
  if (!(pos %in% levels)) return(list(error = paste0("positive level '", pos, "' is not a level of '", args$truth, "' (levels: ", paste(levels, collapse = ", "), ")")))
  neg <- setdiff(levels, pos)
  y <- as.integer(tv[ix] == pos)
  sc <- lapply(scores, function(s) sv[[s]][ix]); names(sc) <- scores
  grp <- if (is.null(bv)) NULL else bv[ix]
  glev <- if (is.null(grp)) character(0) else sort(unique(grp), method = "radix")
  if (!is.null(by) && length(glev) < 2) return(list(error = paste0("by column '", by, "' has fewer than two levels among the complete rows")))
  if (!is.null(by) && length(glev) > 12) return(list(error = paste0("by column '", by, "' has ", length(glev), " levels; at most 12 are supported")))

  curves <- list(); skipped <- list(); comps <- list(); placements <- list()
  subsets <- c(list(list(level = NULL, ix = seq_len(n))), lapply(glev, function(g) list(level = g, ix = which(grp == g))))
  for (si in seq_along(scores)) {
    nm <- scores[si]
    for (sub in subsets) {
      yy <- y[sub$ix]; ss <- sc[[nm]][sub$ix]
      label <- if (is.null(sub$level)) nm else paste0(nm, " [", by, " = ", sub$level, "]")
      if (sum(yy == 1) < 1 || sum(yy == 0) < 1) { skipped <- c(skipped, list(list(id = label, reason = "needs at least one positive and one negative row"))); next }
      if (length(unique(ss)) < 2) { skipped <- c(skipped, list(list(id = label, reason = "the score has no variation"))); next }
      cu <- diag_curve(label, nm, if (is.null(sub$level)) NULL else sub$level, ss, yy, direction, if (si == 1) cutoff else NULL, youden, method, prev)
      placements[[label]] <- cu$.pl; cu$.pl <- NULL
      curves[[length(curves) + 1]] <- cu
    }
  }
  if (length(scores) > 0 && length(curves) == 0) return(list(error = "no curve could be drawn: each group needs a positive and a negative row and a score with variation"))
  if (isTRUE(args$compare) && length(scores) >= 2) {
    for (sub in subsets) {
      gname <- if (is.null(sub$level)) NULL else sub$level
      for (a in seq_len(length(scores) - 1)) for (b in (a + 1):length(scores)) {
        la <- if (is.null(sub$level)) scores[a] else paste0(scores[a], " [", by, " = ", sub$level, "]")
        lb <- if (is.null(sub$level)) scores[b] else paste0(scores[b], " [", by, " = ", sub$level, "]")
        pa <- placements[[la]]; pb <- placements[[lb]]
        if (is.null(pa) || is.null(pb)) next
        auc_a <- mean(pa$v10); auc_b <- mean(pb$v10)
        if (pa$m < 2 || pa$n < 2) next
        s11 <- diag_var(pa$v10) / pa$m + diag_var(pa$v01) / pa$n
        s22 <- diag_var(pb$v10) / pb$m + diag_var(pb$v01) / pb$n
        s12 <- diag_cov(pa$v10, pb$v10) / pa$m + diag_cov(pa$v01, pb$v01) / pa$n
        v <- s11 + s22 - 2 * s12; d <- auc_a - auc_b
        se <- if (is.finite(v) && v > 0) sqrt(v) else NA_real_
        zz <- if (is.finite(se)) d / se else NA_real_
        zc <- diag_z()
        comps[[length(comps) + 1]] <- list(group = gname, a = scores[a], b = scores[b], auc_a = auc_a, auc_b = auc_b, difference = d, se = se,
          lower = if (is.finite(se)) d - zc * se else NA_real_, upper = if (is.finite(se)) d + zc * se else NA_real_,
          correlation = if (is.finite(se) && s11 > 0 && s22 > 0) s12 / sqrt(s11 * s22) else NA_real_,
          z = zz, prob = if (is.finite(zz)) 2 * pnorm(-abs(zz)) else NA_real_)
      }
    }
  }

  presults <- list(); mcn <- NULL
  pbin <- list()
  for (pn in preds) {
    v <- pv[[pn]][ix]
    bad <- setdiff(unique(v), levels)
    if (length(bad) > 0) return(list(error = paste0("predicted '", pn, "' has values that are not levels of '", args$truth, "': ", paste(bad, collapse = ", "))))
    pb <- as.integer(v == pos); pbin[[pn]] <- pb
    cn <- c(tp = sum(pb == 1 & y == 1), fp = sum(pb == 1 & y == 0), fn = sum(pb == 0 & y == 1), tn = sum(pb == 0 & y == 0))
    m <- diag_metrics(cn[["tp"]], cn[["fp"]], cn[["fn"]], cn[["tn"]], method, prev)
    m$name <- pn; m$kappa <- diag_kappa(cn[["tp"]], cn[["fp"]], cn[["fn"]], cn[["tn"]])
    presults[[length(presults) + 1]] <- m
  }
  if (length(preds) == 2) {
    ca <- pbin[[1]] == y; cb <- pbin[[2]] == y
    mcn <- list(a = preds[1], b = preds[2], accuracy = diag_mcnemar(ca, cb),
                sensitivity = diag_mcnemar(ca[y == 1], cb[y == 1]), specificity = diag_mcnemar(ca[y == 0], cb[y == 0]))
  }
  cal <- NULL
  if (isTRUE(args$calibration)) cal <- lapply(scores, function(nm) diag_calibration(nm, sc[[nm]], y, method))

  rowsout <- list(i = as.integer(ix - 1L), truth = y, scores = sc)
  if (!is.null(grp)) rowsout$group <- grp
  if (length(preds) > 0) rowsout$predicted <- pbin
  firsts <- Filter(function(cu) is.null(cu$group), curves)
  if (length(firsts) > 0) {
    pr <- list()
    for (cu in firsts) pr[[cu$score]] <- as.integer(if (direction == "lower") sc[[cu$score]] <= cu$cutoff else sc[[cu$score]] >= cu$cutoff)
    rowsout$pred <- pr
  }
  res <- list(kind = "diagnostic", truth = args$truth, positive = pos, negative = neg, levels = levels, direction = direction,
              n = n, n_total = total, n_dropped = total - n, n_pos = sum(y), n_neg = n - sum(y), sample_prevalence = sum(y) / n,
              ci_method = method, scores = as.list(scores), predicted_names = as.list(preds), group_levels = as.list(glev),
              curves = curves, skipped = skipped, comparisons = comps, predicted = presults, rows = rowsout)
  if (!is.null(by)) res$by <- by
  if (!is.null(prev)) res$prevalence <- prev
  if (!is.null(mcn)) res$mcnemar <- mcn
  if (!is.null(cal)) res$calibration <- cal
  res
}
