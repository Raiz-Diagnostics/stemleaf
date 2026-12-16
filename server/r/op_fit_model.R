# Stemleaf: the Fit Model analysis. Standard Least Squares (any mix of continuous and nominal effects) and the
# Nominal Logistic personality for a two-level Y. The JavaScript port is ui/kit-r-fit_model.js; r/compare.mjs fit_model
# proves the two agree (1e-9 relative).
#
# The model matrix is built by hand (no model.matrix, no formula parsing), so R and the port share one definition:
#   Intercept, then every term in the order given. A continuous factor contributes one column (centered on its mean
#   when it appears in a crossed or quadratic term, as Center Polynomials does); a nominal factor with L levels
#   contributes L - 1 columns of effect coding (the same as contr.sum): column l is 1 on level l, -1 on the last
#   level and 0 elsewhere. Levels sort in the C locale (numerically when every level is a number). A term with several
#   factors is the product of its factors' columns, the first factor varying fastest.
# Least squares is a modified Gram-Schmidt QR with one re-orthogonalization, taking columns in order; a column whose
# remaining length falls below 1e-7 of its original length is aliased (estimate 0, reported as Biased) and counts as
# lost degrees of freedom for its term, reported as a singularity. Weights and frequencies enter as w * f.
# Everything else (Effect Tests, LS means, leverage plots, diagnostics) comes from the factor R and (R'R)^-1.
# The logistic personality is iteratively reweighted least squares step by step as glm.fit does it for the binomial
# family (starting values, clamped link, deviance stopping rule at 1e-8, 25 iterations), on the same factorization.

A <- function(v) as.list(v)

fm_sort_levels <- function(s) {
  s <- unique(s); nn <- suppressWarnings(as.numeric(s))
  if (length(s) > 0 && !any(is.na(nn))) s[order(nn)] else sort(s, method = "radix")
}

fm_inv <- function(M) {   # Gauss-Jordan with partial pivoting (first maximum)
  n <- nrow(M); B <- cbind(M, diag(n))
  for (c in seq_len(n)) {
    piv <- c - 1L + which.max(abs(B[c:n, c]))
    if (B[piv, c] == 0) return(NULL)
    if (piv != c) { tmp <- B[c, ]; B[c, ] <- B[piv, ]; B[piv, ] <- tmp }
    B[c, ] <- B[c, ] / B[c, c]
    for (r in seq_len(n)) if (r != c) { f <- B[r, c]; B[r, ] <- B[r, ] - f * B[c, ] }
  }
  B[, (n + 1):(2 * n), drop = FALSE]
}

# Modified Gram-Schmidt on the columns of X (rows already scaled by sqrt(w * f)).
fm_lsq <- function(X, tol = 1e-7) {
  n <- nrow(X); p <- ncol(X)
  Q <- matrix(0, n, p); keep <- logical(p); pos <- integer(p); Rcols <- list(); cfs <- vector("list", p); r <- 0L
  for (j in seq_len(p)) {
    v <- X[, j]; nrm0 <- sqrt(sum(v * v)); cf <- numeric(r)
    if (r > 0) for (pass in 1:2) for (k in seq_len(r)) { cc <- sum(Q[, k] * v); v <- v - cc * Q[, k]; cf[k] <- cf[k] + cc }
    nrm <- sqrt(sum(v * v))
    if (nrm0 > 0 && nrm > tol * nrm0) { r <- r + 1L; Q[, r] <- v / nrm; keep[j] <- TRUE; pos[j] <- r; Rcols[[r]] <- c(cf, nrm) }
    else cfs[[j]] <- cf
  }
  Rk <- matrix(0, r, r); for (k in seq_len(r)) Rk[seq_len(k), k] <- Rcols[[k]]
  list(Q = Q[, seq_len(r), drop = FALSE], R = Rk, keep = keep, pos = pos, r = r, cfs = cfs)
}
fm_backsolve <- function(Rk, b) {
  r <- nrow(Rk); x <- numeric(r)
  for (i in rev(seq_len(r))) { s <- b[i]; if (i < r) for (j in (i + 1):r) s <- s - Rk[i, j] * x[j]; x[i] <- s / Rk[i, i] }
  x
}
fm_rinv <- function(Rk) {   # inverse of an upper-triangular matrix, column by column
  r <- nrow(Rk); out <- matrix(0, r, r)
  for (c in seq_len(r)) { e <- numeric(r); e[c] <- 1; out[, c] <- fm_backsolve(Rk, e) }
  out
}
fm_quad <- function(V, x) max(sum(x * as.numeric(V %*% x)), 0)
fm_crit <- function(k, conf, dfe) if (k == 1) qt(1 - (1 - conf) / 2, dfe) else sqrt(k * qf(conf, k, dfe))

