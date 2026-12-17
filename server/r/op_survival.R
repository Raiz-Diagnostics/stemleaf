# Stemleaf: the Survival analysis and Fit Proportional Hazards.
# The JavaScript port is ui/kit-r-survival.js; r/compare.mjs survival proves the two agree. The survival package is not
# in the hosted image, so everything is written by hand; the numbers follow survfit (Kaplan-Meier, Greenwood, the three
# confidence interval types, quantile.survfit's findq with the Brookmeyer-Crowley rule), survdiff (log-rank), coxph
# (Efron ties by default, Breslow with ties = "breslow"; exact ties are not offered; Newton-Raphson with step halving) and cox.zph (Grambsch-Therneau, transform "km").
#
# Conventions the port repeats exactly:
#  * complete rows are those with a finite time, an event cell and (with a group) a group level; per-row arrays use
#    the position among the complete rows (0 based in the JSON); the Cox model uses the complete rows that also have
#    every covariate, and `used` lists their positions;
#  * the event cell is an event when it equals event_value (numerically when both are numbers), else censored;
#  * the Greenwood standard error of S is S * sqrt(sum d / (n (n - d))); at S = 0 it and the limits are NA;
#  * confidence limits: "log-log" (survfit's conf.type; NA where S is 0, and 1 where S is 1), "log" or "plain";
#  * quantiles: the first time the curve falls to 1 - p, a plateau exactly at 1 - p giving the midpoint (survfit's findq);
#    the limits are the first times the lower and the upper limit curves cross;
#  * the log-rank test is survdiff (rho = 0); the Wilcoxon (Gehan-Breslow) test weights every event time by n at risk;
#  * Cox: treatment contrasts for nominal covariates against the first sorted level; Efron partial likelihood (Breslow
#    when ties = "breslow"); the
#    Newton loop runs on standardized covariates (loglik is invariant) and stops when |1 - ll / ll_new| < 1e-9, at most
#    20 iterations, halving the step while the loglik decreases by more than 1e-10 relative;
#  * linear algebra is a hand written Gauss-Jordan inverse with partial pivoting (singular when a pivot is below
#    1e-12 of the largest entry), the same code as the port.

sv_nf <- function(x) { x <- as.numeric(x); x[!is.finite(x)] <- NA_real_; x }

# Inverse by Gauss-Jordan with partial pivoting; NULL when singular.
sv_inv <- function(A) {
  p <- nrow(A)
  if (p == 0) return(matrix(0, 0, 0))
  scale <- max(abs(A))
  if (!(scale > 0)) return(NULL)
  M <- cbind(A, diag(p))
  for (j in seq_len(p)) {
    piv <- j; best <- abs(M[j, j])
    if (j < p) for (i in (j + 1):p) if (abs(M[i, j]) > best) { best <- abs(M[i, j]); piv <- i }
    if (best <= 1e-12 * scale) return(NULL)
    if (piv != j) { tmp <- M[j, ]; M[j, ] <- M[piv, ]; M[piv, ] <- tmp }
    M[j, ] <- M[j, ] / M[j, j]
    for (i in seq_len(p)) if (i != j) { f <- M[i, j]; if (f != 0) M[i, ] <- M[i, ] - f * M[j, ] }
  }
  M[, (p + 1):(2 * p), drop = FALSE]
}

# survfit's confidence limits from S and the standard error of log S (Greenwood), for the three types.
sv_ci <- function(S, sl, type, z) {
  m <- length(S); lo <- rep(NA_real_, m); up <- rep(NA_real_, m)
  pos <- S > 0
  if (type == "plain") {
    se2 <- sl * S * z
    lo[pos] <- pmax(S[pos] - se2[pos], 0); up[pos] <- pmin(S[pos] + se2[pos], 1)
  } else if (type == "log") {
    se2 <- z * sl
    lo[pos] <- exp(log(S[pos]) - se2[pos]); up[pos] <- pmin(exp(log(S[pos]) + se2[pos]), 1)
  } else {
    ok <- S > 0 & S < 1
    se2 <- z * sl[ok] / log(S[ok])
    lo[ok] <- exp(-exp(log(-log(S[ok])) - se2)); up[ok] <- exp(-exp(log(-log(S[ok])) + se2))
    one <- S == 1; lo[one] <- 1; up[one] <- 1   # before the first event: no variance, both limits 1 (as current survfit reports)
  }
  list(lower = lo, upper = up)
}

