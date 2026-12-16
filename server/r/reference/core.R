# Reference for the Distribution, Multivariate, Principal Components and Hierarchical Cluster analyses (ops describe,
# distribution, distribution_extra, correlations, pca, pca_ext, multivariate_methods, hierarchical_cluster).
# Independent of the ops: R's own functions (t.test, wilcox.test, cor.test, eigen, MASS::fitdistr, prop.test, chisq.test,
# stats::lm) or textbook formulas written here. Each function returns a list shaped like our result, holding only what is
# computed independently.

# The quantile definition (Weibull plotting position, (n + 1) p), written out rather than calling quantile(type = 6).
q6 <- function(x, p) {
  x <- sort(x); n <- length(x); h <- (n + 1) * p
  vapply(h, function(hh) { if (hh <= 1) x[1] else if (hh >= n) x[n] else { lo <- floor(hh); x[lo] + (hh - lo) * (x[lo + 1] - x[lo]) } }, numeric(1))
}
ref_describe <- function(cols, args) {
  list(columns = lapply(names(cols), function(nm) {
    x <- cnum(cols[[nm]]); isnum <- mean(!is.na(x[!is.na(flat(cols[[nm]]))])) > 0.95
    if (isnum) { ok <- x[!is.na(x)]; list(name = nm, n = length(ok), missing = sum(is.na(x)), min = min(ok), max = max(ok), mean = mean(ok)) }
    else list(name = nm)
  }))
}

ref_distribution <- function(cols, args) {
  v <- cols[[args$column]]
  x <- cnum(v); x <- x[!is.na(x)]
  if (isTRUE(args$log)) x <- log10(x[x > 0])
  n <- length(x)
  probs <- c(1, 0.995, 0.975, 0.9, 0.75, 0.5, 0.25, 0.1, 0.025, 0.005, 0)
  tt <- t.test(x)
  qs <- q6(x, probs)
  q <- q6(x, c(0.25, 0.5, 0.75)); iqr <- q[3] - q[1]
  inside <- x[x >= q[1] - 1.5 * iqr & x <= q[3] + 1.5 * iqr]
  sw <- shapiro.test(x)
  # Sturges breaks pretty()-rounded, counts by cut (left-open, right-closed, lowest included), as hist() defines them.
  brk <- pretty(range(x), n = if (is.null(args$bins)) ceiling(log2(n) + 1) else as.integer(args$bins))
  cnt <- as.integer(table(cut(x, brk, right = TRUE, include.lowest = TRUE)))
  list(n = n,
       quantiles = lapply(seq_along(probs), function(i) list(prob = probs[i], value = qs[i])),
       summary = list(mean = mean(x), std_dev = sd(x), std_err_mean = sd(x) / sqrt(n), upper_95_mean = tt$conf.int[2], lower_95_mean = tt$conf.int[1], n = n),
       histogram = list(breaks = brk, counts = cnt),
       box = list(q1 = q[1], median = q[2], q3 = q[3], whisker_low = min(inside), whisker_high = max(inside), mean = mean(x)),
       normal_quantile = list(x = sort(x), z = qnorm((seq_len(n) - 0.5) / n)),
       shapiro = list(w = unname(sw$statistic), p = sw$p.value))
}
ref_distribution_nominal <- function(cols, args) {
  s <- cchr(cols[[args$column]]); s <- s[!is.na(s) & s != ""]; tb <- table(s)
  list(n = length(s), n_levels = length(tb), frequencies = lapply(seq_along(tb), function(i) list(level = names(tb)[i], count = as.integer(tb[i]), prob = as.numeric(tb[i]) / length(s))))
}

aicc_ref <- function(m2ll, k, n) m2ll + 2 * k + 2 * k * (k + 1) / (n - k - 1)

