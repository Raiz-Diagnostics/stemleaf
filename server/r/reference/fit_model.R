# Reference for Fit Model (op fit_model): Standard Least Squares and the two-level Nominal Logistic personality.
# Independent of the op's hand-written Gram-Schmidt QR: the reference builds the same effect-coded design with R's
# model.matrix (contr.sum, keep.order), fits with lm / glm, takes diagnostics from hatvalues / rstandard / cooks.distance,
# computes Effect Tests by refitting without the term's columns, VIF from the weighted correlation matrix, and LS means
# by averaging predictions over the other nominal factors. Frequencies are applied by repeating rows (the definition of a
# frequency) with the weights unchanged, not by multiplying weights.

fmr_levels <- function(s) { s <- unique(s); nn <- suppressWarnings(as.numeric(s)); if (!any(is.na(nn))) s[order(nn)] else sort(s, method = "radix") }

fmr_prepare <- function(cols, args, yn, personality) {
  types <- args$types; terms <- lapply(args$terms, unlist); facs <- unique(unlist(terms)); n_all <- length(cols[[yn]])
  ok <- rep(TRUE, n_all)
  y <- if (personality == "ls") cnum(cols[[yn]]) else cchr(cols[[yn]])
  ok <- ok & (if (personality == "ls") is.finite(y) else (!is.na(y) & y != ""))
  raw <- list()
  for (f in facs) { if (identical(types[[f]], "continuous")) { raw[[f]] <- cnum(cols[[f]]); ok <- ok & is.finite(raw[[f]]) } else { raw[[f]] <- cchr(cols[[f]]); ok <- ok & !is.na(raw[[f]]) & raw[[f]] != "" } }
  w <- rep(1, n_all); fq <- rep(1, n_all)
  if (!is.null(args$weight)) { w <- cnum(cols[[args$weight]]); ok <- ok & is.finite(w) & w > 0 }
  if (!is.null(args$freq)) { fq <- floor(cnum(cols[[args$freq]]) + 0.5); ok <- ok & is.finite(fq) & fq > 0 }
  idx <- which(ok)
  d <- data.frame(.y = y[idx], .w = w[idx], .f = fq[idx], .row = idx - 1L, stringsAsFactors = FALSE)
  wf <- d$.w * d$.f
  for (f in facs) {
    if (identical(types[[f]], "continuous")) { x <- raw[[f]][idx]; d[[f]] <- x }
    else { s <- raw[[f]][idx]; d[[f]] <- factor(s, levels = fmr_levels(s)) }
  }
  centered <- list()
  for (f in facs) centered[[f]] <- !identical(args$center, FALSE) && identical(types[[f]], "continuous") && any(vapply(terms, function(t) f %in% t && length(t) >= 2, logical(1)))
  for (f in facs) if (centered[[f]]) d[[f]] <- d[[f]] - sum(wf * d[[f]]) / sum(wf)
  # term expressions: a repeated continuous factor becomes a power; every term in the order given, interaction columns first factor fastest
  exprs <- vapply(terms, function(t) { tb <- table(factor(t, levels = unique(t))); pcs <- vapply(names(tb), function(f) if (tb[[f]] > 1) paste0("I(", f, "^", tb[[f]], ")") else f, character(1)); paste(pcs, collapse = ":") }, character(1))
  list(d = d, terms = terms, facs = facs, exprs = exprs, types = types, wf = wf)
}
fmr_X <- function(d, exprs) {
  contr <- lapply(Filter(is.factor, d), function(f) "contr.sum")
  f <- terms(as.formula(paste(".y ~", paste(exprs, collapse = " + "))), keep.order = TRUE)
  model.matrix(f, d, contrasts.arg = contr)
}
fmr_expand <- function(d) { if (all(d$.f == 1)) return(d); d[rep(seq_len(nrow(d)), d$.f), , drop = FALSE] }

ref_fit_model <- function(cols, args) {
  personality <- if (identical(args$personality, "logistic")) "logistic" else "ls"
  conf <- if (is.null(args$confidence)) 0.95 else args$confidence
  reps <- lapply(unlist(args$ys), function(yn) if (personality == "ls") fmr_ls(cols, args, yn, conf) else fmr_logistic(cols, args, yn, conf, FALSE))
  list(reports = reps)
}
ref_fit_model_converged <- function(cols, args) {
  conf <- if (is.null(args$confidence)) 0.95 else args$confidence
  list(reports = lapply(unlist(args$ys), function(yn) fmr_logistic(cols, args, yn, conf, TRUE)))
}