# ---------------------------------------------------------------------------------------------------------------
# Model matrix
# ---------------------------------------------------------------------------------------------------------------
fm_center_label <- function(f, cen) {
  if (cen >= 0) sprintf("(%s-%s)", f, trimws(formatC(cen, digits = 6, format = "g"))) else sprintf("(%s+%s)", f, trimws(formatC(-cen, digits = 6, format = "g")))   # trimws: formatC pads some values (a mean of 12.5 came back as "   12.5")
}
fm_pieces <- function(f, Fi, centered) {
  if (Fi$type == "continuous") {
    cen <- if (centered) Fi$mean else 0
    list(list(label = if (centered) fm_center_label(f, cen) else f, v = Fi$x - cen, part = list(f = f, kind = "c", center = cen)))
  } else {
    L <- Fi$L
    lapply(seq_len(L - 1), function(l) list(label = paste0(f, "[", Fi$levels[l], "]"),
      v = ifelse(Fi$code == l, 1, ifelse(Fi$code == L, -1, 0)), part = list(f = f, kind = "n", lev = l, nlev = L)))
  }
}
fm_design <- function(terms, F, centered, n) {
  X <- list(rep(1, n)); labels <- "Intercept"; parts <- list(list()); tix <- 0L
  for (ti in seq_along(terms)) {
    t <- terms[[ti]]
    pieces <- lapply(t, function(f) fm_pieces(f, F[[f]], centered[[f]]))
    counts <- vapply(pieces, length, integer(1)); total <- prod(counts)
    for (m in seq_len(total) - 1L) {
      v <- rep(1, n); lab <- character(0); ps <- list(); rem <- m
      for (k in seq_along(t)) {
        ix <- rem %% counts[k] + 1L; rem <- rem %/% counts[k]
        pc <- pieces[[k]][[ix]]; v <- v * pc$v; lab <- c(lab, pc$label); ps[[k]] <- pc$part
      }
      X[[length(X) + 1]] <- v; labels <- c(labels, paste(lab, collapse = "*")); parts[[length(parts) + 1]] <- ps; tix <- c(tix, ti)
    }
  }
  list(X = do.call(cbind, X), labels = labels, parts = parts, term = tix)
}
# One design row for a setting. setting[[f]] is the value of a continuous factor or the 1-based level of a nominal
# factor; NA for a nominal factor means "averaged over its levels" (a column that involves it is 0). unit = TRUE puts 1
# in place of every continuous part (the contrast behind an expanded estimate).
fm_row <- function(parts, setting, unit = FALSE) {
  vapply(parts, function(ps) {
    v <- 1
    for (pt in ps) {
      s <- setting[[pt$f]]
      if (pt$kind == "c") v <- v * (if (unit) 1 else s - pt$center)
      else { if (is.na(s)) return(0); v <- v * (if (s == pt$lev) 1 else if (s == pt$nlev) -1 else 0) }
    }
    v
  }, numeric(1))
}
fm_cells <- function(cm, nom) {   # level combinations of the nominal factors in `nom`, first factor fastest
  counts <- vapply(nom, function(f) cm$F[[f]]$L, integer(1)); total <- prod(counts); out <- list()
  for (m in seq_len(total) - 1L) {
    lv <- list(); rem <- m
    for (k in seq_along(nom)) { lv[[nom[k]]] <- rem %% counts[k] + 1L; rem <- rem %/% counts[k] }
    out[[length(out) + 1]] <- lv
  }
  out
}

fm_conn_letters <- function(ord, sig) {
  k <- length(ord); starts <- integer(0); ends <- integer(0); last_end <- 0L
  for (i in seq_len(k)) {
    j <- i
    while (j < k && !any(sig[ord[i:(j + 1)], ord[i:(j + 1)]])) j <- j + 1L
    if (j > last_end) { starts <- c(starts, i); ends <- c(ends, j); last_end <- j }
  }
  vapply(seq_len(k), function(p) paste(LETTERS[which(starts <= p & ends >= p)], collapse = " "), character(1))
}

# ---------------------------------------------------------------------------------------------------------------
op_fit_model <- function(cols, args) {
  ys <- unlist(args$ys); terms <- lapply(args$terms, function(t) unlist(t)); types <- args$types
  personality <- if (identical(args$personality, "logistic")) "logistic" else "ls"
  if (length(ys) < 1) stop("at least one Y is required")
  if (length(terms) < 1) stop("the model has no effects")
  facs <- unique(unlist(terms))
  for (nm in c(ys, facs, args$weight, args$freq)) if (is.null(cols[[nm]])) stop(paste0("unknown column '", nm, "'"))
  confidence <- if (is.null(args$confidence)) 0.95 else args$confidence
  center_on <- !identical(args$center, FALSE)
  reports <- list()
  for (yn in ys) reports[[length(reports) + 1]] <- fm_one(cols, args, yn, terms, facs, types, personality, confidence, center_on)
  list(kind = "fit_model", personality = personality, confidence = confidence, reports = reports)
}

