# Stemleaf: Variability / Attribute Gauge Chart.
# One op, "variability": cell statistics, group means at every level, the chart's point data, variance components by the
# EMS (expected mean squares) method for the nested, crossed, crossed-then-nested and nested-then-crossed models, Gauge R&R
# (AIAG, EMS based) and heterogeneity of variance tests. Everything is computed by hand (hierarchical sums of squares,
# inclusion-exclusion for crossed terms, a small Gaussian elimination) so ui/kit-r-variability.js can repeat it exactly.

vr_levels <- function(v) {
  u <- unique(v[!is.na(v)])
  if (length(u) && all(!is.na(suppressWarnings(as.numeric(u))))) u[order(as.numeric(u))] else sort(u, method = "radix")
}
vr_fin <- function(x) if (length(x) == 1 && is.finite(x)) x else NA_real_
vr_p <- function(f, d1, d2) if (is.finite(f) && d1 > 0 && d2 > 0) pf(f, d1, d2, lower.tail = FALSE) else NA_real_
vr_bits <- function(mask, k) bitwAnd(mask, 2^(0:(k - 1))) > 0

# Gaussian elimination with partial pivoting (first largest pivot wins ties); A is n x n, b a vector.
vr_solve <- function(A, b) {
  n <- length(b)
  for (c in seq_len(n)) {
    piv <- c
    if (c < n) for (r in (c + 1):n) if (abs(A[r, c]) > abs(A[piv, c])) piv <- r
    if (abs(A[piv, c]) == 0) stop("the variance components are not estimable (singular system)")
    if (piv != c) { tmp <- A[c, ]; A[c, ] <- A[piv, ]; A[piv, ] <- tmp; t2 <- b[c]; b[c] <- b[piv]; b[piv] <- t2 }
    if (c < n) for (r in (c + 1):n) {
      f <- A[r, c] / A[c, c]
      if (f != 0) { for (j in c:n) A[r, j] <- A[r, j] - f * A[c, j]; b[r] <- b[r] - f * b[c] }
    }
  }
  x <- numeric(n)
  for (i in n:1) { s <- b[i]; if (i < n) for (j in (i + 1):n) s <- s - A[i, j] * x[j]; x[i] <- s / A[i, i] }
  x
}

# Sums of squares of every crossed term of a factorial (bit mask S: factor j is bit 2^(j-1)), by inclusion-exclusion over
# the marginal sums n * mean^2 of the centered response. Valid for balanced data only.
vr_cross_ss <- function(y, codes) {
  k <- length(codes); n <- length(y); y0 <- y - mean(y)
  L <- vapply(codes, function(v) as.numeric(max(v)), 1)
  ssm <- numeric(2^k); ssm[1] <- n * mean(y0)^2
  for (T in seq_len(2^k - 1)) {
    idx <- which(vr_bits(T, k))
    key <- do.call(paste, c(lapply(idx, function(j) codes[[j]]), sep = "|"))
    id <- match(key, unique(key)); cn <- tabulate(id); rs <- rowsum(y0, id)[, 1]
    ssm[T + 1] <- sum(cn * (rs / cn)^2)
  }
  ss <- numeric(2^k - 1); df <- numeric(2^k - 1)
  for (S in seq_len(2^k - 1)) {
    s <- 0
    for (T in 0:S) if (bitwAnd(T, S) == T) { sg <- if ((sum(vr_bits(S, k)) - sum(vr_bits(T, k))) %% 2 == 0) 1 else -1; s <- s + sg * ssm[T + 1] }
    ss[S] <- s; df[S] <- prod(L[vr_bits(S, k)] - 1)
  }
  key <- do.call(paste, c(codes, sep = "|")); cn <- tabulate(match(key, unique(key)))
  list(ss = ss, df = df, L = L, n = n, sst = sum(y0^2), ssm_full = ssm[2^k], balanced = length(cn) == prod(L) && all(cn == cn[1]), nrep = cn[1])
}

