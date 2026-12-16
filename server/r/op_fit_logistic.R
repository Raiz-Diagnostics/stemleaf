# Stemleaf: the Logistic analysis (Y by X, nominal Y with continuous X). The JavaScript port is
# ui/kit-r-logistic.js; r/compare.mjs logistic proves the two agree.
#
# The model is for the log odds of the first level of Y (alphabetical, C collation) against the last, so Y is coded 1 for
# the first level and the estimates carry the signs ("For log odds of F/M"). Two levels only: a multinomial
# model for more levels, which base R has no function for (nnet and MASS::polr are not in the hosted image), so a Y
# with three or more levels comes back as an error that says so.
# Numbers follow glm(family = binomial) exactly: -LogLikelihood Full = deviance / 2, Reduced = null.deviance / 2,
# standard errors from summary(), Wald chi-square = (estimate / std error)^2.
# Separation (no finite maximum likelihood estimate), non-convergence and fitted probabilities of exactly 0 or 1 are
# errors, not tables of huge coefficients. For one X, complete or quasi-complete separation is exactly the case where
# the X values of one level all lie at or below (or at or above) every X value of the other.

op_fit_logistic <- function(cols, args) {
  xv <- num(cols[[args$x]]); yv <- chr(cols[[args$y]])
  ok <- !is.na(xv) & !is.na(yv) & yv != ""; x <- xv[ok]; y <- yv[ok]; n <- length(x)
  levels <- fit_levels(y)
  if (length(levels) < 2) return(list(error = paste0("Y '", args$y, "' has only one level among the complete rows; a logistic fit needs two")))
  if (length(levels) > 2) return(list(error = paste0("Y '", args$y, "' has ", length(levels), " levels; only two levels are supported by the logistic fit (a multinomial or ordinal fit is not available)")))
  if (n < 4) return(list(error = "fewer than 4 complete pairs"))
  if (length(unique(x)) < 2) return(list(error = paste0("X '", args$x, "' has no variation; a logistic fit needs at least two distinct values")))
  y1 <- as.integer(y == levels[1])
  a <- x[y1 == 1]; b <- x[y1 == 0]
  if (max(a) <= min(b) || max(b) <= min(a))
    return(list(error = paste0("The levels of Y '", args$y, "' are separated by X '", args$x, "' (complete or quasi-complete separation): the maximum likelihood estimates do not exist, so the logistic fit is unstable")))
  fit <- tryCatch(suppressWarnings(glm(y1 ~ x, family = binomial())), error = function(e) e)
  if (inherits(fit, "error")) return(list(error = paste0("The logistic fit failed: ", conditionMessage(fit))))
  if (!isTRUE(fit$converged)) return(list(error = "The logistic fit did not converge in 25 iterations; the estimates are unstable"))
  eps <- 10 * .Machine$double.eps
  if (any(fit$fitted.values > 1 - eps | fit$fitted.values < eps)) return(list(error = "The logistic fit produced fitted probabilities of 0 or 1 (separation); the estimates are unstable"))
  co <- summary(fit)$coefficients
  est <- unname(co[, 1]); se <- unname(co[, 2]); chi <- (est / se)^2
  k <- 2L
  full <- fit$deviance / 2; reduced <- fit$null.deviance / 2; diff <- reduced - full
  aic <- 2 * full + 2 * k
  aicc <- if (n - k - 1 > 0) aic + 2 * k * (k + 1) / (n - k - 1) else NULL
  grid <- seq(min(x), max(x), length.out = 60)
  p1 <- unname(predict(fit, newdata = data.frame(x = grid), type = "response"))
  # Lack of Fit: the fitted model against the saturated model with one probability per distinct X value.
  g <- match(x, sort(unique(x))); m <- max(g)
  lof <- NULL
  if (m > k && n > m) {
    s <- as.numeric(tapply(y1, g, sum)); ng <- as.numeric(table(g))
    xlogy <- function(u, v) ifelse(u > 0, u * log(u / v), 0)
    pure <- -sum(xlogy(s, ng) + xlogy(ng - s, ng))   # -LogLikelihood of the saturated model (0 log 0 = 0)
    lof_ll <- full - pure
    lof <- list(rows = list(
      list(source = "Lack Of Fit", df = m - k, neg_loglik = lof_ll, chisq = 2 * lof_ll, prob = pchisq(2 * lof_ll, m - k, lower.tail = FALSE)),
      list(source = "Pure Error", df = n - m, neg_loglik = pure),
      list(source = "Total Error", df = n - k, neg_loglik = full)),
      max_rsq = (reduced - pure) / reduced)
  }
  cnt <- as.integer(table(factor(y, levels = levels)))
  list(kind = "logistic", x = args$x, y = args$y, n = n, levels = levels, counts = cnt,
       log_odds = paste0(levels[1], "/", levels[2]),
       points = list(x = x, y = y),
       whole_model = list(neg_loglik_difference = diff, neg_loglik_full = full, neg_loglik_reduced = reduced,
                          chisq = 2 * diff, df = k - 1L, prob = pchisq(2 * diff, k - 1L, lower.tail = FALSE),
                          rsquare_u = diff / reduced, aicc = aicc, bic = 2 * full + k * log(n), observations = n),
       parameter_estimates = list(
         list(term = "Intercept", estimate = est[1], std_error = se[1], chisq = chi[1], prob = pchisq(chi[1], 1, lower.tail = FALSE)),
         list(term = args$x, estimate = est[2], std_error = se[2], chisq = chi[2], prob = pchisq(chi[2], 1, lower.tail = FALSE))),
       iterations = fit$iter,
       curve = list(grid = grid, probs = list(p1, 1 - p1), cumulative = list(p1, rep(1, length(grid)))),
       lack_of_fit = lof)
}
