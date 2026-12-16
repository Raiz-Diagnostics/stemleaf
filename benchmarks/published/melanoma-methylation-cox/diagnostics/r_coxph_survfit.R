suppressMessages(library(survival))
d <- read.csv("../table.csv")
for (co in c("training", "validation")) {
  x <- d[d$cohort == co, ]
  f <- coxph(Surv(os_days, status) ~ risk_score, data = x)
  s <- summary(f)
  cat(co, "n", nrow(x), "events", sum(x$status), sprintf("coxph(risk_score): HR %.4f (%.4f-%.4f) Wald p %.3g\n", s$conf.int[1, 1], s$conf.int[1, 3], s$conf.int[1, 4], s$coefficients[1, 5]))
  print(survfit(Surv(os_days, status) ~ risk_group, data = x))
  cat("plain median of the time column by group:", tapply(x$os_days, x$risk_group, median), "\n")
  cat("risk score summary:", summary(x$risk_score), "\n\n")
}
