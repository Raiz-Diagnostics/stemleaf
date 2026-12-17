# Reference for the Survival analysis (op survival): Kaplan-Meier, Greenwood limits, quantiles, restricted mean, log-rank,
# Nelson-Aalen, Cox proportional hazards (Efron) and the Grambsch-Therneau test. Reference: the survival package
# (survfit, survdiff, coxph, cox.zph; installed here, checked by the caller). The Gehan-Breslow (n at risk) test has no
# function in survival (survdiff's rho = 1 is Peto-Peto), so it is written here from its definition.

suppressPackageStartupMessages(library(survival))

sr_prepare <- function(cols, args) {
  tv <- cnum(cols[[args$time]]); N <- length(tv)
  has_event <- !is.null(args$event) && nzchar(args$event); evv <- if (is.null(args$event_value)) "1" else as.character(args$event_value)
  if (has_event) { evraw <- cchr(cols[[args$event]]); evnum <- cnum(cols[[args$event]]); present <- !is.na(evraw) & evraw != ""
    isnum <- !is.na(suppressWarnings(as.numeric(evv))); isev <- if (isnum) (!is.na(evnum) & evnum == as.numeric(evv)) else (!is.na(evraw) & evraw == evv) }
  else { present <- rep(TRUE, N); isev <- rep(TRUE, N) }
  hasg <- !is.null(args$group) && nzchar(args$group); gv <- if (hasg) cchr(cols[[args$group]]) else rep("All", N)
  ok <- !is.na(tv) & is.finite(tv) & present & !is.na(gv) & gv != ""
  d <- data.frame(t = tv[ok], e = as.integer(isev[ok]), g = factor(gv[ok], levels = sort(unique(gv[ok]), method = "radix")))
  list(d = d, ok = ok, hasg = hasg)
}

ref_survival <- function(cols, args) {
  P <- sr_prepare(cols, args); d <- P$d; type <- if (is.null(args$ci_type)) "log-log" else args$ci_type; k <- nlevels(d$g)
  # At S = 1 (before the first event) the log-log limits are 1 in current releases of the survival package and NA in older
  # ones; the reference is read the current way with either.
  one1 <- function(v, s) ifelse(is.na(v) & !is.na(s) & s == 1, 1, v)
  curves <- list(); tps <- list(); haz <- list()
  tpv <- as.numeric(unlist(args$time_points))
  for (a in seq_len(k)) {
    da <- d[d$g == levels(d$g)[a], ]
    sf <- survfit(Surv(t, e) ~ 1, data = da, conf.type = type)
    sm <- summary(sf, censored = TRUE)
    qt3 <- quantile(sf, probs = c(0.25, 0.5, 0.75), conf.int = TRUE)
    mt <- max(da$t); tb <- summary(sf, rmean = mt)$table
    rm <- if (is.matrix(tb)) tb[1, ] else tb
    curves[[a]] <- list(n = nrow(da), events = sum(da$e), censored = sum(1 - da$e),
      table = list(time = sm$time, n_risk = sm$n.risk, n_event = sm$n.event, n_censor = sm$n.censor, surv = sm$surv, se = ifelse(sm$surv > 0, sm$std.err, NA), lower = one1(sm$lower, sm$surv), upper = one1(sm$upper, sm$surv)),
      quantiles = lapply(1:3, function(i) list(time = unname(qt3$quantile[i]), lower = unname(qt3$lower[i]), upper = unname(qt3$upper[i]))),
      mean = unname(rm[grep("rmean$", names(rm))[1]]), mean_se = unname(rm[grep("se\\(rmean\\)", names(rm))[1]]), max_time = mt)
    for (u in tpv) {
      nr <- sum(da$t >= u)
      if (u > mt) { tps[[length(tps) + 1]] <- list(n_risk = nr); next }
      s <- summary(sf, times = u)
      if (u < min(da$t)) tps[[length(tps) + 1]] <- list(n_risk = nr, surv = 1, se = 0, lower = 1, upper = 1)
      else tps[[length(tps) + 1]] <- list(n_risk = nr, surv = s$surv, se = if (s$surv > 0) s$std.err else NA, lower = one1(s$lower, s$surv), upper = one1(s$upper, s$surv))
    }
    if (isTRUE(args$hazard)) { na <- survfit(Surv(t, e) ~ 1, data = da, ctype = 1); ev <- na$n.event > 0
      haz[[a]] <- list(time = c(0, na$time[ev]), cumhaz = c(0, na$cumhaz[ev]), se = c(0, na$std.chaz[ev])) }
  }
  out <- list(n = nrow(d), events = sum(d$e), censored = sum(1 - d$e), curves = curves)
  if (length(tpv)) out$time_points <- tps
  if (isTRUE(args$hazard)) out$hazard <- haz
  if (k >= 2 && !identical(args$log_rank, FALSE)) {
    sd0 <- survdiff(Surv(t, e) ~ g, data = d)
    gb <- gehan(d, k)
    out$tests <- list(list(chisq = sd0$chisq, df = k - 1, prob = pchisq(sd0$chisq, k - 1, lower.tail = FALSE),
                           groups = lapply(seq_len(k), function(a) list(n = sum(d$g == levels(d$g)[a]), observed = as.numeric(sd0$obs[a]), expected = as.numeric(sd0$exp[a])))),
                      list(chisq = gb$chisq, df = k - 1, prob = pchisq(gb$chisq, k - 1, lower.tail = FALSE),
                           groups = lapply(seq_len(k), function(a) list(n = sum(d$g == levels(d$g)[a]), observed = gb$O[a], expected = gb$E[a]))))
  }
  if (isTRUE(args$cox)) out$cox <- sr_cox(cols, args, P)
  out
}