vr_label <- function(focus, parent, fac) {
  k <- length(fac)
  s <- paste(fac[vr_bits(focus, k)], collapse = "*")
  if (parent > 0) s <- paste0(s, "[", paste(fac[vr_bits(parent, k)], collapse = ","), "]")
  s
}

# The effects of a crossed or mixed model: list(name, groups = crossed terms that make up the effect, cell = factors that index its units).
vr_effects <- function(model, k, fac) {
  bit <- function(j) 2^(j - 1); low <- function(j) 2^j - 1
  eff <- list(); add <- function(name, groups, cell) eff[[length(eff) + 1]] <<- list(name = name, groups = groups, cell = cell)
  addcross <- function(mask) add(vr_label(mask, 0, fac), mask, mask)
  addnest <- function(i) { gr <- Filter(function(S) bitwAnd(S, bit(i)) > 0, seq_len(low(i))); add(vr_label(bit(i), low(i - 1), fac), gr, low(i)) }
  if (model == "crossed" || (k == 2 && model == "crossed_then_nested")) { for (S in seq_len(2^k - 1)) addcross(S) }
  else if (model == "crossed_then_nested") { for (S in 1:3) addcross(S); for (i in 3:k) addnest(i) }
  else if (model == "nested_then_crossed") {
    addcross(1); add(vr_label(bit(2), 1, fac), c(2, 3), 3)
    for (Rm in 4 * seq_len(2^(k - 2) - 1)) {
      add(vr_label(Rm, 0, fac), Rm, Rm); add(vr_label(Rm + 1, 0, fac), Rm + 1, Rm + 1)
      add(vr_label(Rm + 2, 1, fac), c(Rm + 2, Rm + 3), Rm + 3)
    }
  }
  eff
}

vr_crossed_vc <- function(y, codes, fac, model) {
  k <- length(codes); cs <- vr_cross_ss(y, codes)
  if (!cs$balanced) stop("the crossed models need balanced data (every combination of the factors present with the same number of observations); use the nested model for unbalanced data")
  N <- cs$n; full <- 2^k - 1; Lp <- prod(cs$L)
  eff <- vr_effects(model, k, fac)
  note <- NULL
  if (cs$nrep > 1) { sse <- cs$sst - cs$ssm_full; dfe <- N - Lp }
  else {
    j <- which(vapply(eff, function(e) e$cell == full, TRUE))
    if (!length(j)) stop("no replication: the model cannot separate the residual")
    sse <- sum(cs$ss[eff[[j]]$groups]); dfe <- sum(cs$df[eff[[j]]$groups]); note <- paste0("one observation per cell: the highest effect (", eff[[j]]$name, ") is the residual (Within)")
    eff <- eff[-j]
  }
  if (dfe <= 0 || !length(eff)) stop("not enough replication to estimate the residual")
  E <- length(eff); mse <- sse / dfe
  ss <- vapply(eff, function(e) sum(cs$ss[e$groups]), 1); df <- vapply(eff, function(e) sum(cs$df[e$groups]), 1)
  if (any(df <= 0)) stop(paste0("effect ", eff[[which(df <= 0)[1]]]$name, " has no degrees of freedom (a factor with a single level)"))
  ms <- ss / df
  A <- matrix(0, E, E)
  for (f in seq_len(E)) for (e in seq_len(E)) {
    ne <- N / prod(cs$L[vr_bits(eff[[e]]$cell, k)])
    inside <- eff[[f]]$groups[bitwAnd(eff[[f]]$groups, eff[[e]]$cell) == eff[[f]]$groups]
    A[f, e] <- ne * sum(cs$df[inside]) / df[f]
  }
  raw <- vr_solve(A, ms - mse)
  den <- vapply(seq_len(E), function(f) {
    oth <- seq_len(E)[-f]
    for (g in c(oth, 0)) {
      rowg <- if (g == 0) rep(0, E) else A[g, ]
      if (all(abs(rowg[oth] - A[f, oth]) <= 1e-9 * pmax(1, abs(A[f, oth]))) && abs(rowg[f]) <= 1e-12) return(as.numeric(g))
    }
    NA_real_
  }, 1)
  list(names = vapply(eff, function(e) e$name, ""), df = df, ss = ss, ms = ms, raw = raw, A = A, mse = mse, dfe = dfe, sse = sse, den = den, note = note, balanced = TRUE)
}

