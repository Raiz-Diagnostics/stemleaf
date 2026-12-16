# Stemleaf: Stability (shelf-life regression of a measured value on time, per lot, with poolability of lots).
# Called by tools/stability.mjs as op "stability"; the JavaScript port is ui/kit-r-stability.js and
# r/compare.mjs stability proves the two agree. A second op, "stability_lm_reference", fits the same models with R's
# lm() and anova() so the harness also proves the closed-form sums of squares against R.
#   args: time (continuous), y (continuous), lot (optional, any column), log (analyze ln y), lower, upper (acceptance
#         limits, in the units of y), confidence (one-sided, default 0.95), pool_alpha (default 0.25), drift_pct
#         (allowable drift from time zero, percent), model ("auto", "separate", "common_slope" or "pooled")
# Method (complete rows only; one line per lot):
#   * Least squares of the (optionally ln) value on time from centered sums: slope = Sxy / Sxx, standard error
#     s / sqrt(Sxx), t tests and two-sided intervals at `confidence` with n - 2 degrees of freedom.
#   * The one-sided bound for the mean at time t is fit(t) -/+ qt(confidence, df) s sqrt(1/m + (t - c)^2 / Sxx_eff)
#     (m, c and Sxx_eff are the lot's n, mean time and Sxx for separate lines, the lot's n and mean time with the summed
#     within-lot Sxx for a common slope, and all rows for the single pooled line). The shelf life for a limit is the
#     first time from the first observed time where the bound is beyond the limit: a 400-step scan to the horizon
#     (first time + 4 spans) then 100 bisections. A shelf life beyond the longest observed time is flagged extrapolated.
#   * Poolability by the analysis of covariance: slopes (separate lines against a common slope with the lot
#     intercepts), then, if the slopes pool, intercepts (common slope against one line), each at pool_alpha;
#     the result is the separate, common-slope or pooled model.
#   * Percent change from time zero: each lot's mean at its first time is the baseline; the mean at every time is
#     compared with it and with +/- drift_pct.

stab_sums <- function(t, y) {
  n <- length(y); tb <- sum(t) / n; yb <- sum(y) / n
  dt <- t - tb; dy <- y - yb
  list(n = n, tbar = tb, ybar = yb, sxx = sum(dt * dt), sxy = sum(dt * dy), syy = sum(dy * dy))
}

# One fitted line: ybar + b (t - c) with variance s^2 (1/m + (t - c)^2 / sxx)
stab_line <- function(label, yb, b, cc, m, sxx, s, df, t0, tmax, a, lims, tag) {
  pred <- function(t) yb + b * (t - cc)
  se <- function(t) { d <- t - cc; s * sqrt(1 / m + d * d / sxx) }
  cq <- qt(a$confidence, df)
  crossing <- function(side, limit) {
    if (is.null(limit)) return(NULL)
    viol <- function(t) if (side == "lower") pred(t) - cq * se(t) < limit else pred(t) + cq * se(t) > limit
    tm <- if (b != 0) cc + (limit - yb) / b else NA_real_
    if (!is.na(tm) && tm < t0) tm <- NA_real_
    shown <- if (a$log) exp(limit) else limit
    res <- list(limit = shown, status = "none", time = NA_real_, extrapolated = NA, mean_time = tm)
    if (viol(t0)) { res$status <- "at_start"; res$time <- t0; res$extrapolated <- FALSE; return(res) }
    hz <- t0 + 4 * (tmax - t0); prev <- t0
    for (i in 1:400) {
      tt <- t0 + (hz - t0) * i / 400
      if (viol(tt)) {
        lo <- prev; hi <- tt
        for (k in 1:100) { mid <- (lo + hi) / 2; if (viol(mid)) hi <- mid else lo <- mid }
        res$status <- "crossed"; res$time <- hi; res$extrapolated <- hi > tmax
        return(res)
      }
      prev <- tt
    }
    res
  }
  lo_c <- crossing("lower", lims$lower); up_c <- crossing("upper", lims$upper)
  cand <- c(if (!is.null(lo_c) && lo_c$status != "none") lo_c$time else NULL, if (!is.null(up_c) && up_c$status != "none") up_c$time else NULL)
  shelf <- if (length(cand)) min(cand) else NA_real_
  side <- NA_character_
  if (!is.na(shelf)) side <- if (!is.null(lo_c) && lo_c$status != "none" && lo_c$time == shelf) "lower" else "upper"
  sl_se <- s / sqrt(sxx); tq <- qt(1 - (1 - a$confidence) / 2, df)
  tr <- if (sl_se > 0) b / sl_se else NA_real_
  out <- list(lot = label, n = m, first_time = t0, last_time = tmax, intercept = yb - b * cc,
    intercept_se = s * sqrt(1 / m + cc * cc / sxx), slope = b, slope_se = sl_se, t_ratio = tr,
    prob_t = if (is.na(tr)) NA_real_ else 2 * pt(-abs(tr), df), slope_lower = b - tq * sl_se, slope_upper = b + tq * sl_se,
    rmse = s, df = df, shelf_time = shelf, shelf_side = side,
    shelf_extrapolated = if (is.na(shelf)) NA else shelf > tmax)
  out$lower <- lo_c; out$upper <- up_c
  list(out = out, pred = pred, se = se, cq = cq)
}