ref_distribution_extra <- function(cols, args) {
  want <- unlist(args$want); has <- function(k) k %in% want
  level <- if (is.null(args$level)) 0.95 else as.numeric(args$level)
  v <- cols[[args$column]]
  out <- list()
  if (is.null(args$continuous) || isTRUE(args$continuous)) {
    x <- cnum(v); x <- x[!is.na(x)]; if (isTRUE(args$log)) x <- log10(x[x > 0]); n <- length(x)
    if (has("fit_normal")) {
      tt <- t.test(x); s <- sd(x); m2 <- -2 * sum(dnorm(x, mean(x), s, log = TRUE))
      fd <- MASS::fitdistr(x, "normal")
      out$fit_normal <- list(mu = unname(fd$estimate[1]), mu_lower = tt$conf.int[1], mu_upper = tt$conf.int[2],
                             sigma_lower = sqrt((n - 1) * s^2 / qchisq(0.975, n - 1)), sigma_upper = sqrt((n - 1) * s^2 / qchisq(0.025, n - 1)),
                             sigma = unname(fd$estimate[2]), neg2loglik = m2, aicc = aicc_ref(m2, 2, n), n = n)
    }
    if (has("fit_lognormal") && all(x > 0)) {
      fd <- MASS::fitdistr(x, "lognormal"); z <- qnorm(0.975)
      out$fit_lognormal <- list(mu = unname(fd$estimate[1]), sigma = unname(fd$estimate[2]),
        mu_lower = unname(fd$estimate[1] - z * fd$sd[1]), mu_upper = unname(fd$estimate[1] + z * fd$sd[1]),
        sigma_lower = unname(fd$estimate[2] - z * fd$sd[2]), sigma_upper = unname(fd$estimate[2] + z * fd$sd[2]),
        neg2loglik = -2 * as.numeric(fd$loglik), aicc = aicc_ref(-2 * as.numeric(fd$loglik), 2, n), n = n)
    }
    if (has("fit_exponential") && all(x >= 0) && mean(x) > 0) {
      fd <- MASS::fitdistr(x, "exponential"); th <- 1 / unname(fd$estimate[1])
      out$fit_exponential <- list(theta = th, theta_lower = 2 * n * th / qchisq(0.975, 2 * n), theta_upper = 2 * n * th / qchisq(0.025, 2 * n),
        neg2loglik = -2 * as.numeric(fd$loglik), aicc = aicc_ref(-2 * as.numeric(fd$loglik), 1, n), n = n)
    }
    if (has("test_mean")) {
      mu0 <- args$mu0; two <- t.test(x, mu = mu0); gt <- t.test(x, mu = mu0, alternative = "greater"); lt <- t.test(x, mu = mu0, alternative = "less")
      d <- x - mu0; d <- d[d != 0]; nz <- length(d); exact <- nz < 50 && length(unique(abs(d))) == nz
      w <- function(alt) suppressWarnings(wilcox.test(x, mu = mu0, alternative = alt, exact = exact))
      w2 <- w("two.sided")
      out$test_mean <- list(estimate = mean(x), df = n - 1, std_dev = sd(x),
        t = list(statistic = unname(two$statistic), prob_two = two$p.value, prob_gt = gt$p.value, prob_lt = lt$p.value),
        signed_rank = list(statistic = unname(w2$statistic) - nz * (nz + 1) / 4, prob_two = w2$p.value, prob_gt = w("greater")$p.value, prob_lt = w("less")$p.value, exact = exact, n = nz))
    }
    if (has("test_sd")) {
      sd0 <- args$sd0; chi <- (n - 1) * var(x) / sd0^2
      out$test_sd <- list(estimate = sd(x), df = n - 1, chisq = chi, prob_gt = 1 - pchisq(chi, n - 1), prob_lt = pchisq(chi, n - 1),
                          prob_min = min(1, 2 * min(pchisq(chi, n - 1), 1 - pchisq(chi, n - 1))))
    }
    if (has("ci")) {
      tt <- t.test(x, conf.level = level); a <- 1 - level
      out$ci <- list(level = level, mean = list(estimate = mean(x), lower = tt$conf.int[1], upper = tt$conf.int[2]),
        std_dev = list(estimate = sd(x), lower = sqrt((n - 1) * var(x) / qchisq(1 - a / 2, n - 1)), upper = sqrt((n - 1) * var(x) / qchisq(a / 2, n - 1))))
    }
    if (has("cdf")) { ux <- sort(unique(x)); out$cdf <- list(x = ux, p = ecdf(x)(ux)) }
  } else {
    s <- cchr(v); s <- s[!is.na(s) & s != ""]; tb <- table(s); n <- length(s); lev <- names(tb); k <- length(lev)
    if (has("ci")) out$ci <- list(level = level, rows = lapply(seq_len(k), function(i) { pt <- prop.test(as.numeric(tb[i]), n, conf.level = level, correct = FALSE)
      list(level = lev[i], lower = pt$conf.int[1], upper = pt$conf.int[2]) }))
    if (has("test_probs")) {
      hyp <- rep(1 / k, k); names(hyp) <- lev
      if (!is.null(args$probs)) for (g in names(args$probs)) hyp[g] <- as.numeric(args$probs[[g]])
      hyp <- hyp / sum(hyp); obs <- as.numeric(tb); e <- n * hyp
      pe <- suppressWarnings(chisq.test(obs, p = hyp)); lr <- 2 * sum(obs[obs > 0] * log(obs[obs > 0] / e[obs > 0]))
      out$test_probs <- list(levels = lev, estimated = obs / n, hypothesized = as.numeric(hyp), df = k - 1,
        tests = list(list(test = "Likelihood Ratio", chisq = lr, df = k - 1, prob = 1 - pchisq(lr, k - 1)),
                     list(test = "Pearson", chisq = unname(pe$statistic), df = k - 1, prob = pe$p.value)))
    }
  }
  out
}

