# Reference for Design of Experiments (op doe).
#  analyze:  the response is regressed on the coded model matrix with lm (continuous factors coded -1..+1 over their stated range,
#            categorical factors in effect coding, terms in the order of the model type), giving the summary of fit, ANOVA, parameter
#            estimates, effect tests (refits without the term's columns) and Lenth's pseudo standard error, margin of error and
#            simultaneous margin of error (Lenth 1989, Technometrics 31:469-473).
#  design:   properties of the design matrix the op returned, recomputed here: the run count, the resolution and alias counts from
#            the product of columns (a set of columns whose product is constant is a word of the defining relation).
#  evaluate: power for the anticipated coefficient in units of the error SD (the op's convention): two-sided noncentral t for one-df terms,
#            noncentral F with lambda = delta^2 sum((V)^-1) for multi-df terms,
#            relative standard errors, log determinant and D efficiency from the model matrix, and the alias matrix
#            (X'X)^-1 X'Z for the two-factor interactions Z that are not in the model.

doer_term_labels <- function(factors, model_type, terms) {
  nm <- vapply(factors, function(f) f$name, ""); cont <- vapply(factors, function(f) !identical(f$type, "categorical"), logical(1))
  if (!is.null(terms)) return(lapply(terms, function(t) unlist(t)))
  mains <- as.list(nm); k <- length(nm)
  twos <- if (k >= 2) lapply(combn(k, 2, simplify = FALSE), function(ix) nm[ix]) else list()
  sq <- lapply(nm[cont], function(n) c(n, n))
  switch(if (is.null(model_type)) "main" else model_type, main = mains, interactions = c(mains, twos), quadratic = c(mains, twos, sq),
    full_factorial = { out <- list(); for (s in seq_len(k)) out <- c(out, lapply(combn(k, s, simplify = FALSE), function(ix) nm[ix])); out }, mains)
}
doer_matrix <- function(cols, args, terms) {
  fs <- args$factors; n <- length(cols[[fs[[1]]$name]]); pieces <- list()
  for (f in fs) { v <- cols[[f$name]]
    if (identical(f$type, "categorical")) { x <- cchr(v); lv <- unlist(f$levels); L <- length(lv)
      pieces[[f$name]] <- lapply(seq_len(L - 1), function(l) list(label = paste0(f$name, "[", lv[l], "]"), v = ifelse(x == lv[L], -1, ifelse(x == lv[l], 1, 0))))
    } else { x <- cnum(v); lo <- if (is.null(f$low)) -1 else f$low; hi <- if (is.null(f$high)) 1 else f$high; pieces[[f$name]] <- list(list(label = f$name, v = (x - (lo + hi) / 2) / ((hi - lo) / 2))) } }
  cols_out <- list(list(label = "Intercept", v = rep(1, n), term = 0)); ti <- 0
  for (t in terms) { ti <- ti + 1; lst <- list(list(label = NULL, v = rep(1, n)))
    # product of the factors' pieces, the first factor varying fastest
    cur <- list(list(label = character(0), v = rep(1, n)))
    for (f in t) { new <- list(); for (pc in pieces[[f]]) for (c0 in cur) new[[length(new) + 1]] <- list(label = c(c0$label, pc$label), v = c0$v * pc$v); cur <- new }
    # first factor fastest: reorder so that pieces of the first factor vary fastest
    if (length(t) > 1 && length(cur) > 1) { cnt <- vapply(t, function(f) length(pieces[[f]]), 1L); idx <- expand.grid(lapply(cnt, seq_len)); cur2 <- list()
      for (r in seq_len(nrow(idx))) { lab <- character(0); v <- rep(1, n); for (j in seq_along(t)) { pc <- pieces[[t[j]]][[idx[r, j]]]; lab <- c(lab, pc$label); v <- v * pc$v }; cur2[[r]] <- list(label = lab, v = v) }; cur <- cur2 }
    for (c0 in cur) cols_out[[length(cols_out) + 1]] <- list(label = paste(c0$label, collapse = "*"), v = c0$v, term = ti) }
  X <- do.call(cbind, lapply(cols_out, function(c) c$v)); colnames(X) <- vapply(cols_out, function(c) c$label, ""); list(X = X, term = vapply(cols_out, function(c) c$term, 0))
}