fm_one <- function(cols, args, yn, terms, facs, types, personality, confidence, center_on) {
  n_all <- length(cols[[yn]])
  ok <- rep(TRUE, n_all); yv <- NULL; yc <- NULL
  if (personality == "ls") { yv <- num(cols[[yn]]); ok <- ok & is.finite(yv) } else { yc <- chr(cols[[yn]]); ok <- ok & !is.na(yc) & yc != "" }
  raw <- list()
  for (f in facs) {
    if (identical(types[[f]], "continuous")) { raw[[f]] <- num(cols[[f]]); ok <- ok & is.finite(raw[[f]]) }
    else { raw[[f]] <- chr(cols[[f]]); ok <- ok & !is.na(raw[[f]]) & raw[[f]] != "" }
  }
  wv <- rep(1, n_all); fv <- rep(1, n_all)
  if (!is.null(args$weight)) { wv <- num(cols[[args$weight]]); ok <- ok & is.finite(wv) & wv > 0 }
  if (!is.null(args$freq)) { fv <- floor(num(cols[[args$freq]]) + 0.5); ok <- ok & is.finite(fv) & fv > 0 }
  rows <- which(ok); n <- length(rows)
  if (n < 3) stop(paste0("fewer than 3 complete rows for Y '", yn, "'"))
  w <- wv[rows]; fr <- fv[rows]; wf <- w * fr
  F <- list()
  for (f in facs) {
    if (identical(types[[f]], "continuous")) {
      x <- raw[[f]][rows]
      if (length(unique(x)) < 2) stop(paste0("Column '", f, "' is constant among the rows used; it cannot be an effect"))
      F[[f]] <- list(type = "continuous", x = x, mean = sum(wf * x) / sum(wf))
    } else {
      s <- raw[[f]][rows]; lv <- fm_sort_levels(s)
      if (length(lv) < 2) stop(paste0("Column '", f, "' is constant among the rows used; it cannot be an effect"))
      F[[f]] <- list(type = "nominal", levels = lv, L = length(lv), code = match(s, lv))
    }
  }
  centered <- list()
  for (f in facs) centered[[f]] <- center_on && F[[f]]$type == "continuous" && any(vapply(terms, function(t) f %in% t && length(t) >= 2, logical(1)))
  for (t in terms) for (f in t[duplicated(t)]) if (F[[f]]$type != "continuous")
    stop(paste0("Term '", paste(t, collapse = "*"), "' repeats the nominal column '", f, "'; a quadratic needs a continuous column"))
  D <- fm_design(terms, F, centered, n)
  tl <- vapply(terms, function(t) paste(t, collapse = "*"), character(1))
  cm <- list(yn = yn, rows = rows, w = w, fr = fr, F = F, centered = centered, D = D, terms = terms, tl = tl, confidence = confidence, args = args)
  if (personality == "ls") fm_ls(cm, yv[rows]) else fm_logistic(cm, yc[rows])
}

fm_term_table <- function(cm, fit) {
  lapply(seq_along(cm$terms), function(ti) {
    j <- which(cm$D$term == ti); kept <- j[fit$keep[j]]
    list(label = cm$tl[ti], factors = A(cm$terms[[ti]]), nparm = length(j), df = length(kept), lost_dfs = length(j) - length(kept), cols = A(j - 1L))
  })
}
fm_columns <- function(cm, fit) {
  lapply(seq_along(cm$D$labels), function(j) list(label = cm$D$labels[j], term = cm$D$term[j], parts = cm$D$parts[[j]], aliased = !fit$keep[j]))
}
fm_factor_info <- function(cm) {
  lapply(names(cm$F), function(f) { Fi <- cm$F[[f]]
    if (Fi$type == "continuous") list(name = f, kind = "continuous", min = min(Fi$x), max = max(Fi$x), mean = Fi$mean, center = if (cm$centered[[f]]) Fi$mean else 0)
    else list(name = f, kind = "nominal", levels = A(Fi$levels)) })
}
fm_covb_rows <- function(V, s2, keep, pos) {   # p x p covariance of the coefficients, zero rows and columns for aliased ones
  p <- length(keep); CB <- matrix(0, p, p); kc <- which(keep); CB[kc, kc] <- V * s2
  lapply(seq_len(p), function(a) A(CB[a, ]))
}

