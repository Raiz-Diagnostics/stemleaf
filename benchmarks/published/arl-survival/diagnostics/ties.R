suppressMessages(library(survival))
d <- read.csv("../table.csv")
for (ties in c("efron", "breslow")) {
  for (v in c("stage", "cycles")) {
    f <- coxph(as.formula(paste("Surv(os_months, event_died_or_ltfu) ~", v)), data = d, ties = ties)
    s <- summary(f)$conf.int
    cat(ties, v, sprintf("%.4f (%.4f, %.4f)", s[1, 1], s[1, 3], s[1, 4]), "\n")
  }
}
print(survdiff(Surv(os_months, event_died_or_ltfu) ~ aaipi, data = d))
