# Stemleaf: Classifier (multi-class prediction with honest cross-validation and a locked model). The JavaScript port is
# ui/kit-r-classifier.js; r/compare.mjs classifier proves the two agree to 1e-9. Every step is hand-written base R so the
# port can repeat it exactly.
#
# Samples are rows, features are continuous columns, `class` is a nominal column (levels sorted, C collation).
#
# Conventions (kept identical in the port):
#  - NO LEAKAGE. Every data-dependent choice is made on the training rows of the fold at hand: feature selection (top n
#    by one-way F or by variance), centering and scaling constants, class priors, centroids, penalties, the tuning
#    parameter (by an inner cross-validation of the training rows, with feature selection redone in each inner fold).
#    The performance reported comes from rows that no step of that fit has seen (nested cross-validation).
#  - Folds: stratified by class, repeated; a seeded mulberry32 generator (never R's RNG). Units are samples, or the
#    groups of the `group` column (a group never straddles training and test); a group's stratum is its most frequent
#    class (ties: the first class). Within a class the units are shuffled (Fisher-Yates, as doe_shuffle in op_doe.R) and
#    dealt to folds round robin, the dealing continuing across classes so fold sizes balance. Leave-one-out leaves out
#    one unit at a time. Seeds: outer repeat r uses seed + 7919 (r - 1); inner tuning folds of outer fold f of repeat r use
#    seed + 100003 r + 1009 f; the locked model's tuning uses seed + 424243; learning curve draws use seed + 900001 + ...
#  - Tuning picks the candidate with the fewest inner-CV misclassifications; ties go to the most regularized candidate
#    (larger shrinkage threshold, larger k, larger penalty).
#  - The out-of-fold class probabilities of the repeats are averaged per sample; every reported number is computed from
#    those averaged probabilities (a sample's probabilities from every repeat come from models that never saw it).
#  - Methods: shrunken centroids (Tibshirani, Hastie, Narasimhan, Chu 2002), diagonal LDA, a linear predictor score in the
#    style of Wright et al. (2003) (not a reproduction of the published method), k nearest neighbors, elastic net multinomial regression by cyclic coordinate descent on a
#    quadratic approximation per class (the scheme of Friedman, Hastie, Tibshirani 2010), with fixed iteration rules.

CLF_M32 <- 4294967296
clf_xor <- function(a, b) bitwXor(as.integer(a %/% 65536), as.integer(b %/% 65536)) * 65536 + bitwXor(as.integer(a %% 65536), as.integer(b %% 65536))
clf_or <- function(a, b) bitwOr(as.integer(a %/% 65536), as.integer(b %/% 65536)) * 65536 + bitwOr(as.integer(a %% 65536), as.integer(b %% 65536))
clf_imul <- function(a, b) {
  ah <- a %/% 65536; al <- a %% 65536; bh <- b %/% 65536; bl <- b %% 65536
  (((ah * bl + al * bh) %% 65536) * 65536 + al * bl) %% CLF_M32
}
clf_rng <- function(seed) {
  st <- seed %% CLF_M32
  function() {
    st <<- (st + 1831565813) %% CLF_M32
    a <- clf_xor(st, st %/% 32768)
    t <- clf_imul(a, clf_or(st, 1))
    b <- clf_xor(t, t %/% 128)
    t <- clf_xor((t + clf_imul(b, clf_or(t, 61))) %% CLF_M32, t)
    clf_xor(t, t %/% 16384) / CLF_M32
  }
}
clf_shuffle <- function(n, rng) {
  p <- seq_len(n)
  if (n > 1) for (i in n:2) { j <- floor(rng() * i) + 1; t <- p[i]; p[i] <- p[j]; p[j] <- t }
  p
}

CLF_METHOD_NAMES <- c("centroids", "lps", "dlda", "knn", "logistic")
CLF_MAX_FEATURES <- 30000L
CLF_MAX_SAMPLES <- 500
CLF_MAXOUT <- 100
CLF_MAXIN <- 500
CLF_TOL_IN <- 1e-9
CLF_TOL_OUT <- 1e-9

clf_arr <- function(v) as.list(unname(v))
clf_rows <- function(M) lapply(seq_len(nrow(M)), function(i) as.list(unname(M[i, ])))
clf_unrows <- function(L) matrix(as.numeric(unlist(L)), nrow = length(L), byrow = TRUE)
clf_get <- function(a, nm, def) { v <- a[[nm]]; if (is.null(v)) def else v }
clf_i <- function(x) sprintf("%d", as.integer(x))
clf_argmax <- function(P) apply(P, 1, function(r) which(r >= max(r) - 1e-12)[1])
clf_median <- function(x) { s <- sort(x); n <- length(s); if (n %% 2 == 1) s[(n + 1) / 2] else (s[n / 2] + s[n / 2 + 1]) / 2 }
clf_soft <- function(u, t) if (u > t) u - t else if (u < -t) u + t else 0
clf_softmax <- function(E) {
  m <- apply(E, 1, max)
  Q <- exp(E - m)
  Q / rowSums(Q)
}