vr_nested_vc <- function(y, codes, fac) {
  k <- length(codes); n <- length(y)
  mat <- do.call(cbind, codes); ord <- do.call(order, lapply(seq_len(k), function(j) mat[, j]))
  id <- vector("list", k + 1); id[[1]] <- rep(1L, n)
  for (i in seq_len(k)) { key <- do.call(paste, c(lapply(seq_len(i), function(j) mat[, j]), sep = "|")); id[[i + 1]] <- match(key, unique(key[ord])) }
  nn <- lapply(id, tabulate); mu <- lapply(seq_len(k + 1), function(l) rowsum(y, id[[l]])[, 1] / nn[[l]])
  m <- vapply(nn, length, 1L)
  fr <- lapply(seq_len(k), function(i) match(seq_len(m[i + 1]), id[[i + 1]]))
  par <- lapply(seq_len(k), function(i) id[[i]][fr[[i]]])
  ss <- vapply(seq_len(k), function(i) sum(nn[[i + 1]] * (mu[[i + 1]] - mu[[i]][par[[i]]])^2), 1)
  df <- vapply(seq_len(k), function(i) as.numeric(m[i + 1] - m[i]), 1)
  sse <- sum((y - mu[[k + 1]][id[[k + 1]]])^2); dfe <- as.numeric(n - m[k + 1]); note <- NULL
  K <- k
  if (dfe == 0) { K <- k - 1; sse <- ss[k]; dfe <- df[k]; note <- paste0("one observation per cell: the innermost factor (", fac[k], ") is the residual (Within)") }
  if (K < 1 || dfe <= 0) stop("not enough replication to estimate the residual")
  if (any(df[seq_len(K)] <= 0)) stop(paste0("factor ", fac[which(df[seq_len(K)] <= 0)[1]], " has a single level within every level of the factors before it"))
  mse <- sse / dfe; ms <- ss[seq_len(K)] / df[seq_len(K)]
  A <- matrix(0, K, K)
  for (i in seq_len(K)) {
    npar <- nn[[i]][par[[i]]]; nu <- nn[[i + 1]]
    for (j in i:K) {
      cw <- if (j == i) rep(1, m[i + 1]) else rowsum((nn[[j + 1]] / nn[[i + 1]][id[[i + 1]][fr[[j]]]])^2, id[[i + 1]][fr[[j]]])[, 1]
      A[i, j] <- sum(nu * (1 - nu / npar) * cw) / df[i]
    }
  }
  raw <- numeric(K)
  for (i in K:1) { s <- ms[i] - mse; if (i < K) for (j in (i + 1):K) s <- s - A[i, j] * raw[j]; raw[i] <- s / A[i, i] }
  names <- vapply(seq_len(K), function(i) vr_label(2^(i - 1), 2^(i - 1) - 1, fac), "")
  balanced <- all(vapply(seq_len(k + 1), function(l) all(nn[[l]] == nn[[l]][1]), TRUE))
  den <- c(seq_len(K)[-1], 0)
  list(names = names, df = df[seq_len(K)], ss = ss[seq_len(K)], ms = ms, raw = raw, A = A, mse = mse, dfe = dfe, sse = sse, den = den, note = note, balanced = balanced)
}

