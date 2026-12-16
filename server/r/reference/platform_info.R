# Which optional packages the references can use here (node r/reference.mjs --packages). Nothing is installed by any reference script:
# a reference that needs a package that is missing says so and the case is reported as a reference error, not skipped silently.
ref_packages <- function(cols, args) {
  pk <- c("nlme", "MASS", "survival", "boot", "limma", "cluster", "pROC", "lme4", "qcc", "lmtest", "car", "effectsize", "TOSTER", "mcr", "drc", "edgeR")
  out <- as.list(vapply(pk, have, logical(1))); out$R <- R.version.string; out
}
