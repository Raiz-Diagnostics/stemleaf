# Clustered heat map of a samples-in-rows table: features (continuous columns) in the rows of the picture, samples in its columns.
# op_heatmap(cols, args)
#   args: features (chr: candidate feature columns), top_n (int), top_by (variance|mad), scale (row|center|none),
#         limit (color limit for row and center), vmin, vmax (color range for none), cluster_rows, cluster_cols (bool),
#         distance (euclidean|pearson|spearman), method (ward|average|complete|single|centroid), col_distance, col_method
#         (default: the row settings), k_rows, k_cols (cut into k clusters), order_by (column, used when samples are not
#         clustered), labels (chr per input row)
# Conventions the frame relies on:
#   * features with a missing value or no variation are dropped (and reported); samples are never dropped
#   * "features" lists the features used in table order; leaf numbers of row_merge and row_order are 0-based indexes into it
#   * samples are the input rows in order; leaf numbers of col_merge and col_order are 0-based positions in that order
#   * merge uses hclust's encoding: a negative entry -(leaf+1) is a leaf, a positive entry s is the cluster formed at step s
#   * matrix is the scaled value, one row per feature in row_order and one column per sample in col_order, rounded to 4 decimals
#   * clusters (row_cluster, col_cluster) are numbered by first appearance down (or across) the dendrogram, one per leaf in leaf order of the input
HM_MAX_SAMPLES <- 500L
HM_MAX_FEATURES <- 5000L
HM_MAX_CLUSTER_FEATURES <- 3000L

hm_q7 <- function(x, p) { s <- sort(x); h <- (length(s) - 1) * p + 1; lo <- floor(h); hi <- ceiling(h); s[lo] + (h - lo) * (s[hi] - s[lo]) }
hm_median <- function(x) { s <- sort(x); n <- length(s); if (n %% 2 == 1) s[(n + 1) / 2] else (s[n / 2] + s[n / 2 + 1]) / 2 }
hm_rank_rows <- function(M) { out <- t(apply(M, 1, rank, ties.method = "average")); if (ncol(M) == 1) out <- t(out); out }

# Distance between the rows of M: euclidean, or 1 - Pearson r, or 1 - Spearman rho (clamped to 0..2 as the port does).
hm_dist <- function(M, kind, what, along) {
  if (kind == "euclidean") return(dist(M, method = "euclidean"))
  if (ncol(M) < 3) stop(sprintf("the correlation distance of %s needs at least 3 %s", what, along))
  if (kind == "spearman") M <- hm_rank_rows(M)
  r <- suppressWarnings(cor(t(M)))
  if (anyNA(r)) stop(sprintf("a %s has no variation across the %s, so its correlation distance is undefined", sub("s$", "", what), along))
  dd <- 1 - r; dd[dd < 0] <- 0; dd[dd > 2] <- 2
  as.dist(dd)
}

hm_hclust <- function(d, method) {
  if (method == "centroid") { hc <- hclust(d^2, method = "centroid"); hc$height <- sqrt(pmax(hc$height, 0)) }
  else hc <- hclust(d, method = if (method == "ward") "ward.D2" else method)
  hc
}

# Apply the first n - k merges; cluster numbers follow the dendrogram leaf order.
hm_cut <- function(merge, n, k, ord) {
  cl <- seq_len(n); members <- vector("list", n - 1L)
  get <- function(v) if (v < 0) -v else members[[v]]
  for (s in seq_len(n - 1L)) {
    ia <- get(merge[s, 1]); ib <- get(merge[s, 2]); members[[s]] <- c(ia, ib)
    if (s <= n - k) cl[ib] <- cl[ia[1]]
  }
  match(cl, unique(cl[ord]))
}

# Features by simple glob: * any run, ? one character; a text with neither is a prefix.
hm_glob <- function(pattern, names) {
  if (!grepl("[*?]", pattern)) return(startsWith(names, pattern))
  rx <- paste0("^", gsub("\\?", ".", gsub("\\*", ".*", gsub("([.|()\\^{}+$\\[\\]\\\\])", "\\\\\\1", pattern, perl = TRUE))), "$")
  grepl(rx, names)
}