# ---- configuration --------------------------------------------------------------------------------------------------
clf_cfg <- function(args) {
  cfg <- list(
    mode = clf_get(args, "mode", "cv"),
    method = clf_get(args, "method", "centroids"),
    select = clf_get(args, "select", "none"),
    n_select = as.numeric(clf_get(args, "n_select", 100)),
    folds = as.numeric(clf_get(args, "folds", 5)),
    repeats = as.numeric(clf_get(args, "repeats", 1)),
    seed = as.numeric(clf_get(args, "seed", 1)),
    loo = isTRUE(args$loo),
    inner_folds = as.numeric(clf_get(args, "inner_folds", 5)),
    tune = !identical(args$tune, FALSE),
    param = if (is.null(args$param)) NA_real_ else as.numeric(args$param),
    priors = clf_get(args, "priors", "proportional"),
    n_thresholds = as.numeric(clf_get(args, "n_thresholds", 30)),
    n_genes = as.numeric(clf_get(args, "n_genes", 50)),
    k_grid = as.numeric(unlist(clf_get(args, "k_grid", list(1, 3, 5, 7, 9, 11, 13, 15)))),
    k = as.numeric(clf_get(args, "k", 5)),
    distance = clf_get(args, "distance", "euclidean"),
    knn_scale = !identical(args$knn_scale, FALSE),
    alpha = as.numeric(clf_get(args, "alpha", 0.5)),
    n_lambda = as.numeric(clf_get(args, "n_lambda", 20)),
    lambda_ratio = as.numeric(clf_get(args, "lambda_ratio", 0.01)),
    threshold = as.numeric(clf_get(args, "threshold", 0)),
    learning_curve = isTRUE(args$learning_curve),
    lock = isTRUE(args$lock)
  )
  if (!cfg$method %in% CLF_METHOD_NAMES) stop(paste0("unknown method '", cfg$method, "'; use one of ", paste(CLF_METHOD_NAMES, collapse = ", ")))
  if (!cfg$select %in% c("none", "f", "variance")) stop("select must be none, f or variance")
  if (!cfg$priors %in% c("proportional", "equal")) stop("priors must be proportional or equal")
  if (!cfg$distance %in% c("euclidean", "correlation")) stop("distance must be euclidean or correlation")
  if (!is.finite(cfg$n_select) || cfg$n_select < 1) stop("n_select must be at least 1")
  if (!is.finite(cfg$folds) || cfg$folds < 2 || cfg$folds != floor(cfg$folds)) stop("folds must be a whole number of at least 2")
  if (!is.finite(cfg$inner_folds) || cfg$inner_folds < 2 || cfg$inner_folds != floor(cfg$inner_folds)) stop("inner_folds must be a whole number of at least 2")
  if (!is.finite(cfg$repeats) || cfg$repeats < 1 || cfg$repeats > 50 || cfg$repeats != floor(cfg$repeats)) stop("repeats must be a whole number from 1 to 50")
  if (!is.finite(cfg$seed) || cfg$seed < 0 || cfg$seed != floor(cfg$seed) || cfg$seed > 1e9) stop("seed must be a whole number from 0 to 1000000000")
  if (!is.finite(cfg$threshold) || cfg$threshold < 0 || cfg$threshold > 1) stop("threshold must be between 0 and 1")
  if (!is.finite(cfg$alpha) || cfg$alpha < 0 || cfg$alpha > 1) stop("alpha must be between 0 and 1")
  if (!is.finite(cfg$n_thresholds) || cfg$n_thresholds < 2 || cfg$n_thresholds > 200) stop("n_thresholds must be from 2 to 200")
  if (!is.finite(cfg$n_lambda) || cfg$n_lambda < 2 || cfg$n_lambda > 200) stop("n_lambda must be from 2 to 200")
  if (!is.finite(cfg$lambda_ratio) || cfg$lambda_ratio <= 0 || cfg$lambda_ratio >= 1) stop("lambda_ratio must be between 0 and 1, exclusive")
  if (!length(cfg$k_grid) || any(!is.finite(cfg$k_grid)) || any(cfg$k_grid < 1) || any(cfg$k_grid != floor(cfg$k_grid))) stop("k_grid must be whole numbers of at least 1")
  if (!is.finite(cfg$k) || cfg$k < 1 || cfg$k != floor(cfg$k)) stop("k must be a whole number of at least 1")
  if (!is.finite(cfg$n_genes) || cfg$n_genes < 0) stop("n_genes must be 0 (all) or a positive whole number")
  cfg$k_grid <- sort(unique(cfg$k_grid))
  cfg
}

# ---- data -----------------------------------------------------------------------------------------------------------
clf_scale_rule <- function(X) {
  v <- as.numeric(X)
  if (all(v >= 0) && max(v) >= 100 && mean(abs(v - round(v)) < 1e-9) >= 0.99) "count-like" else "log-like"
}

clf_prep <- function(cols, args) {
  cl <- args[["class"]]
  if (is.null(cl) || !nzchar(cl)) stop("class (the column holding the class labels) is required")
  if (is.null(cols[[cl]])) stop(paste0("unknown column '", cl, "'"))
  feats <- as.character(unlist(args$features))
  if (length(feats) < 2) stop("give at least 2 feature columns (features, or feature_pattern in the tile)")
  if (anyDuplicated(feats)) stop("features lists a column more than once")
  if (cl %in% feats) stop("the class column cannot also be a feature")
  for (f in feats) if (is.null(cols[[f]])) stop(paste0("unknown feature column '", f, "'"))
  if (length(feats) > CLF_MAX_FEATURES) stop(paste0(clf_i(length(feats)), " features is more than the limit of ", clf_i(CLF_MAX_FEATURES), " per call; filter to the top variance or the expressed genes with the matrix tools first"))
  gname <- args$group
  if (!is.null(gname) && !nzchar(gname)) gname <- NULL
  if (!is.null(gname) && is.null(cols[[gname]])) stop(paste0("unknown group column '", gname, "'"))
  yv <- chr(cols[[cl]])
  gv <- if (is.null(gname)) NULL else chr(cols[[gname]])
  keep <- !is.na(yv) & yv != ""
  if (!is.null(gv)) keep <- keep & !is.na(gv) & gv != ""
  rows <- which(keep)
  n_dropped <- length(yv) - length(rows)
  n <- length(rows)
  if (n > CLF_MAX_SAMPLES) stop(paste0(clf_i(n), " samples is more than the limit of ", clf_i(CLF_MAX_SAMPLES), " per call; use the Data Filter or subset_table to reduce the table"))
  X <- matrix(0, n, length(feats))
  bad_f <- character(0); bad_n <- numeric(0)
  for (j in seq_along(feats)) {
    v <- num(cols[[feats[j]]])[rows]
    nb <- sum(is.na(v) | !is.finite(v))
    if (nb > 0) { bad_f <- c(bad_f, feats[j]); bad_n <- c(bad_n, nb) } else X[, j] <- v
  }
  if (length(bad_f)) {
    stop(paste0(clf_i(length(bad_f)), " feature", if (length(bad_f) == 1) " has" else "s have", " missing or non-finite values among the ", clf_i(n), " samples used (",
                paste(paste0(head(bad_f, 8), ": ", clf_i(head(bad_n, 8))), collapse = ", "), if (length(bad_f) > 8) paste0(", and ", clf_i(length(bad_f) - 8), " more") else "",
                "), and the classifier needs complete data. Fill them in with matrix_transform ({op:\"impute\", method:\"median\"}; that tool works on a features-in-rows table, so transpose the table first and transpose the result back), ",
                "drop those features with matrix_transform {op:\"filter\", max_missing:0}, or leave out the samples that have them with the Data Filter"))
  }
  ys <- yv[rows]
  classes <- sort(unique(ys), method = "radix")
  K <- length(classes)
  if (K < 2) stop("class has only one level among the samples used; a classifier needs at least two")
  y <- match(ys, classes)
  cnt <- tabulate(y, nbins = K)
  for (k in seq_len(K)) if (cnt[k] < 2) stop(paste0("class '", classes[k], "' has only ", clf_i(cnt[k]), " sample(s); every class needs at least 2"))
  unit <- if (is.null(gv)) seq_len(n) else match(gv[rows], unique(gv[rows]))
  list(X = X, y = y, unit = unit, classes = classes, K = K, features = feats, rows = rows - 1, n = n, p = length(feats), n_dropped = n_dropped,
       counts = cnt, scale_rule = clf_scale_rule(X), group = gname, n_groups = length(unique(unit)))
}

