# Stemleaf R layer: the Control Chart tile (Shewhart charts, Levey-Jennings with Westgard rules, attribute charts,
# EWMA, CUSUM and process capability). One call per chart. Everything is computed from first principles: the range
# constants d2 and d3 by numerical integration (composite Simpson, fixed nodes, mirrored exactly in
# ui/kit-r-control_chart.js), c4 from the gamma function. Base R and stats only.
#
# Units: a "unit" is one plotted point (a row, or a subgroup). Phases split the units; limits, tests and capability
# are computed per phase. Positions returned to the frame are 0-based (row positions are positions in the columns
# the call received, so the frame can link them to the data table).

.cc_cache <- new.env()

cc_simpson_w <- function(m) { w <- ifelse(0:m %% 2 == 1, 4, 2); w[1] <- 1; w[m + 1] <- 1; w }

# d2 = E[range] and d3 = sd[range] of n standard normals. d2 is the integral of 1 - P^n - Q^n over x (P = pnorm(x),
# Q = pnorm(-x)), Simpson on [-9, 9] with step 0.01. E[R^2] is the integral of 2 r (1 - P(R <= r)) with
# P(R <= r) = n * integral of dnorm(x) (pnorm(x + r) - pnorm(x))^(n - 1) dx; Simpson with step 0.025 on x in [-9, 9]
# and r in [0, 12] (pnorm(x + r) is 1 beyond 9). d3 = sqrt(E[R^2] - d2^2).
cc_range_consts <- function(n) {
  key <- as.character(n); hit <- .cc_cache[[key]]
  if (!is.null(hit)) return(hit)
  h <- 0.01; M <- 1800; x <- -9 + h * (0:M)
  w <- cc_simpson_w(M) * h / 3
  d2 <- sum(w * (1 - pnorm(x)^n - pnorm(-x)^n))
  hh <- 0.025; M2 <- 720; K <- 480
  wk <- cc_simpson_w(K) * hh / 3
  grid <- .cc_cache[["grid"]]
  if (is.null(grid)) {
    x2 <- -9 + hh * (0:M2); P2 <- pnorm(x2)
    grid <- list(A = matrix(P2[pmin(outer(0:M2, 0:K, "+"), M2) + 1], nrow = M2 + 1) - P2, wx = cc_simpson_w(M2) * hh / 3 * dnorm(x2))
    assign("grid", grid, envir = .cc_cache)
  }
  G <- 1 - n * colSums(cc_ipow(grid$A, n - 1) * grid$wx)
  er2 <- sum(wk * 2 * (0:K) * hh * G)
  res <- list(d2 = d2, d3 = sqrt(er2 - d2^2))
  assign(key, res, envir = .cc_cache)
  res
}
cc_ipow <- function(a, m) { r <- 1; b <- a; while (m > 0) { if (m %% 2 == 1) r <- r * b; m <- m %/% 2; if (m > 0) b <- b * b }; r }
cc_d2 <- function(n) cc_range_consts(n)$d2
cc_d3 <- function(n) cc_range_consts(n)$d3
cc_c4 <- function(n) sqrt(2 / (n - 1)) * exp(lgamma(n / 2) - lgamma((n - 1) / 2))
cc_c5 <- function(n) sqrt(1 - cc_c4(n)^2)

cc_constants <- function() {
  ns <- 2:25
  d2 <- sapply(ns, cc_d2); d3 <- sapply(ns, cc_d3); c4 <- sapply(ns, cc_c4); c5 <- sqrt(1 - c4^2)
  list(n = I(ns), d2 = I(d2), d3 = I(d3), c4 = I(c4),
       A2 = I(3 / (d2 * sqrt(ns))), A3 = I(3 / (c4 * sqrt(ns))),
       D3 = I(pmax(0, 1 - 3 * d3 / d2)), D4 = I(1 + 3 * d3 / d2),
       B3 = I(pmax(0, 1 - 3 * c5 / c4)), B4 = I(1 + 3 * c5 / c4))
}

cc_all <- function(v) !anyNA(v) && all(v)
cc_arr <- function(v) I(as.vector(v))
cc_label <- function(v) {
  if (is_numeric_col(v)) {
    x <- num(v)
    ifelse(is.na(x), NA_character_, ifelse(x == round(x) & abs(x) < 1e15, sprintf("%.0f", x), vapply(x, function(z) format(z, digits = 15), "")))
  } else chr(v)
}