stab_args <- function(args) {
  num1 <- function(v, d) if (is.null(v)) d else as.numeric(v)
  a <- list(log = isTRUE(args$log), confidence = num1(args$confidence, 0.95), pool_alpha = num1(args$pool_alpha, 0.25),
            lower = if (is.null(args$lower)) NULL else as.numeric(args$lower), upper = if (is.null(args$upper)) NULL else as.numeric(args$upper),
            drift_pct = if (is.null(args$drift_pct)) NULL else as.numeric(args$drift_pct),
            model = if (is.null(args$model)) "auto" else as.character(args$model))
  if (!is.finite(a$confidence) || a$confidence <= 0.5 || a$confidence >= 1) stop("confidence must be between 0.5 and 1 (exclusive)")
  if (!is.finite(a$pool_alpha) || a$pool_alpha <= 0 || a$pool_alpha >= 1) stop("pool_alpha must be between 0 and 1")
  if (!is.null(a$lower) && !is.finite(a$lower)) stop("lower must be a number")
  if (!is.null(a$upper) && !is.finite(a$upper)) stop("upper must be a number")
  if (!is.null(a$lower) && !is.null(a$upper) && a$lower >= a$upper) stop("lower must be below upper")
  if (a$log && ((!is.null(a$lower) && a$lower <= 0) || (!is.null(a$upper) && a$upper <= 0))) stop("on the log scale the acceptance limits must be above 0")
  if (!is.null(a$drift_pct) && (!is.finite(a$drift_pct) || a$drift_pct <= 0)) stop("drift_pct must be positive")
  if (!(a$model %in% c("auto", "separate", "common_slope", "pooled"))) stop("model must be auto, separate, common_slope or pooled")
  a
}