# ---- statistics shared by the methods -------------------------------------------------------------------------------
clf_colvar <- function(X) {
  n <- nrow(X); m <- colMeans(X)
  colSums((X - rep(m, each = n)) * (X - rep(m, each = n))) / (n - 1)
}
clf_class_stats <- function(X, y, K) {
  p <- ncol(X); M <- matrix(0, K, p); wss <- numeric(p); nk <- tabulate(y, nbins = K)
  for (k in seq_len(K)) {
    Xk <- X[y == k, , drop = FALSE]; mk <- colMeans(Xk); M[k, ] <- mk
    D <- Xk - rep(mk, each = nrow(Xk)); wss <- wss + colSums(D * D)
  }
  list(means = M, wss = wss, nk = nk)
}
clf_fstat <- function(X, y, K) {
  n <- nrow(X); st <- clf_class_stats(X, y, K); gm <- colMeans(X)
  bss <- numeric(ncol(X))
  for (k in seq_len(K)) { d <- st$means[k, ] - gm; bss <- bss + st$nk[k] * d * d }
  ifelse(st$wss > 0, (bss / (K - 1)) / (st$wss / (n - K)), ifelse(bss > 0, Inf, 0))
}
clf_select <- function(X, y, K, cfg) {
  p <- ncol(X)
  if (cfg$select == "none" || cfg$n_select >= p) return(seq_len(p))
  score <- if (cfg$select == "f") clf_fstat(X, y, K) else clf_colvar(X)
  ord <- order(-score, seq_len(p))
  sort(ord[seq_len(cfg$n_select)])
}
clf_priors <- function(nk, cfg) if (cfg$priors == "equal") rep(1 / length(nk), length(nk)) else nk / sum(nk)

# ---- method: nearest shrunken centroids -----------------------------------------------------------------------------
# Values are fractions of the largest standardized centroid difference (0 keeps every feature).
clf_pam_fit <- function(X, y, cfg, values) {
  n <- nrow(X); p <- ncol(X)
  K <- cfg$K
  if (n - K < 1) stop("too few samples for shrunken centroids (need more samples than classes)")
  st <- clf_class_stats(X, y, K)
  xbar <- colMeans(X)
  s <- sqrt(st$wss / (n - K))
  s0 <- clf_median(s)
  sd0 <- s + s0
  if (any(sd0 <= 0)) stop("every feature is constant within the classes; nothing to classify with")
  mk <- sqrt(1 / st$nk - 1 / n)
  scl <- mk %o% sd0
  base <- matrix(rep(xbar, each = K), K, p)
  d <- (st$means - base) / scl
  maxd <- max(abs(d))
  lp <- log(clf_priors(st$nk, cfg))
  lapply(values, function(f) {
    delta <- f * maxd
    dd <- sign(d) * pmax(abs(d) - delta, 0)
    list(center = xbar, sd0 = sd0, cent = base + scl * dd, logprior = lp, delta = delta, nonzero = colSums(dd != 0) > 0)
  })
}
clf_pam_predict <- function(m, X) {
  K <- nrow(m$cent); n <- nrow(X); D <- matrix(0, n, K)
  w <- rep(1 / (m$sd0 * m$sd0), each = n)
  for (k in seq_len(K)) { Dk <- X - rep(m$cent[k, ], each = n); D[, k] <- rowSums(Dk * Dk * w) - 2 * m$logprior[k] }
  Q <- exp(-(D - apply(D, 1, min)) / 2)
  Q / rowSums(Q)
}

# ---- method: diagonal LDA -------------------------------------------------------------------------------------------
clf_dlda_fit <- function(X, y, cfg, values) {
  n <- nrow(X); K <- cfg$K
  if (n - K < 1) stop("too few samples for diagonal LDA (need more samples than classes)")
  st <- clf_class_stats(X, y, K)
  s2 <- st$wss / (n - K)
  w <- ifelse(s2 > 0, 1 / s2, 0)
  if (all(w == 0)) stop("every feature is constant within the classes; nothing to classify with")
  list(list(cent = st$means, w = w, logprior = log(clf_priors(st$nk, cfg))))
}
clf_dlda_predict <- function(m, X) {
  K <- nrow(m$cent); n <- nrow(X); D <- matrix(0, n, K)
  w <- rep(m$w, each = n)
  for (k in seq_len(K)) { Dk <- X - rep(m$cent[k, ], each = n); D[, k] <- rowSums(Dk * Dk * w) - 2 * m$logprior[k] }
  Q <- exp(-(D - apply(D, 1, min)) / 2)
  Q / rowSums(Q)
}

