# Hierarchical clustering of rows, in the layout of the Hierarchical Cluster analysis.
# op_hierarchical_cluster(cols, args)
#   args: columns (chr), method (ward|average|complete|single|centroid), distance (euclidean|manhattan|correlation),
#         standardize (bool), k (int), labels (chr per input row, optional)
# Conventions the frame relies on:
#   * rows with any missing value are dropped; "positions" are 0-based indexes into the complete rows
#   * merge uses hclust's encoding: a negative entry -(pos+1) is a leaf, a positive entry s is the cluster formed
#     at step s (1-based); steps are in the order hclust merged them
#   * order is the dendrogram's leaf order (0-based positions); cluster numbers follow that order (cluster 1 is the
#     first one met from the top of the dendrogram)
#   * matrix holds z-scores (always, whatever was used for the clustering) in dendrogram order, one row per leaf

HC_MAX_ROWS <- 3000L
HC_MAX_HEAT_ROWS <- 2000L
HC_MAX_COLUMNS <- 60L

# Apply the first n - k merges. Returns the group id of every leaf plus the leader and joiner of every merge.
hc_walk <- function(merge, n, k) {
  cl <- seq_len(n)
  members <- vector("list", n - 1L)
  leader <- integer(n - 1L); joiner <- integer(n - 1L)
  get <- function(v) if (v < 0) -v else members[[v]]
  for (s in seq_len(n - 1L)) {
    ia <- get(merge[s, 1]); ib <- get(merge[s, 2])
    ra <- min(ia); rb <- min(ib)
    leader[s] <- min(ra, rb); joiner[s] <- max(ra, rb)
    members[[s]] <- c(ia, ib)
    if (s <= n - k) cl[ib] <- cl[ia[1]]
  }
  list(cl = cl, leader = leader - 1L, joiner = joiner - 1L)
}

op_hierarchical_cluster <- function(cols, args) {
  columns <- as.character(unlist(args$columns))
  if (length(columns) < 2) stop("need at least 2 continuous columns")
  if (length(columns) > HC_MAX_COLUMNS) stop(sprintf("at most %d columns; got %d", HC_MAX_COLUMNS, length(columns)))
  method <- if (is.null(args$method)) "ward" else as.character(args$method)
  distance <- if (is.null(args$distance)) "euclidean" else as.character(args$distance)
  standardize <- if (is.null(args$standardize)) TRUE else isTRUE(args$standardize)
  k <- as.integer(if (is.null(args$k)) 3 else args$k)
  if (!(method %in% c("ward", "average", "complete", "single", "centroid"))) stop(paste0("unknown method '", method, "'"))
  if (!(distance %in% c("euclidean", "manhattan", "correlation"))) stop(paste0("unknown distance '", distance, "'"))
  if (is.na(k) || k < 1) stop("k must be at least 1")

  for (nm in columns) {
    if (is.null(cols[[nm]])) stop(paste0("unknown column '", nm, "'"))
    if (!is_numeric_col(cols[[nm]])) stop(paste0("column '", nm, "' is nominal; Hierarchical Clustering needs continuous columns"))
  }
  X <- as.matrix(numeric_frame(cols, columns))
  n_rows <- nrow(X)
  ok <- stats::complete.cases(X)
  pos <- which(ok)
  X <- X[ok, , drop = FALSE]
  n <- nrow(X); p <- ncol(X)
  if (n < 3) stop(sprintf("need at least 3 rows with no missing values in the chosen columns; got %d", n))
  if (n > HC_MAX_ROWS) stop(sprintf("at most %d rows can be clustered; got %d. Use the Data Filter or a subset.", HC_MAX_ROWS, n))
  k <- min(k, n)

  labels <- if (!is.null(args$labels)) chr(args$labels) else NULL
  labels <- if (!is.null(labels) && length(labels) == n_rows) labels[ok] else as.character(pos)

  center <- colMeans(X)
  scale_ <- apply(X, 2, sd)
  const <- !is.finite(scale_) | scale_ == 0
  if (standardize && any(const)) stop(sprintf("column '%s' is constant; remove it or turn off Standardize", columns[which(const)[1]]))
  Z <- sweep(sweep(X, 2, center), 2, ifelse(const, 1, scale_), "/")
  M <- if (standardize) Z else X

  d <- switch(distance,
    euclidean = dist(M, method = "euclidean"),
    manhattan = dist(M, method = "manhattan"),
    correlation = {
      if (p < 3) stop("correlation distance needs at least 3 columns (with 2 columns every pair of rows correlates at 1 or -1)")
      r <- suppressWarnings(cor(t(M)))
      if (anyNA(r)) stop("a row has no variation across the chosen columns, so its correlation distance is undefined")
      as.dist(1 - r)
    })

  # Centroid linkage is defined on squared distances; report heights back on the distance scale.
  if (method == "centroid") {
    hc <- hclust(d^2, method = "centroid"); heights <- sqrt(pmax(hc$height, 0))
  } else {
    hc <- hclust(d, method = if (method == "ward") "ward.D2" else method); heights <- hc$height
  }
  merge <- hc$merge
  ord <- hc$order # 1-based leaf order

  w <- hc_walk(merge, n, k)
  cluster <- match(w$cl, unique(w$cl[ord])) # numbered by first appearance down the dendrogram
  sizes <- tabulate(cluster, nbins = k)
  mz <- t(sapply(seq_len(k), function(j) colMeans(Z[cluster == j, , drop = FALSE])))
  mr <- t(sapply(seq_len(k), function(j) colMeans(X[cluster == j, , drop = FALSE])))
  if (k == 1) { mz <- matrix(mz, nrow = 1); mr <- matrix(mr, nrow = 1) }
  colnames(mz) <- colnames(mr) <- NULL

  heat_idx <- if (n <= HC_MAX_HEAT_ROWS) seq_len(n) else unique(round(seq(1, n, length.out = HC_MAX_HEAT_ROWS)))
  mat <- round(Z[ord[heat_idx], , drop = FALSE], 3)
  dimnames(mat) <- NULL

  list(
    n = n, n_rows = n_rows, columns = I(columns), method = method, distance = distance, standardize = standardize, k = k,
    labels = I(labels), row_index = I(pos - 1L),
    merge = unname(merge), heights = I(heights), order = I(ord - 1L), cluster = I(cluster), sizes = I(sizes),
    means_z = unname(mz), means_raw = unname(mr), center = I(unname(center)), scale = I(unname(ifelse(const, 1, scale_))),
    history = list(clusters = I(n - seq_len(n - 1L)), distance = I(heights), leader = I(w$leader), joiner = I(w$joiner)),
    matrix = mat, heat_rows = I(heat_idx - 1L), heat_thinned = n > HC_MAX_HEAT_ROWS,
    height_scale = if (method == "centroid") "distance (centroid is computed on squared distances)" else "distance"
  )
}
