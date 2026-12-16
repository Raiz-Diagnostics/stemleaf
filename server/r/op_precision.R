# Stemleaf: Precision study (nested random-effects ANOVA by the method of moments).
# Called by tools/precision.mjs as op "precision"; the JavaScript port is ui/kit-r-precision.js and r/compare.mjs precision
# proves the two agree. A second op, "precision_nlme_reference", fits the balanced design with nlme::lme (REML) so the harness
# also holds the method of moments against a mixed-model fit (balanced data with no negative component: the two coincide).
#   args: y (result), sample (nominal or null: one report per level), day, run (nullable), site (nullable, above day),
#         conf_level (default 0.95), verify_alpha (default 0.05), claim_repeatability_sd, claim_repeatability_cv (percent),
#         claim_within_lab_sd, claim_within_lab_cv (percent)
# Method per report (complete rows only):
#   * Hierarchy site > day > run > replicate (site and run optional). A factor with as many groups as its parent (for example
#     one run per day) cannot be separated from the parent: it is dropped and named in the notes.
#   * Hierarchical (sequential) sums of squares and mean squares; expected mean squares by Searle's coefficients for
#     unbalanced hierarchical data (the same coefficients as op_variability); the components are the solution of the
#     triangular system, so each is a fixed linear combination of the mean squares. Negative components are set to 0 and flagged.
#   * Repeatability variance = the within-run mean square (df n minus number of runs). Within-laboratory variance =
#     repeatability + between-run + between-day (site excluded). Reproducibility = within-laboratory + between-site.
#   * Satterthwaite degrees of freedom: for a variance V = sum c_k MS_k the df is V^2 / sum((c_k MS_k)^2 / df_k); a negative
#     component set to 0 drops out of the combination. With df below 1 no limits are computed. Confidence limits for an SD: sqrt(df V / qchisq(1 - a/2, df)) and
#     sqrt(df V / qchisq(a/2, df)). CV = 100 SD / |mean|, its limits divide the SD limits by the mean (mean treated as fixed).
#   * Verification against a claim: limit = claim * sqrt(qchisq(1 - verify_alpha, df) / df), the upper verification limit;
#     the estimate passes when it does not exceed the limit (an SD claim compares SDs, a CV claim compares CVs).

pr_levels <- function(v) {
  u <- unique(v[!is.na(v)])
  if (length(u) && all(!is.na(suppressWarnings(as.numeric(u))))) u[order(as.numeric(u))] else sort(u, method = "radix")
}
pr_fin <- function(x) if (length(x) == 1 && is.finite(x)) x else NA_real_

# Group ids by prefix: id[[1]] is the whole sample, id[[i + 1]] the groups of the first i factors (numbered in factor order).
pr_ids <- function(codes, n) {
  k <- length(codes); id <- vector("list", k + 1); id[[1]] <- rep(1L, n)
  if (k > 0) {
    mat <- do.call(cbind, codes); ord <- do.call(order, lapply(seq_len(k), function(j) mat[, j]))
    for (i in seq_len(k)) { key <- do.call(paste, c(lapply(seq_len(i), function(j) mat[, j]), sep = "|")); id[[i + 1]] <- match(key, unique(key[ord])) }
  }
  id
}

# Satterthwaite degrees of freedom of the linear combination sum(coef * msv) with variance estimate v.
pr_sat <- function(coef, msv, dfv, v) {
  tt <- coef * msv; den <- sum(tt^2 / dfv); num <- sum(tt)^2
  if (is.finite(v) && v > 0 && is.finite(den) && den > 0 && num > 0) num / den else NA_real_
}