# ---- Nelson / Western Electric tests 1 to 8 on one phase. x = plotted statistic, z = (x - center) / zone unit.
cc_nelson_flag <- function(x, z, test) {
  m <- length(z); f <- rep(FALSE, m)
  for (i in seq_len(m)) {
    f[i] <- switch(as.character(test),
      "1" = isTRUE(abs(z[i]) > 3),
      "2" = i >= 9 && (cc_all(z[(i - 8):i] > 0) || cc_all(z[(i - 8):i] < 0)),
      "3" = i >= 6 && { d <- diff(x[(i - 5):i]); cc_all(d > 0) || cc_all(d < 0) },
      "4" = i >= 14 && { d <- diff(x[(i - 13):i]); !anyNA(d) && all(d != 0) && all(d[-1] * d[-length(d)] < 0) },
      "5" = i >= 3 && { w <- z[(i - 2):i]; (isTRUE(z[i] > 2) && sum(w > 2, na.rm = TRUE) >= 2) || (isTRUE(z[i] < -2) && sum(w < -2, na.rm = TRUE) >= 2) },
      "6" = i >= 5 && { w <- z[(i - 4):i]; (isTRUE(z[i] > 1) && sum(w > 1, na.rm = TRUE) >= 4) || (isTRUE(z[i] < -1) && sum(w < -1, na.rm = TRUE) >= 4) },
      "7" = i >= 15 && cc_all(abs(z[(i - 14):i]) < 1),
      "8" = i >= 8 && cc_all(abs(z[(i - 7):i]) > 1),
      FALSE)
  }
  f
}
CC_NELSON_LABELS <- c("1" = "One point beyond Zone A", "2" = "Nine points in a row in Zone C or beyond on one side of the center",
  "3" = "Six points in a row steadily increasing or decreasing", "4" = "Fourteen points in a row alternating up and down",
  "5" = "Two out of three points in a row in Zone A or beyond on one side", "6" = "Four out of five points in a row in Zone B or beyond on one side",
  "7" = "Fifteen points in a row in Zone C, above and below the center", "8" = "Eight points in a row on both sides of the center with none in Zone C")

# ---- Westgard multirule on one phase; z = (x - mean) / sd.
CC_WESTGARD <- c("1-2s", "1-3s", "2-2s", "R-4s", "4-1s", "10-x")
CC_WESTGARD_TYPE <- c("1-2s" = "warning", "1-3s" = "reject", "2-2s" = "reject", "R-4s" = "reject", "4-1s" = "reject", "10-x" = "reject")
CC_WESTGARD_LABELS <- c("1-2s" = "One control beyond 2 SD (warning)", "1-3s" = "One control beyond 3 SD", "2-2s" = "Two consecutive controls beyond 2 SD on the same side",
  "R-4s" = "Two consecutive controls more than 4 SD apart (one beyond +2 SD, one beyond -2 SD)", "4-1s" = "Four consecutive controls beyond 1 SD on the same side",
  "10-x" = "Ten consecutive controls on the same side of the mean")
cc_westgard_flag <- function(z, rule) {
  m <- length(z); f <- rep(FALSE, m)
  for (i in seq_len(m)) {
    f[i] <- switch(rule,
      "1-2s" = isTRUE(abs(z[i]) > 2),
      "1-3s" = isTRUE(abs(z[i]) > 3),
      "2-2s" = i >= 2 && (cc_all(z[(i - 1):i] > 2) || cc_all(z[(i - 1):i] < -2)),
      "R-4s" = i >= 2 && ((isTRUE(z[i] > 2) && isTRUE(z[i - 1] < -2)) || (isTRUE(z[i] < -2) && isTRUE(z[i - 1] > 2))),
      "4-1s" = i >= 4 && (cc_all(z[(i - 3):i] > 1) || cc_all(z[(i - 3):i] < -1)),
      "10-x" = i >= 10 && (cc_all(z[(i - 9):i] > 0) || cc_all(z[(i - 9):i] < 0)),
      FALSE)
  }
  f
}

# ---- center and sigma estimates for one phase. method: "mr" (moving range of consecutive units), "r" (subgroup
# ranges), "s" (subgroup standard deviations), "sd" (standard deviation of the units, Levey-Jennings).
# U: unit vectors; ids: units of the phase in order; inc: TRUE for units that may feed the estimates.
cc_cs <- function(method, U, ids, inc, par) {
  if (!any(inc)) inc <- rep(TRUE, length(ids))
  st <- U$stat[ids]; nn <- U$n[ids]
  center <- if (!is.na(par$center)) par$center else if (method == "sd") mean(st[inc]) else sum(nn[inc] * st[inc]) / sum(nn[inc])
  bar <- NA_real_
  sigma <- par$sigma
  if (method == "mr") {
    m <- length(ids); mr <- rep(NA_real_, m)
    if (m >= 2) for (i in 2:m) if (inc[i] && inc[i - 1]) mr[i] <- abs(st[i] - st[i - 1])
    v <- mr[!is.na(mr)]
    if (length(v)) bar <- mean(v)
    if (is.na(sigma)) { if (!length(v)) stop("need at least two points in a phase to estimate the moving range"); sigma <- bar / cc_d2(2) }
    else bar <- sigma * cc_d2(2)
  } else if (method == "r") {
    r <- U$range[ids]; use <- inc & !is.na(r) & nn >= 2
    if (any(use)) bar <- mean(r[use])
    if (is.na(sigma)) { if (!any(use)) stop("need at least one subgroup with two or more values in a phase to estimate sigma"); sigma <- mean(r[use] / sapply(nn[use], cc_d2)) }
  } else if (method == "s") {
    s <- U$sd[ids]; use <- inc & !is.na(s) & nn >= 2
    if (any(use)) bar <- mean(s[use])
    if (is.na(sigma)) { if (!any(use)) stop("need at least one subgroup with two or more values in a phase to estimate sigma"); sigma <- sum((nn[use] - 1) * s[use] / sapply(nn[use], cc_c4)) / sum(nn[use] - 1) }
  } else {
    if (is.na(sigma)) { if (sum(inc) < 2) stop("need at least two points in a phase to estimate the standard deviation"); sigma <- sd(st[inc]) }
  }
  list(center = center, sigma = sigma, bar = bar)
}