# ---- method: linear predictor score ---------------------------------------------------------------------------------
# Wright et al. 2003: the score of a sample is the sum over the chosen genes of the gene's Welch t statistic times the
# expression; the score is modeled as normal in each class and the class probability follows from the two densities.
# Two classes: one score (class 2 against class 1). More: one score per class, that class against the rest, and the
# probabilities of the one-against-rest models are normalized to sum to one.
clf_welch_t <- function(X, pos) {
  A <- X[pos, , drop = FALSE]; B <- X[!pos, , drop = FALSE]
  n1 <- nrow(A); n0 <- nrow(B)
  v1 <- clf_colvar(A); v0 <- clf_colvar(B)
  den <- sqrt(v1 / n1 + v0 / n0)
  ifelse(den > 0, (colMeans(A) - colMeans(B)) / den, 0)
}
clf_lps_fit <- function(X, y, cfg, values) {
  K <- cfg$K; p <- ncol(X); nk <- tabulate(y, nbins = K)
  if (any(nk < 2)) stop("the linear predictor score needs at least 2 samples of every class in each training set; use fewer folds or merge classes")
  pri <- clf_priors(nk, cfg)
  units <- if (K == 2) list(2) else as.list(seq_len(K))
  U <- length(units)
  W <- matrix(0, U, p); mu <- matrix(0, U, 2); sdv <- matrix(0, U, 2); lpri <- matrix(0, U, 2)
  for (u in seq_len(U)) {
    pos <- y == units[[u]]
    t <- clf_welch_t(X, pos)
    keepn <- if (cfg$n_genes == 0 || cfg$n_genes >= p) p else cfg$n_genes
    ord <- order(-abs(t), seq_len(p))
    mask <- rep(0, p); mask[ord[seq_len(keepn)]] <- 1
    W[u, ] <- t * mask
    s <- as.numeric(X %*% W[u, ])
    sp <- s[pos]; sn <- s[!pos]
    mu[u, ] <- c(mean(sp), mean(sn))
    sdv[u, ] <- pmax(c(sqrt(sum((sp - mean(sp))^2) / (length(sp) - 1)), sqrt(sum((sn - mean(sn))^2) / (length(sn) - 1))), 1e-8)
    pp <- if (K == 2) pri[2] else pri[units[[u]]]
    lpri[u, ] <- c(log(pp), log(1 - pp))
  }
  list(list(W = W, mu = mu, sd = sdv, logprior = lpri, K = K))
}
clf_lps_predict <- function(m, X) {
  U <- nrow(m$W); n <- nrow(X); K <- m$K
  pp <- matrix(0, n, U)
  for (u in seq_len(U)) {
    s <- as.numeric(X %*% m$W[u, ])
    la <- m$logprior[u, 1] - log(m$sd[u, 1]) - (s - m$mu[u, 1])^2 / (2 * m$sd[u, 1] * m$sd[u, 1])
    lb <- m$logprior[u, 2] - log(m$sd[u, 2]) - (s - m$mu[u, 2])^2 / (2 * m$sd[u, 2] * m$sd[u, 2])
    pp[, u] <- 1 / (1 + exp(lb - la))
  }
  if (K == 2) return(cbind(1 - pp[, 1], pp[, 1]))
  tot <- rowSums(pp)
  P <- pp / tot
  P[tot <= 0, ] <- 1 / K
  P
}

# ---- method: k nearest neighbors ------------------------------------------------------------------------------------
clf_knn_fit <- function(X, y, cfg, values) {
  n <- nrow(X); K <- cfg$K
  center <- colMeans(X)
  sdv <- sqrt(clf_colvar(X))
  scale <- if (cfg$knn_scale) ifelse(sdv > 1e-10 * pmax(1, abs(center)), sdv, 1) else rep(1, ncol(X))
  Z <- (X - rep(center, each = n)) / rep(scale, each = n)
  lapply(values, function(k) list(center = center, scale = scale, Z = Z, y = y, k = min(k, n), K = K, corr = cfg$distance == "correlation"))
}
clf_row_unit <- function(A) {
  Ac <- A - rowMeans(A)
  nr <- sqrt(rowSums(Ac * Ac))
  Ac / ifelse(nr > 0, nr, 1)
}
clf_knn_predict <- function(m, X) {
  n <- nrow(X); nt <- nrow(m$Z)
  Zn <- (X - rep(m$center, each = n)) / rep(m$scale, each = n)
  if (m$corr) D <- 1 - clf_row_unit(Zn) %*% t(clf_row_unit(m$Z))
  else { D <- matrix(0, n, nt); for (j in seq_len(nt)) { dd <- Zn - rep(m$Z[j, ], each = n); D[, j] <- rowSums(dd * dd) } }
  P <- matrix(0, n, m$K)
  for (i in seq_len(n)) {
    ord <- order(D[i, ], seq_len(nt))
    P[i, ] <- tabulate(m$y[ord[seq_len(m$k)]], nbins = m$K) / m$k
  }
  P
}