# Kaplan-Meier at the distinct times (events and censored) of one set of rows.
sv_km <- function(t, e, z, type) {
  n <- length(t); ut <- sort(unique(t)); m <- length(ut); idx <- match(t, ut)
  d <- tabulate(idx[e == 1], m); cn <- tabulate(idx[e == 0], m)
  nrisk <- n - c(0, cumsum(d + cn))[seq_len(m)]
  S <- cumprod(1 - d / nrisk)
  gw <- cumsum(ifelse(d > 0, d / (nrisk * (nrisk - d)), 0))
  sl <- sqrt(gw)
  se <- S * sl; se[S == 0] <- NA_real_
  ci <- sv_ci(S, sl, type, z)
  list(n = n, ut = ut, idx = idx, d = d, cn = cn, nrisk = nrisk, S = S, sl = sl, se = se, lower = ci$lower, upper = ci$upper)
}

# quantile.survfit's findq: x = c(0, times), y = 1 - curve (may hold NA), p one probability.
sv_findq <- function(x, y, p, tol) {
  ok <- !is.na(y)
  if (!any(ok) || max(y[ok]) < p) return(NA_real_)
  xmax <- x[length(x)]
  keep <- which(!duplicated(y))
  x <- x[keep]; y <- y[keep]; n <- length(y)
  first_ge <- function(v) { # approx(v, 1:n, p, method = "constant", f = 1) with rule 1
    k <- which(!is.na(v)); if (!length(k)) return(NA_integer_)
    k <- k[order(v[k])]; vv <- v[k]
    if (p < vv[1] || p > vv[length(vv)]) return(NA_integer_)
    k[which(vv >= p)[1]]
  }
  i1 <- first_ge(y + tol); i2 <- first_ge(y - tol)
  q <- if (is.na(i1) || is.na(i2)) NA_real_ else (x[i1] + x[i2]) / 2
  if (!is.na(y[n]) && abs(p - y[n]) < tol) q <- if (is.na(i1)) NA_real_ else (x[i1] + xmax) / 2
  q
}

sv_quantiles <- function(km, probs) {
  tol <- sqrt(.Machine$double.eps)
  x <- c(0, km$ut)
  lapply(probs, function(p) list(prob = p,
    time = sv_findq(x, c(0, 1 - km$S), p, tol),
    lower = sv_findq(x, c(0, 1 - km$lower), p, tol),
    upper = sv_findq(x, c(0, 1 - km$upper), p, tol)))
}

# Restricted mean survival up to the last observed time, with its standard error.
sv_rmean <- function(km) {
  m <- length(km$ut); Sprev <- c(1, km$S)[seq_len(m)]
  a <- Sprev * diff(c(0, km$ut))
  area <- sum(a)
  after <- rev(cumsum(rev(a))) - a      # area after each time
  ok <- km$d > 0 & km$nrisk > km$d
  v <- sum((after[ok]^2) * km$d[ok] / (km$nrisk[ok] * (km$nrisk[ok] - km$d[ok])))
  list(mean = area, se = sqrt(v))
}

# Log-rank (w = 1) and Wilcoxon (w = n at risk) tests across the groups, as survdiff.
sv_logrank <- function(t, e, g, k, wilcoxon) {
  ut <- sort(unique(t[e == 1])); m <- length(ut)
  O <- numeric(k); E <- numeric(k); V <- matrix(0, k, k)
  for (j in seq_len(m)) {
    u <- ut[j]
    ng <- as.numeric(tabulate(g[t >= u], k)); dg <- as.numeric(tabulate(g[t == u & e == 1], k)) # doubles: w * w * dj overflows an integer from about 1,500 at risk
    nj <- sum(ng); dj <- sum(dg)
    w <- if (wilcoxon) nj else 1
    O <- O + w * dg
    E <- E + w * dj * ng / nj
    if (nj > 1) {
      f <- w * w * dj * (nj - dj) / (nj - 1)
      for (a in seq_len(k)) for (b in seq_len(k)) V[a, b] <- V[a, b] + f * (ng[a] / nj) * ((if (a == b) 1 else 0) - ng[b] / nj)
    }
  }
  use <- which(E > 0)
  chi <- 0
  if (length(use) >= 2) {
    sel <- use[-1]
    vv <- sv_inv(V[sel, sel, drop = FALSE])
    if (is.null(vv)) chi <- NA_real_ else { dd <- (O - E)[sel]; chi <- sum((vv %*% dd) * dd) }
  }
  df <- length(use) - 1
  list(observed = O, expected = E,
       oe2e = ifelse(E > 0, (O - E)^2 / E, NA_real_),
       oe2v = ifelse(diag(V) > 0, (O - E)^2 / diag(V), NA_real_),
       chisq = chi, df = df, prob = if (is.na(chi) || df < 1) NA_real_ else pchisq(chi, df, lower.tail = FALSE))
}