# ---- capability of one phase from its observations x.
cc_capability <- function(x, sw, par, shapiro_ok = TRUE) {
  lsl <- par$lsl; usl <- par$usl; target <- par$target; level <- par$level
  if (is.na(lsl) && is.na(usl)) return(list(message = "give lsl and/or usl to compute capability"))
  if (!is.na(lsl) && !is.na(usl) && lsl >= usl) return(list(message = "lsl must be less than usl"))
  n <- length(x)
  if (n < 2) return(list(message = "capability needs at least two observations in the phase"))
  mu <- mean(x); so <- sd(x)
  if (!(so > 0)) return(list(message = "all observations are equal; capability is not defined"))
  alpha <- 1 - level
  idx <- function(s) {
    cp <- if (!is.na(lsl) && !is.na(usl)) (usl - lsl) / (6 * s) else NA_real_
    cpu <- if (!is.na(usl)) (usl - mu) / (3 * s) else NA_real_
    cpl <- if (!is.na(lsl)) (mu - lsl) / (3 * s) else NA_real_
    cpk <- min(cpu, cpl, na.rm = TRUE)
    list(cp = cp, cpu = cpu, cpl = cpl, cpk = cpk)
  }
  ci_cp <- function(cp) if (is.na(cp)) NULL else list(lower = cp * sqrt(qchisq(alpha / 2, n - 1) / (n - 1)), upper = cp * sqrt(qchisq(1 - alpha / 2, n - 1) / (n - 1)))
  ci_cpk <- function(cpk) { z <- qnorm(1 - alpha / 2); half <- z * sqrt(1 / (9 * n) + cpk^2 / (2 * (n - 1))); list(lower = cpk - half, upper = cpk + half) }
  oa <- idx(so)
  out <- list(n = n, mean = mu, sigma_overall = so, sigma_within = if (is.na(sw)) NA_real_ else sw, lsl = lsl, usl = usl, target = target, level = level,
              pp = oa$cp, ppu = oa$cpu, ppl = oa$cpl, ppk = oa$cpk, pp_ci = ci_cp(oa$cp), ppk_ci = ci_cpk(oa$cpk))
  if (!is.na(sw) && sw > 0) {
    wi <- idx(sw)
    out <- c(out, list(cp = wi$cp, cpu = wi$cpu, cpl = wi$cpl, cpk = wi$cpk, cp_ci = ci_cp(wi$cp), cpk_ci = ci_cpk(wi$cpk)))
  } else out$within_message <- "the within sigma is not defined for this phase"
  out$cpm <- if (!is.na(target) && !is.na(lsl) && !is.na(usl)) (usl - lsl) / (6 * sqrt(so^2 + (mu - target)^2)) else NA_real_
  below <- if (!is.na(lsl)) sum(x < lsl) else NA_integer_; above <- if (!is.na(usl)) sum(x > usl) else NA_integer_
  tot <- sum(c(below, above), na.rm = TRUE)
  out$observed <- list(below = below, above = above, total = tot, percent = 100 * tot / n, ppm = 1e6 * tot / n)
  expd <- function(s) {
    b <- if (!is.na(lsl)) pnorm((lsl - mu) / s) else NA_real_; a <- if (!is.na(usl)) pnorm((usl - mu) / s, lower.tail = FALSE) else NA_real_
    t <- sum(c(b, a), na.rm = TRUE)
    list(below = b, above = a, total = t, percent = 100 * t, ppm = 1e6 * t)
  }
  out$expected_overall <- expd(so)
  if (!is.na(sw) && sw > 0) out$expected_within <- expd(sw)
  out$histogram <- hist_bins(x, NULL)
  sh <- if (n >= 3 && n <= 5000) tryCatch(shapiro.test(x), error = function(e) NULL) else NULL
  out$shapiro <- if (is.null(sh)) NULL else list(w = unname(sh$statistic), p = sh$p.value)
  out
}