vr_vc_report <- function(vc, y, model, requested, nested) {
  E <- length(vc$names); bounded <- pmax(0, vc$raw); wv <- vc$mse; tot <- sum(bounded) + wv
  rows <- lapply(seq_len(E), function(i) list(component = vc$names[i], df = vc$df[i], ss = vc$ss[i], ms = vc$ms[i], raw = vc$raw[i],
                                               variance = bounded[i], percent_of_total = 100 * bounded[i] / tot, std_dev = sqrt(bounded[i])))
  rows[[E + 1]] <- list(component = "Within", df = vc$dfe, ss = vc$sse, ms = vc$mse, raw = wv, variance = wv, percent_of_total = 100 * wv / tot, std_dev = sqrt(wv))
  anova <- lapply(seq_len(E), function(i) {
    g <- vc$den[i]; f <- if (is.na(g)) NA_real_ else vc$ms[i] / (if (g == 0) vc$mse else vc$ms[g]); d2 <- if (is.na(g)) NA_real_ else if (g == 0) vc$dfe else vc$df[g]
    coefs <- list(); for (j in seq_len(E)) if (vc$A[i, j] != 0) coefs[[length(coefs) + 1]] <- list(component = vc$names[j], coefficient = vc$A[i, j])
    coefs[[length(coefs) + 1]] <- list(component = "Within", coefficient = 1)
    list(source = vc$names[i], df = vc$df[i], ss = vc$ss[i], ms = vc$ms[i], f_ratio = vr_fin(f), df_den = vr_fin(d2),
         prob_f = if (is.na(f)) NA_real_ else vr_p(f, vc$df[i], d2), denominator = if (is.na(g)) NULL else if (g == 0) "Within" else vc$names[g], ems = coefs)
  })
  anova[[E + 1]] <- list(source = "Within", df = vc$dfe, ss = vc$sse, ms = vc$mse)
  anova[[E + 2]] <- list(source = "Total", df = length(y) - 1, ss = sum((y - mean(y))^2))
  notes <- list(); if (!is.null(vc$note)) notes[[1]] <- vc$note
  if (any(vc$raw < 0)) notes[[length(notes) + 1]] <- "negative estimates are reported as 0 (the raw estimate is kept in the raw column)"
  if (nested && !vc$balanced) notes[[length(notes) + 1]] <- "unbalanced design: coefficients are Searle's for hierarchical data; F ratios use the next level as denominator and are approximate"
  list(model = requested, model_used = model, method = "EMS", balanced = vc$balanced, rows = rows, total = list(variance = tot, std_dev = sqrt(tot)), anova = anova, notes = notes)
}