fmr_ls <- function(cols, args, yn, conf) {
  P <- fmr_prepare(cols, args, yn, "ls"); d <- fmr_expand(P$d); X <- fmr_X(d, P$exprs)
  fit <- lm(.y ~ 0 + X, data = d, weights = d$.w)
  r <- fit$rank; N <- nrow(d); dfe <- N - r; kept <- !is.na(coef(fit)); s <- summary(fit); w <- d$.w
  y <- d$.y; ybar <- sum(w * y) / sum(w); tss <- sum(w * (y - ybar)^2); sse <- sum(w * resid(fit)^2); mse <- sse / dfe
  mdf <- r - 1; mss <- tss - sse; fr <- (mss / mdf) / mse
  co <- s$coefficients; ci <- 0
  pe <- list(); k <- 0
  for (j in seq_along(kept)) if (kept[j]) { k <- k + 1; pe[[j]] <- list(estimate = co[k, 1], std_error = co[k, 2], t_ratio = co[k, 3], prob_t = co[k, 4]) } else pe[[j]] <- list(biased = TRUE)
  # one row per original observation (the first copy of each repeated row)
  first <- if (all(P$d$.f == 1)) seq_len(N) else cumsum(c(1, head(P$d$.f, -1)))
  h <- hatvalues(fit)[first] * 1; if (!all(P$d$.f == 1)) h <- hatvalues(fit)[first]
  out <- list(n = nrow(P$d), observations = N,
    summary_of_fit = list(rsquare = 1 - sse / tss, rsquare_adj = 1 - (sse / dfe) / (tss / (N - 1)), rmse = sqrt(mse), mean_response = ybar, observations = N),
    anova = list(list(df = mdf, ss = mss, ms = mss / mdf, f_ratio = fr, prob_f = pf(fr, mdf, dfe, lower.tail = FALSE)), list(df = dfe, ss = sse, ms = mse), list(df = N - 1, ss = tss)),
    parameter_estimates = pe, rank = r, dfe = dfe,
    actual = P$d$.y, predicted = as.numeric(fitted(fit))[first], residual = as.numeric(resid(fit))[first])
  ok1 <- 1 - h > 1e-10
  rs <- rstandard(fit)[first]; cd <- cooks.distance(fit)[first]
  out$hat <- h; out$studentized <- ifelse(ok1, rs, NA); out$cooks_d <- ifelse(ok1, cd, NA)
  # lack of fit: pure error from rows with identical factor values
  key <- do.call(paste, c(lapply(P$facs, function(f) as.character(P$d[[f]])), sep = "\r")); keyx <- key[rep(seq_len(nrow(P$d)), P$d$.f)]
  g <- as.integer(factor(keyx)); G <- max(g); dfp <- N - G
  if (dfp > 0 && dfe - dfp >= 1) {
    gm <- tapply(w * y, g, sum) / tapply(w, g, sum); ssp <- sum(w * (y - gm[g])^2)
    # pure error that is zero to rounding (identical replicates, or frequency copies of one row) gives no F ratio: ssp is compared with a relative floor of 1e-12 of the error sum of squares, a stated convention
    if (ssp > 1e-12 * sse) { ssl <- sse - ssp; dfl <- dfe - dfp; fl <- (ssl / dfl) / (ssp / dfp)
      out$lack_of_fit <- list(rows = list(list(df = dfl, ss = ssl, ms = ssl / dfl, f_ratio = fl, prob_f = pf(fl, dfl, dfp, lower.tail = FALSE)), list(df = dfp, ss = ssp, ms = ssp / dfp), list(df = dfe, ss = sse)), max_rsq = 1 - ssp / tss) }
  }
  # effect tests: refit without the term's columns
  asg <- attr(X, "assign"); et <- list(); Xk <- X[, kept, drop = FALSE]; ak <- asg[kept]
  for (ti in seq_along(P$terms)) {
    cj <- which(ak == ti)
    if (!length(cj)) { et[[ti]] <- list(df = 0); next }
    Xr <- Xk[, -cj, drop = FALSE]; fr0 <- lm.wfit(Xr, y, w); ssr <- sum(w * fr0$residuals^2)
    ss <- ssr - sse; df <- r - fr0$rank; fv <- (ss / df) / mse
    et[[ti]] <- list(df = df, ss = ss, f_ratio = fv, prob_f = pf(fv, df, dfe, lower.tail = FALSE))
  }
  out$effect_tests <- et
  if (isTRUE(args$vif)) {
    nk <- which(kept & colnames(X) != "(Intercept)")
    if (length(nk) >= 2) { cw <- cov.wt(X[, nk, drop = FALSE], wt = w / sum(w), cor = TRUE)$cor; v <- diag(solve(cw)); for (q in seq_along(nk)) out$parameter_estimates[[nk[q]]]$vif <- v[q] }
    else if (length(nk) == 1) out$parameter_estimates[[nk]]$vif <- 1
  }
  if (isTRUE(args$details)) {   # LS means and Tukey HSD for terms made only of nominal factors
    det <- list()
    nomf <- P$facs[vapply(P$facs, function(f) is.factor(P$d[[f]]), logical(1))]
    base <- P$d[1, , drop = FALSE]
    for (f in P$facs) if (!is.factor(P$d[[f]])) base[[f]] <- sum(P$wf * P$d[[f]]) / sum(P$wf)
    Vc <- vcov(fit, complete = FALSE); beta <- coef(fit)[kept]
    for (ti in seq_along(P$terms)) {
      t <- P$terms[[ti]]
      if (!all(t %in% nomf)) { det[[ti]] <- list(); next }
      cells <- expand.grid(lapply(P$d[t], levels), stringsAsFactors = FALSE); names(cells) <- t
      others <- setdiff(nomf, t)
      grid <- if (length(others)) expand.grid(lapply(P$d[others], levels), stringsAsFactors = FALSE) else NULL
      Lrows <- lapply(seq_len(nrow(cells)), function(i) {
        nd <- base[rep(1, if (is.null(grid)) 1 else nrow(grid)), , drop = FALSE]
        for (f in t) nd[[f]] <- factor(rep(cells[[f]][i], nrow(nd)), levels = levels(P$d[[f]]))
        if (!is.null(grid)) for (f in others) nd[[f]] <- factor(grid[[f]], levels = levels(P$d[[f]]))
        colMeans(fmr_rows(P, nd))
      })
      lsm <- lapply(Lrows, function(L) { Lk <- L[kept]; list(lsmean = sum(Lk * beta), std_error = sqrt(as.numeric(t(Lk) %*% Vc %*% Lk))) })
      item <- list(lsmeans = lsm)
      if (length(t) == 1 && dfe >= 2) {
        k <- length(lsm); prs <- list(); crit <- qtukey(conf, k, dfe) / sqrt(2)
        for (i in seq_len(k - 1)) for (j in (i + 1):k) { dx <- (Lrows[[i]] - Lrows[[j]])[kept]; dd <- lsm[[i]]$lsmean - lsm[[j]]$lsmean; sed <- sqrt(as.numeric(t(dx) %*% Vc %*% dx))
          pv <- ptukey(abs(dd) / sed * sqrt(2), k, dfe, lower.tail = FALSE)
          prs[[length(prs) + 1]] <- list(difference = abs(dd), std_err_dif = sed, lower_cl = abs(dd) - crit * sed, upper_cl = abs(dd) + crit * sed, p_value = pv) }
        prs <- prs[order(-vapply(prs, function(q) q$difference, numeric(1)))]
        item$tukey <- list(quantile = crit, alpha = 1 - conf, pairs = prs)
      }
      det[[ti]] <- item
    }
    out$effect_details <- Filter(function(z) length(z) > 0, det)
  }
  out
}
# model-matrix rows for new data under the same terms and contrasts as the fit: stack the new rows under the data, build X once
# so the factor coding is identical, then take the new rows.
fmr_rows <- function(P, nd) {
  nd <- nd[, names(P$d), drop = FALSE]; allx <- rbind(P$d, nd); X <- fmr_X(allx, P$exprs); X[nrow(P$d) + seq_len(nrow(nd)), , drop = FALSE]
}

