# Consensus clustering of samples (class discovery), after Monti et al. (2003) with the PAC summary of Senbabaoglu et al. (2014).
# op_consensus_cluster(cols, args)
#   args: columns (chr, the features), compare (chr, nominal columns to read the clusters against), k_max, resamples,
#         item_fraction, feature_fraction, algorithm (hc|kmeans), linkage (average|complete|ward|single), distance (euclidean|correlation),
#         scale (zscore|center|none), starts, seed, top_features, pac_low, pac_high, labels
# The procedure, written step for step so the JavaScript port (ui/kit-r-consensus_cluster.js) repeats it:
#   * samples with a missing value in a chosen feature are dropped; constant features are dropped; optionally only the top_features
#     of largest variance are kept (variance of the values as given; labels are never used)
#   * features are scaled once (zscore: mean 0 and SD 1; center: mean 0; none)
#   * one mulberry32 stream (op_doe.R) seeded with `seed`; for each resample h = 1..resamples, in this order:
#       1. the m = floor(item_fraction * n) samples: the first m positions of a Fisher-Yates shuffle, one draw per position
#          (j = i + floor(u * (n - i + 1)), swap, 1-based), then sorted ascending
#       2. when feature_fraction < 1, the q = floor(feature_fraction * p) features the same way, sorted ascending
#       3. for k-means only: for k = 2..k_max and start = 1..starts, k draws choosing the initial centers (the first k positions of a
#          Fisher-Yates shuffle of the m subsample positions)
#   * hc: the distance between the drawn samples, hclust (R's hclust, ward = ward.D2), cut at every k from 2 to k_max
#     kmeans: Lloyd's algorithm from the drawn rows, nearest center by squared Euclidean distance with ties to the lowest cluster
#     number, at most 100 iterations, stop when no assignment changes, an empty cluster keeps its previous center, the start with
#     the smallest within-cluster sum of squares wins and ties go to the earlier start
#   * consensus C_k[i, j] = (times i and j fell in one cluster) / (times both were drawn), 0 when never drawn together, 1 on the diagonal
#   * final clusters at each k: hclust (average) on 1 - C_k cut at k; clusters are numbered by first appearance down the dendrogram
# Per k: the empirical CDF of the consensus values (i < j) at 0, 0.01, .. 1; the area under it (exactly 1 - mean consensus);
# the relative change in area; PAC (the share of values strictly between pac_low and pac_high); cluster consensus; item consensus;
# silhouette widths on 1 - C_k. Recommended k: smallest PAC, ties to the smaller k.

CC_MAX_SAMPLES <- 300L
CC_MAX_FEATURES <- 5000L
CC_MAX_RESAMPLES <- 500L
CC_MAX_K <- 12L
CC_MAX_WORK <- 1.5e9

cc_draw <- function(rng, n, m) {            # first m positions of a Fisher-Yates shuffle of 1..n, one draw per position
  p <- seq_len(n)
  for (i in seq_len(m)) { j <- i + floor(rng() * (n - i + 1)); t <- p[i]; p[i] <- p[j]; p[j] <- t }
  p[seq_len(m)]
}

# Lloyd's algorithm on At (q x m, one sample per column). Returns the cluster number of each sample for the best start.
cc_kmeans <- function(At, k, starts, rng, iter_max = 100L) {
  m <- ncol(At); best <- NULL; best_w <- Inf
  for (s in seq_len(starts)) {
    init <- cc_draw(rng, m, k)
    cen <- At[, init, drop = FALSE]
    lab <- integer(m)
    for (it in seq_len(iter_max)) {
      bd <- colSums((At - cen[, 1])^2); nl <- rep(1L, m)
      for (c in seq_len(k)[-1]) { d <- colSums((At - cen[, c])^2); sel <- d < bd; nl[sel] <- c; bd[sel] <- d[sel] }
      if (it > 1 && all(nl == lab)) break
      lab <- nl
      for (c in seq_len(k)) { idx <- which(lab == c); if (length(idx) > 0) cen[, c] <- rowMeans(At[, idx, drop = FALSE]) }
    }
    w <- 0
    for (c in seq_len(k)) { idx <- which(lab == c); if (length(idx) > 0) w <- w + sum((At[, idx, drop = FALSE] - cen[, c])^2) }
    if (w < best_w) { best_w <- w; best <- lab }
  }
  best
}