# ---- method: elastic net multinomial regression ---------------------------------------------------------------------
# Objective (glmnet's scale): (1/n) sum_i [ log sum_k exp(eta_ik) - sum_k y_ik eta_ik ] + lambda sum_jk [ (1 - alpha)/2 b_jk^2 + alpha |b_jk| ],
# standardized features, unpenalized intercepts, all K classes carry coefficients (symmetric parametrization). The path goes
# from lambda_max = max |gradient at the null model| / max(alpha, 0.001) down; values are fractions of lambda_max.
clf_lg_solve <- function(Z, Y, B, b0, lambda, alpha) {
  n <- nrow(Z); p <- ncol(Z); K <- ncol(Y)
  l1 <- lambda * alpha; l2 <- lambda * (1 - alpha)
  eta <- matrix(rep(b0, each = n), n, K) + Z %*% B
  for (outer in seq_len(CLF_MAXOUT)) {
    maxch <- 0
    for (k in seq_len(K)) {
      P <- clf_softmax(eta)
      pk <- P[, k]
      w <- pmax(pk * (1 - pk), 1e-5)
      res <- (Y[, k] - pk) / w
      hj <- colSums(Z * Z * w) / n
      sw <- sum(w)
      bk0 <- B[, k]; b0k0 <- b0[k]
      bk <- bk0; b0k <- b0k0
      for (inner in seq_len(CLF_MAXIN)) {
        ch <- 0
        d0 <- sum(w * res) / sw
        b0k <- b0k + d0; res <- res - d0
        ch <- max(ch, d0 * d0 * sw / n)
        for (j in seq_len(p)) {
          h <- hj[j]
          if (h <= 0) next
          zj <- Z[, j]
          g <- sum(w * zj * res) / n
          u <- g + h * bk[j]
          nb <- clf_soft(u, l1) / (h + l2)
          d <- nb - bk[j]
          if (d != 0) { res <- res - zj * d; bk[j] <- nb; ch <- max(ch, h * d * d) }
        }
        if (ch < CLF_TOL_IN) break
      }
      eta[, k] <- b0k + as.numeric(Z %*% bk)
      maxch <- max(maxch, max(hj * (bk - bk0)^2), (b0k - b0k0)^2 * sw / n)
      B[, k] <- bk; b0[k] <- b0k
    }
    if (maxch < CLF_TOL_OUT) break
  }
  list(B = B, b0 = b0)
}
clf_lg_fit <- function(X, y, cfg, values) {
  n <- nrow(X); p <- ncol(X); K <- cfg$K
  center <- colMeans(X)
  sdv <- sqrt(clf_colvar(X))
  scale <- ifelse(sdv > 1e-10 * pmax(1, abs(center)), sdv, 1)
  Z <- (X - rep(center, each = n)) / rep(scale, each = n)
  Y <- matrix(0, n, K); for (k in seq_len(K)) Y[, k] <- as.numeric(y == k)
  ybar <- colMeans(Y)
  lam_max <- max(abs(crossprod(Z, Y - rep(ybar, each = n)))) / n / max(cfg$alpha, 1e-3)
  if (!(lam_max > 0)) lam_max <- 1
  B <- matrix(0, p, K); b0 <- log(ybar)
  ord <- order(-values, seq_along(values))
  out <- vector("list", length(values))
  for (ix in ord) {
    lam <- values[ix] * lam_max
    s <- clf_lg_solve(Z, Y, B, b0, lam, cfg$alpha)
    B <- s$B; b0 <- s$b0
    out[[ix]] <- list(center = center, scale = scale, B = B, b0 = b0, lambda = lam, alpha = cfg$alpha, nonzero = rowSums(abs(B) > 1e-8) > 0)
  }
  out
}
clf_lg_predict <- function(m, X) {
  n <- nrow(X)
  Z <- (X - rep(m$center, each = n)) / rep(m$scale, each = n)
  clf_softmax(matrix(rep(m$b0, each = n), n, length(m$b0)) + Z %*% m$B)
}

CLF_METHODS <- list(
  centroids = list(tunable = TRUE, fit = clf_pam_fit, predict = clf_pam_predict, mats = c("cent"), selected = function(m) m$nonzero,
                   grid = function(cfg, ntr) (seq_len(cfg$n_thresholds) - 1) / cfg$n_thresholds,
                   fixed = function(cfg, ntr) if (is.na(cfg$param)) 0 else cfg$param, final = function(grid, idx) grid[idx],
                   label = "shrinkage threshold (fraction of the largest standardized difference)"),
  lps = list(tunable = FALSE, fit = clf_lps_fit, predict = clf_lps_predict, mats = c("W", "mu", "sd", "logprior"), selected = function(m) colSums(m$W != 0) > 0,
             grid = NULL, fixed = function(cfg, ntr) 0, final = NULL, label = ""),
  dlda = list(tunable = FALSE, fit = clf_dlda_fit, predict = clf_dlda_predict, mats = c("cent"), selected = function(m) m$w > 0,
              grid = NULL, fixed = function(cfg, ntr) 0, final = NULL, label = ""),
  knn = list(tunable = TRUE, fit = clf_knn_fit, predict = clf_knn_predict, mats = c("Z"), selected = function(m) rep(TRUE, ncol(m$Z)),
             grid = function(cfg, ntr) pmin(cfg$k_grid, ntr), fixed = function(cfg, ntr) min(if (is.na(cfg$param)) cfg$k else cfg$param, ntr), final = function(grid, idx) grid[idx],
             label = "number of neighbors k"),
  logistic = list(tunable = TRUE, fit = clf_lg_fit, predict = clf_lg_predict, mats = c("B"), selected = function(m) m$nonzero,
                  grid = function(cfg, ntr) cfg$lambda_ratio^((cfg$n_lambda - seq_len(cfg$n_lambda)) / (cfg$n_lambda - 1)),
                  fixed = function(cfg, ntr) if (is.na(cfg$param)) 0.1 else cfg$param, final = function(grid, idx) grid[idx:length(grid)],
                  label = "penalty (fraction of the smallest penalty that zeroes every coefficient)")
)

# ---- folds ----------------------------------------------------------------------------------------------------------
clf_make_folds <- function(y, unit, K, k, rng, loo = FALSE) {
  u <- unique(unit); m <- length(u)
  uc <- integer(m)
  for (a in seq_len(m)) uc[a] <- which.max(tabulate(y[unit == u[a]], nbins = K))
  fold_u <- integer(m)
  if (loo) fold_u <- seq_len(m)
  else {
    offset <- 0
    for (cl in seq_len(K)) {
      members <- which(uc == cl); mm <- length(members)
      if (mm == 0) next
      members <- members[clf_shuffle(mm, rng)]
      fold_u[members] <- ((offset + seq_len(mm) - 1) %% k) + 1
      offset <- offset + mm
    }
  }
  fold_u[match(unit, u)]
}