cc_frame <- function(cols, names) { d <- as.data.frame(lapply(names, function(n) cnum(cols[[n]]))); names(d) <- names; d[complete.cases(d), , drop = FALSE] }

ref_correlations <- function(cols, args) {
  d <- cc_frame(cols, unlist(args$columns))
  list(n = nrow(d), matrix = lapply(seq_len(ncol(d)), function(i) as.numeric(cor(d)[i, ])),
       means = as.numeric(sapply(d, mean)), std_devs = as.numeric(sapply(d, sd)))
}

# Principal components from eigen() of the correlation (or covariance) matrix. Signs: each component is flipped so that
# its largest loading in absolute value is positive (our documented convention; the sign of an eigenvector is arbitrary).
eig_pc <- function(d, on_cov) {
  X <- as.matrix(d); Xc <- scale(X, center = TRUE, scale = FALSE)
  S <- if (on_cov) cov(X) else cor(X)
  e <- eigen(S, symmetric = TRUE)
  V <- e$vectors
  for (j in seq_len(ncol(V))) { a <- abs(V[, j]); i <- which(a >= max(a) - 1e-9)[1]; if (V[i, j] < 0) V[, j] <- -V[, j] }
  Z <- if (on_cov) Xc else scale(X)
  list(values = e$values, vectors = V, scores = Z %*% V, Z = Z)
}
ref_pca <- function(cols, args) {
  d <- cc_frame(cols, unlist(args$columns)); on_cov <- isTRUE(args$on_covariances)
  p <- eig_pc(d, on_cov); k <- ncol(d); ev <- p$values; pct <- 100 * ev / sum(ev)
  list(n = nrow(d),
       eigenvalues = lapply(seq_len(k), function(i) list(number = i, eigenvalue = ev[i], percent = pct[i], cum_percent = sum(pct[1:i]))),
       eigenvectors = lapply(seq_len(k), function(i) as.numeric(p$vectors[i, ])),
       loadings = lapply(seq_len(k), function(i) as.numeric(p$vectors[i, ] * sqrt(ev))),
       scores = lapply(seq_len(min(k, 6)), function(j) as.numeric(p$scores[, j])))
}
ref_pca_ext <- function(cols, args) {
  d <- cc_frame(cols, unlist(args$columns)); on_cov <- isTRUE(args$on_covariances)
  p <- eig_pc(d, on_cov); n <- nrow(d); pp <- ncol(d); kmax <- min(pp, 6); alpha <- 0.05
  ev <- p$values; ok <- sqrt(ev) >= 1e-8 * sqrt(ev[1])
  t2 <- list(); ucl <- numeric(kmax); over <- integer(kmax); dm <- list(); dmu <- rep(NA_real_, kmax); dmo <- rep(NA_integer_, kmax)
  for (k in seq_len(kmax)) {
    sc <- p$scores[, 1:k, drop = FALSE]
    t2k <- if (all(ok[1:k])) as.numeric(colSums(t(sc^2) / ev[1:k])) else rep(NA_real_, n)
    t2[[k]] <- t2k; ucl[k] <- (n - 1)^2 / n * qbeta(1 - alpha, k / 2, (n - k - 1) / 2); over[k] <- sum(t2k > ucl[k])
    if (k < pp && ok[k + 1]) {
      E <- p$Z - sc %*% t(p$vectors[, 1:k, drop = FALSE]); ss <- rowSums(E^2)
      s0 <- sqrt(sum(ss) / ((n - k - 1) * (pp - k))); di <- sqrt(ss / (pp - k)) / s0
      crit <- sqrt(qf(1 - alpha, pp - k, (n - k - 1) * (pp - k)))
      dm[[k]] <- as.numeric(di); dmu[k] <- crit; dmo[k] <- sum(di > crit)
    } else dm[k] <- list(NULL)
  }
  list(outliers = list(alpha = alpha, k_max = kmax, t2 = t2, t2_ucl = as.list(ucl), t2_over = as.list(over),
                       dmodx = dm, dmodx_ucl = as.list(dmu), dmodx_over = as.list(dmo)))
}

