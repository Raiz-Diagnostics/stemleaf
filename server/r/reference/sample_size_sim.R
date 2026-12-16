# Monte Carlo check of the Welch two-sample power (op sample_size, calc mean2, variance welch), which the op states is an approximation
# (noncentral t with Welch-Satterthwaite degrees of freedom computed from the planning SDs). 400,000 simulated studies, seeded, Welch's t.test
# decision rule at alpha; the standard error of the estimate is about 8e-4, so the comparison tolerance is 4e-3 (set by the case).
ref_sample_size_welch_sim <- function(cols, args) {
  set.seed(20261109); n1 <- args$n; ratio <- if (is.null(args$ratio)) 1 else args$ratio; n2 <- ceiling(ratio * n1); alpha <- if (is.null(args$alpha)) 0.05 else args$alpha
  sd1 <- args$sd; sd2 <- if (is.null(args$sd2)) sd1 else args$sd2; d <- abs(args$delta); R <- 400000; hit <- 0; B <- 20000
  for (b in seq_len(R / B)) {
    x <- matrix(rnorm(B * n1, 0, sd1), B, n1); y <- matrix(rnorm(B * n2, d, sd2), B, n2)
    m1 <- rowMeans(x); m2 <- rowMeans(y); v1 <- rowSums((x - m1)^2) / (n1 - 1) / n1; v2 <- rowSums((y - m2)^2) / (n2 - 1) / n2
    t <- (m2 - m1) / sqrt(v1 + v2); df <- (v1 + v2)^2 / (v1^2 / (n1 - 1) + v2^2 / (n2 - 1)); hit <- hit + sum(abs(t) > qt(1 - alpha / 2, df)) }
  list(power = hit / R)
}