# ---- the pipeline fitted on one training set (selection, tuning by inner CV, final fit) -----------------------------
clf_fit_pipeline <- function(X, y, unit, cfg, tune_seed) {
  K <- cfg$K; M <- CLF_METHODS[[cfg$method]]
  sel <- clf_select(X, y, K, cfg)
  Xs <- X[, sel, drop = FALSE]
  ntr <- nrow(X)
  tuned <- M$tunable && cfg$tune
  idx <- NA; err <- NULL; grid <- NULL
  if (tuned) {
    grid <- M$grid(cfg, ntr)
    G <- length(grid)
    um <- length(unique(unit))
    kin <- min(cfg$inner_folds, um)
    cnt_units <- sapply(seq_len(K), function(c) length(unique(unit[y == c])))
    if (kin < 2 || any(cnt_units < 2)) stop("a training set has fewer than 2 samples (or groups) of some class, so the tuning parameter cannot be chosen by cross-validation; use fewer folds, merge classes, or set tune to false and give the parameter")
    fo <- clf_make_folds(y, unit, K, kin, clf_rng(tune_seed))
    err <- numeric(G)
    for (f in seq_len(kin)) {
      tr <- which(fo != f); te <- which(fo == f)
      sin <- clf_select(X[tr, , drop = FALSE], y[tr], K, cfg)
      ms <- M$fit(X[tr, sin, drop = FALSE], y[tr], cfg, grid)
      Xte <- X[te, sin, drop = FALSE]
      for (g in seq_len(G)) err[g] <- err[g] + sum(clf_argmax(M$predict(ms[[g]], Xte)) != y[te])
    }
    idx <- max(which(err == min(err)))
    values <- M$final(grid, idx)
  } else values <- M$fixed(cfg, ntr)
  model <- M$fit(Xs, y, cfg, values)[[1]]
  list(sel = sel, model = model, idx = idx, err = if (is.null(err)) NULL else err / ntr, grid = grid, value = if (tuned) grid[idx] else values[1])
}
clf_predict_pipeline <- function(pm, X, cfg) CLF_METHODS[[cfg$method]]$predict(pm$model, X[, pm$sel, drop = FALSE])

# ---- performance from probabilities ---------------------------------------------------------------------------------
clf_wilson <- function(x, n) {
  if (n <= 0) return(c(NA_real_, NA_real_))
  z <- qnorm(0.975); p <- x / n; d <- 1 + z * z / n
  ctr <- (p + z * z / (2 * n)) / d
  hw <- z * sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
  c(max(0, ctr - hw), min(1, ctr + hw))
}
clf_prop <- function(x, n) { ci <- clf_wilson(x, n); list(estimate = if (n > 0) x / n else NA_real_, lower = ci[1], upper = ci[2]) }
# Average ranks where values that differ by at most 1e-12 (a chain of sorted neighbors) count as tied, so probabilities that
# are equal in exact arithmetic but carry rounding noise rank the same on both sides.
clf_rank <- function(s) {
  n <- length(s); o <- order(s, seq_len(n)); ss <- s[o]
  g <- cumsum(c(TRUE, diff(ss) > 1e-12))
  avg <- as.numeric(tapply(seq_len(n), g, mean))
  r <- numeric(n); r[o] <- avg[g]
  r
}
clf_auc_rank <- function(s, pos) {
  n1 <- sum(pos); n0 <- sum(!pos)
  if (n1 == 0 || n0 == 0) return(NA_real_)
  (sum(clf_rank(s)[pos]) - n1 * (n1 + 1) / 2) / (n1 * n0)
}
clf_metrics <- function(P, y, K, thr, classes) {
  n <- nrow(P)
  am <- clf_argmax(P); pm <- apply(P, 1, max)
  call <- ifelse(pm >= thr, am, 0L)
  conf <- matrix(0L, K, K + 1)
  for (i in seq_len(n)) { cc <- if (call[i] == 0) K + 1 else call[i]; conf[y[i], cc] <- conf[y[i], cc] + 1L }
  nk <- tabulate(y, nbins = K)
  correct <- am == y
  per <- lapply(seq_len(K), function(k) {
    tp <- conf[k, k]; fn <- nk[k] - tp; fp <- sum(conf[-k, k]); tn <- n - tp - fn - fp
    sens <- clf_prop(tp, nk[k]); spec <- clf_prop(tn, n - nk[k]); ppv <- clf_prop(tp, tp + fp); npv <- clf_prop(tn, tn + fn)
    f1 <- if (2 * tp + fp + fn > 0) 2 * tp / (2 * tp + fp + fn) else NA_real_
    list(class = classes[k], n = nk[k], tp = tp, fp = fp, fn = fn, tn = tn, sensitivity = sens, specificity = spec, ppv = ppv, npv = npv,
         f1 = f1, auc = clf_auc_rank(P[, k], y == k))
  })
  sens_v <- sapply(per, function(q) q$sensitivity$estimate)
  f1_v <- sapply(per, function(q) if (is.na(q$f1)) 0 else q$f1)
  ht <- 0; npair <- 0
  for (i in seq_len(K - 1)) for (j in (i + 1):K) {
    sub <- y == i | y == j
    a_ij <- clf_auc_rank(P[sub, i], y[sub] == i); a_ji <- clf_auc_rank(P[sub, j], y[sub] == j)
    ht <- ht + (a_ij + a_ji) / 2; npair <- npair + 1
  }
  called <- call != 0
  Yoh <- matrix(0, n, K); for (i in seq_len(n)) Yoh[i, y[i]] <- 1
  bins <- pmin(floor(pm * 10) + 1, 10)
  calib <- list(); ece <- 0
  for (b in 1:10) {
    s <- bins == b
    if (any(s)) {
      conf_b <- sum(pm[s]) / sum(s); acc_b <- sum(correct[s]) / sum(s)
      calib[[length(calib) + 1]] <- list(bin = b, n = sum(s), confidence = conf_b, accuracy = acc_b)
      ece <- ece + sum(s) / n * abs(acc_b - conf_b)
    }
  }
  tt <- (0:50) / 50
  ind <- list(thresholds = clf_arr(tt),
              fraction_called = clf_arr(sapply(tt, function(t) sum(pm >= t) / n)),
              accuracy_called = clf_arr(sapply(tt, function(t) { s <- pm >= t; if (any(s)) sum(correct[s]) / sum(s) else NA_real_ })),
              accuracy_all = clf_arr(sapply(tt, function(t) sum(correct & pm >= t) / n)),
              n_called = clf_arr(sapply(tt, function(t) sum(pm >= t))))
  list(call = call, confusion = conf, per_class = per,
       accuracy = clf_prop(sum(correct & called), n), accuracy_called = if (any(called)) sum(correct[called]) / sum(called) else NA_real_,
       fraction_called = sum(called) / n, balanced_accuracy = sum(sens_v) / K, macro_f1 = sum(f1_v) / K, hand_till_auc = ht / npair,
       brier = sum((P - Yoh)^2) / n, log_loss = -sum(log(pmax(P[cbind(seq_len(n), y)], 1e-15))) / n, ece = ece, calibration = calib, indeterminate = ind)
}