# Gehan-Breslow generalized Wilcoxon: the log-rank sums with weight n(t) (number at risk) at each distinct event time.
gehan <- function(d, k) {
  ut <- sort(unique(d$t[d$e == 1])); O <- E <- numeric(k); V <- matrix(0, k, k)
  for (u in ut) {
    ng <- sapply(seq_len(k), function(a) sum(d$g == levels(d$g)[a] & d$t >= u)); dg <- sapply(seq_len(k), function(a) sum(d$g == levels(d$g)[a] & d$t == u & d$e == 1))
    n <- sum(ng); dj <- sum(dg); w <- as.numeric(n) # doubles: integer products overflow above about 2.1e9
    O <- O + w * dg; E <- E + w * dj * ng / n
    if (n > 1) V <- V + w^2 * dj * (n - dj) / (n - 1) * (diag(ng / n, k) - outer(ng, ng) / n^2)
  }
  use <- which(E > 0); sel <- use[-1]
  chisq <- if (length(use) >= 2) { dd <- (O - E)[sel]; as.numeric(t(dd) %*% solve(V[sel, sel, drop = FALSE]) %*% dd) } else 0
  list(O = O, E = E, chisq = chisq)
}

sr_cox <- function(cols, args, P) {
  covs <- as.character(unlist(args$covariates)); nominal <- as.character(unlist(args$nominal))
  if (!length(covs)) { covs <- args$group; nominal <- c(nominal, args$group) }
  ok <- P$ok; d <- data.frame(t = cnum(cols[[args$time]])[ok], e = P$d$e)
  keep <- rep(TRUE, nrow(d))
  for (cn in covs) { if (cn %in% nominal) { v <- cchr(cols[[cn]])[ok]; keep <- keep & !is.na(v) & v != ""; d[[cn]] <- v } else { v <- cnum(cols[[cn]])[ok]; keep <- keep & is.finite(v); d[[cn]] <- v } }
  d <- d[keep, , drop = FALSE]
  for (cn in covs) if (cn %in% nominal) d[[cn]] <- factor(d[[cn]], levels = sort(unique(d[[cn]]), method = "radix"))
  fm <- as.formula(paste("Surv(t, e) ~", paste(sprintf("`%s`", covs), collapse = " + ")))
  fit <- coxph(fm, data = d, ties = if (is.null(args$ties)) "efron" else args$ties, control = coxph.control(eps = 1e-12, iter.max = 50)); s <- summary(fit)
  co <- s$coefficients; ci <- s$conf.int; b <- coef(fit); V <- vcov(fit); p <- length(b)
  terms <- lapply(seq_len(p), function(i) list(estimate = co[i, 1], std_error = co[i, 3], chisq = (co[i, 1] / co[i, 3])^2, prob = pchisq((co[i, 1] / co[i, 3])^2, 1, lower.tail = FALSE),
                                               hazard_ratio = ci[i, 1], hr_lower = ci[i, 3], hr_upper = ci[i, 4]))
  asg <- attr(model.matrix(fit), "assign")
  effects <- lapply(unique(asg), function(a) { jj <- which(asg == a); ch <- as.numeric(t(b[jj]) %*% solve(V[jj, jj, drop = FALSE]) %*% b[jj]); list(df = length(jj), chisq = ch, prob = pchisq(ch, length(jj), lower.tail = FALSE)) })
  lr <- 2 * (fit$loglik[2] - fit$loglik[1])
  # Breslow baseline cumulative hazard at the covariate means, from its definition: sum over event times of d / sum of exp(lp) over the risk set
  Xm <- model.matrix(fit); lp <- as.numeric(scale(Xm, center = colMeans(Xm), scale = FALSE) %*% b); ut <- sort(unique(d$t[d$e == 1]))
  H0 <- cumsum(vapply(ut, function(u) sum(d$e[d$t == u]) / sum(exp(lp[d$t >= u])), numeric(1)))
  zph <- cox.zph(fit, transform = "km"); zt <- zph$table
  list(n = nrow(d), events = sum(d$e), terms = terms, effects = effects,
       whole_model = list(neg_loglik_reduced = -fit$loglik[1], neg_loglik_full = -fit$loglik[2], neg_loglik_difference = fit$loglik[2] - fit$loglik[1], lr_chisq = lr, lr_prob = pchisq(lr, p, lower.tail = FALSE),
                          score_chisq = unname(s$sctest["test"]), score_prob = unname(s$sctest["pvalue"]), wald_chisq = as.numeric(t(b) %*% solve(V) %*% b), wald_prob = pchisq(as.numeric(t(b) %*% solve(V) %*% b), p, lower.tail = FALSE), df = p),
       baseline = list(time = ut, cumhaz = H0, surv = exp(-H0)),
       ph = list(rows = lapply(seq_len(nrow(zt)), function(i) list(chisq = unname(zt[i, "chisq"]), df = unname(zt[i, "df"]), prob = unname(zt[i, "p"])))))
}