# Cox partial likelihood at beta (ties = "efron", the default, or "breslow": every tied death sees the full risk set, so
# the Efron weight k/d is 0): loglik, score, information, and per-event-time details on request.
sv_cox_eval <- function(X, grp, st, beta, detail = FALSE, ties = "efron") {
  p <- ncol(X)
  eta <- as.numeric(X %*% beta); r <- exp(eta)
  S0 <- 0; S1 <- numeric(p); S2 <- matrix(0, p, p)
  ll <- 0; u <- numeric(p); I <- matrix(0, p, p)
  det <- list()
  for (j in rev(seq_along(grp))) {
    idx <- grp[[j]]
    for (i in idx) { xi <- X[i, ]; S0 <- S0 + r[i]; S1 <- S1 + r[i] * xi; S2 <- S2 + r[i] * outer(xi, xi) }
    D <- idx[st[idx] == 1]; d <- length(D)
    if (d > 0) {
      T0 <- 0; T1 <- numeric(p); T2 <- matrix(0, p, p); xs <- numeric(p)
      for (i in D) { xi <- X[i, ]; T0 <- T0 + r[i]; T1 <- T1 + r[i] * xi; T2 <- T2 + r[i] * outer(xi, xi); xs <- xs + xi }
      uj <- xs; Wj <- matrix(0, p, p); xb <- numeric(p)
      ll <- ll + sum(eta[D])
      for (k in 0:(d - 1)) {
        cc <- if (ties == "breslow") 0 else k / d
        A0 <- S0 - cc * T0; A1 <- S1 - cc * T1; A2 <- S2 - cc * T2
        ll <- ll - log(A0)
        uj <- uj - A1 / A0
        xb <- xb + A1 / A0
        Wj <- Wj + (A2 / A0 - outer(A1 / A0, A1 / A0))
      }
      u <- u + uj; I <- I + Wj
      if (detail) det[[length(det) + 1]] <- list(j = j, d = d, D = D, u = uj, W = Wj, xbar = xb / d)
    }
  }
  list(ll = ll, u = u, I = I, det = det)
}

