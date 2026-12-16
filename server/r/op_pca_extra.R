# Stemleaf: Principal Components extras for the principal_components tile.
# op_pca_ext = op_pca (unchanged, in ops.R) plus the Outlier Analysis numbers for 1..6 components:
#   T2     Hotelling's T-square of the first k component scores, T2_i = sum_j score_ij^2 / eigenvalue_j.
#          UCL as in the Outlier Analysis: (n-1)^2/n * qbeta(1 - alpha, k/2, (n - k - 1)/2).
#   DModX  distance to the model, the residual distance after k components, normalized by its pooled value
#          (SIMCA convention): sqrt(ss_i / (p - k)) / s0, s0^2 = sum(ss) / ((n - k - 1)(p - k)).
#          Critical value sqrt(qf(1 - alpha, p - k, (n - k - 1)(p - k))). Not defined when k = p.
# Counts over the limit use every complete row; the arrays are in complete-case row order.
op_pca_ext <- function(cols, args) {
  res <- op_pca(cols, args)
  if (!is.null(res$error)) return(res)
  df <- numeric_frame(cols, res$columns)
  d <- as.matrix(df[complete.cases(df), , drop = FALSE])
  on_cov <- isTRUE(args$on_covariances)
  p <- prcomp(d, center = TRUE, scale. = !on_cov)
  n <- nrow(d); pp <- ncol(d); kmax <- min(pp, 6L); alpha <- 0.05
  # A component with no variance beyond rounding (collinear columns) has no T2 contribution worth reporting: treat its
  # standard deviation as missing so T2 becomes NA from that component on (the JavaScript port does the same).
  sdv <- p$sdev; sdv[sdv < 1e-8 * sdv[1]] <- NA_real_
  Z <- sweep(p$x, 2, sdv, `/`)
  Xs <- scale(d, center = TRUE, scale = !on_cov)
  t2 <- vector("list", kmax); t2_ucl <- rep(NA_real_, kmax); t2_over <- rep(NA_integer_, kmax)
  dm <- vector("list", kmax); dm_ucl <- rep(NA_real_, kmax); dm_over <- rep(NA_integer_, kmax)
  for (k in seq_len(kmax)) {
    t2k <- rowSums(Z[, 1:k, drop = FALSE]^2)
    ucl <- if (n - k - 1 > 0) ((n - 1)^2 / n) * qbeta(1 - alpha, k / 2, (n - k - 1) / 2) else NA_real_
    t2[[k]] <- as.numeric(t2k); t2_ucl[k] <- ucl
    if (!is.na(ucl)) t2_over[k] <- sum(t2k > ucl)
    if (k < pp && n - k - 1 > 0 && !is.na(sdv[k + 1])) {  # with no variance left beyond k, DModX is rounding noise: leave it undefined
      E <- Xs - p$x[, 1:k, drop = FALSE] %*% t(p$rotation[, 1:k, drop = FALSE])
      ss <- rowSums(E^2)
      s0 <- sqrt(sum(ss) / ((n - k - 1) * (pp - k)))
      di <- sqrt(ss / (pp - k)) / s0
      crit <- sqrt(qf(1 - alpha, pp - k, (n - k - 1) * (pp - k)))
      dm[[k]] <- as.numeric(di); dm_ucl[k] <- crit; dm_over[k] <- sum(di > crit)
    }
  }
  res$outliers <- list(alpha = alpha, k_max = kmax, t2 = t2, t2_ucl = as.list(t2_ucl), t2_over = as.list(t2_over),
                       dmodx = dm, dmodx_ucl = as.list(dm_ucl), dmodx_over = as.list(dm_over))
  res
}