# ---- the fit: per-phase center, sigma, per-unit lines, secondary chart, EWMA and CUSUM series.
cc_fit <- function(chart, U, excl, par) {
  nu <- length(U$stat); k <- par$k
  na <- function() rep(NA_real_, nu)
  o <- list(cl = na(), sg = na(), ucl = na(), lcl = na(), zu = na(), stat2 = na(), cl2 = na(), ucl2 = na(), lcl2 = na(),
            ew = na(), cp = na(), cm = na(), np = rep(NA_integer_, nu), nm = rep(NA_integer_, nu))
  phases <- vector("list", length(U$phase_levels))
  for (p in seq_along(U$phase_levels)) {
    ids <- which(U$phase == p); inc <- !excl[ids]; if (!any(inc)) inc <- rep(TRUE, length(ids))
    nn <- U$n[ids]; st <- U$stat[ids]
    ph <- list(name = U$phase_levels[p], start = ids[1] - 1L, n_points = length(ids))
    if (chart %in% c("imr", "xbar_r", "xbar_s", "ewma", "cusum")) {
      method <- if (chart == "imr") "mr" else if (chart == "xbar_r") "r" else if (chart == "xbar_s") "s" else if (any(nn >= 2)) "r" else "mr"
      cs <- cc_cs(method, U, ids, inc, par)
      o$cl[ids] <- cs$center; o$sg[ids] <- cs$sigma / sqrt(nn); o$zu[ids] <- o$sg[ids] * k / 3
      o$ucl[ids] <- cs$center + k * o$sg[ids]; o$lcl[ids] <- cs$center - k * o$sg[ids]
      ph$center <- cs$center; ph$sigma <- cs$sigma; ph$sigma_within <- cs$sigma
      if (chart == "imr" && length(ids) >= 1) {
        m <- length(ids); mr <- rep(NA_real_, m); if (m >= 2) for (i in 2:m) mr[i] <- abs(st[i] - st[i - 1])
        o$stat2[ids] <- mr; o$cl2[ids] <- cc_d2(2) * cs$sigma; o$ucl2[ids] <- o$cl2[ids] + k * cc_d3(2) * cs$sigma; o$lcl2[ids] <- pmax(0, o$cl2[ids] - k * cc_d3(2) * cs$sigma)
        ph$mrbar <- cs$bar
      } else if (chart == "xbar_r") {
        for (j in seq_along(ids)) if (nn[j] >= 2) { i <- ids[j]; o$stat2[i] <- U$range[i]; o$cl2[i] <- cc_d2(nn[j]) * cs$sigma
          o$ucl2[i] <- o$cl2[i] + k * cc_d3(nn[j]) * cs$sigma; o$lcl2[i] <- max(0, o$cl2[i] - k * cc_d3(nn[j]) * cs$sigma) }
        ph$rbar <- cs$bar
      } else if (chart == "xbar_s") {
        for (j in seq_along(ids)) if (nn[j] >= 2) { i <- ids[j]; c4 <- cc_c4(nn[j]); c5 <- cc_c5(nn[j]); o$stat2[i] <- U$sd[i]; o$cl2[i] <- c4 * cs$sigma
          o$ucl2[i] <- (c4 + k * c5) * cs$sigma; o$lcl2[i] <- max(0, (c4 - k * c5) * cs$sigma) }
        ph$sbar <- cs$bar
      }
      if (chart == "ewma") {
        lam <- par$lambda; zprev <- cs$center; v <- 0
        for (j in seq_along(ids)) {
          i <- ids[j]; zprev <- lam * st[j] + (1 - lam) * zprev; v <- (1 - lam)^2 * v + lam^2 * cs$sigma^2 / nn[j]
          o$ew[i] <- zprev; o$ucl[i] <- cs$center + k * sqrt(v); o$lcl[i] <- cs$center - k * sqrt(v)
        }
      }
      if (chart == "cusum") {
        cpv <- 0; cmv <- 0; np <- 0L; nm <- 0L
        for (j in seq_along(ids)) {
          i <- ids[j]; s <- (st[j] - cs$center) / (cs$sigma / sqrt(nn[j]))
          cpv <- max(0, cpv + s - par$cusum_k); cmv <- max(0, cmv - s - par$cusum_k)
          np <- if (cpv > 0) np + 1L else 0L; nm <- if (cmv > 0) nm + 1L else 0L
          o$cp[i] <- cpv; o$cm[i] <- cmv; o$np[i] <- np; o$nm[i] <- nm
        }
      }
    } else if (chart == "levey_jennings") {
      ph_cs <- par$lj_shared
      cs <- if (!is.null(ph_cs)) ph_cs else cc_cs("sd", U, ids, inc, par)
      if (is.na(cs$sigma)) stop("need at least two points to estimate the standard deviation")
      o$cl[ids] <- cs$center; o$sg[ids] <- cs$sigma; o$zu[ids] <- cs$sigma
      o$ucl[ids] <- cs$center + k * cs$sigma; o$lcl[ids] <- cs$center - k * cs$sigma
      ph$center <- cs$center; ph$sigma <- cs$sigma
      # within-sigma for capability: the moving range of this phase's values unless a sigma was given
      if (!is.na(par$sigma)) ph$sigma_within <- par$sigma else {
        m <- length(ids); mr <- rep(NA_real_, m); if (m >= 2) for (i in 2:m) if (inc[i] && inc[i - 1]) mr[i] <- abs(st[i] - st[i - 1])
        v <- mr[!is.na(mr)]; ph$sigma_within <- if (length(v)) mean(v) / cc_d2(2) else NA_real_
      }
    } else {   # attribute charts
      cnt <- U$count[ids]; sz <- U$size[ids]
      if (chart %in% c("p", "np")) {
        pbar <- if (!is.na(par$center)) par$center else sum(cnt[inc]) / sum(sz[inc])
        sgm <- sqrt(pbar * (1 - pbar) / sz)
        if (chart == "p") { cl <- rep(pbar, length(ids)); s <- sgm } else { cl <- sz * pbar; s <- sz * sgm }
        o$cl[ids] <- cl; o$sg[ids] <- s; o$zu[ids] <- s * k / 3
        o$ucl[ids] <- if (chart == "p") pmin(1, cl + k * s) else pmin(sz, cl + k * s); o$lcl[ids] <- pmax(0, cl - k * s)
        ph$center <- pbar; ph$sigma <- NA_real_
      } else if (chart == "c") {
        cbar <- if (!is.na(par$center)) par$center else mean(cnt[inc]); s <- sqrt(cbar)
        o$cl[ids] <- cbar; o$sg[ids] <- s; o$zu[ids] <- s * k / 3; o$ucl[ids] <- cbar + k * s; o$lcl[ids] <- pmax(0, cbar - k * s)
        ph$center <- cbar; ph$sigma <- s
      } else {
        ubar <- if (!is.na(par$center)) par$center else sum(cnt[inc]) / sum(sz[inc]); s <- sqrt(ubar / sz)
        o$cl[ids] <- ubar; o$sg[ids] <- s; o$zu[ids] <- s * k / 3; o$ucl[ids] <- ubar + k * s; o$lcl[ids] <- pmax(0, ubar - k * s)
        ph$center <- ubar; ph$sigma <- NA_real_
      }
    }
    phases[[p]] <- ph
  }
  o$phases <- phases
  o
}