pr_stat_row <- function(key, label, type, factor, raw, v, df, mean_y, a) {
  sdv <- sqrt(v)
  cv <- if (is.finite(mean_y) && mean_y != 0) 100 * sdv / abs(mean_y) else NA_real_
  lo <- NA_real_; hi <- NA_real_
  if (is.finite(df) && df >= 1 && v > 0) {
    lo <- sqrt(df * v / qchisq(1 - (1 - a$conf_level) / 2, df)); hi <- sqrt(df * v / qchisq((1 - a$conf_level) / 2, df))
  }
  mm <- if (is.finite(mean_y) && mean_y != 0) 100 / abs(mean_y) else NA_real_
  list(key = key, label = label, type = type, factor = factor, raw = raw, variance = v, std_dev = sdv, cv = cv, df = df,
       sd_lower = lo, sd_upper = hi, cv_lower = lo * mm, cv_upper = hi * mm, negative = is.finite(raw) && raw < 0)
}

pr_report <- function(y0, F0, row0, fnames, roles, level, n_rows, a) {
  ok <- !is.na(y0); for (f in F0) ok <- ok & !is.na(f) & f != ""
  y <- y0[ok]; n <- length(y); row <- row0[ok]
  out <- list(y = a$yname, level = level, n_rows = n_rows, n = n)
  if (n < 4) { out$message <- sprintf("needs at least 4 complete results (found %d)", n); return(out) }
  kk <- length(F0)
  lev <- lapply(F0, function(f) pr_levels(f[ok]))
  codes <- lapply(seq_len(kk), function(j) match(F0[[j]][ok], lev[[j]]))
  id0 <- pr_ids(codes, n); m0 <- vapply(id0, max, 1L)
  keep <- vapply(seq_len(kk), function(i) m0[i + 1] > m0[i], TRUE)
  dropped <- fnames[!keep]
  fac <- fnames[keep]; rol <- roles[keep]; codes <- codes[keep]; lev <- lev[keep]
  K <- length(fac)
  id <- pr_ids(codes, n)
  nn <- lapply(id, tabulate); mu <- lapply(seq_len(K + 1), function(l) rowsum(y, id[[l]])[, 1] / nn[[l]])
  m <- vapply(nn, length, 1L)
  out$factors <- as.list(fac); out$roles <- as.list(rol); out$dropped <- as.list(dropped)
  if (n - m[K + 1] <= 0) { out$message <- "no replicates: every run holds a single result, so repeatability cannot be estimated"; return(out) }
  fr <- lapply(seq_len(K), function(i) match(seq_len(m[i + 1]), id[[i + 1]]))
  par <- lapply(seq_len(K), function(i) id[[i]][fr[[i]]])
  ss <- vapply(seq_len(K), function(i) sum(nn[[i + 1]] * (mu[[i + 1]] - mu[[i]][par[[i]]])^2), 1)
  df <- vapply(seq_len(K), function(i) as.numeric(m[i + 1] - m[i]), 1)
  sse <- sum((y - mu[[K + 1]][id[[K + 1]]])^2); dfe <- as.numeric(n - m[K + 1])
  mse <- sse / dfe; ms <- if (K > 0) ss / df else numeric(0)
  msv <- c(ms, mse); dfv <- c(df, dfe)
  A <- matrix(0, K, K)
  for (i in seq_len(K)) {
    npar <- nn[[i]][par[[i]]]; nu <- nn[[i + 1]]
    for (j in i:K) {
      cw <- if (j == i) rep(1, m[i + 1]) else rowsum((nn[[j + 1]] / nn[[i + 1]][id[[i + 1]][fr[[j]]]])^2, id[[i + 1]][fr[[j]]])[, 1]
      A[i, j] <- sum(nu * (1 - nu / npar) * cw) / df[i]
    }
  }
  # raw[i] = sum_q C[i, q] * msv[q]: the component as a fixed linear combination of the mean squares (the last column is the within-run MS)
  C <- matrix(0, K, K + 1)
  if (K > 0) for (i in K:1) {
    e <- numeric(K + 1); e[i] <- 1; e[K + 1] <- -1
    if (i < K) for (j in (i + 1):K) e <- e - A[i, j] * C[j, ]
    C[i, ] <- e / A[i, i]
  }
  raw <- numeric(K)
  for (i in seq_len(K)) { s <- 0; for (q in seq_len(K + 1)) s <- s + C[i, q] * msv[q]; raw[i] <- s }
  bounded <- pmax(0, raw)
  mean_y <- sum(y) / n
  tot <- sum(bounded) + mse
  er <- numeric(K + 1); er[K + 1] <- 1
  rows <- list()
  rows[[1]] <- pr_stat_row("repeatability", "Repeatability", "component", "", mse, mse, dfe, mean_y, a)
  rows[[1]]$percent_of_total <- 100 * mse / tot
  # components inner to outer (run, day, site) so the table reads from repeatability outward
  for (i in rev(seq_len(K))) {
    v <- bounded[i]; co <- if (raw[i] > 0) C[i, ] else rep(0, K + 1)
    r1 <- pr_stat_row(rol[i], paste("Between", fac[i]), "component", fac[i], raw[i], v, pr_sat(co, msv, dfv, v), mean_y, a)
    r1$percent_of_total <- 100 * v / tot
    rows[[length(rows) + 1]] <- r1
  }
  comb <- function(sel) {
    co <- er; v <- mse
    for (i in seq_len(K)) if (sel[i] && raw[i] > 0) { co <- co + C[i, ]; v <- v + bounded[i] }
    list(v = v, df = pr_sat(co, msv, dfv, v))
  }
  w <- comb(rol != "site")
  rw <- pr_stat_row("within_lab", "Within-laboratory", "combined", "", NA_real_, w$v, w$df, mean_y, a); rw$percent_of_total <- 100 * w$v / tot
  rows[[length(rows) + 1]] <- rw
  if (any(rol == "site")) {
    tt <- comb(rep(TRUE, K))
    rt <- pr_stat_row("reproducibility", "Reproducibility (with site)", "combined", "", NA_real_, tt$v, tt$df, mean_y, a); rt$percent_of_total <- 100
    rows[[length(rows) + 1]] <- rt
  }
  # verification against claims: upper verification limit = claim * sqrt(qchisq(1 - alpha, df) / df)
  ver <- list()
  addv <- function(key, label, basis, claim, rowi) {
    r1 <- rows[[rowi]]; obs <- if (basis == "sd") r1$std_dev else r1$cv
    fct <- if (is.finite(r1$df) && r1$df >= 1) sqrt(qchisq(1 - a$verify_alpha, r1$df) / r1$df) else NA_real_
    lim <- claim * fct
    ver[[length(ver) + 1]] <<- list(key = key, label = label, basis = basis, claim = claim, observed = pr_fin(obs), df = r1$df, factor = fct, limit = lim,
                                    pass = if (is.na(obs) || is.na(lim)) NA else obs <= lim)
  }
  wi <- which(vapply(rows, function(r) r$key == "within_lab", TRUE))
  if (!is.null(a$claim_repeatability_sd)) addv("repeatability", "Repeatability SD", "sd", a$claim_repeatability_sd, 1)
  if (!is.null(a$claim_repeatability_cv)) addv("repeatability", "Repeatability CV (%)", "cv", a$claim_repeatability_cv, 1)
  if (!is.null(a$claim_within_lab_sd)) addv("within_lab", "Within-laboratory SD", "sd", a$claim_within_lab_sd, wi)
  if (!is.null(a$claim_within_lab_cv)) addv("within_lab", "Within-laboratory CV (%)", "cv", a$claim_within_lab_cv, wi)
  # the ANOVA table
  lab <- function(i) paste0(fac[i], if (i > 1) paste0("[", paste(fac[seq_len(i - 1)], collapse = ","), "]") else "")
  anova <- lapply(seq_len(K), function(i) {
    ems <- list(); for (j in seq_len(K)) if (A[i, j] != 0) ems[[length(ems) + 1]] <- list(component = fac[j], coefficient = A[i, j])
    ems[[length(ems) + 1]] <- list(component = "Repeatability", coefficient = 1)
    list(source = lab(i), df = df[i], ss = ss[i], ms = ms[i], ems = ems)
  })
  anova[[K + 1]] <- list(source = "Within run", df = dfe, ss = sse, ms = mse)
  anova[[K + 2]] <- list(source = "Total", df = n - 1, ss = sum((y - mean_y)^2))
  notes <- list()
  if (length(dropped)) notes[[length(notes) + 1]] <- paste0("no replication at ", paste(dropped, collapse = ", "), ": it has one group per group of the factor above it, so it cannot be separated from that factor and is not estimated")
  if (any(raw < 0)) notes[[length(notes) + 1]] <- paste0("negative estimate set to 0 for ", paste(fac[raw < 0], collapse = ", "), " (the raw estimate is in the raw column); its confidence limits are not defined")
  lowdf <- vapply(rows, function(r) is.finite(r$df) && r$df < 1, TRUE)
  if (any(lowdf)) notes[[length(notes) + 1]] <- paste0("the Satterthwaite degrees of freedom of ", paste(vapply(rows[lowdf], function(r) r$label, ""), collapse = ", "), " are below 1, so its confidence limits are not computed")
  balanced <- all(vapply(seq_len(K + 1), function(l) all(nn[[l]] == nn[[l]][1]), TRUE))
  if (!balanced) notes[[length(notes) + 1]] <- "unbalanced design: coefficients are Searle's for hierarchical data and the degrees of freedom are Satterthwaite approximations"
  if (K == 0) notes[[length(notes) + 1]] <- "only repeatability can be estimated: this sample has a single day (and run)"
  # cells (innermost groups), group means at every level, points
  ncell <- m[K + 1]
  cells_first <- match(seq_len(ncell), id[[K + 1]]); cn <- nn[[K + 1]]; cm <- mu[[K + 1]]
  css <- rowsum((y - cm[id[[K + 1]]])^2, id[[K + 1]])[, 1]
  cells <- lapply(seq_len(ncell), function(c) {
    r <- cells_first[c]
    list(cell = c - 1L, labels = as.list(vapply(seq_len(K), function(j) lev[[j]][codes[[j]][r]], "")), n = cn[c], mean = cm[c],
         sd = if (cn[c] > 1) sqrt(css[c] / (cn[c] - 1)) else NA_real_)
  })
  groups <- lapply(seq_len(K), function(i) {
    fi <- match(seq_len(m[i + 1]), id[[i + 1]])
    list(level = i, factor = fac[i], role = rol[i], groups = lapply(seq_len(m[i + 1]), function(g) list(labels = as.list(vapply(seq_len(i), function(j) lev[[j]][codes[[j]][fi[g]]], "")), n = nn[[i + 1]][g], mean = mu[[i + 1]][g],
      cells = as.list(sort(unique(id[[K + 1]][id[[i + 1]] == g])) - 1L))))
  })
  out$n_cells <- ncell; out$n_groups <- as.list(m[-1]); out$mean <- mean_y; out$balanced <- balanced
  out$conf_level <- a$conf_level
  out$rows <- rows; out$verify <- ver; out$anova <- anova; out$notes <- notes
  out$cells <- cells; out$groups <- groups
  out$points <- list(y = I(as.numeric(y)), cell = I(as.integer(id[[K + 1]] - 1L)), row = I(as.integer(row)))
  out
}

