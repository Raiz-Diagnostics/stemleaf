# The Y by X logistic fit with glm() at its default stopping rule, which is the rule the op documents. Agreement is strict.
# (fit_y_by_x.R holds the fully converged Newton-Raphson reference; the difference between the two is the stopping rule.)
ref_fit_logistic_glm <- function(cols, args) {
  x <- cnum(cols[[args$x]]); yv <- cchr(cols[[args$y]]); ok <- !is.na(x) & !is.na(yv) & yv != ""; x <- x[ok]; yv <- yv[ok]
  lv <- sort(unique(yv), method = "radix"); y1 <- as.numeric(yv == lv[1]); n <- length(x)
  fit <- suppressWarnings(glm(y1 ~ x, family = binomial())); co <- summary(fit)$coefficients; full <- fit$deviance / 2; reduced <- fit$null.deviance / 2
  list(n = n, whole_model = list(neg_loglik_difference = reduced - full, neg_loglik_full = full, neg_loglik_reduced = reduced, chisq = 2 * (reduced - full), rsquare_u = (reduced - full) / reduced, aicc = fit$aic + 12 / (n - 3), bic = 2 * full + 2 * log(n)),
       parameter_estimates = lapply(1:2, function(i) list(estimate = co[i, 1], std_error = co[i, 2], chisq = (co[i, 1] / co[i, 2])^2, prob = pchisq((co[i, 1] / co[i, 2])^2, 1, lower.tail = FALSE))), iterations = fit$iter)
}