# ---- which units break which rule. Returns logical vectors by unit.
cc_flags <- function(chart, U, fit, par) {
  nu <- length(U$stat); res <- list(tests = list(), westgard = list(), secondary = rep(FALSE, nu), signals = rep(FALSE, nu))
  series <- U$stat
  for (p in seq_along(U$phase_levels)) {
    ids <- which(U$phase == p)
    if (chart %in% c("imr", "xbar_r", "xbar_s", "p", "np", "c", "u") || (chart == "levey_jennings" && length(par$tests))) {
      z <- (series[ids] - fit$cl[ids]) / fit$zu[ids]; z[!is.finite(z)] <- NA
      for (t in par$tests) { key <- as.character(t); if (is.null(res$tests[[key]])) res$tests[[key]] <- rep(FALSE, nu); res$tests[[key]][ids] <- cc_nelson_flag(series[ids], z, t) }
    }
    if (chart == "levey_jennings") {
      z <- (series[ids] - fit$cl[ids]) / fit$sg[ids]; z[!is.finite(z)] <- NA
      for (r in par$westgard) { if (is.null(res$westgard[[r]])) res$westgard[[r]] <- rep(FALSE, nu); res$westgard[[r]][ids] <- cc_westgard_flag(z, r) }
    }
    if (chart %in% c("imr", "xbar_r", "xbar_s")) {
      s2 <- fit$stat2[ids]; res$secondary[ids] <- !is.na(s2) & (s2 > fit$ucl2[ids] | s2 < fit$lcl2[ids])
    }
    if (chart == "ewma") res$signals[ids] <- !is.na(fit$ew[ids]) & (fit$ew[ids] > fit$ucl[ids] | fit$ew[ids] < fit$lcl[ids])
    if (chart == "cusum") res$signals[ids] <- !is.na(fit$cp[ids]) & (fit$cp[ids] > par$cusum_h | fit$cm[ids] > par$cusum_h)
  }
  res
}