op_stability <- function(cols, args) {
  a <- stab_args(args)
  tn <- args$time; yn <- args$y
  lotn <- if (is.null(args$lot) || identical(args$lot, "")) NULL else args$lot
  t <- num(cols[[tn]]); y <- num(cols[[yn]]); row <- seq_along(t) - 1L
  g <- if (is.null(lotn)) rep("All rows", length(t)) else chr(cols[[lotn]])
  ok <- !is.na(t) & !is.na(y) & !is.na(g) & g != ""
  t <- t[ok]; y <- y[ok]; row <- row[ok]; g <- g[ok]
  if (!length(y)) stop("no complete rows (time, measured value and lot all present)")
  if (a$log && any(y <= 0)) stop("log scale needs every measured value above 0")
  z <- if (a$log) log(y) else y
  lims <- list(lower = if (is.null(a$lower)) NULL else if (a$log) log(a$lower) else a$lower,
               upper = if (is.null(a$upper)) NULL else if (a$log) log(a$upper) else a$upper)
  lots <- sort(unique(g))
  # ---- per-lot sums; a lot is usable with at least 3 rows and at least 2 distinct times
  lot_out <- list(); good <- character(0); S <- list()
  for (lv in lots) {
    sel <- g == lv; n <- sum(sel); tt <- t[sel]
    if (n < 3 || max(tt) == min(tt)) {
      lot_out[[length(lot_out) + 1]] <- list(lot = lv, n = n, message = sprintf("needs at least 3 rows and 2 distinct times (found %d rows, %d distinct times)", n, length(unique(tt))))
      next
    }
    s <- stab_sums(tt, z[sel])
    S[[lv]] <- s; good <- c(good, lv)
    lot_out[[length(lot_out) + 1]] <- list(lot = lv, n = n)
  }
  if (!length(good)) stop(lot_out[[1]]$message)
  k <- length(good); N <- sum(vapply(good, function(l) S[[l]]$n, numeric(1)))
  notes <- character(0)
  rss_of <- function(s, b) { r <- s$syy - b * s$sxy; if (r < 1e-20 * s$syy) 0 else r }
  # ---- the three models' sums
  rss3 <- 0; for (l in good) rss3 <- rss3 + rss_of(S[[l]], S[[l]]$sxy / S[[l]]$sxx)
  df3 <- N - 2 * k
  sxx_w <- sum(vapply(good, function(l) S[[l]]$sxx, numeric(1))); sxy_w <- sum(vapply(good, function(l) S[[l]]$sxy, numeric(1)))
  syy_w <- sum(vapply(good, function(l) S[[l]]$syy, numeric(1)))
  b_w <- sxy_w / sxx_w
  rss2 <- syy_w - b_w * sxy_w; if (rss2 < 1e-20 * syy_w) rss2 <- 0
  df2 <- N - k - 1
  tall <- unlist(lapply(good, function(l) t[g == l])); zall <- unlist(lapply(good, function(l) z[g == l]))
  sa <- stab_sums(tall, zall); rss1 <- rss_of(sa, sa$sxy / sa$sxx); df1 <- N - 2
  t0_all <- min(tall); tmax_all <- max(tall)
  tr <- function(l) { v <- t[g == l]; c(min(v), max(v)) }
  # ---- models
  mk_sep <- function() {
    ls <- list(); s2 <- if (df3 >= 1) sqrt(rss3 / df3) else NA_real_
    for (l in good) {
      s <- S[[l]]; rg <- tr(l); dfl <- s$n - 2
      sl <- sqrt(rss_of(s, s$sxy / s$sxx) / dfl)
      ls[[length(ls) + 1]] <- stab_line(l, s$ybar, s$sxy / s$sxx, s$tbar, s$n, s$sxx, sl, dfl, rg[1], rg[2], a, lims)
    }
    list(name = "separate", df = df3, rmse = if (k == 1) ls[[1]]$out$rmse else if (df3 >= 1) s2 else NA_real_, lines = ls)
  }
  mk_common <- function() {
    s <- sqrt(rss2 / df2); ls <- list()
    for (l in good) { q <- S[[l]]; rg <- tr(l); ls[[length(ls) + 1]] <- stab_line(l, q$ybar, b_w, q$tbar, q$n, sxx_w, s, df2, rg[1], rg[2], a, lims) }
    list(name = "common_slope", df = df2, rmse = s, lines = ls)
  }
  mk_pooled <- function() {
    s <- sqrt(rss1 / df1)
    ls <- list(stab_line("All lots", sa$ybar, sa$sxy / sa$sxx, sa$tbar, N, sa$sxx, s, df1, t0_all, tmax_all, a, lims))
    list(name = "pooled", df = df1, rmse = s, lines = ls)
  }
  models <- list(separate = mk_sep())
  if (k >= 2 && df2 >= 1) models$common_slope <- mk_common()
  if (k >= 2 && df1 >= 1) models$pooled <- mk_pooled()
  # ---- poolability
  pool <- NULL; decision <- "separate"
  if (k >= 2) {
    if (df3 < 1 || df2 < 1) {
      notes <- c(notes, "too few rows to test the poolability of lots (every lot needs more than 2 rows in total across lots)")
    } else {
      ss_s <- max(0, rss2 - rss3); ss_i <- max(0, rss1 - rss2)
      fs <- NA_real_; ps <- NA_real_; fi <- NA_real_; pi <- NA_real_
      if (rss3 > 0) { fs <- (ss_s / (k - 1)) / (rss3 / df3); ps <- pf(fs, k - 1, df3, lower.tail = FALSE) }
      if (rss2 > 0) { fi <- (ss_i / (k - 1)) / (rss2 / df2); pi <- pf(fi, k - 1, df2, lower.tail = FALSE) }
      slopes_pool <- !is.na(ps) && ps >= a$pool_alpha
      int_pool <- !is.na(pi) && pi >= a$pool_alpha
      decision <- if (!slopes_pool) "separate" else if (!int_pool) "common_slope" else "pooled"
      if (is.na(ps)) notes <- c(notes, "the lots' lines fit exactly, so the slopes cannot be tested; separate lines are used")
      pool <- list(k = k, n = N, alpha = a$pool_alpha,
        slopes = list(ss = ss_s, df = k - 1, den_ss = rss3, den_df = df3, f_ratio = fs, prob_f = ps, pooled = slopes_pool),
        intercepts = list(ss = ss_i, df = k - 1, den_ss = rss2, den_df = df2, f_ratio = fi, prob_f = pi, pooled = if (slopes_pool) int_pool else NA),
        decision = decision)
    }
  }
  used <- a$model
  if (used == "auto") used <- if (decision %in% names(models)) decision else "separate"
  if (is.null(models[[used]])) stop(if (k < 2) sprintf("model '%s' needs at least 2 usable lots", used) else sprintf("model '%s' cannot be fitted with these rows", used))
  # ---- shelf-life summary per model (only when a limit is given)
  has_lim <- !is.null(a$lower) || !is.null(a$upper)
  summ <- function(m) {
    lines <- lapply(m$lines, function(q) q$out)
    st <- vapply(lines, function(q) q$shelf_time, numeric(1))
    best <- NA_real_; who <- NA_character_; ex <- NA
    if (any(!is.na(st))) { j <- which(st == min(st, na.rm = TRUE))[1]; best <- st[j]; who <- lines[[j]]$lot; ex <- lines[[j]]$shelf_extrapolated }
    list(name = m$name, df = m$df, rmse = m$rmse, lines = lines, shelf_time = best, limiting = who, extrapolated = ex)
  }
  models_out <- lapply(models, summ)
  # ---- lots table (separate fits, original-scale baseline and percent change)
  changes <- list(); pts_t <- numeric(0); pts_y <- numeric(0); pts_row <- integer(0); pts_lot <- character(0); pts_pct <- numeric(0)
  for (i in seq_along(lot_out)) {
    l <- lot_out[[i]]$lot
    if (!(l %in% good)) next
    sel <- g == l; tt <- t[sel]; yy <- y[sel]
    t_first <- min(tt); base <- sum(yy[tt == t_first]) / sum(tt == t_first)
    q <- models$separate$lines[[match(l, good)]]$out; s <- S[[l]]
    lot_out[[i]] <- c(lot_out[[i]], list(first_time = t_first, last_time = max(tt), n_times = length(unique(tt)), baseline = base,
      intercept = q$intercept, slope = q$slope, slope_se = q$slope_se, slope_lower = q$slope_lower, slope_upper = q$slope_upper,
      t_ratio = q$t_ratio, prob_t = q$prob_t, rmse = q$rmse, df = q$df,
      r2 = if (s$syy > 0) 1 - rss_of(s, s$sxy / s$sxx) / s$syy else NA_real_,
      slope_pct = if (a$log) 100 * (exp(q$slope) - 1) else if (base != 0) 100 * q$slope / abs(base) else NA_real_))
    ut <- sort(unique(tt)); rows_c <- list()
    for (u in ut) {
      m <- sum(yy[tt == u]) / sum(tt == u)
      pct <- if (base != 0) 100 * (m - base) / abs(base) else NA_real_
      rows_c[[length(rows_c) + 1]] <- list(lot = l, time = u, n = sum(tt == u), mean = m, change_pct = pct,
        outside = if (is.na(pct) || is.null(a$drift_pct)) NA else abs(pct) > a$drift_pct)
    }
    changes <- c(changes, rows_c)
    pts_t <- c(pts_t, tt); pts_y <- c(pts_y, yy); pts_row <- c(pts_row, row[sel]); pts_lot <- c(pts_lot, rep(l, length(tt)))
    pts_pct <- c(pts_pct, if (base != 0) 100 * (yy - base) / abs(base) else rep(NA_real_, length(tt)))
  }
  # ---- grid and curves of the model in use
  mu <- models[[used]]; sh <- models_out[[used]]$lines
  tend <- tmax_all; cap <- tmax_all + (tmax_all - t0_all)   # the plot runs on at most one more span; a later shelf life is marked off the edge
  for (q in sh) if (!is.na(q$shelf_time) && q$shelf_time > tend) tend <- min(q$shelf_time, cap)
  grid <- t0_all + (tend - t0_all) * (0:59) / 59
  back <- function(v) if (a$log) exp(v) else v
  curves <- lapply(seq_along(mu$lines), function(j) {
    q <- mu$lines[[j]]
    list(lot = q$out$lot, fit = I(back(vapply(grid, q$pred, numeric(1)))),
         lower_bound = I(back(vapply(grid, function(u) q$pred(u) - q$cq * q$se(u), numeric(1)))),
         upper_bound = I(back(vapply(grid, function(u) q$pred(u) + q$cq * q$se(u), numeric(1)))))
  })
  if (k >= 2 && !is.null(pool) && used != decision) notes <- c(notes, sprintf("model '%s' was chosen by the user; the poolability tests point to '%s'", used, decision))
  if (!has_lim) notes <- c(notes, "no acceptance limit given, so no shelf life is computed")
  for (q in sh) if (isTRUE(q$shelf_extrapolated)) { notes <- c(notes, "a shelf life beyond the longest observed time is an extrapolation of the fitted line"); break }
  for (q in sh) {
    for (sd_ in list(q$lower, q$upper)) if (!is.null(sd_) && sd_$status == "none") { notes <- c(notes, "the one-sided bound does not reach a limit within 4 spans of the observed times for at least one line"); break }
  }
  notes <- unique(notes)
  list(kind = "stability", time = tn, y = yn, lot = lotn, log = a$log, confidence = a$confidence, pool_alpha = a$pool_alpha,
       lower = a$lower, upper = a$upper, drift_pct = a$drift_pct, model_requested = a$model, model_used = used,
       n = N, n_lots = k, lots = lot_out, poolability = pool, decision = if (k >= 2) decision else NULL, models = models_out,
       changes = changes,
       points = list(time = I(as.numeric(pts_t)), y = I(as.numeric(pts_y)), row = I(as.integer(pts_row)), lot = I(as.character(pts_lot)), change_pct = I(as.numeric(pts_pct))),
       grid = I(grid), curves = curves, shelf_time = models_out[[used]]$shelf_time, limiting = models_out[[used]]$limiting,
       notes = I(as.character(notes)))
}