sv_cox <- function(tm, st, X, cnames, terms, zval, pos, ties = "efron") {
  n <- nrow(X); p <- ncol(X)
  grp <- split(seq_len(n), match(tm, sort(unique(tm))))
  names(grp) <- NULL
  mu <- colMeans(X); Xc <- sweep(X, 2, mu)
  sdv <- sqrt(colSums(Xc^2) / (n - 1))
  Xs <- sweep(Xc, 2, sdv, "/")
  singular <- list(error = "The Cox information matrix is singular; the covariates are collinear or constant among the rows with events")
  cur <- sv_cox_eval(Xs, grp, st, numeric(p), ties = ties)
  ll0 <- cur$ll
  inv0 <- sv_inv(cur$I); if (is.null(inv0)) return(singular)
  score <- sum((inv0 %*% cur$u) * cur$u)
  beta <- numeric(p); ll <- ll0; conv <- FALSE; iters <- 0L
  for (it in 1:20) {
    iters <- it
    inv <- sv_inv(cur$I); if (is.null(inv)) return(singular)
    step <- as.numeric(inv %*% cur$u)
    nb <- beta + step; nxt <- sv_cox_eval(Xs, grp, st, nb, ties = ties); nl <- nxt$ll
    halv <- 0
    while ((!is.finite(nl) || nl < ll - 1e-10 * abs(ll)) && halv < 30) {
      step <- step / 2; nb <- beta + step; nxt <- sv_cox_eval(Xs, grp, st, nb, ties = ties); nl <- nxt$ll; halv <- halv + 1
    }
    if (!is.finite(nl)) return(list(error = "The Cox fit produced a non-finite likelihood; the estimates are unstable"))
    rel <- if (nl != 0) abs(1 - ll / nl) else abs(ll - nl)
    beta <- nb; ll <- nl; cur <- nxt
    if (rel < 1e-9) { conv <- TRUE; break }
  }
  if (!conv) return(list(error = "The Cox fit did not converge in 20 iterations (the likelihood may be monotone: a covariate level with no events, or a covariate that separates the events)"))
  b <- beta / sdv
  fin <- sv_cox_eval(Xc, grp, st, b, detail = TRUE, ties = ties)
  vinv <- sv_inv(fin$I); if (is.null(vinv)) return(singular)
  V <- vinv; se <- sqrt(diag(V))
  warning_text <- NULL
  if (any(abs(beta) > 12) || any(se * sdv > 10)) warning_text <- "A coefficient or its standard error is very large on the standardized scale: the likelihood looks monotone (a covariate level with no events), so the estimates and standard errors are unreliable"
  chi <- (b / se)^2
  hr <- exp(b)
  wald <- sum((fin$I %*% b) * b)
  lr <- 2 * (fin$ll - ll0)
  termsout <- lapply(seq_len(p), function(i) list(term = cnames[i], estimate = b[i], std_error = se[i], chisq = chi[i],
    prob = pchisq(chi[i], 1, lower.tail = FALSE), hazard_ratio = hr[i], hr_lower = exp(b[i] - zval * se[i]), hr_upper = exp(b[i] + zval * se[i])))
  effects <- lapply(terms, function(tm_) {
    jj <- tm_$cols
    vv <- sv_inv(V[jj, jj, drop = FALSE])
    ch <- if (is.null(vv)) NA_real_ else sum((vv %*% b[jj]) * b[jj])
    list(term = tm_$name, df = length(jj), chisq = ch, prob = if (is.na(ch)) NA_real_ else pchisq(ch, length(jj), lower.tail = FALSE))
  })
  # Breslow baseline cumulative hazard at the covariate means (lp is centered)
  lp <- as.numeric(Xc %*% b); r <- exp(lp)
  ut <- sort(unique(tm)); m <- length(ut)
  S0 <- numeric(m); dj <- numeric(m)
  idxu <- match(tm, ut)
  rj <- tapply(r, factor(idxu, levels = seq_len(m)), sum); rj[is.na(rj)] <- 0
  S0 <- rev(cumsum(rev(as.numeric(rj))))
  dj <- tabulate(idxu[st == 1], m)
  ev_t <- which(dj > 0)
  H0 <- cumsum(dj[ev_t] / S0[ev_t])
  baseline <- list(time = ut[ev_t], cumhaz = H0, surv = exp(-H0))
  # profiles for the survival-by-covariate plot: others at their means
  profiles <- list()
  for (tm_ in terms) {
    jj <- tm_$cols
    if (tm_$type == "continuous") {
      vals <- X[, jj]; xs_ <- sort(vals)
      qs <- c(0.25, 0.5, 0.75)
      pv <- vapply(qs, function(pr) type6_quantile(xs_, pr), 0)
      for (k in seq_along(qs)) profiles[[length(profiles) + 1]] <- list(term = tm_$name, label = c("25th percentile", "Median", "75th percentile")[k], value = pv[k], lp = (pv[k] - mu[jj]) * b[jj])
    } else {
      lv <- tm_$levels
      for (k in seq_along(lv)) {
        v <- numeric(length(jj)); if (k > 1) v[k - 1] <- 1
        profiles[[length(profiles) + 1]] <- list(term = tm_$name, label = lv[k], value = NA_real_, lp = sum((v - mu[jj]) * b[jj]))
      }
    }
  }
  # Grambsch-Therneau: time transform = 1 - S(t-) of the Kaplan-Meier over the rows used
  ukm <- sv_km(tm, st, zval, "log")
  Sprev <- c(1, ukm$S)[seq_len(length(ukm$ut))]
  det <- fin$det
  gj <- vapply(det, function(q) 1 - Sprev[q$j], 0); dd <- vapply(det, function(q) q$d, 0)
  gm <- sum(dd * gj) / sum(dd); gt <- gj - gm
  Ibg <- matrix(0, p, p); Igg <- matrix(0, p, p); ug <- numeric(p)
  for (q in seq_along(det)) { Ibg <- Ibg + gt[q] * det[[q]]$W; Igg <- Igg + gt[q]^2 * det[[q]]$W; ug <- ug + gt[q] * det[[q]]$u }
  imat <- rbind(cbind(fin$I, Ibg), cbind(Ibg, Igg))
  phrows <- lapply(terms, function(tm_) {
    jj <- tm_$cols; kk <- c(seq_len(p), p + jj)
    iv <- sv_inv(imat[kk, kk, drop = FALSE])
    uu <- c(numeric(p), ug[jj])
    ch <- if (is.null(iv)) NA_real_ else sum((iv %*% uu) * uu)
    list(term = tm_$name, chisq = ch, df = length(jj), prob = if (is.na(ch)) NA_real_ else pchisq(ch, length(jj), lower.tail = FALSE))
  })
  ivg <- sv_inv(imat); uall <- c(numeric(p), ug)
  chg <- if (is.null(ivg)) NA_real_ else sum((ivg %*% uall) * uall)
  phrows[[length(phrows) + 1]] <- list(term = "GLOBAL", chisq = chg, df = p, prob = if (is.na(chg)) NA_real_ else pchisq(chg, p, lower.tail = FALSE))
  # Schoenfeld residuals, one row per event (ties in row order)
  sr_time <- numeric(0); sr_g <- numeric(0); sr_row <- integer(0); sr_res <- matrix(0, 0, p)
  ord <- order(vapply(det, function(q) q$j, 0))
  for (q in det[ord]) for (i in q$D) {
    sr_time <- c(sr_time, tm[i]); sr_g <- c(sr_g, 1 - Sprev[q$j]); sr_row <- c(sr_row, pos[i] - 1L)
    sr_res <- rbind(sr_res, Xc[i, ] - q$xbar)
  }
  list(n = n, events = sum(st), ties = ties, terms = termsout, effects = effects,
       whole_model = list(neg_loglik_reduced = -ll0, neg_loglik_full = -fin$ll, neg_loglik_difference = fin$ll - ll0,
                          lr_chisq = lr, lr_prob = pchisq(lr, p, lower.tail = FALSE), score_chisq = score, score_prob = pchisq(score, p, lower.tail = FALSE),
                          wald_chisq = wald, wald_prob = pchisq(wald, p, lower.tail = FALSE), df = p),
       iterations = iters, converged = conv, warning = warning_text,
       baseline = baseline, profiles = profiles, means = as.numeric(mu), columns = as.list(cnames),
       ph = list(transform = "km", rows = phrows),
       schoenfeld = list(columns = as.list(cnames), time = sr_time, gtime = sr_g, row = sr_row, residuals = lapply(seq_len(p), function(i) as.numeric(sr_res[, i]))),
       risk = lp)
}