op_control_chart <- function(cols, args) {
  A <- function(nm) args[[nm]]
  nme <- function(nm) { v <- A(nm); if (is.null(v) || identical(v, "")) NULL else as.character(v) }
  numarg <- function(v) if (is.null(v) || is.list(v)) NA_real_ else suppressWarnings(as.numeric(v))
  ycol <- nme("y"); sgcol <- nme("subgroup"); phcol <- nme("phase"); tmcol <- nme("time"); sscol <- nme("sample_size")
  if (is.null(ycol)) stop("y is required: the column to chart")
  for (nm in c(ycol, sgcol, phcol, tmcol, sscol)) if (is.null(cols[[nm]])) stop(paste0("unknown column: ", nm))
  chart <- A("chart"); if (is.null(chart)) chart <- if (is.null(sgcol)) "imr" else "xbar_r"
  CHARTS <- c("imr", "xbar_r", "xbar_s", "levey_jennings", "p", "np", "c", "u", "ewma", "cusum")
  if (!(chart %in% CHARTS)) stop(paste0("unknown chart '", chart, "'; use one of ", paste(CHARTS, collapse = ", ")))
  attribute <- chart %in% c("p", "np", "c", "u")
  if (!is_numeric_col(cols[[ycol]])) stop(paste0("y must be a numeric column: ", ycol))
  if (!is.null(sscol) && !is_numeric_col(cols[[sscol]])) stop(paste0("sample_size must be a numeric column: ", sscol))
  lim <- A("limits")
  k <- numarg(A("sigma_mult")); if (is.na(k)) k <- 3
  if (!(k > 0)) stop("sigma_mult must be positive")
  lambda <- numarg(A("lambda")); if (is.na(lambda)) lambda <- 0.2
  if (chart == "ewma" && !(lambda > 0 && lambda <= 1)) stop("lambda must be greater than 0 and at most 1")
  ck <- numarg(A("k")); if (is.na(ck)) ck <- 0.5
  ch <- numarg(A("h")); if (is.na(ch)) ch <- 5
  if (chart == "cusum" && (!(ck >= 0) || !(ch > 0))) stop("cusum needs k >= 0 and h > 0")
  center_g <- numarg(if (!is.null(lim)) lim[["center"]] else NULL); if (is.na(center_g)) center_g <- numarg(A("mean"))
  sigma_g <- numarg(if (!is.null(lim)) lim[["sigma"]] else NULL); if (is.na(sigma_g)) sigma_g <- numarg(A("sd"))
  if (!is.na(sigma_g) && !(sigma_g > 0)) stop("a given sigma must be positive")
  tests <- if (is.null(A("tests"))) (if (chart == "levey_jennings") integer(0) else 1L) else as.integer(unlist(A("tests")))
  if (any(is.na(tests) | tests < 1 | tests > 8)) stop("tests must be numbers from 1 to 8")
  tests <- sort(unique(tests))
  wg <- if (is.null(A("westgard"))) CC_WESTGARD else as.character(unlist(A("westgard")))
  if (any(!(wg %in% CC_WESTGARD))) stop(paste0("westgard rules are ", paste(CC_WESTGARD, collapse = ", ")))
  wg <- CC_WESTGARD[CC_WESTGARD %in% wg]
  want_cap <- isTRUE(A("capability"))
  level <- numarg(A("level")); if (is.na(level)) level <- 0.95
  if (!(level > 0 && level < 1)) stop("level must be between 0 and 1")

  # ---- rows
  yv <- num(cols[[ycol]]); N <- length(yv)
  sgv <- if (!is.null(sgcol)) cc_label(cols[[sgcol]]) else NULL
  phv <- if (!is.null(phcol)) cc_label(cols[[phcol]]) else NULL
  ssv <- if (!is.null(sscol)) num(cols[[sscol]]) else NULL
  tmraw <- if (!is.null(tmcol)) cols[[tmcol]] else NULL
  tm_num <- !is.null(tmraw) && is_numeric_col(tmraw)
  tmv <- if (is.null(tmraw)) NULL else if (tm_num) num(tmraw) else chr(tmraw)
  ok <- !is.na(yv)
  if (!is.null(sgv)) ok <- ok & !is.na(sgv) & sgv != ""
  if (!is.null(phv)) ok <- ok & !is.na(phv) & phv != ""
  if (!is.null(ssv)) ok <- ok & !is.na(ssv)
  rid <- which(ok); n_missing <- N - length(rid)
  if (length(rid) < 2) stop("fewer than 2 complete rows")
  if (chart %in% c("xbar_r", "xbar_s") && is.null(sgv)) stop(paste0(chart, " needs a subgroup column"))
  if (chart == "imr" && !is.null(sgv) && anyDuplicated(sgv[rid]) > 0) stop("imr needs one row per subgroup value; use xbar_r or xbar_s for subgrouped data")
  if (chart == "u" && is.null(ssv)) stop("the u chart needs a sample_size column (the number of inspection units per row)")
  if (chart %in% c("p", "np") && is.null(ssv) && is.null(sgv)) stop(paste0("the ", chart, " chart needs a sample_size column, or a subgroup column with 0/1 values in y"))
  by_sub <- !is.null(sgv) && chart %in% c("xbar_r", "xbar_s", "ewma", "cusum", "p", "np", "c", "u")
  if (by_sub) {
    key <- sgv[rid]; levs <- unique(key); unit_of <- match(key, levs); nu <- length(levs)
    urows <- lapply(seq_len(nu), function(j) rid[unit_of == j])
    ulabel <- levs
  } else {
    nu <- length(rid); urows <- as.list(rid)
    ulabel <- if (!is.null(sgv) && chart %in% c("imr", "levey_jennings")) sgv[rid] else as.character(seq_len(nu))
  }
  U <- list(label = ulabel, rows = urows)
  U$n <- vapply(urows, length, 1L)
  U$mean <- vapply(urows, function(r) mean(yv[r]), 0)
  U$sd <- vapply(urows, function(r) if (length(r) >= 2) sd(yv[r]) else NA_real_, 0)
  U$range <- vapply(urows, function(r) if (length(r) >= 2) max(yv[r]) - min(yv[r]) else NA_real_, 0)
  U$time <- if (is.null(tmv)) NULL else lapply(urows, function(r) tmv[r[1]])
  if (attribute) {
    U$count <- vapply(urows, function(r) sum(yv[r]), 0)
    U$size <- if (!is.null(ssv)) vapply(urows, function(r) sum(ssv[r]), 0) else vapply(urows, function(r) as.numeric(length(r)), 0)
    if (any(U$count < 0)) stop("counts in y must not be negative")
    if (chart %in% c("p", "np")) {
      if (any(U$size <= 0)) stop("sample sizes must be positive")
      if (any(U$count > U$size)) stop("a count is larger than its sample size")
    }
    if (chart == "u" && any(U$size <= 0)) stop("sample sizes must be positive")
    U$stat <- if (chart == "p") U$count / U$size else if (chart == "u") U$count / U$size else U$count
    U$n <- if (chart %in% c("p", "np", "u")) U$size else rep(1, nu)
  } else U$stat <- if (chart %in% c("imr", "levey_jennings")) vapply(urows, function(r) yv[r[1]], 0) else U$mean
  if (chart %in% c("imr", "levey_jennings")) U$n <- rep(1L, nu)
  ph_first <- if (!is.null(phv)) vapply(urows, function(r) phv[r[1]], "") else rep("", nu)
  U$phase_levels <- if (!is.null(phv)) unique(ph_first) else ""
  U$phase <- match(ph_first, U$phase_levels)

  # ---- parameters of the fit
  par <- list(k = k, center = center_g, sigma = sigma_g, lambda = lambda, cusum_k = ck, cusum_h = ch, tests = if (attribute || chart %in% c("imr", "xbar_r", "xbar_s", "levey_jennings")) tests else integer(0),
              westgard = if (chart == "levey_jennings") wg else character(0), lj_shared = NULL)
  if (chart == "levey_jennings") {
    bl <- A("baseline")
    if (!is.null(bl) && !is.list(bl)) {
      all_ids <- seq_len(nu)
      if (is.numeric(bl)) {
        nb <- as.integer(bl); if (nb < 2) stop("baseline needs at least 2 points"); if (nb > nu) stop(paste0("baseline asks for ", nb, " points but the chart has ", nu))
        bids <- all_ids[seq_len(nb)]
      } else {
        if (!(as.character(bl) %in% U$phase_levels)) stop(paste0("baseline phase not found: ", bl))
        bids <- which(U$phase == match(as.character(bl), U$phase_levels))
      }
      par$baseline_ids <- bids
    }
  }
  excl <- rep(FALSE, nu); iterations <- 0L
  active_tests <- par$tests
  repeat {
    if (chart == "levey_jennings" && !is.null(par$baseline_ids)) {
      b <- par$baseline_ids; binc <- !excl[b]; if (!any(binc)) binc <- rep(TRUE, length(b))
      cs <- cc_cs("sd", U, b, binc, par)
      par$lj_shared <- list(center = cs$center, sigma = cs$sigma)
    }
    fit <- cc_fit(chart, U, excl, par)
    if (!isTRUE(A("exclude_violations_from_limits")) || chart %in% c("ewma", "cusum")) break
    fl <- cc_flags(chart, U, fit, par)
    bad <- if (chart == "imr") rep(FALSE, nu) else fl$secondary   # an individuals outlier shows up on the moving range twice; only the point itself is left out
    for (v in fl$tests) bad <- bad | v
    for (r in names(fl$westgard)) if (CC_WESTGARD_TYPE[[r]] == "reject") bad <- bad | fl$westgard[[r]]
    if (!any(bad & !excl) || iterations >= 25L) break
    excl <- excl | bad; iterations <- iterations + 1L
  }
  fl <- cc_flags(chart, U, fit, par)

  # ---- the report
  pts <- function(v) which(v) - 1L
  tests_out <- lapply(names(fl$tests), function(key) list(test = as.integer(key), label = CC_NELSON_LABELS[[key]], points = cc_arr(pts(fl$tests[[key]])), count = sum(fl$tests[[key]])))
  west_out <- lapply(names(fl$westgard), function(r) list(rule = r, type = CC_WESTGARD_TYPE[[r]], label = CC_WESTGARD_LABELS[[r]], points = cc_arr(pts(fl$westgard[[r]])), count = sum(fl$westgard[[r]])))
  zu <- fit$zu
  chart_stat <- if (chart == "ewma") fit$ew else U$stat
  res <- list(
    chart = chart, y = ycol, subgroup = if (is.null(sgcol)) NULL else sgcol, phase_col = if (is.null(phcol)) NULL else phcol,
    n_rows = length(rid), n_missing = n_missing, n_points = nu, k = k,
    label = cc_arr(U$label), size = cc_arr(U$n), stat = cc_arr(chart_stat), raw = cc_arr(U$stat), phase = cc_arr(U$phase - 1L),
    time = if (is.null(U$time)) NULL else if (tm_num) cc_arr(vapply(U$time, function(v) if (is.na(v)) NA_real_ else as.numeric(v), 0)) else cc_arr(vapply(U$time, function(v) if (is.na(v)) NA_character_ else as.character(v), "")),
    time_col = if (is.null(tmcol)) NULL else tmcol,
    rows = lapply(urows, function(r) cc_arr(r - 1L)),
    center = cc_arr(fit$cl), sigma_pt = cc_arr(fit$sg), ucl = cc_arr(fit$ucl), lcl = cc_arr(fit$lcl),
    zone_unit = cc_arr(zu), uz1 = cc_arr(fit$cl + zu), uz2 = cc_arr(fit$cl + 2 * zu), lz1 = cc_arr(fit$cl - zu), lz2 = cc_arr(fit$cl - 2 * zu),
    tests = tests_out, tests_on = cc_arr(par$tests), excluded = cc_arr(pts(excl)), exclude_iterations = iterations,
    constants = cc_constants()
  )
  # per-row data in complete-row order: the row position, y and the point that row belongs to
  pt_of_row <- integer(N); for (j in seq_len(nu)) pt_of_row[urows[[j]]] <- j - 1L
  res$row_data <- list(id = cc_arr(rid - 1L), y = cc_arr(yv[rid]), point = cc_arr(pt_of_row[rid]))
  if (chart %in% c("imr", "xbar_r", "xbar_s")) {
    res$secondary <- list(kind = if (chart == "imr") "mr" else if (chart == "xbar_r") "r" else "s",
      label = if (chart == "imr") "Moving Range" else if (chart == "xbar_r") "Range" else "Standard Deviation",
      stat = cc_arr(fit$stat2), center = cc_arr(fit$cl2), ucl = cc_arr(fit$ucl2), lcl = cc_arr(fit$lcl2), violations = cc_arr(pts(fl$secondary)))
  }
  if (chart == "levey_jennings") res$westgard <- west_out
  if (chart == "ewma") res$ewma <- list(lambda = lambda, L = k, signals = cc_arr(pts(fl$signals)), z = cc_arr(fit$ew))
  if (chart == "cusum") res$cusum <- list(k = ck, h = ch, target_units = "sigma", plus = cc_arr(fit$cp), minus = cc_arr(fit$cm), n_plus = cc_arr(fit$np), n_minus = cc_arr(fit$nm), signals = cc_arr(pts(fl$signals)))
  # phase table and capability
  phs <- vector("list", length(U$phase_levels))
  for (p in seq_along(U$phase_levels)) {
    ids <- which(U$phase == p); ph <- fit$phases[[p]]
    at <- if (chart == "ewma") ids[length(ids)] else ids[1]   # EWMA limits widen from the start; report the last ones
    ph$ucl <- fit$ucl[at]; ph$lcl <- fit$lcl[at]; ph$end <- ids[length(ids)] - 1L
    ph$balanced <- length(unique(U$n[ids])) == 1
    phs[[p]] <- ph
  }
  res$phases <- phs
  last <- phs[[length(phs)]]
  res$center_value <- last$center; res$sigma_value <- last$sigma
  if (want_cap) {
    if (attribute) res$capability <- list(message = "capability applies to measurement charts, not to p, np, c or u charts")
    else {
      cp <- par; cp$lsl <- numarg(A("lsl")); cp$usl <- numarg(A("usl")); cp$target <- numarg(A("target")); cp$level <- level
      res$capability <- list(phases = lapply(seq_along(U$phase_levels), function(p) {
        ids <- which(U$phase == p); x <- yv[unlist(urows[ids])]
        c(list(phase = U$phase_levels[p]), cc_capability(x, fit$phases[[p]]$sigma_within, cp))
      }))
    }
  }
  res
}