# ---------------------------------------------------------------------------------------------------------------
# Standard Least Squares
# ---------------------------------------------------------------------------------------------------------------
fm_ls <- function(cm, y) {
  X <- cm$D$X; n <- nrow(X); p <- ncol(X); yn <- cm$yn; w <- cm$w; fr <- cm$fr; wf <- w * fr; sw <- sqrt(wf)
  conf <- cm$confidence; alpha <- 1 - conf
  Xs <- X * sw; ys <- y * sw
  fit <- fm_lsq(Xs); r <- fit$r
  if (r < 2) stop("The model has no estimable terms")
  N <- sum(fr); dfe <- N - r
  if (dfe <= 0) stop(paste0("The model has ", r, " parameters but only ", N, " observations: there are no error degrees of freedom"))
  Q <- fit$Q; kcols <- which(fit$keep)
  bk <- fm_backsolve(fit$R, as.numeric(t(Q) %*% ys))
  beta <- numeric(p); beta[kcols] <- bk
  fitted <- as.numeric(X[, kcols, drop = FALSE] %*% bk); res <- y - fitted
  sse <- sum(wf * res^2); ybar <- sum(wf * y) / sum(wf); tss <- sum(wf * (y - ybar)^2)
  if (!(tss > 0)) stop(paste0("Y '", yn, "' is constant among the rows used"))
  # An exact fit: the residual sum of squares is zero to rounding relative to the total (floor 1e-20 of the total sum of squares, the same
  # in ui/kit-r-fit_model.js). RMSE is 0, R square 1, and the standard errors, t ratios, F ratios and p values are missing, not rounding noise.
  exact <- sse <= 1e-20 * tss
  if (exact) { sse <- 0; res <- rep(0, n) }
  mse <- sse / dfe; s <- sqrt(mse)
  Ri <- fm_rinv(fit$R); V <- Ri %*% t(Ri)      # (X'WX)^-1 on the kept columns
  se_k <- s * sqrt(diag(V)); crit <- qt(1 - alpha / 2, dfe)
  if (exact) se_k <- rep(NA_real_, length(se_k))
  se <- rep(NA_real_, p); se[kcols] <- se_k
  tt <- rep(NA_real_, p); tt[kcols] <- bk / se_k; pp <- 2 * pt(-abs(tt), dfe)
  model_df <- r - 1; model_ss <- tss - sse; model_ms <- model_ss / model_df; f_all <- if (exact) NA_real_ else model_ms / mse
  summary_of_fit <- list(rsquare = 1 - sse / tss, rsquare_adj = 1 - (sse / dfe) / (tss / (N - 1)), rmse = s, mean_response = ybar, observations = N)
  anova <- list(list(source = "Model", df = model_df, ss = model_ss, ms = model_ms, f_ratio = f_all, prob_f = pf(f_all, model_df, dfe, lower.tail = FALSE)),
                list(source = "Error", df = dfe, ss = sse, ms = mse),
                list(source = "C. Total", df = N - 1, ss = tss))
  # diagnostics per row (the hat value is the leverage of one observation)
  h <- rowSums(Q^2) / fr
  good <- 1 - h > 1e-10
  stud <- ifelse(good, res * sqrt(w) / (s * sqrt(pmax(1 - h, 0))), NA_real_)
  cook <- ifelse(good, stud^2 * h / ((1 - h) * r), NA_real_)
  if (exact) { stud <- rep(NA_real_, n); cook <- rep(NA_real_, n) }
  rk <- rank(signif(res, 12), ties.method = "first"); qq_z <- qnorm((rk - 0.5) / n)
  # Lack of fit: pure error from rows with identical factor values
  lof <- NULL
  key <- do.call(paste, c(lapply(names(cm$F), function(f) if (cm$F[[f]]$type == "continuous") as.character(cm$F[[f]]$x) else as.character(cm$F[[f]]$code)), sep = "\r"))
  gid <- match(key, unique(key)); G <- max(gid); dfp <- N - G
  if (dfp > 0 && dfe - dfp >= 1 && !exact) {
    gm <- as.numeric(tapply(wf * y, gid, sum) / tapply(wf, gid, sum))
    ssp <- sum(wf * (y - gm[gid])^2)
    if (ssp > 1e-12 * sse) {   # pure error that is zero to rounding gives no F ratio (relative floor, same in the JavaScript port)
      ssl <- sse - ssp; dfl <- dfe - dfp; fl <- (ssl / dfl) / (ssp / dfp)
      lof <- list(rows = list(list(source = "Lack Of Fit", df = dfl, ss = ssl, ms = ssl / dfl, f_ratio = fl, prob_f = pf(fl, dfl, dfp, lower.tail = FALSE)),
                              list(source = "Pure Error", df = dfp, ss = ssp, ms = ssp / dfp),
                              list(source = "Total Error", df = dfe, ss = sse)), max_rsq = 1 - ssp / tss)
    }
  }
  # Effect tests (partial sums of squares of the term's columns given all the others)
  tt_tab <- fm_term_table(cm, fit); effect_tests <- list()
  for (ti in seq_along(cm$terms)) {
    j <- which(cm$D$term == ti); kept <- j[fit$keep[j]]; k <- length(kept); tab <- tt_tab[[ti]]
    if (k == 0) { effect_tests[[ti]] <- list(term = cm$tl[ti], nparm = tab$nparm, df = 0, lost_dfs = tab$lost_dfs, ss = NULL, f_ratio = NULL, prob_f = NULL); next }
    pk <- fit$pos[kept]; b <- bk[pk]
    ss <- as.numeric(t(b) %*% fm_inv(V[pk, pk, drop = FALSE]) %*% b); fv <- if (exact) NA_real_ else (ss / k) / mse
    effect_tests[[ti]] <- list(term = cm$tl[ti], nparm = tab$nparm, df = k, lost_dfs = tab$lost_dfs, ss = ss, f_ratio = fv, prob_f = pf(fv, k, dfe, lower.tail = FALSE))
  }
  # VIF: diagonal of the inverse correlation matrix of the non-intercept columns (weighted)
  vif <- NULL
  if (isTRUE(cm$args$vif)) {
    vif <- rep(NA_real_, p); nk <- setdiff(kcols, 1L)
    if (length(nk) >= 2) {
      Xc <- X[, nk, drop = FALSE]; mu <- colSums(Xc * wf) / sum(wf); Xc <- sweep(Xc, 2, mu) * sw
      fc <- fm_lsq(Xc)
      if (fc$r == length(nk)) { Rci <- fm_rinv(fc$R); Vc <- Rci %*% t(Rci); vif[nk] <- diag(Vc) * colSums(Xc^2) }
    } else if (length(nk) == 1) vif[nk] <- 1
  }
  pe <- lapply(seq_len(p), function(j) {
    if (!fit$keep[j]) return(list(term = cm$D$labels[j], estimate = 0, std_error = NULL, t_ratio = NULL, prob_t = NULL, biased = TRUE, vif = NULL))
    list(term = cm$D$labels[j], estimate = beta[j], std_error = se[j], t_ratio = tt[j], prob_t = pp[j], biased = FALSE, vif = if (!is.null(vif)) vif[j] else NULL)
  })
  # Expanded estimates: every level of every nominal effect
  expanded <- list(list(term = "Intercept", estimate = beta[1], std_error = se[1], t_ratio = tt[1], prob_t = pp[1]))
  for (ti in seq_along(cm$terms)) {
    t <- cm$terms[[ti]]; j <- which(cm$D$term == ti)
    nom <- t[vapply(t, function(f) cm$F[[f]]$type == "nominal", logical(1))]
    if (!length(nom)) { for (jj in j) expanded[[length(expanded) + 1]] <- list(term = cm$D$labels[jj], estimate = beta[jj], std_error = se[jj], t_ratio = tt[jj], prob_t = pp[jj]); next }
    for (cell in fm_cells(cm, nom)) {
      st <- list(); for (f in t) st[[f]] <- if (cm$F[[f]]$type == "continuous") 1 else cell[[f]]
      cvec <- numeric(p); cvec[j] <- fm_row(cm$D$parts[j], st, unit = TRUE)
      est <- sum(cvec * beta); ck <- cvec[kcols]; sev <- if (exact) NA_real_ else s * sqrt(fm_quad(V, ck))
      lab <- paste(vapply(t, function(f) if (cm$F[[f]]$type == "continuous") (if (cm$centered[[f]]) fm_center_label(f, cm$F[[f]]$mean) else f) else paste0(f, "[", cm$F[[f]]$levels[cell[[f]]], "]"), character(1)), collapse = "*")
      tv <- if (!is.na(sev) && sev > 0) est / sev else NA_real_
      expanded[[length(expanded) + 1]] <- list(term = lab, estimate = est, std_error = sev, t_ratio = tv, prob_t = 2 * pt(-abs(tv), dfe))
    }
  }
  # Actual by Predicted: confidence curves of the whole-model line (slope 1 through the mean), as in a leverage plot
  mlen <- 40; glo <- min(fitted); ghi <- max(fitted); wg <- glo + (ghi - glo) * (0:(mlen - 1)) / (mlen - 1)
  whalf <- fm_crit(model_df, conf, dfe) * s * sqrt(1 / sum(wf) + (wg - ybar)^2 / model_ss)
  out <- list(kind = "ls", y = yn, n = n, observations = N, sum_wgts = sum(wf), rows = A(cm$rows - 1L),
    actual = y, predicted = fitted, residual = res, hat = h, studentized = stud, cooks_d = cook, qq_z = qq_z,
    whole_curve = list(x = wg, fit = wg, lower = wg - whalf, upper = wg + whalf),
    columns = fm_columns(cm, fit), terms = tt_tab, summary_of_fit = summary_of_fit, anova = anova, lack_of_fit = lof,
    parameter_estimates = pe, expanded_estimates = expanded, effect_tests = effect_tests, rank = r, dfe = dfe, crit = crit, confidence = conf,
    profiler = list(factors = fm_factor_info(cm), covb = fm_covb_rows(V, mse, fit$keep, fit$pos), sigma = s, y_range = c(min(y), max(y))))
  if (exact) { out$exact_fit <- TRUE; out$note <- "The fit is exact: the residual sum of squares is zero to rounding relative to the total, so the Root Mean Square Error is 0 and R square is 1; standard errors, t ratios, F ratios and p values are not reported." }
  if (isTRUE(cm$args$details)) out$effect_details <- fm_details(cm, fit, beta, V, s, dfe, kcols, y, exact)
  if (isTRUE(cm$args$leverage)) out$leverage <- fm_leverage(cm, fit, Xs, ys, bk, s, dfe, effect_tests, kcols, ybar, wf)
  out
}