vr_gauge <- function(y, part, oper, pname, oname, args) {
  cs <- vr_cross_ss(y, list(part, oper))
  p <- cs$L[1]; o <- cs$L[2]
  if (p < 2 || o < 2) stop("Gauge R&R needs at least 2 parts and 2 operators")
  if (!cs$balanced) stop("Gauge R&R needs the same number of replicates in every part by operator cell")
  r <- cs$nrep; if (r < 2) stop("Gauge R&R needs at least 2 replicates per part by operator cell")
  dfp <- p - 1; dfo <- o - 1; dfpo <- dfp * dfo; dfe <- p * o * (r - 1)
  ssp <- cs$ss[1]; sso <- cs$ss[2]; sspo <- cs$ss[3]; sse <- cs$sst - cs$ssm_full
  msp <- ssp / dfp; mso <- sso / dfo; mspo <- sspo / dfpo; mse <- sse / dfe
  f_po <- mspo / mse; p_po <- vr_p(f_po, dfpo, dfe)
  alpha <- args$interaction_alpha; pooled <- is.numeric(alpha) && length(alpha) == 1 && is.finite(p_po) && p_po > alpha
  if (pooled) { msx <- (sspo + sse) / (dfpo + dfe); rep_v <- msx; inter_raw <- 0 } else { msx <- mspo; rep_v <- mse; inter_raw <- (mspo - mse) / r }
  oper_raw <- (mso - msx) / (p * r); part_raw <- (msp - msx) / (o * r)
  oper_v <- max(0, oper_raw); inter_v <- max(0, inter_raw); part_v <- max(0, part_raw)
  repro <- oper_v + inter_v; grr <- rep_v + repro; tot <- grr + part_v
  K <- if (is.numeric(args$k_sigma) && args$k_sigma > 0) args$k_sigma else 6
  tol <- if (is.numeric(args$tolerance) && args$tolerance > 0) args$tolerance else if (is.numeric(args$lsl) && is.numeric(args$usl) && args$usl > args$lsl) args$usl - args$lsl else NA_real_
  mk <- function(name, v, level) list(source = name, level = level, variance = v, std_dev = sqrt(v), study_variation = K * sqrt(v),
    percent_of_total = 100 * sqrt(v) / sqrt(tot), percent_variance = 100 * v / tot, percent_tolerance = if (is.na(tol)) NA_real_ else 100 * K * sqrt(v) / tol)
  comps <- list(mk("Repeatability", rep_v, 1), mk("Reproducibility", repro, 1), mk(oname, oper_v, 2), mk(paste0(oname, "*", pname), inter_v, 2),
                mk("Gauge R&R", grr, 0), mk("Part-to-Part", part_v, 0), mk("Total Variation", tot, 0))
  anova <- list(
    list(source = pname, df = dfp, ss = ssp, ms = msp, f_ratio = msp / mspo, prob_f = vr_p(msp / mspo, dfp, dfpo)),
    list(source = oname, df = dfo, ss = sso, ms = mso, f_ratio = mso / mspo, prob_f = vr_p(mso / mspo, dfo, dfpo)),
    list(source = paste0(pname, "*", oname), df = dfpo, ss = sspo, ms = mspo, f_ratio = f_po, prob_f = p_po),
    list(source = "Repeatability", df = dfe, ss = sse, ms = mse),
    list(source = "Total", df = cs$n - 1, ss = cs$sst))
  list(part = pname, operator = oname, parts = p, operators = o, replicates = r, k_sigma = K, tolerance = tol, interaction_pooled = pooled,
       components = comps, anova = anova, raw = list(operator = oper_raw, interaction = inter_raw, part = part_raw),
       distinct_categories = if (grr > 0) floor(1.41 * sqrt(part_v) / sqrt(grr)) else NA_real_,
       discrimination_ratio = if (grr > 0) sqrt(2 * part_v / grr + 1) else NA_real_,
       precision_to_tolerance = if (is.na(tol)) NA_real_ else K * sqrt(grr) / tol)
}

vr_het_one <- function(y, g, by) {
  lv <- sort(unique(g)); k <- length(lv); N <- length(y)
  out <- list(by = by, groups = k, tests = list())
  if (k < 2) { out$note <- "needs at least 2 groups"; return(out) }
  if (N - k <= 0) { out$note <- "needs more than one observation per group on average"; return(out) }
  gi <- match(g, lv); ng <- tabulate(gi, k)
  ow <- function(z) {
    zb <- rowsum(z, gi)[, 1] / ng; zm <- sum(z) / N
    ssb <- sum(ng * (zb - zm)^2); ssw <- sum((z - zb[gi])^2)
    f <- (ssb / (k - 1)) / (ssw / (N - k))
    list(statistic = vr_fin(f), df_num = k - 1, df_den = N - k, prob = if (is.finite(f)) vr_p(f, k - 1, N - k) else NA_real_)
  }
  mb <- rowsum(y, gi)[, 1] / ng
  med <- vapply(seq_len(k), function(j) median(y[gi == j]), 1)
  out$tests[[1]] <- c(list(test = "Levene"), ow(abs(y - mb[gi])))
  out$tests[[2]] <- c(list(test = "Brown-Forsythe"), ow(abs(y - med[gi])))
  if (all(ng >= 2)) {
    v <- rowsum((y - mb[gi])^2, gi)[, 1] / (ng - 1)
    if (all(v > 0)) {
      ni <- ng - 1; nt <- sum(ni); vt <- sum(ni * v) / nt
      stat <- (nt * log(vt) - sum(ni * log(v))) / (1 + (sum(1 / ni) - 1 / nt) / (3 * (k - 1)))
      out$tests[[3]] <- list(test = "Bartlett", statistic = stat, df_num = k - 1, df_den = NA_real_, prob = pchisq(stat, k - 1, lower.tail = FALSE))
    }
  }
  out
}

