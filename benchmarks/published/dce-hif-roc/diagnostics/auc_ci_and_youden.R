d <- read.csv("../table.csv")
for (v in c("ktrans_l", "ktrans_s", "kep_l", "kep_s")) {
  x <- -d[[v]][d$hif1a == "high"]; y <- -d[[v]][d$hif1a == "low"]  # lower value = positive
  x <- x[!is.na(x)]; y <- y[!is.na(y)]
  m <- length(x); n <- length(y)
  psi <- outer(x, y, function(a, b) (a > b) + 0.5 * (a == b)); A <- mean(psi)
  se_d <- sqrt(var(rowMeans(psi)) / m + var(colMeans(psi)) / n)
  Q1 <- A / (2 - A); Q2 <- 2 * A^2 / (1 + A)
  se_h <- sqrt((A * (1 - A) + (m - 1) * (Q1 - A^2) + (n - 1) * (Q2 - A^2)) / (m * n))
  z <- qnorm(0.975)
  cat(sprintf("%s AUC %.4f DeLong %.4f-%.4f HanleyMcNeil %.4f-%.4f\n", v, A, A - z * se_d, A + z * se_d, A - z * se_h, A + z * se_h))
}
# Kep L-ROI: sensitivity/specificity at every threshold near the printed cut-off 0.874
k <- d$kep_l; hi <- d$hif1a == "high"
for (t in sort(unique(k))[sort(unique(k)) > 0.6 & sort(unique(k)) < 1.1]) cat(sprintf("cut <= %.3f: se %.2f sp %.2f youden %.3f\n", t, mean(k[hi] <= t), mean(k[!hi] > t), mean(k[hi] <= t) + mean(k[!hi] > t) - 1))