ref_doe_analyze <- function(cols, args) {
  fs <- args$factors; terms <- doer_term_labels(fs, args$model_type, args$terms); M <- doer_matrix(cols, args, terms); X <- M$X
  conf <- if (is.null(args$confidence)) 0.95 else args$confidence; reps <- list()
  for (r in args$responses) {
    y <- cnum(cols[[r$name]]); ok <- is.finite(y) & apply(X, 1, function(z) all(is.finite(z))); Xo <- X[ok, , drop = FALSE]; yo <- y[ok]
    fit <- lm.fit(Xo, yo); n <- length(yo); rk <- fit$rank; dfe <- n - rk; sse <- sum(fit$residuals^2); tss <- sum((yo - mean(yo))^2); mse <- sse / dfe
    kept <- !is.na(fit$coefficients); XtXi <- solve(crossprod(Xo[, kept, drop = FALSE])); se <- sqrt(diag(XtXi) * mse); b <- fit$coefficients[kept]
    pe <- list(); k <- 0
    for (j in seq_len(ncol(X))) if (kept[j]) { k <- k + 1; pe[[colnames(X)[j]]] <- list(estimate = b[k], std_error = se[k], t_ratio = b[k] / se[k], prob_t = 2 * pt(-abs(b[k] / se[k]), dfe)) }
    et <- list()
    for (ti in seq_along(terms)) { cj <- which(M$term == ti & kept); if (!length(cj)) next; lab <- paste(terms[[ti]], collapse = "*")
      Xr <- Xo[, kept & !(seq_len(ncol(X)) %in% cj), drop = FALSE]; ssr <- sum(lm.fit(Xr, yo)$residuals^2); ss <- ssr - sse; df <- length(cj); f <- (ss / df) / mse
      key <- if (length(cj) == 1) colnames(X)[cj] else lab; et[[key]] <- list(df = df, ss = ss, f_ratio = f, prob_f = pf(f, df, dfe, lower.tail = FALSE)) }
    mdf <- rk - 1; mss <- tss - sse
    rep <- list(n = n, summary_of_fit = list(rsquare = 1 - sse / tss, rsquare_adj = 1 - (sse / dfe) / (tss / (n - 1)), rmse = sqrt(mse), mean_response = mean(yo), observations = n),
                anova = list(list(df = mdf, ss = mss, ms = mss / mdf, f_ratio = (mss / mdf) / mse, prob_f = pf((mss / mdf) / mse, mdf, dfe, lower.tail = FALSE)), list(df = dfe, ss = sse, ms = mse), list(df = n - 1, ss = tss)),
                parameter_estimates = pe, effect_tests = et)
    if (dfe >= 0) { eff <- abs(b[names(b) != "Intercept"]); m <- length(eff); s0 <- 1.5 * median(eff); pse <- 1.5 * median(eff[eff < 2.5 * s0]); d <- m / 3; gam <- (1 + conf^(1 / m)) / 2
      rep$lenth <- list(pse = pse, df = d, me = qt(1 - (1 - conf) / 2, d) * pse, sme = qt(gam, d) * pse, s0 = s0) }
    reps[[length(reps) + 1]] <- rep }
  list(reports = reps)
}

# ---- design properties from the returned design
doer_words <- function(Z) {   # all sets of two-level columns whose product is constant over the factorial runs
  k <- ncol(Z); out <- list()
  for (s in 1:k) for (ix in combn(k, s, simplify = FALSE)) { p <- apply(Z[, ix, drop = FALSE], 1, prod); if (length(unique(p)) == 1) out[[length(out) + 1]] <- ix }
  out
}
ref_doe_design <- function(cols, args) {
  Z <- do.call(rbind, lapply(args$coded, function(r) as.numeric(unlist(r)))); fac <- Z[apply(Z, 1, function(z) all(abs(z) == 1)), , drop = FALSE]; out <- list(n = nrow(Z))
  if (identical(args$design, "fractional")) {
    w <- doer_words(fac); out$resolution <- min(vapply(w, length, 1L))
  }
  out
}

ref_doe_evaluate <- function(cols, args) {
  fs <- args$factors; terms <- doer_term_labels(fs, args$model_type, args$terms); M <- doer_matrix(cols, args, terms); X <- M$X; n <- nrow(X); p <- ncol(X)
  alpha <- if (is.null(args$alpha)) 0.05 else args$alpha; anticipated <- if (is.null(args$anticipated)) 1 else args$anticipated
  XtXi <- solve(crossprod(X)); dfe <- n - p; pw <- list()
  for (ti in seq_along(terms)) { cj <- which(M$term == ti); df <- length(cj); V <- XtXi[cj, cj, drop = FALSE]
    if (dfe < 1) { pw[[length(pw) + 1]] <- list(df = df); next }
    if (df == 1) { ncp <- anticipated / sqrt(V[1, 1]); tc <- qt(1 - alpha / 2, dfe)   # the anticipated coefficient, in error SDs: two-sided noncentral t
      pw[[length(pw) + 1]] <- list(df = 1, ncp = ncp, power = pt(tc, dfe, ncp = ncp, lower.tail = FALSE) + pt(-tc, dfe, ncp = ncp), rel_std_error = sqrt(V[1, 1])) }
    else { lam <- anticipated^2 * sum(solve(V)); pw[[length(pw) + 1]] <- list(df = df, ncp = lam, power = pf(qf(1 - alpha, df, dfe), df, dfe, ncp = lam, lower.tail = FALSE)) } }
  ld <- as.numeric(determinant(crossprod(X), logarithm = TRUE)$modulus)
  out <- list(n = n, p = p, error_df = dfe, power = pw, log_det = ld, d_efficiency = 100 * exp(ld / p) / n)
  if (all(vapply(fs, function(f) !identical(f$type, "categorical"), logical(1))) && length(fs) >= 2) {   # alias matrix against the two-factor interactions left out of the model
    nm <- vapply(fs, function(f) f$name, ""); have <- vapply(terms, function(t) paste(sort(t), collapse = "|"), ""); Z <- NULL; zl <- character(0)
    for (ix in combn(length(nm), 2, simplify = FALSE)) if (!(paste(sort(nm[ix]), collapse = "|") %in% have)) { Zc <- X[, 1] * 0 + 1; for (j in ix) { pcs <- doer_matrix(cols, list(factors = fs[j]), list(nm[j]))$X[, 2]; Zc <- Zc * pcs }; Z <- cbind(Z, Zc); zl <- c(zl, paste(nm[ix], collapse = "*")) }
    if (!is.null(Z)) { A <- XtXi %*% crossprod(X, Z); A[abs(A) < 1e-12] <- 0; out$alias <- list(matrix = lapply(seq_len(nrow(A)), function(i) as.numeric(A[i, ]))) }
  }
  out
}