# Effect Details: LS means for every term made only of nominal factors, and for a single nominal factor the
# differences with Tukey HSD and connecting letters. An LS mean is the prediction at the cell with every other nominal
# factor averaged over its levels (equal weights) and every continuous factor at its mean.
fm_details <- function(cm, fit, beta, V, s, dfe, kcols, y, exact = FALSE) {
  conf <- cm$confidence; out <- list(); wf <- cm$w * cm$fr
  base <- list(); for (f in names(cm$F)) if (cm$F[[f]]$type == "continuous") base[[f]] <- cm$F[[f]]$mean
  Ri <- if (length(which(!fit$keep))) fm_rinv(fit$R) else NULL
  est_ok <- function(xfull) {
    for (j in which(!fit$keep)) { cf <- fit$cfs[[j]]; cf <- c(cf, rep(0, nrow(Ri) - length(cf))); dep <- as.numeric(Ri %*% cf); if (abs(xfull[j] - sum(xfull[kcols] * dep)) > 1e-8 * max(1, abs(xfull[j]))) return(FALSE) }
    TRUE
  }
  for (ti in seq_along(cm$terms)) {
    t <- cm$terms[[ti]]
    if (!all(vapply(t, function(f) cm$F[[f]]$type == "nominal", logical(1)))) next
    xs <- list(); lsm <- list()
    for (cell in fm_cells(cm, t)) {
      st <- base; for (f in t) st[[f]] <- cell[[f]]
      for (f in names(cm$F)) if (cm$F[[f]]$type == "nominal" && !(f %in% t)) st[[f]] <- NA
      xf <- fm_row(cm$D$parts, st); xs[[length(xs) + 1]] <- xf
      est <- est_ok(xf); xk <- xf[kcols]
      hit <- rep(TRUE, length(y)); for (f in t) hit <- hit & cm$F[[f]]$code == cell[[f]]
      nn <- sum(cm$fr[hit]); mm <- if (nn > 0) sum(wf[hit] * y[hit]) / sum(wf[hit]) else NULL
      lv <- unname(vapply(t, function(f) cm$F[[f]]$levels[cell[[f]]], character(1)))
      lsm[[length(lsm) + 1]] <- list(level = paste(lv, collapse = ","), levels = A(lv),
        lsmean = if (est) sum(xk * beta[kcols]) else NULL, std_error = if (est && !exact) s * sqrt(fm_quad(V, xk)) else NULL,
        mean = mm, n = nn, nonest = !est)
    }
    item <- list(term = cm$tl[ti], factors = A(t), lsmeans = lsm, tukey = NULL)
    if (length(t) == 1 && all(vapply(lsm, function(l) !l$nonest, logical(1))) && dfe >= 2 && !exact) {
      k <- length(lsm); sig <- matrix(FALSE, k, k); pairs <- list(); crit <- qtukey(conf, k, dfe) / sqrt(2)
      for (i in seq_len(k - 1)) for (j in (i + 1):k) {
        dx <- (xs[[i]] - xs[[j]])[kcols]; d <- lsm[[i]]$lsmean - lsm[[j]]$lsmean
        sed <- s * sqrt(fm_quad(V, dx))
        pv <- ptukey(abs(d) / sed * sqrt(2), k, dfe, lower.tail = FALSE)
        sig[i, j] <- sig[j, i] <- pv < 1 - conf
        hi <- if (d >= 0) i else j; lo <- if (d >= 0) j else i; dd <- abs(d)
        pairs[[length(pairs) + 1]] <- list(level = lsm[[hi]]$level, level2 = lsm[[lo]]$level, difference = dd, std_err_dif = sed, lower_cl = dd - crit * sed, upper_cl = dd + crit * sed, p_value = pv)
      }
      pairs <- pairs[order(-vapply(pairs, function(q) q$difference, numeric(1)))]
      ms <- vapply(lsm, function(l) l$lsmean, numeric(1)); ord <- order(ms, decreasing = TRUE); lt <- fm_conn_letters(ord, sig)
      item$tukey <- list(name = "All Pairs Tukey HSD", quantile = crit, alpha = 1 - conf, pairs = pairs,
        letters = lapply(seq_len(k), function(q) list(level = lsm[[ord[q]]]$level, letters = lt[q], lsmean = ms[ord[q]], number = lsm[[ord[q]]]$n)))
    }
    out[[length(out) + 1]] <- item
  }
  out
}