pr_args <- function(args) {
  num1 <- function(v, d) if (is.null(v)) d else as.numeric(v)
  pos <- function(v, nm) { if (is.null(v)) return(NULL); v <- as.numeric(v); if (!is.finite(v) || v <= 0) stop(paste0(nm, " must be positive")); v }
  a <- list(conf_level = num1(args$conf_level, 0.95), verify_alpha = num1(args$verify_alpha, 0.05))
  a["claim_repeatability_sd"] <- list(pos(args$claim_repeatability_sd, "claim_repeatability_sd"))
  a["claim_repeatability_cv"] <- list(pos(args$claim_repeatability_cv, "claim_repeatability_cv"))
  a["claim_within_lab_sd"] <- list(pos(args$claim_within_lab_sd, "claim_within_lab_sd"))
  a["claim_within_lab_cv"] <- list(pos(args$claim_within_lab_cv, "claim_within_lab_cv"))
  if (!is.finite(a$conf_level) || a$conf_level < 0.5 || a$conf_level > 0.999) stop("conf_level must be between 0.5 and 0.999")
  if (!is.finite(a$verify_alpha) || a$verify_alpha < 0.001 || a$verify_alpha > 0.5) stop("verify_alpha must be between 0.001 and 0.5")
  a
}

op_precision <- function(cols, args) {
  a <- pr_args(args)
  nz <- function(v) if (is.null(v) || identical(v, "")) NULL else as.character(v)
  yn <- nz(args$y); dn <- nz(args$day); rn <- nz(args$run); sn <- nz(args$site); by <- nz(args$sample)
  if (is.null(yn) || is.null(dn)) stop("y (the result) and day are required")
  used <- c(yn, sn, dn, rn, by)
  if (anyDuplicated(used)) stop("y, sample, site, day and run must be different columns")
  if (!is_numeric_col(cols[[yn]])) stop(paste0("'", yn, "' is not numeric; Precision needs a continuous result column"))
  a$yname <- yn
  y <- num(cols[[yn]]); row <- seq_along(y) - 1L
  fn <- c(sn, dn, rn); roles <- c(if (!is.null(sn)) "site", "day", if (!is.null(rn)) "run")
  Fl <- lapply(fn, function(f) chr(cols[[f]]))
  g <- if (is.null(by)) NULL else chr(cols[[by]])
  levels_by <- if (is.null(by)) NA_character_ else pr_levels(g[!is.na(g) & g != ""])
  if (!is.null(by) && !length(levels_by)) stop(sprintf("'%s' has no non-missing levels", by))
  reports <- list()
  for (lv in levels_by) {
    sel <- if (is.null(by)) rep(TRUE, length(y)) else (!is.na(g) & g == lv)
    reports[[length(reports) + 1]] <- pr_report(y[sel], lapply(Fl, function(f) f[sel]), row[sel], fn, roles, if (is.null(by)) NULL else lv, sum(sel), a)
  }
  good <- Filter(function(r) is.null(r$message), reports)
  if (!length(good)) stop(reports[[1]]$message)
  nn1 <- function(v) if (is.null(v)) NA_real_ else v
  list(kind = "precision", y = yn, sample = by, site = sn, day = dn, run = rn, conf_level = a$conf_level, verify_alpha = a$verify_alpha,
       claims = list(repeatability_sd = nn1(a$claim_repeatability_sd), repeatability_cv = nn1(a$claim_repeatability_cv),
                     within_lab_sd = nn1(a$claim_within_lab_sd), within_lab_cv = nn1(a$claim_within_lab_cv)),
       reports = reports, n = good[[1]]$n)
}

# Test-only: the balanced nested design by nlme::lme (REML), for the harness. Returns the standard deviations nlme
# estimates, outer to inner, then the residual (repeatability).
op_precision_nlme_reference <- function(cols, args) {
  suppressPackageStartupMessages(library(nlme))
  nz <- function(v) if (is.null(v) || identical(v, "")) NULL else as.character(v)
  y <- num(cols[[args$y]]); d <- chr(cols[[args$day]]); r <- nz(args$run); s <- nz(args$site)
  df <- data.frame(y = y, day = d, stringsAsFactors = TRUE)
  if (!is.null(r)) df$run <- chr(cols[[r]])
  if (!is.null(s)) df$site <- chr(cols[[s]])
  fx <- c(if (!is.null(s)) "site", "day", if (!is.null(r)) "run")
  fit <- lme(y ~ 1, random = as.formula(paste("~ 1 |", paste(fx, collapse = "/"))), data = df, method = "REML", control = lmeControl(msMaxIter = 500, tolerance = 1e-12, msTol = 1e-12))
  vc <- suppressWarnings(as.numeric(VarCorr(fit)[, "StdDev"])); vc <- vc[!is.na(vc)]
  list(kind = "precision_nlme_reference", sd = I(vc), factors = I(fx))
}