# Apply the merges of an hclust tree one at a time; group labels (the first leaf of each group) after the merge that leaves k clusters, for each k in ks.
cc_cut_all <- function(merge, m, ks) {
  lab <- seq_len(m); members <- vector("list", m - 1L); out <- list()
  get <- function(v) if (v < 0) -v else members[[v]]
  for (s in seq_len(m - 1L)) {
    ia <- get(merge[s, 1]); ib <- get(merge[s, 2])
    members[[s]] <- c(ia, ib)
    lab[ib] <- lab[ia[1]]
    left <- m - s
    if (left %in% ks) out[[as.character(left)]] <- lab
  }
  out
}

cc_choose2 <- function(x) x * (x - 1) / 2

op_consensus_cluster <- function(cols, args) {
  columns <- as.character(unlist(args$columns))
  compare <- as.character(unlist(args$compare))
  num_arg <- function(v, d) if (is.null(v)) d else as.numeric(v)
  k_max <- num_arg(args$k_max, 6); H <- num_arg(args$resamples, 100); item_fraction <- num_arg(args$item_fraction, 0.8)
  feature_fraction <- num_arg(args$feature_fraction, 1); starts <- num_arg(args$starts, 3); seed <- num_arg(args$seed, 1234)
  pac_low <- num_arg(args$pac_low, 0.1); pac_high <- num_arg(args$pac_high, 0.9)
  top_features <- if (is.null(args$top_features)) NA_real_ else as.numeric(args$top_features)
  algorithm <- if (is.null(args$algorithm)) "hc" else as.character(args$algorithm)
  linkage <- if (is.null(args$linkage)) "average" else as.character(args$linkage)
  distance <- if (is.null(args$distance)) "euclidean" else as.character(args$distance)
  scale_mode <- if (is.null(args$scale)) "zscore" else as.character(args$scale)
  if (!(algorithm %in% c("hc", "kmeans"))) stop(paste0("unknown algorithm '", algorithm, "'; use hc or kmeans"))
  if (!(linkage %in% c("average", "complete", "ward", "single"))) stop(paste0("unknown linkage '", linkage, "'"))
  if (!(distance %in% c("euclidean", "correlation"))) stop(paste0("unknown distance '", distance, "'; use euclidean or correlation"))
  if (!(scale_mode %in% c("zscore", "center", "none"))) stop(paste0("unknown scale '", scale_mode, "'; use zscore, center or none"))
  if (!is.finite(k_max) || k_max != floor(k_max) || k_max < 2 || k_max > CC_MAX_K) stop(sprintf("k_max must be a whole number from 2 to %d", CC_MAX_K))
  if (!is.finite(H) || H != floor(H) || H < 10 || H > CC_MAX_RESAMPLES) stop(sprintf("resamples must be a whole number from 10 to %d", CC_MAX_RESAMPLES))
  if (!is.finite(item_fraction) || item_fraction < 0.5 || item_fraction > 0.95) stop("item_fraction must be from 0.5 to 0.95")
  if (!is.finite(feature_fraction) || feature_fraction < 0.1 || feature_fraction > 1) stop("feature_fraction must be from 0.1 to 1")
  if (!is.finite(starts) || starts != floor(starts) || starts < 1 || starts > 10) stop("starts must be a whole number from 1 to 10")
  if (!is.finite(seed) || seed != floor(seed) || seed < 0 || seed > 2147483647) stop("seed must be a whole number from 0 to 2147483647")
  if (!is.finite(pac_low) || !is.finite(pac_high) || pac_low < 0 || pac_high > 1 || pac_low >= pac_high) stop("pac_low and pac_high must satisfy 0 <= pac_low < pac_high <= 1")
  if (!is.na(top_features) && (top_features != floor(top_features) || top_features < 3)) stop("top_features must be a whole number of at least 3")
  k_max <- as.integer(k_max); H <- as.integer(H); starts <- as.integer(starts)
  if (length(columns) < 3) stop("need at least 3 feature columns")
  if (length(columns) > CC_MAX_FEATURES) stop(sprintf("at most %d feature columns; got %d. Filter to the most variable or the expressed features with the matrix tools first, or set top_features.", CC_MAX_FEATURES, length(columns)))
  for (nm in columns) {
    if (is.null(cols[[nm]])) stop(paste0("unknown column '", nm, "'"))
    if (!is_numeric_col(cols[[nm]])) stop(paste0("column '", nm, "' is nominal; Consensus Clustering needs continuous feature columns"))
  }
  X <- as.matrix(numeric_frame(cols, columns))
  n_rows <- nrow(X)
  ok <- stats::complete.cases(X)
  pos <- which(ok)
  X <- X[ok, , drop = FALSE]
  n <- nrow(X)
  if (n < 10) stop(sprintf("need at least 10 samples with no missing values in the chosen features; got %d", n))
  if (n > CC_MAX_SAMPLES) stop(sprintf("at most %d samples can be clustered; got %d. Use the Data Filter or a subset.", CC_MAX_SAMPLES, n))
  labels <- if (!is.null(args$labels)) chr(args$labels) else NULL
  labels <- if (!is.null(labels) && length(labels) == n_rows) labels[ok] else as.character(pos)

  count_like <- all(X >= 0) && mean(X == round(X)) >= 0.99 && max(X) >= 50
  sdv <- apply(X, 2, sd)
  const <- !is.finite(sdv) | sdv == 0
  dropped_constant <- columns[const]
  keep <- which(!const)
  if (length(keep) < 3) stop("fewer than 3 features vary across the samples; nothing to cluster")
  top_applied <- FALSE
  if (!is.na(top_features) && top_features < length(keep)) {
    v <- sdv[keep]^2
    sel <- order(-v, seq_along(v))[seq_len(top_features)]
    keep <- sort(keep[sel]); top_applied <- TRUE
  }
  X <- X[, keep, drop = FALSE]
  features <- columns[keep]
  p <- ncol(X)
  center <- colMeans(X)
  sc <- sdv[keep]
  Z <- switch(scale_mode,
    zscore = sweep(sweep(X, 2, center), 2, sc, "/"),
    center = sweep(X, 2, center),
    none = X)
  m <- as.integer(floor(item_fraction * n + 1e-9))
  q <- if (feature_fraction < 1) as.integer(max(2, floor(feature_fraction * p + 1e-9))) else p
  if (m <= k_max) stop(sprintf("k_max (%d) must be smaller than the subsample size (%d samples of %d); lower k_max or raise item_fraction", k_max, m, n))
  if (distance == "correlation" && algorithm == "hc" && q < 3) stop("correlation distance needs at least 3 features per resample")
  sum_k <- sum(2:k_max)
  H <- as.numeric(H); m <- as.numeric(m); q <- as.numeric(q); p <- as.numeric(p); n <- as.numeric(n); starts <- as.numeric(starts); k_max <- as.numeric(k_max)   # doubles: the work estimate overflows integers
  work <- if (algorithm == "hc") H * m * m * ((if (q < p) q else 8) + (k_max - 1)) + n * n * p else H * m * q * starts * sum_k * 8 + H * m * m * (8 + (k_max - 1))
  draws_n <- H * (m + (if (q < p) q else 0) + (if (algorithm == "kmeans") starts * sum_k else 0))
  work <- work + 4000 * draws_n   # one draw from the seeded generator costs about 45 microseconds in R, about 4000 units
  if (work > CC_MAX_WORK) stop(sprintf("this run is too large (estimated work %.0f million units, limit %.0f million): %d samples, %d features, %d resamples, k_max %d%s. Lower the resamples, k_max or the number of features (top_features), or filter with the matrix tools first.", work / 1e6, CC_MAX_WORK / 1e6, n, p, H, k_max, if (algorithm == "kmeans") sprintf(", %d starts", starts) else ""))

  # distances between all samples once, when every resample uses every feature (hc only)
  Dfull <- NULL
  if (algorithm == "hc" && q == p) {
    if (distance == "euclidean") Dfull <- as.matrix(dist(Z))
    else {
      r <- suppressWarnings(cor(t(Z)))
      if (anyNA(r)) stop("a sample has no variation across the chosen features, so its correlation distance is undefined")
      Dfull <- 1 - r
    }
  }
  hmethod <- if (linkage == "ward") "ward.D2" else linkage
  rng <- doe_rng(seed)
  ks <- 2:k_max; nk <- length(ks)
  Mk <- lapply(ks, function(k) matrix(0, n, n)); Imat <- matrix(0, n, n)
  for (h in seq_len(H)) {
    sub <- sort(cc_draw(rng, n, m))
    feat <- if (q < p) sort(cc_draw(rng, p, q)) else NULL
    labs <- NULL
    if (algorithm == "hc") {
      if (!is.null(Dfull)) d <- as.dist(Dfull[sub, sub, drop = FALSE])
      else {
        Zs <- Z[sub, feat, drop = FALSE]
        d <- if (distance == "euclidean") dist(Zs) else {
          r <- suppressWarnings(cor(t(Zs)))
          if (anyNA(r)) stop("a sample has no variation across the drawn features, so its correlation distance is undefined; raise feature_fraction")
          as.dist(1 - r)
        }
      }
      hc <- hclust(d, method = hmethod)
      cuts <- cc_cut_all(hc$merge, m, ks)
      labs <- lapply(ks, function(k) cuts[[as.character(k)]])
    } else {
      At <- t(if (is.null(feat)) Z[sub, , drop = FALSE] else Z[sub, feat, drop = FALSE])
      labs <- lapply(ks, function(k) cc_kmeans(At, k, starts, rng))
    }
    Imat[sub, sub] <- Imat[sub, sub] + 1
    for (ki in seq_len(nk)) Mk[[ki]][sub, sub] <- Mk[[ki]][sub, sub] + outer(labs[[ki]], labs[[ki]], "==")
  }
  never <- sum(Imat[upper.tri(Imat)] == 0)
  N <- n * (n - 1) / 2
  up <- upper.tri(Imat)

  per_k <- vector("list", nk)
  pac <- numeric(nk); area <- numeric(nk)
  for (ki in seq_len(nk)) {
    k <- ks[ki]
    C <- ifelse(Imat > 0, Mk[[ki]] / Imat, 0); diag(C) <- 1
    vals <- C[up]
    area[ki] <- 1 - mean(vals)
    pac[ki] <- sum(vals > pac_low & vals < pac_high) / N
    v100 <- vals * 100
    cdf <- vapply(0:100, function(g) sum(v100 <= g + 1e-9), numeric(1)) / N
    Dc <- 1 - C
    hf <- hclust(as.dist(Dc), method = "average")
    ord <- hf$order
    grp <- cc_cut_all(hf$merge, n, k)[[as.character(k)]]
    cl <- match(grp, unique(grp[ord]))
    sizes <- tabulate(cl, nbins = k)
    clc <- vapply(seq_len(k), function(c) { idx <- which(cl == c); if (length(idx) < 2) NA_real_ else mean(C[idx, idx][upper.tri(C[idx, idx])]) }, numeric(1))
    ic <- matrix(NA_real_, n, k)
    for (c in seq_len(k)) {
      idx <- which(cl == c)
      for (i in seq_len(n)) {
        other <- idx[idx != i]
        if (length(other) > 0) ic[i, c] <- mean(C[i, other])
      }
    }
    sil <- numeric(n)
    for (i in seq_len(n)) {
      if (sizes[cl[i]] < 2) { sil[i] <- 0; next }
      a <- mean(Dc[i, cl == cl[i] & seq_len(n) != i])
      b <- Inf
      for (c in seq_len(k)[-cl[i]]) { bc <- mean(Dc[i, cl == c]); if (bc < b) b <- bc }
      mx <- max(a, b)
      sil[i] <- if (mx == 0) 0 else (b - a) / mx
    }
    silc <- vapply(seq_len(k), function(c) mean(sil[cl == c]), numeric(1))
    per_k[[ki]] <- list(k = k, co = I(Mk[[ki]][up]), order = I(ord - 1L), cluster = I(cl), sizes = I(sizes),
      pac = pac[ki], area = area[ki], cdf = I(cdf), cluster_consensus = I(clc), item_consensus = unname(ic),
      silhouette = I(sil), silhouette_cluster = I(silc), silhouette_mean = mean(sil))
  }
  delta <- vapply(seq_len(nk), function(i) if (i == 1) area[1] else if (area[i - 1] == 0) NA_real_ else (area[i] - area[i - 1]) / area[i - 1], numeric(1))
  for (ki in seq_len(nk)) per_k[[ki]]$delta_area <- delta[ki]
  best <- 1L
  for (i in seq_len(nk)[-1]) if (pac[i] < pac[best] - 1e-12) best <- i

  # clusters against known columns
  cmp <- lapply(compare, function(nm) {
    if (is.null(cols[[nm]])) stop(paste0("unknown column '", nm, "'"))
    if (is_numeric_col(cols[[nm]])) stop(paste0("column '", nm, "' is continuous; compare needs a nominal column (set its type to nominal with column_info)"))
    v <- chr(cols[[nm]])[ok]
    have <- !is.na(v) & v != ""
    lev <- sort(unique(v[have]), method = "radix")
    if (length(lev) > 30) stop(sprintf("column '%s' has %d levels; compare at most 30", nm, length(lev)))
    li <- match(v, lev)
    per <- lapply(seq_len(nk), function(ki) {
      k <- ks[ki]; cl <- per_k[[ki]]$cluster; L <- length(lev)
      tab <- matrix(0, k, L)
      for (i in which(have)) tab[cl[i], li[i]] <- tab[cl[i], li[i]] + 1
      nn <- sum(tab)
      rs <- rowSums(tab); cs <- colSums(tab)
      sij <- sum(cc_choose2(tab)); sa <- sum(cc_choose2(rs)); sb <- sum(cc_choose2(cs))
      expc <- sa * sb / cc_choose2(nn); mxi <- (sa + sb) / 2
      ari <- if (nn < 2) NA_real_ else if (mxi == expc) 1 else (sij - expc) / (mxi - expc)
      o <- list(k = k, table = unname(tab), ari = ari)
      if (L >= 2 && nn > 0) {
        e <- outer(rs, cs) / nn
        st <- sum((tab - e)^2 / e); df <- (k - 1) * (L - 1)
        o$chisq <- st; o$df <- df; o$p_chisq <- pchisq(st, df, lower.tail = FALSE)
        o$small_expected <- mean(e < 5)
        if (k == 2 && L == 2) o$p_fisher <- fisher.test(tab)$p.value
      }
      o
    })
    list(name = nm, levels = I(lev), n = sum(have), per_k = per)
  })

  list(
    n = n, n_rows = n_rows, p = p, p_given = length(columns), dropped_constant = I(dropped_constant), top_applied = top_applied,
    count_like = count_like, labels = I(labels), row_index = I(pos - 1L),
    algorithm = algorithm, linkage = linkage, distance = distance, scale = scale_mode, resamples = H, item_fraction = item_fraction,
    feature_fraction = feature_fraction, k_max = k_max, starts = starts, seed = seed, subsample = m, features_per_resample = q,
    pac_low = pac_low, pac_high = pac_high, ks = I(ks), pairs = N, never_drawn = never, draws = I(Imat[up]),
    per_k = per_k, recommended_k = ks[best], pac = I(pac), area = I(area), delta_area = I(delta),
    compare = cmp, work = work
  )
}
