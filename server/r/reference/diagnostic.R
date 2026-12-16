# Reference for Diagnostic test performance (op diagnostic), results without a `by` split. ROC points by brute-force counting at
# every midpoint threshold, AUC from wilcox.test (the Mann-Whitney statistic), DeLong's variance and covariance from placement
# values built with outer() (DeLong, DeLong and Clarke-Pearson 1988, Biometrics 44:837-845; pROC is not installed),
# proportion intervals from prop.test (Wilson, no continuity correction) and binom.test (Clopper-Pearson), likelihood-ratio and
# odds-ratio intervals by the log method, mcnemar.test, Cohen's kappa with the Fleiss-Cohen-Everitt (1969) standard error and the
# Hosmer-Lemeshow statistic from its definition.

dgr_prep <- function(cols, args) {
  tv <- cchr(cols[[args$truth]]); sc <- args$scores; pr <- args$predicted
  ok <- !is.na(tv) & tv != ""; S <- list(); for (s in unlist(sc)) { S[[s]] <- cnum(cols[[s]]); ok <- ok & is.finite(S[[s]]) }
  P <- list(); for (p in unlist(pr)) { P[[p]] <- cchr(cols[[p]]); ok <- ok & !is.na(P[[p]]) & P[[p]] != "" }
  lv <- sort(unique(tv[ok]), method = "radix"); pos <- if (!is.null(args$positive)) args$positive else lv[2]
  list(y = as.integer(tv[ok] == pos), S = lapply(S, function(v) v[ok]), P = lapply(P, function(v) as.integer(v[ok] == pos)), pos = pos)
}
dgr_prop <- function(x, n, method) { if (n <= 0) return(NULL); ci <- if (method == "clopper_pearson") binom.test(x, n)$conf.int else { z <- prop.test(x, n, correct = FALSE)$conf.int; pmax(0, pmin(1, z)) }
  list(estimate = x / n, lower = ci[1], upper = ci[2]) }
dgr_logci <- function(e, se) list(estimate = e, lower = exp(log(e) - qnorm(0.975) * se), upper = exp(log(e) + qnorm(0.975) * se))
dgr_metrics <- function(tp, fp, fn, tn, method, prev = NULL) {
  n1 <- tp + fn; n0 <- tn + fp; N <- n1 + n0; se <- tp / n1; sp <- tn / n0
  out <- list(confusion = list(tp = tp, fp = fp, fn = fn, tn = tn), sensitivity = dgr_prop(tp, n1, method), specificity = dgr_prop(tn, n0, method), ppv = dgr_prop(tp, tp + fp, method), npv = dgr_prop(tn, tn + fn, method), accuracy = dgr_prop(tp + tn, N, method),
              balanced_accuracy = list(estimate = (se + sp) / 2), f1 = list(estimate = 2 * tp / (2 * tp + fp + fn)), sample_prevalence = n1 / N)
  plr <- se / (1 - sp); nlr <- (1 - se) / sp
  if (is.finite(plr)) out$plr <- if (tp > 0 && fp > 0) dgr_logci(plr, sqrt(1 / tp - 1 / n1 + 1 / fp - 1 / n0)) else list(estimate = plr)
  if (is.finite(nlr)) out$nlr <- if (fn > 0 && tn > 0) dgr_logci(nlr, sqrt(1 / fn - 1 / n1 + 1 / tn - 1 / n0)) else list(estimate = nlr)
  if (tp * tn > 0 && fp * fn > 0) out$dor <- dgr_logci(tp * tn / (fp * fn), sqrt(1 / tp + 1 / fp + 1 / fn + 1 / tn))
  if (!is.null(prev)) {   # post-test probability from the likelihood ratios: odds = LR x prior odds; interval from the interval of the LR
    prior <- prev / (1 - prev); pp <- function(lr) lr * prior / (1 + lr * prior)
    out$prevalence <- prev
    if (!is.null(out$plr$lower)) out$ppv_prevalence <- list(estimate = pp(plr), lower = pp(out$plr$lower), upper = pp(out$plr$upper))
    if (!is.null(out$nlr$lower)) out$npv_prevalence <- list(estimate = 1 - pp(nlr), lower = 1 - pp(out$nlr$upper), upper = 1 - pp(out$nlr$lower))
  }
  out
}
dgr_psi <- function(x, y) outer(x, y, function(a, b) (a > b) + 0.5 * (a == b))
dgr_place <- function(s, y) { X <- s[y == 1]; Y <- s[y == 0]; Psi <- dgr_psi(X, Y); list(v10 = rowMeans(Psi), v01 = colMeans(Psi), m = length(X), n = length(Y)) }