# Leverage plots (effect leverage plots): the response and the effect's columns residualized on all the other
# columns. One column: x is the regressor residual plus its mean and the line has the effect's slope through the means.
# Several columns: x is the effect's fitted contribution plus the response mean and the line has slope 1. Curves are the
# confidence limits of that line; they cross the horizontal mean line exactly when the effect test is significant.
fm_leverage <- function(cm, fit, Xs, ys, bk, s, dfe, effect_tests, kcols, ybar, wf) {
  conf <- cm$confidence; X <- cm$D$X; sw <- sqrt(wf); W <- sum(wf); out <- list()
  for (ti in seq_along(cm$terms)) {
    j <- which(cm$D$term == ti); kept <- j[fit$keep[j]]; k <- length(kept)
    if (k == 0) { out[[ti]] <- list(term = cm$tl[ti], df = 0); next }
    others <- setdiff(kcols, kept)
    Qo <- fm_lsq(Xs[, others, drop = FALSE])$Q
    yr <- ys - as.numeric(Qo %*% (t(Qo) %*% ys)); xr <- Xs[, kept, drop = FALSE] - Qo %*% (t(Qo) %*% Xs[, kept, drop = FALSE])
    bT <- bk[fit$pos[kept]]
    if (k == 1) {
      xp <- xr[, 1]; xm <- sum(wf * X[, kept]) / W
      xplot <- xp / sw + xm; sxx <- sum(xp^2); slope <- bT[1]; crit <- fm_crit(1, conf, dfe)
    } else {
      yt <- as.numeric(xr %*% bT)
      xplot <- yt / sw + ybar; sxx <- sum(yt^2); slope <- 1; xm <- ybar; crit <- fm_crit(k, conf, dfe)
    }
    yplot <- yr / sw + ybar
    m <- 40; lo <- min(xplot); hi <- max(xplot); grid <- lo + (hi - lo) * (0:(m - 1)) / (m - 1)
    half <- crit * s * sqrt(1 / W + (grid - xm)^2 / sxx); fl <- ybar + slope * (grid - xm)
    et <- effect_tests[[ti]]
    out[[ti]] <- list(term = cm$tl[ti], df = k, x = xplot, y = yplot, slope = slope, x_mean = xm, y_mean = ybar, f_ratio = et$f_ratio, prob_f = et$prob_f,
                      curve = list(x = grid, fit = fl, lower = fl - half, upper = fl + half))
  }
  out
}

