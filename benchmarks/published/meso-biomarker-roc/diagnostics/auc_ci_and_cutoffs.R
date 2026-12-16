d <- read.csv("../table.csv")
auc_info <- function(x, y) { # x: cases, y: controls
  m <- length(x); n <- length(y)
  psi <- outer(x, y, function(a, b) (a > b) + 0.5 * (a == b))
  A <- mean(psi)
  V10 <- rowMeans(psi); V01 <- colMeans(psi)
  se_delong <- sqrt(var(V10) / m + var(V01) / n)
  Q1 <- A / (2 - A); Q2 <- 2 * A^2 / (1 + A)
  se_hm <- sqrt((A * (1 - A) + (m - 1) * (Q1 - A^2) + (n - 1) * (Q2 - A^2)) / (m * n))
  c(n_cases = m, n_controls = n, auc = A, se_delong = se_delong, lo_delong = A - 1.959964 * se_delong, hi_delong = A + 1.959964 * se_delong,
    se_hanley = se_hm, lo_hanley = A - 1.959964 * se_hm, hi_hanley = A + 1.959964 * se_hm)
}
for (s in c("men", "women")) for (v in c("mesothelin_nmol_l", "calretinin_ng_ml", "mir103a3p")) {
  dd <- d[d$sex == s & !is.na(d[[v]]), ]
  r <- auc_info(dd[[v]][dd$status == "case"], dd[[v]][dd$status == "control"])
  cat(s, v, paste(names(r), signif(r, 5), sep = "=", collapse = " "), "\n")
}
men <- d[d$sex == "men", ]
cat("men controls with mesothelin in [1.30, 1.45]:", sort(men$mesothelin_nmol_l[men$status == "control" & men$mesothelin_nmol_l >= 1.30 & men$mesothelin_nmol_l <= 1.45]), "\n")
cat("men cases with mesothelin in [1.30, 1.45]:", sort(men$mesothelin_nmol_l[men$status == "case" & men$mesothelin_nmol_l >= 1.30 & men$mesothelin_nmol_l <= 1.45]), "\n")