# ---- model object -----------------------------------------------------------------------------------------------------
clf_ser <- function(m, mats) {
  out <- list()
  for (nm in names(m)) {
    v <- m[[nm]]
    out[[nm]] <- if (nm %in% mats) clf_rows(v) else if (is.matrix(v)) clf_rows(v) else if (length(v) == 1) v else clf_arr(v)
  }
  out
}
clf_de <- function(l, mats) {
  out <- list()
  for (nm in names(l)) {
    v <- l[[nm]]
    out[[nm]] <- if (nm %in% mats) clf_unrows(v) else if (is.list(v)) unlist(v) else v
  }
  out
}

# ---- cross-validation driver ------------------------------------------------------------------------------------------
clf_cv <- function(d, cfg) {
  n <- d$n; K <- d$K; p <- d$p; y <- d$y; unit <- d$unit; X <- d$X
  M <- CLF_METHODS[[cfg$method]]
  tuned <- M$tunable && cfg$tune
  nu <- length(unique(unit))
  if (cfg$loo) cfg$repeats <- 1
  if (!cfg$loo && cfg$folds > nu) stop(paste0("folds (", clf_i(cfg$folds), ") is more than the number of ", if (is.null(d$group)) "samples" else "groups", " (", clf_i(nu), ")"))
  R <- cfg$repeats
  Pacc <- matrix(0, n, K); rep_acc <- numeric(R); fold_list <- list()
  freq <- numeric(p); nfit <- 0
  chosen <- list(); err_sum <- NULL; err_cnt <- 0
  for (r in seq_len(R)) {
    fo <- clf_make_folds(y, unit, K, cfg$folds, clf_rng(cfg$seed + (r - 1) * 7919), cfg$loo)
    fold_list[[r]] <- clf_arr(fo)
    Pr <- matrix(0, n, K)
    for (f in sort(unique(fo))) {
      te <- which(fo == f); tr <- which(fo != f)
      pm <- clf_fit_pipeline(X[tr, , drop = FALSE], y[tr], unit[tr], cfg, cfg$seed + 100003 * r + 1009 * f)
      Pr[te, ] <- clf_predict_pipeline(pm, X[te, , drop = FALSE], cfg)
      used <- pm$sel[M$selected(pm$model)]
      freq[used] <- freq[used] + 1; nfit <- nfit + 1
      if (tuned) {
        chosen[[length(chosen) + 1]] <- pm$value
        err_sum <- if (is.null(err_sum)) pm$err else err_sum + pm$err
        err_cnt <- err_cnt + 1
      }
    }
    Pacc <- Pacc + Pr
    rep_acc[r] <- sum(clf_argmax(Pr) == y) / n
  }
  P <- Pacc / R
  met <- clf_metrics(P, y, K, cfg$threshold, d$classes)
  out <- c(list(probs = clf_rows(P), calls = clf_arr(met$call), folds_assignment = fold_list, n_fits = nfit, repeats = R,
                repeat_accuracy = clf_arr(rep_acc), tuned = tuned,
                confusion = clf_rows(met$confusion), per_class = met$per_class, accuracy = met$accuracy, accuracy_called = met$accuracy_called,
                fraction_called = met$fraction_called, balanced_accuracy = met$balanced_accuracy, macro_f1 = met$macro_f1, hand_till_auc = met$hand_till_auc,
                brier = met$brier, log_loss = met$log_loss, ece = met$ece, calibration = met$calibration, indeterminate = met$indeterminate))
  # feature stability: how often each feature was in use across the outer fits
  fr <- freq / nfit
  ord <- order(-fr, seq_len(p)); ord <- ord[fr[ord] > 0]
  if (length(ord) > 2000) ord <- ord[1:2000]
  out$stability <- list(feature = clf_arr(d$features[ord]), frequency = clf_arr(fr[ord]), n_ever = sum(fr > 0), n_fits = nfit)
  if (tuned) {
    gv <- if (cfg$method == "knn") cfg$k_grid else M$grid(cfg, n)
    out$tuning <- list(label = M$label, values = clf_arr(gv), inner_error = clf_arr(err_sum / err_cnt), chosen = clf_arr(unlist(chosen)))
  }
  if (cfg$learning_curve) out$learning_curve <- clf_learning_curve(d, cfg)
  out
}