ref_multivariate_methods <- function(cols, args) {
  nms <- unlist(args$columns); blocks <- unlist(args$blocks); alpha <- if (is.null(args$alpha)) 0.05 else args$alpha
  full <- as.data.frame(lapply(nms, function(n) cnum(cols[[n]]))); names(full) <- nms
  d <- full[complete.cases(full), , drop = FALSE]; p <- length(nms); R <- cor(d)
  out <- list()
  if ("covariance" %in% blocks) out$covariance <- list(matrix = lapply(seq_len(p), function(i) as.numeric(cov(d)[i, ])))
  if ("pairwise" %in% blocks) {
    rws <- list()
    for (i in 1:(p - 1)) for (j in (i + 1):p) {
      ct <- cor.test(full[[i]], full[[j]], conf.level = 1 - alpha)
      rws[[length(rws) + 1]] <- list(variable = nms[i], by_variable = nms[j], correlation = unname(ct$estimate), count = sum(complete.cases(full[, c(i, j)])),
                                     lower = ct$conf.int[1], upper = ct$conf.int[2], prob = ct$p.value)
    }
    out$pairwise <- list(alpha = alpha, rows = rws)
  }
  if ("nonparametric" %in% blocks) {
    sp <- list(); kd <- list()
    for (i in 1:(p - 1)) for (j in (i + 1):p) {
      x <- full[[i]]; y <- full[[j]]
      s <- suppressWarnings(cor.test(x, y, method = "spearman", exact = FALSE)); k <- suppressWarnings(cor.test(x, y, method = "kendall", exact = FALSE))
      sp[[length(sp) + 1]] <- list(variable = nms[i], by_variable = nms[j], rho = unname(s$estimate), prob = s$p.value)
      kd[[length(kd) + 1]] <- list(variable = nms[i], by_variable = nms[j], tau = unname(k$estimate), prob = k$p.value)
    }
    out$nonparametric <- list(spearman = sp, kendall = kd)
  }
  if ("inverse" %in% blocks) out$inverse <- list(matrix = lapply(seq_len(p), function(i) as.numeric(solve(R)[i, ])))
  if ("partial" %in% blocks) {   # partial correlation of i and j given the rest: correlation of the residuals of two regressions
    pc <- matrix(1, p, p)
    for (i in 1:(p - 1)) for (j in (i + 1):p) {
      rest <- setdiff(seq_len(p), c(i, j))
      if (length(rest)) { ri <- resid(lm(d[[i]] ~ as.matrix(d[, rest, drop = FALSE]))); rj <- resid(lm(d[[j]] ~ as.matrix(d[, rest, drop = FALSE]))) } else { ri <- d[[i]]; rj <- d[[j]] }
      pc[i, j] <- pc[j, i] <- cor(ri, rj)
    }
    out$partial <- list(matrix = lapply(seq_len(p), function(i) as.numeric(pc[i, ])))
  }
  if ("simple" %in% blocks) out$simple <- lapply(nms, function(nm) { x <- full[[nm]]; x <- x[!is.na(x)]; list(column = nm, mean = mean(x), std_dev = sd(x), n = length(x), min = min(x), max = max(x)) })
  if ("outliers" %in% blocks || "jackknife" %in% blocks) {
    X <- as.matrix(d); n <- nrow(X); ucl <- sqrt(qchisq(0.95, p))
    D <- sqrt(mahalanobis(X, colMeans(X), cov(X)))
    if ("outliers" %in% blocks) out$outliers <- list(distances = D, ucl = ucl, n = n, p = p, n_over = sum(D > ucl))
    if ("jackknife" %in% blocks && n > p + 2) {   # leave one out, by brute force
      J <- vapply(seq_len(n), function(i) sqrt(mahalanobis(X[i, , drop = FALSE], colMeans(X[-i, , drop = FALSE]), cov(X[-i, , drop = FALSE]))), numeric(1))
      out$jackknife <- list(distances = J, ucl = ucl, n = n, p = p, n_over = sum(J > ucl))
    }
  }
  if ("reliability" %in% blocks) {   # Cronbach 1951: alpha = k/(k-1) * (1 - trace(C) / sum(C)), C the covariance matrix; standardized: same with R
    ca <- function(C) { k <- nrow(C); k / (k - 1) * (1 - sum(diag(C)) / sum(C)) }
    C <- cov(d)
    out$reliability <- list(entire = ca(C), entire_std = ca(R), k = p,
      items = lapply(seq_len(p), function(j) list(column = nms[j], alpha = if (p > 2) ca(C[-j, -j, drop = FALSE]) else NULL, alpha_std = if (p > 2) ca(R[-j, -j, drop = FALSE]) else NULL)))
  }
  list(n = nrow(d), blocks = out)
}