op_variability <- function(cols, args) {
  yname <- args$y; xs <- as.character(unlist(args$x)); xs <- xs[nzchar(xs)]
  part <- if (is.null(args$part) || !nzchar(args$part)) NULL else as.character(args$part)
  fac <- xs; if (!is.null(part) && !(part %in% fac)) fac <- c(fac, part)
  k <- length(fac)
  if (is.null(yname) || !length(cols[[yname]])) return(list(error = "choose a numeric Y column"))
  if (k < 1) return(list(error = "choose at least one X grouping column"))
  if (k > 4) return(list(error = "at most four X grouping columns (including the part column) are supported"))
  if (length(unique(fac)) < k || yname %in% fac) return(list(error = "Y, the X columns and the part must be different columns"))
  if (!is_numeric_col(cols[[yname]])) return(list(error = paste0("Y '", yname, "' must be numeric")))
  y0 <- num(cols[[yname]]); nrows <- length(y0)
  Fv <- lapply(fac, function(f) chr(cols[[f]]))
  ok <- !is.na(y0)
  for (f in Fv) ok <- ok & !is.na(f) & f != ""
  y <- y0[ok]; n <- length(y)
  if (n < 2) return(list(error = "fewer than 2 complete observations"))
  lev <- lapply(Fv, function(f) vr_levels(f[ok]))
  codes <- lapply(seq_len(k), function(j) match(Fv[[j]][ok], lev[[j]]))
  mat <- do.call(cbind, codes); ord <- do.call(order, lapply(seq_len(k), function(j) mat[, j]))
  keyc <- function(i) do.call(paste, c(lapply(seq_len(i), function(j) mat[, j]), sep = "|"))
  idk <- match(keyc(k), unique(keyc(k)[ord])); ncell <- max(idk); nn <- tabulate(idk)
  first <- match(seq_len(ncell), idk)
  cm <- rowsum(y, idk)[, 1] / nn
  css <- rowsum((y - cm[idk])^2, idk)[, 1]
  cmin <- as.numeric(tapply(y, idk, min)); cmax <- as.numeric(tapply(y, idk, max))
  grand <- sum(y) / n
  cells <- lapply(seq_len(ncell), function(c) {
    r <- first[c]; o <- list(cell = c - 1L, labels = as.list(vapply(seq_len(k), function(j) lev[[j]][codes[[j]][r]], "")), n = nn[c], mean = cm[c],
      sd = if (nn[c] > 1) sqrt(css[c] / (nn[c] - 1)) else NA_real_, min = cmin[c], max = cmax[c])
    if (isTRUE(args$box_plots) && nn[c] >= 2) o$box <- box_stats(y[idk == c])
    o })
  groups <- lapply(seq_len(k), function(i) {
    idi <- match(keyc(i), unique(keyc(i)[ord])); ni <- tabulate(idi); fi <- match(seq_len(max(idi)), idi); mi <- rowsum(y, idi)[, 1] / ni
    list(level = i, factor = fac[i], groups = lapply(seq_along(ni), function(g) list(labels = as.list(vapply(seq_len(i), function(j) lev[[j]][codes[[j]][fi[g]]], "")), n = ni[g], mean = mi[g],
      cells = as.list(sort(unique(idk[idi == g])) - 1L))))
  })
  out <- list(kind = "variability", y = yname, factors = as.list(fac), part = part, n = n, n_rows = nrows, n_cells = ncell,
              levels = lapply(lev, as.list), cells = cells, groups = groups, grand_mean = grand,
              pooled_sd = if (n > ncell) sqrt(sum(css) / (n - ncell)) else NA_real_,
              points = list(y = y, cell = idk - 1L, row = which(ok) - 1L))
  if (isTRUE(args$variance_components)) {
    requested <- if (is.null(args$model)) "nested" else as.character(args$model)
    if (!(requested %in% c("nested", "crossed", "crossed_then_nested", "nested_then_crossed"))) return(list(error = paste0("unknown model '", requested, "'; use nested, crossed, crossed_then_nested or nested_then_crossed")))
    # A factor with a single level in these rows (a Data Filter that keeps one site, say) has no variance to estimate: it is left
    # out and the components are estimated from the factors that remain, with a note.
    keep <- which(vapply(lev, length, 1L) > 1L); k2 <- length(keep)
    single <- if (k2 < k) paste0(vapply(setdiff(seq_len(k), keep), function(j) paste0(fac[j], " has a single level in these rows (", lev[[j]][1], ")"), ""), collapse = "; ") else NULL
    if (k2 == 0) {
      out$variance_components_note <- paste0(single, ", so there are no variance components to estimate")
    } else {
      used <- if (k2 == 1) "nested" else if (k2 == 2 && requested == "crossed_then_nested") "crossed" else if (k2 == 2 && requested == "nested_then_crossed") "nested" else requested
      vc <- if (used == "nested") vr_nested_vc(y, codes[keep], fac[keep]) else vr_crossed_vc(y, codes[keep], fac[keep], used)
      rep <- vr_vc_report(vc, y, used, requested, used == "nested")
      if (!is.null(single)) rep$notes <- c(list(paste0(single, ", so it is left out of the variance components")), rep$notes)
      out$variance_components <- rep
    }
  }
  if (isTRUE(args$gauge_rr)) {
    pn <- if (!is.null(part)) part else fac[k]
    on <- if (!is.null(args$operator) && nzchar(args$operator) && args$operator %in% fac) as.character(args$operator) else fac[fac != pn][1]
    if (is.na(on) || on == pn) return(list(error = "Gauge R&R needs a part column and an operator column (two different X columns)"))
    out$gauge_rr <- vr_gauge(y, codes[[match(pn, fac)]], codes[[match(on, fac)]], pn, on, args)
  }
  if (isTRUE(args$heterogeneity_of_variance)) {
    het <- list(vr_het_one(y, idk, if (k == 1) fac[1] else "Cells"))
    if (k > 1) for (j in seq_len(k)) het[[length(het) + 1]] <- vr_het_one(y, codes[[j]], fac[j])
    out$heterogeneity <- het
  }
  sname <- args$standard
  if (!is.null(sname) && nzchar(sname) && !is.null(cols[[sname]])) {
    st <- num(cols[[sname]])[ok]; has <- !is.na(st)
    if (sum(has) >= 1) {
      ux <- sort(unique(st[has]))
      rows <- lapply(ux, function(s) { v <- y[has & st == s]; m <- sum(v) / length(v); sdv <- if (length(v) > 1) sqrt(sum((v - m)^2) / (length(v) - 1)) else NA_real_
        t <- if (length(v) > 1 && sdv > 0) (m - s) / (sdv / sqrt(length(v))) else NA_real_
        list(standard = s, n = length(v), mean = m, std_dev = sdv, bias = m - s, t_ratio = vr_fin(t), prob_t = if (is.na(t)) NA_real_ else 2 * pt(-abs(t), length(v) - 1)) })
      d <- y[has] - st[has]; nd <- length(d); md <- sum(d) / nd; sdd <- if (nd > 1) sqrt(sum((d - md)^2) / (nd - 1)) else NA_real_
      td <- if (nd > 1 && sdd > 0) md / (sdd / sqrt(nd)) else NA_real_
      out$standard <- list(column = sname, rows = rows, overall = list(n = nd, bias = md, std_dev = sdd, t_ratio = vr_fin(td), prob_t = if (is.na(td)) NA_real_ else 2 * pt(-abs(td), nd - 1)))
    }
  }
  out
}