# Test-only: the same models by R's lm() and anova(), for the harness.
op_stability_lm_reference <- function(cols, args) {
  a <- stab_args(args)
  t <- num(cols[[args$time]]); y <- num(cols[[args$y]])
  g <- if (is.null(args$lot) || identical(args$lot, "")) rep("All rows", length(t)) else chr(cols[[args$lot]])
  ok <- !is.na(t) & !is.na(y) & !is.na(g) & g != ""; t <- t[ok]; y <- y[ok]; g <- g[ok]
  z <- if (a$log) log(y) else y
  d <- data.frame(t = t, z = z, g = factor(g))
  per <- list()
  for (lv in sort(unique(g))) {
    s <- d[d$g == lv, ]
    if (nrow(s) < 3 || length(unique(s$t)) < 2) next
    f <- lm(z ~ t, data = s); sm <- summary(f); co <- sm$coefficients
    ci <- confint(f, "t", level = a$confidence)
    mt <- mean(s$t)
    per[[length(per) + 1]] <- list(lot = lv, df = f$df.residual, intercept = unname(co[1, 1]), slope = unname(co[2, 1]), slope_se = unname(co[2, 2]),
      t_ratio = unname(co[2, 3]), prob_t = unname(co[2, 4]), rmse = sm$sigma, r2 = sm$r.squared, slope_lower = unname(ci[1]), slope_upper = unname(ci[2]),
      # one-sided lower bound for the mean at the lot's mean time, from predict(se.fit)
      lower_bound_mid = { p <- predict(f, data.frame(t = mt), se.fit = TRUE); unname(p$fit - qt(a$confidence, f$df.residual) * p$se.fit) })
  }
  out <- list(kind = "stability_lm_reference", lots = per)
  good <- sort(unique(g[vapply(g, function(v) sum(g == v) >= 3 && length(unique(t[g == v])) >= 2, logical(1))]))
  if (length(good) >= 2) {
    dg <- d[d$g %in% good, ]; dg$g <- factor(as.character(dg$g))
    m1 <- lm(z ~ t, data = dg); m2 <- lm(z ~ g + t, data = dg); m3 <- lm(z ~ g * t, data = dg)
    a23 <- anova(m2, m3); a12 <- anova(m1, m2)
    out$slopes <- list(f_ratio = a23$F[2], prob_f = a23[["Pr(>F)"]][2], df = a23$Df[2], den_df = a23$Res.Df[2])
    out$intercepts <- list(f_ratio = a12$F[2], prob_f = a12[["Pr(>F)"]][2], df = a12$Df[2], den_df = a12$Res.Df[2])
    out$common <- list(slope = unname(coef(m2)["t"]), rmse = summary(m2)$sigma, df = m2$df.residual)
    out$pooled <- list(slope = unname(coef(m1)["t"]), intercept = unname(coef(m1)[1]), rmse = summary(m1)$sigma, df = m1$df.residual)
  }
  out
}