# ---------------------------------------------------------------------------------------------------------------
# Nominal Logistic
# ---------------------------------------------------------------------------------------------------------------
fm_linkinv <- function(eta) { t <- ifelse(eta < -30, .Machine$double.eps, ifelse(eta > 30, 1 / .Machine$double.eps, exp(eta))); t / (1 + t) }
fm_mueta <- function(eta) ifelse(eta > 30 | eta < -30, .Machine$double.eps, exp(eta) / (1 + exp(eta))^2)
fm_ylogy <- function(y, mu) ifelse(y != 0, y * log(y / mu), 0)
fm_devres <- function(y, mu) 2 * (fm_ylogy(y, mu) + fm_ylogy(1 - y, 1 - mu))

fm_irls <- function(X, y, pw) {
  n <- nrow(X)
  mu <- (pw * y + 0.5) / (pw + 1); eta <- log(mu / (1 - mu)); mu <- fm_linkinv(eta)
  devold <- sum(pw * fm_devres(y, mu)); conv <- FALSE; dev <- devold; fit <- NULL; iter <- 0L
  for (iter in 1:25) {
    me <- fm_mueta(eta); z <- eta + (y - mu) / me; wz <- sqrt(pw * me^2 / (mu * (1 - mu)))
    fit <- fm_lsq(X * wz, tol = 1e-10)
    if (fit$r < ncol(X)) return(list(error = "singular"))
    beta <- fm_backsolve(fit$R, as.numeric(t(fit$Q) %*% (z * wz)))
    eta <- as.numeric(X %*% beta); mu <- fm_linkinv(eta)
    dev <- sum(pw * fm_devres(y, mu))
    if (!is.finite(dev)) return(list(error = "non-finite deviance"))
    if (abs(dev - devold) / (abs(dev) + 0.1) < 1e-8) { conv <- TRUE; break }
    devold <- dev
  }
  wtdmu <- sum(pw * y) / sum(pw); nulldev <- sum(pw * fm_devres(y, rep(wtdmu, n)))
  Ri <- fm_rinv(fit$R)
  list(beta = beta, V = Ri %*% t(Ri), dev = dev, nulldev = nulldev, mu = mu, conv = conv, iter = if (conv) iter else 25L)
}