# Hierarchical clustering written from the Lance-Williams update formulas (textbook, O(n^3)); shares no code with hclust.
lw_cluster <- function(M, method, distance) {
  n <- nrow(M)
  D <- switch(distance, euclidean = as.matrix(dist(M)), manhattan = as.matrix(dist(M, "manhattan")), correlation = 1 - cor(t(M)))
  sq <- method %in% c("ward", "centroid")
  if (sq) D <- D^2
  diag(D) <- Inf
  size <- rep(1, n); active <- rep(TRUE, n); id <- as.list(seq_len(n)); heights <- numeric(n - 1); mem <- vector("list", n - 1)
  for (s in seq_len(n - 1)) {
    Dm <- D; Dm[!active, ] <- Inf; Dm[, !active] <- Inf
    w <- which(Dm == min(Dm), arr.ind = TRUE)[1, ]; i <- min(w); j <- max(w)
    heights[s] <- if (sq) sqrt(max(D[i, j], 0)) else D[i, j]
    for (k in which(active)) if (k != i && k != j) {
      ni <- size[i]; nj <- size[j]; nk <- size[k]
      d <- switch(method,
        single = min(D[i, k], D[j, k]), complete = max(D[i, k], D[j, k]),
        average = (ni * D[i, k] + nj * D[j, k]) / (ni + nj),
        ward = ((ni + nk) * D[i, k] + (nj + nk) * D[j, k] - nk * D[i, j]) / (ni + nj + nk),
        centroid = (ni * D[i, k] + nj * D[j, k]) / (ni + nj) - ni * nj * D[i, j] / (ni + nj)^2)
      D[i, k] <- D[k, i] <- d
    }
    id[[i]] <- c(id[[i]], id[[j]]); size[i] <- size[i] + size[j]; active[j] <- FALSE; D[j, ] <- Inf; D[, j] <- Inf
    mem[[s]] <- id[[i]]
  }
  list(heights = heights, members = mem, id = id)
}
ref_hierarchical_cluster <- function(cols, args) {
  nms <- unlist(args$columns); method <- if (is.null(args$method)) "ward" else args$method
  distance <- if (is.null(args$distance)) "euclidean" else args$distance; k <- if (is.null(args$k)) 3 else args$k
  X <- as.matrix(cc_frame(cols, nms)); n <- nrow(X)
  M <- if (is.null(args$standardize) || isTRUE(args$standardize)) scale(X) else X
  r <- lw_cluster(M, method, distance)
  # partition after n - k merges, as a sorted vector of cluster sizes (ours numbers clusters by dendrogram position)
  grp <- as.list(seq_len(n)); lab <- seq_len(n)
  for (s in seq_len(n - k)) {
    m <- r$members[[s]]; lab[m] <- min(m)
  }
  list(n = n, heights = r$heights, sizes = sort(as.integer(table(lab)), decreasing = TRUE))
}