clf_learning_curve <- function(d, cfg) {
  y <- d$y; K <- d$K; n <- d$n; unit <- d$unit; X <- d$X
  fracs <- c(0.2, 0.4, 0.6, 0.8)
  fo <- clf_make_folds(y, unit, K, cfg$folds, clf_rng(cfg$seed), cfg$loo)
  sizes <- numeric(0); accs <- numeric(0)
  for (fi in seq_along(fracs)) {
    correct <- 0; tot <- 0; ntr_sum <- 0; nf <- 0
    for (f in sort(unique(fo))) {
      te <- which(fo == f); tr <- which(fo != f)
      sub <- clf_subsample(y[tr], unit[tr], K, fracs[fi], clf_rng(cfg$seed + 900001 + 101 * fi + 7 * f))
      trs <- tr[sub]
      pm <- clf_fit_pipeline(X[trs, , drop = FALSE], y[trs], unit[trs], cfg, cfg$seed + 100003 * (20 + fi) + 1009 * f)
      pr <- clf_predict_pipeline(pm, X[te, , drop = FALSE], cfg)
      correct <- correct + sum(clf_argmax(pr) == y[te]); tot <- tot + length(te); ntr_sum <- ntr_sum + length(trs); nf <- nf + 1
    }
    sizes <- c(sizes, ntr_sum / nf); accs <- c(accs, correct / tot)
  }
  # the full training size: the first repeat's own out-of-fold accuracy is the last point (computed from the same folds)
  fo1 <- fo; Pfull <- matrix(0, n, K)
  correct <- 0; ntr_sum <- 0; nf <- 0
  for (f in sort(unique(fo1))) {
    te <- which(fo1 == f); tr <- which(fo1 != f)
    pm <- clf_fit_pipeline(X[tr, , drop = FALSE], y[tr], unit[tr], cfg, cfg$seed + 100003 + 1009 * f)
    correct <- correct + sum(clf_argmax(clf_predict_pipeline(pm, X[te, , drop = FALSE], cfg)) == y[te]); ntr_sum <- ntr_sum + length(tr); nf <- nf + 1
  }
  list(fraction = clf_arr(c(fracs, 1)), n_train = clf_arr(c(sizes, ntr_sum / nf)), accuracy = clf_arr(c(accs, correct / n)))
}
clf_subsample <- function(y, unit, K, frac, rng) {
  u <- unique(unit); m <- length(u)
  uc <- integer(m)
  for (a in seq_len(m)) uc[a] <- which.max(tabulate(y[unit == u[a]], nbins = K))
  take <- integer(0)
  for (cl in seq_len(K)) {
    members <- which(uc == cl); mm <- length(members)
    if (mm == 0) next
    members <- members[clf_shuffle(mm, rng)]
    take <- c(take, members[seq_len(min(mm, max(2, ceiling(frac * mm))))])
  }
  which(unit %in% u[take])
}

clf_model_out <- function(d, cfg, cvres) {
  M <- CLF_METHODS[[cfg$method]]
  pm <- clf_fit_pipeline(d$X, d$y, d$unit, cfg, cfg$seed + 424243)
  perf <- list(accuracy = cvres$accuracy$estimate, balanced_accuracy = cvres$balanced_accuracy, macro_f1 = cvres$macro_f1, hand_till_auc = cvres$hand_till_auc,
               n = d$n, folds = if (cfg$loo) "loo" else cfg$folds, repeats = cvres$repeats, nested = cvres$tuned, seed = cfg$seed)
  list(kind = "stemleaf-classifier-model", version = 1, method = cfg$method, classes = clf_arr(d$classes), class_counts = clf_arr(d$counts),
       features = clf_arr(d$features[pm$sel]), n_features_input = d$p,
       settings = list(select = cfg$select, n_select = cfg$n_select, priors = cfg$priors, tune = cfg$tune, param = pm$value, n_genes = cfg$n_genes,
                       distance = cfg$distance, knn_scale = cfg$knn_scale, alpha = cfg$alpha, tuned_index = if (is.na(pm$idx)) NULL else pm$idx),
       threshold = cfg$threshold, seed = cfg$seed, cv_performance = perf,
       fit = clf_ser(pm$model, M$mats), tuning_error = if (is.null(pm$err)) NULL else clf_arr(pm$err))
}

clf_predict_op <- function(cols, args, cfg) {
  mod <- args$model
  if (is.null(mod) || !(is.character(mod$kind) && length(mod$kind) == 1 && mod$kind %in% c("stemleaf-classifier-model", "raiz-classifier-model"))) stop("model must be a locked classifier model (kind stemleaf-classifier-model)")   # raiz-classifier-model, the kind used before the rename, is accepted too
  feats <- as.character(unlist(mod$features))
  miss <- feats[!feats %in% names(cols)]
  if (length(miss)) stop(paste0(clf_i(length(miss)), " model feature(s) are missing from the table: ", paste(head(miss, 10), collapse = ", "), if (length(miss) > 10) paste0(" (and ", clf_i(length(miss) - 10), " more)") else ""))
  method <- mod$method
  if (!method %in% CLF_METHOD_NAMES) stop(paste0("the model has an unknown method '", method, "'"))
  M <- CLF_METHODS[[method]]
  classes <- as.character(unlist(mod$classes)); K <- length(classes)
  fit <- clf_de(mod$fit, M$mats)
  n <- length(cols[[feats[1]]])
  X <- matrix(0, n, length(feats))
  for (j in seq_along(feats)) X[, j] <- num(cols[[feats[j]]])
  ok <- rowSums(is.na(X) | !is.finite(X)) == 0
  P <- matrix(NA_real_, n, K)
  if (any(ok)) P[ok, ] <- M$predict(fit, X[ok, , drop = FALSE])
  thr <- if (is.null(args$threshold)) as.numeric(mod$threshold) else as.numeric(args$threshold)
  am <- rep(NA_integer_, n); pm <- rep(NA_real_, n)
  if (any(ok)) { am[ok] <- clf_argmax(P[ok, , drop = FALSE]); pm[ok] <- apply(P[ok, , drop = FALSE], 1, max) }
  list(classes = clf_arr(classes), n = n, n_missing = sum(!ok), probs = lapply(seq_len(n), function(i) if (ok[i]) clf_arr(P[i, ]) else NULL),
       predicted = clf_arr(ifelse(ok, classes[am], NA)), max_prob = clf_arr(pm),
       call = clf_arr(ifelse(ok & pm >= thr, classes[am], NA)), threshold = thr)
}

op_classifier <- function(cols, args) {
  cfg <- clf_cfg(args)
  if (cfg$mode == "predict") return(clf_predict_op(cols, args, cfg))
  d <- clf_prep(cols, args)
  cfg$K <- d$K
  cv <- clf_cv(d, cfg)
  res <- list(method = cfg$method, classes = clf_arr(d$classes), class_counts = clf_arr(d$counts), n = d$n, p = d$p, n_dropped = d$n_dropped,
              scale_rule = d$scale_rule, rows = clf_arr(d$rows), y = clf_arr(d$y), group = d$group, n_groups = d$n_groups,
              features = clf_arr(d$features), seed = cfg$seed, folds = if (cfg$loo) d$n_groups else cfg$folds, loo = cfg$loo, threshold = cfg$threshold,
              select = cfg$select, n_select = min(cfg$n_select, d$p), tune = cfg$tune, priors = cfg$priors)
  res <- c(res, cv)
  if (cfg$lock) res$model <- clf_model_out(d, cfg, cv)
  res
}