fm_logistic <- function(cm, yc) {
  X <- cm$D$X; n <- nrow(X); p <- ncol(X); yn <- cm$yn; w <- cm$w; fr <- cm$fr; pw <- w * fr
  lev <- sort(unique(yc), method = "radix")
  if (length(lev) < 2) stop(paste0("Y '", yn, "' has only one level among the complete rows; a logistic fit needs two"))
  if (length(lev) > 2) stop(paste0("Y '", yn, "' has ", length(lev), " levels; only two levels are supported by the logistic fit (a multinomial or ordinal fit is not available)"))
  y1 <- as.numeric(yc == lev[1])
  fit0 <- fm_lsq(X * sqrt(pw)); kcols <- which(fit0$keep); r <- fit0$r
  if (r < 2) stop("The model has no estimable terms")
  N <- sum(fr)
  if (N <= r) stop(paste0("The model has ", r, " parameters but only ", N, " observations"))
  Xk <- X[, kcols, drop = FALSE]
  g <- fm_irls(Xk, y1, pw)
  if (!is.null(g$error)) stop(paste0("The logistic fit failed: ", g$error))
  if (!g$conv) stop("The logistic fit did not converge in 25 iterations; the estimates are unstable")
  if (any(g$mu > 1 - 1e-8 | g$mu < 1e-8)) stop("The logistic fit produced fitted probabilities of 0 or 1 (separation); the estimates are unstable")
  se_k <- sqrt(diag(g$V)); chi_k <- (g$beta / se_k)^2
  full <- g$dev / 2; reduced <- g$nulldev / 2; dif <- reduced - full
  aic <- 2 * full + 2 * r; aicc <- if (N - r - 1 > 0) aic + 2 * r * (r + 1) / (N - r - 1) else NULL
  beta <- numeric(p); beta[kcols] <- g$beta; se <- rep(NA_real_, p); se[kcols] <- se_k; chi <- rep(NA_real_, p); chi[kcols] <- chi_k
  pe <- lapply(seq_len(p), function(j) {
    if (!fit0$keep[j]) return(list(term = cm$D$labels[j], estimate = 0, std_error = NULL, chisq = NULL, prob = NULL, biased = TRUE))
    list(term = cm$D$labels[j], estimate = beta[j], std_error = se[j], chisq = chi[j], prob = pchisq(chi[j], 1, lower.tail = FALSE), biased = FALSE)
  })
  tt_tab <- fm_term_table(cm, fit0); eff <- list()
  for (ti in seq_along(cm$terms)) {
    j <- which(cm$D$term == ti); kept <- j[fit0$keep[j]]; k <- length(kept); tab <- tt_tab[[ti]]
    rec <- list(term = cm$tl[ti], nparm = tab$nparm, df = k, lost_dfs = tab$lost_dfs, chisq = NULL, prob = NULL)
    if (k > 0) {
      g2 <- fm_irls(X[, setdiff(kcols, kept), drop = FALSE], y1, pw)
      if (is.null(g2$error) && g2$conv) { cs <- g2$dev - g$dev; rec$chisq <- cs; rec$prob <- pchisq(cs, k, lower.tail = FALSE) }
    }
    eff[[ti]] <- rec
  }
  pred_first <- g$mu >= 0.5
  conf_counts <- lapply(1:2, function(a) lapply(1:2, function(b) sum(fr[(yc == lev[a]) & (if (b == 1) pred_first else !pred_first)])))
  cnt <- vapply(lev, function(l) sum(fr[yc == l]), numeric(1))
  list(kind = "logistic", y = yn, n = n, observations = N, sum_wgts = sum(pw), rows = A(cm$rows - 1L), levels = A(lev), counts = A(unname(cnt)), log_odds = paste0(lev[1], "/", lev[2]),
    actual = yc, prob = g$mu, predicted = ifelse(pred_first, lev[1], lev[2]), confusion = conf_counts,
    columns = fm_columns(cm, fit0), terms = tt_tab, rank = r, iterations = g$iter,
    whole_model = list(neg_loglik_difference = dif, neg_loglik_full = full, neg_loglik_reduced = reduced, chisq = 2 * dif, df = r - 1L,
                       prob = pchisq(2 * dif, r - 1L, lower.tail = FALSE), rsquare_u = dif / reduced, aicc = aicc, bic = 2 * full + r * log(N), observations = N),
    parameter_estimates = pe, effect_tests = eff, crit = qnorm(1 - (1 - cm$confidence) / 2), confidence = cm$confidence,
    profiler = list(factors = fm_factor_info(cm), covb = fm_covb_rows(g$V, 1, fit0$keep, fit0$pos), sigma = 1, y_range = c(0, 1)))
}