fmr_logistic <- function(cols, args, yn, conf, converged) {
  P <- fmr_prepare(cols, args, yn, "logistic"); d <- P$d; X <- fmr_X(d, P$exprs)
  lev <- sort(unique(d$.y), method = "radix"); y1 <- as.numeric(d$.y == lev[1]); pw <- d$.w * d$.f
  ctl <- if (converged) glm.control(epsilon = 1e-14, maxit = 200) else glm.control()
  q <- qr(X * sqrt(pw), tol = 1e-10); kept <- seq_len(ncol(X)) %in% q$pivot[seq_len(q$rank)]
  Xk <- X[, kept, drop = FALSE]
  fit <- suppressWarnings(glm.fit(Xk, y1, weights = pw, family = binomial(), control = ctl)); N <- sum(d$.f); r <- ncol(Xk)
  mu <- fit$fitted.values; V <- chol2inv(fit$qr$qr[seq_len(r), seq_len(r), drop = FALSE]); se <- sqrt(diag(V)); est <- fit$coefficients; chi <- (est / se)^2
  full <- fit$deviance / 2; reduced <- fit$null.deviance / 2; dif <- reduced - full
  pe <- list(); k <- 0
  for (j in seq_along(kept)) if (kept[j]) { k <- k + 1; pe[[j]] <- list(estimate = est[k], std_error = se[k], chisq = chi[k], prob = pchisq(chi[k], 1, lower.tail = FALSE)) } else pe[[j]] <- list(biased = TRUE)
  asg <- attr(X, "assign"); ak <- asg[kept]; eff <- list()
  for (ti in seq_along(P$terms)) { cj <- which(ak == ti); if (!length(cj)) { eff[[ti]] <- list(df = 0); next }
    f2 <- suppressWarnings(glm.fit(Xk[, -cj, drop = FALSE], y1, weights = pw, family = binomial(), control = ctl)); cs <- f2$deviance - fit$deviance
    eff[[ti]] <- list(df = length(cj), chisq = cs, prob = pchisq(cs, length(cj), lower.tail = FALSE)) }
  list(n = nrow(d), observations = N, rank = r,
       whole_model = list(neg_loglik_difference = dif, neg_loglik_full = full, neg_loglik_reduced = reduced, chisq = 2 * dif, df = r - 1, prob = pchisq(2 * dif, r - 1, lower.tail = FALSE),
                          rsquare_u = dif / reduced, aicc = 2 * full + 2 * r + 2 * r * (r + 1) / (N - r - 1), bic = 2 * full + r * log(N), observations = N),
       parameter_estimates = pe, effect_tests = eff, prob = as.numeric(mu))
}