ref_diagnostic <- function(cols, args) {
  D <- dgr_prep(cols, args); y <- D$y; method <- if (is.null(args$ci_method)) "wilson" else args$ci_method; dir <- if (is.null(args$direction)) "higher" else args$direction
  out <- list(n = length(y), n_pos = sum(y), n_neg = sum(1 - y), sample_prevalence = mean(y)); pls <- list(); curves <- list()
  for (nm in unlist(args$scores)) {
    s <- D$S[[nm]]; if (dir == "lower") s <- -s; sg <- if (dir == "lower") -1 else 1
    u <- sort(unique(s)); thr <- c(Inf, rev((head(u, -1) + tail(u, -1)) / 2), -Inf)   # decreasing midpoints, from "nothing positive" to "everything positive"
    tp <- sapply(thr, function(t) sum(s >= t & y == 1)); fp <- sapply(thr, function(t) sum(s >= t & y == 0))
    tpr <- tp / sum(y); fpr <- fp / sum(1 - y)
    w <- suppressWarnings(wilcox.test(s[y == 1], s[y == 0], exact = FALSE)); auc <- unname(w$statistic) / (sum(y) * sum(1 - y))
    pl <- dgr_place(s, y); pls[[nm]] <- pl; v <- var(pl$v10) / pl$m + var(pl$v01) / pl$n; se <- sqrt(v)
    J <- tpr - fpr; Dd <- (1 - tpr)^2 + fpr^2; inner <- 2:(length(thr) - 1); jy <- inner[which.max(J[inner])]; jc <- inner[which.min(Dd[inner])]
    cut <- if (!is.null(args$cutoff) && nm == unlist(args$scores)[1]) args$cutoff else   # a given cutoff applies to the first score only (the op's rule)
       sg * thr[if (isFALSE(args$youden)) jc else jy]
    sc <- sg * s; pos <- if (dir == "lower") sc <= cut else sc >= cut
    cn <- c(tp = sum(pos & y == 1), fp = sum(pos & y == 0), fn = sum(!pos & y == 1), tn = sum(!pos & y == 0))
    ct <- list(roc = list(tp = tp, fp = fp, tpr = tpr, fpr = fpr), auc = auc, auc_se = se, auc_lower = max(0, auc - qnorm(0.975) * se), auc_upper = min(1, auc + qnorm(0.975) * se),
         youden = list(threshold = sg * thr[jy], sensitivity = tpr[jy], specificity = 1 - fpr[jy], youden = J[jy], distance = sqrt(Dd[jy])),
         closest = list(threshold = sg * thr[jc], sensitivity = tpr[jc], specificity = 1 - fpr[jc], youden = J[jc], distance = sqrt(Dd[jc])), cutoff = cut,
         at_cutoff = dgr_metrics(cn[["tp"]], cn[["fp"]], cn[["fn"]], cn[["tn"]], method, args$prevalence))
    curves[[length(curves) + 1]] <- ct
  }
  out$curves <- curves
  if (isTRUE(args$compare) && length(curves) >= 2) {
    nm <- unlist(args$scores); cmp <- list()
    for (i in 1:(length(nm) - 1)) for (j in (i + 1):length(nm)) {
      a <- pls[[nm[i]]]; b <- pls[[nm[j]]]; m <- a$m; n <- a$n
      va <- var(a$v10) / m + var(a$v01) / n; vb <- var(b$v10) / m + var(b$v01) / n; cv <- cov(a$v10, b$v10) / m + cov(a$v01, b$v01) / n
      d <- curves[[i]]$auc - curves[[j]]$auc; sed <- sqrt(va + vb - 2 * cv); z <- d / sed
      cmp[[length(cmp) + 1]] <- list(auc_a = curves[[i]]$auc, auc_b = curves[[j]]$auc, difference = d, se = sed, lower = d - qnorm(0.975) * sed, upper = d + qnorm(0.975) * sed, correlation = cv / sqrt(va * vb), z = z, prob = 2 * pnorm(-abs(z)))
    }
    out$comparisons <- cmp
  }
  if (length(args$predicted)) {
    pr <- list(); pn <- unlist(args$predicted)
    for (p in pn) { v <- D$P[[p]]; cn <- c(tp = sum(v == 1 & y == 1), fp = sum(v == 1 & y == 0), fn = sum(v == 0 & y == 1), tn = sum(v == 0 & y == 0)); N <- length(y)
      m <- dgr_metrics(cn[["tp"]], cn[["fp"]], cn[["fn"]], cn[["tn"]], method, args$prevalence)
      Pm <- matrix(c(cn[["tp"]], cn[["fp"]], cn[["fn"]], cn[["tn"]]), 2, 2) / N; r <- rowSums(Pm); cc <- colSums(Pm); po <- Pm[1, 1] + Pm[2, 2]; pe <- sum(r * cc); kap <- (po - pe) / (1 - pe)
      s1 <- sum(sapply(1:2, function(i) Pm[i, i] * (1 - (r[i] + cc[i]) * (1 - kap))^2)); s2 <- Pm[1, 2] * (cc[1] + r[2])^2 + Pm[2, 1] * (cc[2] + r[1])^2
      v1 <- (s1 + (1 - kap)^2 * s2 - (kap - pe * (1 - kap))^2) / (N * (1 - pe)^2); v0 <- (pe + pe^2 - sum(r * cc * (r + cc))) / (N * (1 - pe)^2)
      m$kappa <- list(kappa = kap, po = po, pe = pe); if (is.finite(v1) && v1 >= 0) { m$kappa$se <- sqrt(v1); m$kappa$lower <- kap - qnorm(0.975) * sqrt(v1); m$kappa$upper <- kap + qnorm(0.975) * sqrt(v1) }
      if (is.finite(v0) && v0 > 0) { m$kappa$se_null <- sqrt(v0); m$kappa$z <- kap / sqrt(v0); m$kappa$prob <- 2 * pnorm(-abs(kap / sqrt(v0))) }
      pr[[length(pr) + 1]] <- m }
    out$predicted <- pr
    if (length(pn) == 2) {
      a <- D$P[[pn[1]]]; b <- D$P[[pn[2]]]
      mc <- function(ia, ib) { b1 <- sum(ia & !ib); c1 <- sum(!ia & ib); if (b1 + c1 == 0) return(list(b = b1, c = c1)); t <- mcnemar.test(matrix(c(0, b1, c1, 0), 2, 2), correct = b1 != c1); list(b = b1, c = c1, chisq = unname(t$statistic), df = 1, prob = t$p.value) }
      out$mcnemar <- list(accuracy = mc(a == y, b == y), sensitivity = mc((a == 1)[y == 1], (b == 1)[y == 1]), specificity = mc((a == 0)[y == 0], (b == 0)[y == 0]))
    }
  }
  if (isTRUE(args$calibration)) {   # Hosmer-Lemeshow: sort by probability, g equal groups (g = 10 for n >= 50, else n %/% 5), chi-square with g - 2 df
    cl <- list()
    for (nm in unlist(args$scores)) { p <- D$S[[nm]]; n <- length(p); g <- if (n >= 50) 10 else n %/% 5; o <- order(p, seq_len(n)); grp <- integer(n); grp[o] <- ((seq_len(n) - 1) * g) %/% n + 1
      rows <- lapply(seq_len(g), function(q) { ix <- grp == q; ng <- sum(ix); mp <- mean(p[ix]); ob <- sum(y[ix]); w <- prop.test(ob, ng, correct = FALSE)$conf.int; list(n = ng, mean_predicted = mp, observed = ob, expected = ng * mp, observed_rate = ob / ng, lower = max(0, w[1]), upper = min(1, w[2])) })
      chi <- sum(sapply(rows, function(q) (q$observed - q$expected)^2 / (q$n * q$mean_predicted * (1 - q$mean_predicted))))
      cl[[length(cl) + 1]] <- list(n = n, groups = rows, brier = mean((p - y)^2), hosmer_lemeshow = list(chisq = chi, df = g - 2, prob = pchisq(chi, g - 2, lower.tail = FALSE))) }
    out$calibration <- cl
  }
  out
}