op_heatmap <- function(cols, args) {
  features <- unique(as.character(unlist(args$features)))
  if (length(features) < 2) stop("need at least 2 features (continuous columns)")
  if (length(features) > HM_MAX_FEATURES) stop(sprintf("at most %d features; got %d. Choose the top n by variance or median absolute deviation (top_n) or filter the features with the matrix tools first.", HM_MAX_FEATURES, length(features)))
  scale_ <- if (is.null(args$scale)) "row" else as.character(args$scale)
  if (!(scale_ %in% c("row", "center", "none"))) stop(paste0("unknown scale '", scale_, "'; use row, center or none"))
  top_by <- if (is.null(args$top_by)) "variance" else as.character(args$top_by)
  if (!(top_by %in% c("variance", "mad"))) stop(paste0("unknown top_by '", top_by, "'; use variance or mad"))
  cluster_rows <- if (is.null(args$cluster_rows)) TRUE else isTRUE(args$cluster_rows)
  cluster_cols <- if (is.null(args$cluster_cols)) TRUE else isTRUE(args$cluster_cols)
  distance <- if (is.null(args$distance)) "euclidean" else as.character(args$distance)
  method <- if (is.null(args$method)) "ward" else as.character(args$method)
  col_distance <- if (is.null(args$col_distance)) distance else as.character(args$col_distance)
  col_method <- if (is.null(args$col_method)) method else as.character(args$col_method)
  for (d in c(distance, col_distance)) if (!(d %in% c("euclidean", "pearson", "spearman"))) stop(paste0("unknown distance '", d, "'; use euclidean, pearson or spearman"))
  for (m in c(method, col_method)) if (!(m %in% c("ward", "average", "complete", "single", "centroid"))) stop(paste0("unknown method '", m, "'"))
  top_n <- if (is.null(args$top_n)) NA_integer_ else as.integer(args$top_n)
  if (!is.na(top_n) && top_n < 2) stop("top_n must be at least 2")
  k_rows <- if (is.null(args$k_rows)) NA_integer_ else as.integer(args$k_rows)
  k_cols <- if (is.null(args$k_cols)) NA_integer_ else as.integer(args$k_cols)
  if ((!is.na(k_rows) && k_rows < 1) || (!is.na(k_cols) && k_cols < 1)) stop("k_rows and k_cols must be at least 1")
  for (nm in features) {
    if (is.null(cols[[nm]])) stop(paste0("unknown column '", nm, "'"))
    if (!is_numeric_col(cols[[nm]])) stop(paste0("column '", nm, "' is nominal; features must be continuous columns"))
  }
  X <- as.matrix(numeric_frame(cols, features))
  n <- nrow(X)
  if (n < 2) stop(sprintf("need at least 2 samples (rows); got %d", n))
  if (n > HM_MAX_SAMPLES) stop(sprintf("at most %d samples; got %d. Use the Data Filter or a subset.", HM_MAX_SAMPLES, n))
  n_requested <- length(features)

  # features with a missing value or no variation cannot be scaled, clustered or compared; they are dropped and reported
  has_na <- apply(X, 2, function(v) anyNA(v) || any(!is.finite(v)))
  mu <- colMeans(X); sdv <- apply(X, 2, sd)
  const <- !has_na & (!is.finite(sdv) | sdv == 0 | sdv <= 1e-12 * abs(mu))
  drop <- has_na | const
  dropped_missing <- features[has_na]; dropped_constant <- features[const]
  keep <- which(!drop)
  if (length(keep) < 2) stop(sprintf("fewer than 2 usable features: %d of %d have a missing value (%d) or no variation (%d)", length(keep), n_requested, sum(has_na), sum(const)))
  X <- X[, keep, drop = FALSE]; features <- features[keep]; mu <- mu[keep]; sdv <- sdv[keep]

  n_after_drop <- length(features)
  if (!is.na(top_n) && top_n < length(features)) {
    score <- if (top_by == "variance") sdv^2 else apply(X, 2, function(v) 1.4826 * hm_median(abs(v - hm_median(v))))
    pick <- sort(order(-score, seq_along(score))[seq_len(top_n)])
    X <- X[, pick, drop = FALSE]; features <- features[pick]; mu <- mu[pick]; sdv <- sdv[pick]
  }
  p <- length(features)
  if (cluster_rows && p > HM_MAX_CLUSTER_FEATURES) stop(sprintf("at most %d features can be clustered; got %d. Use top_n (top by variance or median absolute deviation) or turn off row clustering.", HM_MAX_CLUSTER_FEATURES, p))

  S <- switch(scale_,
    row = sweep(sweep(X, 2, mu), 2, sdv, "/"),
    center = sweep(X, 2, mu),
    none = X)
  dimnames(S) <- NULL

  # clustering: points are the features (rows of the picture) and the samples (its columns)
  row_hc <- if (cluster_rows) hm_hclust(hm_dist(t(S), distance, "features", "samples"), method) else NULL
  col_hc <- if (cluster_cols) { if (n < 2) stop("need at least 2 samples to cluster them"); hm_hclust(hm_dist(S, col_distance, "samples", "features"), col_method) } else NULL
  row_ord <- if (cluster_rows) row_hc$order else seq_len(p)
  order_by <- if (is.null(args$order_by) || identical(args$order_by, "")) NULL else as.character(args$order_by)
  col_ord <- if (cluster_cols) col_hc$order else if (!is.null(order_by)) {
    v <- cols[[order_by]]
    if (is.null(v)) stop(paste0("unknown column '", order_by, "'"))
    if (is_numeric_col(v)) order(num(v), seq_len(n), na.last = TRUE) else order(chr(v), seq_len(n), na.last = TRUE, method = "radix")
  } else seq_len(n)

  # color range
  lim <- NULL; vmin <- NULL; vmax <- NULL
  if (scale_ == "none") {
    vmin <- if (is.null(args$vmin)) hm_q7(as.vector(S), 0.01) else as.numeric(args$vmin)
    vmax <- if (is.null(args$vmax)) hm_q7(as.vector(S), 0.99) else as.numeric(args$vmax)
    if (!(vmax > vmin)) stop("the color range is empty (vmax must be above vmin)")
  } else {
    lim <- if (is.null(args$limit)) { if (scale_ == "row") 2 else hm_q7(abs(as.vector(S)), 0.98) } else as.numeric(args$limit)
    if (!(is.finite(lim) && lim > 0)) stop("the color limit must be above 0")
  }

  mat <- round(t(S[col_ord, row_ord, drop = FALSE]), 4)
  dimnames(mat) <- NULL

  row_cluster <- NULL; col_cluster <- NULL
  if (!is.na(k_rows)) { if (!cluster_rows) stop("k_rows needs row clustering"); row_cluster <- hm_cut(row_hc$merge, p, min(k_rows, p), row_hc$order) }
  if (!is.na(k_cols)) { if (!cluster_cols) stop("k_cols needs column clustering"); col_cluster <- hm_cut(col_hc$merge, n, min(k_cols, n), col_hc$order) }

  labels <- if (!is.null(args$labels)) chr(args$labels) else NULL
  labels <- if (!is.null(labels) && length(labels) == n) labels else as.character(seq_len(n))

  list(
    n = n, p = p, n_features_requested = n_requested, n_features_after_drop = n_after_drop,
    dropped_missing = I(dropped_missing), dropped_constant = I(dropped_constant),
    features = I(features), labels = I(labels),
    scale = scale_, top_n = if (is.na(top_n)) NULL else top_n, top_by = top_by,
    limit = lim, vmin = vmin, vmax = vmax,
    cluster_rows = cluster_rows, cluster_cols = cluster_cols,
    distance = distance, method = method, col_distance = col_distance, col_method = col_method,
    row_merge = if (cluster_rows) unname(row_hc$merge) else NULL, row_heights = if (cluster_rows) I(row_hc$height) else NULL,
    col_merge = if (cluster_cols) unname(col_hc$merge) else NULL, col_heights = if (cluster_cols) I(col_hc$height) else NULL,
    row_order = I(row_ord - 1L), col_order = I(col_ord - 1L),
    row_cluster = if (is.null(row_cluster)) NULL else I(row_cluster), col_cluster = if (is.null(col_cluster)) NULL else I(col_cluster),
    k_rows = if (is.na(k_rows)) NULL else min(k_rows, p), k_cols = if (is.na(k_cols)) NULL else min(k_cols, n),
    feature_mean = I(unname(mu)), feature_sd = I(unname(sdv)),
    matrix = mat
  )
}