op_survival <- function(cols, args) {
  tname <- args$time; ename <- args$event
  if (is.null(tname) || is.null(cols[[tname]])) return(list(error = "a time column is required"))
  has_event <- !is.null(ename) && nzchar(ename)
  hasg <- !is.null(args$group) && nzchar(args$group)
  type <- if (is.null(args$ci_type)) "log-log" else args$ci_type
  zval <- qnorm(0.975)
  tv <- num(cols[[tname]]); N <- length(tv)
  evv <- if (is.null(args$event_value)) "1" else as.character(args$event_value)
  if (has_event) {
    evraw <- chr(cols[[ename]]); evnum <- num(cols[[ename]])
    present <- !is.na(evraw) & evraw != ""
    ev_is_num <- !is.na(suppressWarnings(as.numeric(evv)))
    isev <- if (ev_is_num) (!is.na(evnum) & evnum == as.numeric(evv)) else (!is.na(evraw) & evraw == evv)
  } else { present <- rep(TRUE, N); isev <- rep(TRUE, N); evraw <- rep("1", N) }
  gv <- if (hasg) chr(cols[[args$group]]) else rep("All", N)
  ok <- !is.na(tv) & is.finite(tv) & present & !is.na(gv) & gv != ""
  if (any(tv[ok] < 0)) return(list(error = paste0("time '", tname, "' has negative values; follow-up times must be zero or positive")))
  n <- sum(ok)
  if (n < 2) return(list(error = "fewer than 2 complete rows"))
  if (has_event && length(unique(evraw[ok])) < 2) return(list(error = paste0("event column '", ename, "' has only one value among the complete rows; a survival analysis needs both event and censored rows")))
  t <- tv[ok]; e <- as.integer(isev[ok]); gch <- gv[ok]
  if (sum(e) < 1) return(list(error = paste0("no complete row has the event value '", evv, "'; there is nothing to estimate")))
  levels <- sort(unique(gch), method = "radix"); k <- length(levels)
  gi <- match(gch, levels)
  kms <- vector("list", k); rsurv <- numeric(n)
  curves <- vector("list", k)
  probs <- c(0.25, 0.5, 0.75)
  for (a in seq_len(k)) {
    w <- which(gi == a); ta <- t[w]; ea <- e[w]
    km <- sv_km(ta, ea, zval, type); kms[[a]] <- km
    rsurv[w] <- km$S[km$idx]
    evi <- which(km$d > 0)
    cens <- which(ea == 0)
    rm <- sv_rmean(km)
    curves[[a]] <- list(level = levels[a], n = length(w), events = sum(ea), censored = sum(1 - ea),
      table = list(time = km$ut, n_risk = km$nrisk, n_event = km$d, n_censor = km$cn, surv = km$S, se = sv_nf(km$se), lower = sv_nf(km$lower), upper = sv_nf(km$upper)),
      steps = list(time = c(0, km$ut[evi]), surv = c(1, km$S[evi]), se = c(0, sv_nf(km$se[evi])), lower = c(1, sv_nf(km$lower[evi])), upper = c(1, sv_nf(km$upper[evi]))),
      censor = list(time = ta[cens], surv = rsurv[w][cens], row = w[cens] - 1L),
      quantiles = sv_quantiles(km, probs), mean = rm$mean, mean_se = rm$se, max_time = max(ta))
  }
  tmax <- max(t)
  ticks <- pretty(c(0, tmax), n = 5)
  risk_table <- list(times = ticks, groups = lapply(seq_len(k), function(a) list(level = levels[a], n_risk = vapply(ticks, function(u) sum(t[gi == a] >= u), 0))))
  # tests
  tests <- NULL
  if (k >= 2 && !identical(args$log_rank, FALSE)) {
    mk <- function(name, res) list(test = name, chisq = res$chisq, df = res$df, prob = res$prob,
      groups = lapply(seq_len(k), function(a) list(level = levels[a], n = curves[[a]]$n, observed = res$observed[a], expected = res$expected[a], oe2e = sv_nf(res$oe2e[a]), oe2v = sv_nf(res$oe2v[a]))))
    tests <- list(mk("Log-Rank", sv_logrank(t, e, gi, k, FALSE)), mk("Wilcoxon", sv_logrank(t, e, gi, k, TRUE)))
  }
  # survival at time points
  tps <- NULL
  tpv <- as.numeric(unlist(args$time_points))
  if (length(tpv)) {
    tps <- list()
    for (a in seq_len(k)) {
      km <- kms[[a]]; mx <- max(km$ut); first <- km$ut[1]
      for (u in tpv) {
        nr <- sum(t[gi == a] >= u)
        if (u > mx) { tps[[length(tps) + 1]] <- list(group = a - 1L, time = u, n_risk = nr, surv = NA_real_, se = NA_real_, lower = NA_real_, upper = NA_real_); next }
        j <- sum(km$ut <= u)
        if (j == 0) tps[[length(tps) + 1]] <- list(group = a - 1L, time = u, n_risk = nr, surv = 1, se = 0, lower = 1, upper = 1)
        else tps[[length(tps) + 1]] <- list(group = a - 1L, time = u, n_risk = nr, surv = km$S[j], se = sv_nf(km$se[j]), lower = sv_nf(km$lower[j]), upper = sv_nf(km$upper[j]))
      }
    }
  }
  # Nelson-Aalen
  haz <- NULL
  if (isTRUE(args$hazard)) {
    haz <- lapply(seq_len(k), function(a) {
      km <- kms[[a]]; ev <- which(km$d > 0)
      list(level = levels[a], time = c(0, km$ut[ev]), cumhaz = c(0, cumsum(km$d[ev] / km$nrisk[ev])), se = c(0, sqrt(cumsum(km$d[ev] / km$nrisk[ev]^2))))
    })
  }
  # Cox
  cox <- NULL; risk <- rep(NA_real_, n); used <- NULL
  ties <- if (is.null(args$ties)) "efron" else as.character(args$ties)
  if (!ties %in% c("efron", "breslow")) return(list(error = "ties must be efron or breslow"))
  if (isTRUE(args$cox)) {
    covs <- as.character(unlist(args$covariates)); nominal <- as.character(unlist(args$nominal))
    gdefault <- FALSE
    if (!length(covs)) { if (hasg) { covs <- args$group; nominal <- c(nominal, args$group); gdefault <- TRUE } }
    if (!length(covs)) cox <- list(error = "the Cox model needs covariates (or a group)")
    else {
      cok <- rep(TRUE, n); cvals <- list()
      for (cn in covs) {
        if (is.null(cols[[cn]])) { cox <- list(error = paste0("covariate '", cn, "' is not a column")); break }
        if (cn %in% nominal) { v <- chr(cols[[cn]])[ok]; cok <- cok & !is.na(v) & v != "" }
        else { v <- num(cols[[cn]])[ok]; cok <- cok & !is.na(v) & is.finite(v) }
        cvals[[cn]] <- v
      }
      if (is.null(cox)) {
        pos <- which(cok)
        if (length(pos) < 3) cox <- list(error = "fewer than 3 complete rows for the Cox model")
        else if (sum(e[pos]) < 1) cox <- list(error = "the rows with complete covariates have no events")
        else {
          cols_x <- list(); cnames <- character(0); terms <- list(); bad <- NULL; coding <- list()
          for (cn in covs) {
            v <- cvals[[cn]][pos]
            if (cn %in% nominal) {
              lv <- sort(unique(v), method = "radix")
              if (length(lv) < 2) { bad <- paste0("covariate '", cn, "' has only one level among the complete rows"); break }
              start <- length(cnames)
              for (l in lv[-1]) { cols_x[[length(cols_x) + 1]] <- as.numeric(v == l); cnames <- c(cnames, paste0(cn, "[", l, "]")) }
              terms[[length(terms) + 1]] <- list(name = cn, type = "nominal", cols = start + seq_len(length(lv) - 1), levels = lv)
              coding[[length(coding) + 1]] <- list(covariate = cn, type = "nominal", reference = lv[1], levels = as.list(lv))
            } else {
              if (length(unique(v)) < 2) { bad <- paste0("covariate '", cn, "' has no variation among the complete rows"); break }
              cols_x[[length(cols_x) + 1]] <- v; cnames <- c(cnames, cn)
              terms[[length(terms) + 1]] <- list(name = cn, type = "continuous", cols = length(cnames), levels = NULL)
              coding[[length(coding) + 1]] <- list(covariate = cn, type = "continuous", reference = NULL, levels = NULL)
            }
          }
          if (!is.null(bad)) cox <- list(error = bad)
          else {
            X <- do.call(cbind, cols_x)
            cox <- sv_cox(t[pos], e[pos], X, cnames, terms, zval, pos, ties)
            if (is.null(cox$error)) {
              risk[pos] <- cox$risk; cox$risk <- NULL; cox$coding <- coding; cox$group_default <- gdefault
              cox$used <- as.integer(pos - 1L)
            }
          }
        }
      }
    }
  }
  list(kind = "survival", time = tname, event = if (has_event) ename else NULL, event_value = if (has_event) evv else NULL,
       group = if (hasg) args$group else NULL, grouped = hasg, levels = as.list(levels), n = n, n_total = N, events = sum(e), censored = sum(1 - e),
       ci_type = type, curves = curves, risk_table = risk_table, tests = tests, time_points = tps, hazard = haz, cox = cox,
       rows = list(row = which(ok) - 1L, time = t, event = e, g = gi - 1L, surv = rsurv, risk = sv_nf(risk)))
}
