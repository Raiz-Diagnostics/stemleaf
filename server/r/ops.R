# Stemleaf R layer: one function per analysis. Each takes (cols, args) and returns a list for JSON.

# Level order is by code point, the same as the JavaScript port sorts, on every machine. Without this
# R sorts by the operating system's collation (a before A on Windows and most Linux locales) and the two layers disagree.
invisible(Sys.setlocale("LC_COLLATE", "C"))

# Levels of a nominal column in Y by X reports: numeric order when every level looks like a number (1, 2, 10, not 1, 10, 2),
# else code point order. The same rule as Tabulate (r/op_tabulate.R) and fitLevels in ui/kit-r-fit.js.
fit_levels <- function(g) {
  u <- unique(g[!is.na(g)])
  if (length(u) && all(grepl("^[-+]?([0-9]+\\.?[0-9]*|\\.[0-9]+)([eE][-+]?[0-9]+)?$", u))) return(u[order(as.numeric(u))])
  sort(u, method = "radix")
}

# fit_tables (common.R) with the two degenerate cases made explicit, the same in ui/kit-r-fit.js: a fit with no
# error degrees of freedom has no error mean square, F, p, RMSE or standard errors; a response with no variation beyond
# rounding has no R square, F or p. Both come back as missing (null), never 0, 1 or a rounding artifact.
fit_tables_base <- fit_tables
# An estimate that is zero to rounding is exactly 0: |estimate| times the root mean square of its design column is at most 1e-12 times the
# root mean square of the response (a relative floor; the same in fitTables in ui/kit-r-fit.js). Returns one logical per coefficient.
fit_snap <- function(fit, y) {
  X <- model.matrix(fit); co <- coef(fit); ysc <- sqrt(mean(y^2))
  vapply(seq_along(co), function(j) !is.na(co[j]) && abs(co[j]) * sqrt(mean(X[, j]^2)) <= 1e-12 * ysc, logical(1))
}
fit_tables <- function(fit, y, model_label = "Model") {
  ft <- fit_tables_base(fit, y, model_label)
  na <- NA_real_; n <- length(y); my <- mean(y)
  sn <- fit_snap(fit, y)
  if (any(sn)) {
    nm <- names(coef(fit))
    ft$parameter_estimates <- lapply(ft$parameter_estimates, function(p) { j <- match(p$term, nm); if (!is.na(j) && sn[j]) { p$estimate <- 0; if (is.finite(p$t_ratio)) { p$t_ratio <- 0; p$prob_t <- 1 } }; p })
    if (length(sn) > 1 && all(sn[-1])) {   # no slope left: the model explains nothing
      ft$summary_of_fit$rsquare <- 0; ft$anova[[1]]$ss <- 0; ft$anova[[1]]$ms <- 0; ft$anova[[1]]$f_ratio <- 0; ft$anova[[1]]$prob_f <- 1
    }
  }
  df_e <- ft$anova[[2]]$df; tss <- ft$anova[[3]]$ss
  flat <- n < 2 || !is.finite(tss) || tss <= 1e-24 * n * max(1, my^2)
  if (flat) {
    ft$summary_of_fit$rsquare <- na; ft$summary_of_fit$rsquare_adj <- na; ft$anova[[1]]$f_ratio <- na; ft$anova[[1]]$prob_f <- na
    ft$parameter_estimates <- lapply(ft$parameter_estimates, function(p) { p$std_error <- na; p$t_ratio <- na; p$prob_t <- na; p })
  }
  perfect <- df_e > 0 && ft$anova[[2]]$ss <= 1e-20 * tss && !flat  # zero residual: F is rounding noise, not a statistic
  if (df_e <= 0 || perfect) {
    ft$summary_of_fit$rsquare_adj <- na; ft$summary_of_fit$rmse <- na; ft$anova[[1]]$f_ratio <- na; ft$anova[[1]]$prob_f <- na; ft$anova[[2]]$ms <- na
    ft$parameter_estimates <- lapply(ft$parameter_estimates, function(p) { p$std_error <- na; p$t_ratio <- na; p$prob_t <- na; p })
  }
  ft
}

op_describe <- function(cols, args) {
  out <- lapply(names(cols), function(nm) {
    v <- cols[[nm]]; type <- col_type(v)
    if (type == "continuous") {
      x <- num(v); ok <- x[!is.na(x)]
      list(name = nm, type = type, n = length(ok), missing = sum(is.na(x)),
           min = if (length(ok)) min(ok) else NULL, max = if (length(ok)) max(ok) else NULL,
           mean = if (length(ok)) mean(ok) else NULL)
    } else {
      s <- chr(v); ok <- s[!is.na(s) & s != ""]; tb <- sort(table(ok), decreasing = TRUE)
      list(name = nm, type = type, n = length(ok), missing = sum(is.na(s) | s == ""),
           levels = length(tb), top = as.list(head(names(tb), 6)))
    }
  })
  list(columns = out, nrow = if (length(cols)) length(cols[[1]]) else 0)
}

op_distribution <- function(cols, args) {
  nm <- args$column; v <- cols[[nm]]
  if (is.null(v)) return(list(error = paste0("unknown column: ", nm)))
  if (col_type(v) != "continuous" || isTRUE(args$as_nominal)) {
    s <- chr(v); s <- s[!is.na(s) & s != ""]; tb <- table(s); n <- sum(tb); lev <- names(tb)
    return(list(kind = "nominal", column = nm, n = n, n_levels = length(lev),
                frequencies = lapply(seq_along(lev), function(i)
                  list(level = lev[i], count = as.integer(tb[i]), prob = as.numeric(tb[i]) / n))))
  }
  x <- num(v); x <- x[!is.na(x)]
  if (isTRUE(args$log)) x <- log10(x[x > 0])
  n <- length(x)
  if (n < 2) return(list(error = "fewer than 2 non-missing values"))
  m <- mean(x); s <- sd(x); se <- s / sqrt(n); tcrit <- qt(0.975, n - 1)
  sw <- if (n >= 3 && n <= 5000) tryCatch(shapiro.test(x), error = function(e) NULL) else NULL
  xs <- sort(x)
  list(kind = "continuous", column = nm, n = n, log = isTRUE(args$log),
       quantiles = lapply(seq_along(QUANTILE_TABLE_PROBS), function(i)
         list(label = QUANTILE_TABLE_LABELS[i], prob = QUANTILE_TABLE_PROBS[i], value = type6_quantile(x, QUANTILE_TABLE_PROBS[i]))),
       summary = list(mean = m, std_dev = s, std_err_mean = se, upper_95_mean = m + tcrit * se,
                      lower_95_mean = m - tcrit * se, n = n),
       histogram = hist_bins(x, args$bins), box = box_stats(x),
       normal_quantile = list(x = xs, z = qnorm((seq_len(n) - 0.5) / n)),
       shapiro = if (is.null(sw)) NULL else list(w = unname(sw$statistic), p = sw$p.value))
}

op_bivariate <- function(cols, args) {
  x <- num(cols[[args$x]]); y <- num(cols[[args$y]])
  if (isTRUE(args$log_x)) x <- ifelse(x > 0, log10(x), NA)
  if (isTRUE(args$log_y)) y <- ifelse(y > 0, log10(y), NA)
  ok <- !is.na(x) & !is.na(y); x <- x[ok]; y <- y[ok]; n <- length(x)
  if (n < 3) return(list(error = "fewer than 3 complete pairs"))
  degree <- if (is.null(args$degree)) 1L else as.integer(args$degree)
  fit <- if (degree == 1) lm(y ~ x) else lm(y ~ poly(x, degree, raw = TRUE))
  grid <- seq(min(x), max(x), length.out = 60)
  ci <- predict(fit, newdata = data.frame(x = grid), interval = "confidence", level = 0.95)
  pi <- predict(fit, newdata = data.frame(x = grid), interval = "prediction", level = 0.95)
  co <- unname(coef(fit)); co[fit_snap(fit, y)] <- 0   # estimates that are zero to rounding print as 0
  eq <- if (degree == 1) sprintf("%s = %.7g %s %.7g*%s", args$y, co[1], if (co[2] < 0) "-" else "+", abs(co[2]), args$x) else "Polynomial Fit"
  list(kind = "bivariate", x = args$x, y = args$y, n = n, degree = degree, correlation = cor(x, y),
       points = list(x = x, y = y),
       fit = c(list(coefficients = co, equation = eq, grid = grid, fitted = unname(ci[, 1]),
                    ci_lower = unname(ci[, 2]), ci_upper = unname(ci[, 3]),
                    pi_lower = unname(pi[, 2]), pi_upper = unname(pi[, 3])),
               fit_tables(fit, y)))
}

op_oneway <- function(cols, args) {
  y <- num(cols[[args$y]]); g <- chr(cols[[args$x]])
  if (isTRUE(args$log_y)) y <- ifelse(y > 0, log10(y), NA)
  ok <- !is.na(y) & !is.na(g) & g != ""; y <- y[ok]; g <- factor(g[ok], levels = fit_levels(g[ok]))
  n <- length(y); k <- nlevels(g)
  if (k < 2) return(list(error = "X needs at least 2 levels"))
  fit <- lm(y ~ g); ft <- fit_tables(fit, y, model_label = args$x)
  rmse <- ft$summary_of_fit$rmse; err_df <- ft$anova[[2]]$df; tcrit <- qt(0.975, err_df)
  groups <- lapply(levels(g), function(l) {
    v <- y[g == l]; m <- mean(v); se_pooled <- rmse / sqrt(length(v))
    list(level = l, n = length(v), mean = m, std_dev = if (length(v) > 1) sd(v) else NULL, std_err = se_pooled,
         lower_95 = m - tcrit * se_pooled, upper_95 = m + tcrit * se_pooled, values = as.list(v),
         box = if (length(v) >= 2) box_stats(v) else NULL)
  })
  welch <- NULL
  if (k == 2) {
    tt <- t.test(y ~ g); means <- tapply(y, g, mean)
    # t ratio = difference / Welch standard error, difference = mean(level 2) - mean(level 1); t.test's own statistic has the opposite sign
    wse <- sqrt(sum(tapply(y, g, var) / tapply(y, g, length)))
    welch <- list(difference = unname(means[2] - means[1]), t_ratio = unname(means[2] - means[1]) / wse, df = unname(tt$parameter),
                  prob_t = tt$p.value, lower_95 = -tt$conf.int[2], upper_95 = -tt$conf.int[1])
  }
  c(list(kind = "oneway", x = args$x, y = args$y, n = n, levels = levels(g), groups = groups, welch_t = welch), ft)
}

op_contingency <- function(cols, args) {
  x <- chr(cols[[args$x]]); y <- chr(cols[[args$y]])
  ok <- !is.na(x) & !is.na(y) & x != "" & y != ""; x <- x[ok]; y <- y[ok]
  tb <- table(x = factor(x, levels = fit_levels(x)), y = factor(y, levels = fit_levels(y))); n <- sum(tb)
  ct <- suppressWarnings(chisq.test(tb, correct = FALSE))
  obs <- as.numeric(tb); e <- as.numeric(ct$expected)
  g2 <- 2 * sum(ifelse(obs > 0, obs * log(obs / e), 0))
  df <- (nrow(tb) - 1) * (ncol(tb) - 1)
  list(kind = "contingency", x = args$x, y = args$y, n = n,
       x_levels = rownames(tb), y_levels = colnames(tb),
       counts = unname(lapply(seq_len(nrow(tb)), function(i) as.integer(tb[i, ]))),
       row_totals = as.integer(rowSums(tb)), col_totals = as.integer(colSums(tb)),
       tests = list(list(test = "Likelihood Ratio", chisq = g2, df = df, prob = pchisq(g2, df, lower.tail = FALSE)),
                    list(test = "Pearson", chisq = unname(ct$statistic), df = df, prob = ct$p.value)))
}

numeric_columns <- function(cols, args) {
  if (is.null(args$columns)) names(cols)[vapply(cols, is_numeric_col, logical(1))] else unlist(args$columns)
}

op_correlations <- function(cols, args) {
  nms <- numeric_columns(cols, args)
  df <- numeric_frame(cols, nms); d <- df[complete.cases(df), , drop = FALSE]
  if (ncol(d) < 2 || nrow(d) < 3) return(list(error = "need at least 2 numeric columns and 3 complete rows"))
  cm <- cor(d)
  list(kind = "correlations", columns = nms, n = nrow(d), method = "Row-wise",
       matrix = unname(lapply(seq_len(nrow(cm)), function(i) unname(cm[i, ]))),
       means = unname(colMeans(d)), std_devs = unname(apply(d, 2, sd)),
       data = lapply(nms, function(nm) d[[nm]]))
}

op_pca <- function(cols, args) {
  nms <- numeric_columns(cols, args)
  df <- numeric_frame(cols, nms); d <- df[complete.cases(df), , drop = FALSE]
  if (ncol(d) < 2 || nrow(d) < 3) return(list(error = "need at least 2 numeric columns and 3 complete rows"))
  on_cov <- isTRUE(args$on_covariances)
  p <- prcomp(d, center = TRUE, scale. = !on_cov)
  eig <- p$sdev^2; pct <- 100 * eig / sum(eig); k <- ncol(p$rotation)
  # Signs of principal components are arbitrary (they come from the SVD); fix each one so that its largest loading in
  # absolute value is positive, which the JavaScript port (ui/kit-r-multi.js) does too, so the two agree exactly.
  rot <- p$rotation; sc <- p$x
  for (j in seq_len(k)) { a <- abs(rot[, j]); i <- which(a >= max(a) - 1e-9)[1]; if (rot[i, j] < 0) { rot[, j] <- -rot[, j]; sc[, j] <- -sc[, j] } }  # first of the (near) ties
  load <- sweep(rot, 2, p$sdev, `*`)   # loading = eigenvector times sqrt(eigenvalue)
  list(kind = "pca", columns = nms, n = nrow(d), on = if (on_cov) "Covariances" else "Correlations",
       eigenvalues = lapply(seq_len(k), function(i) list(number = i, eigenvalue = eig[i], percent = pct[i], cum_percent = sum(pct[1:i]))),
       eigenvectors = unname(lapply(seq_len(nrow(rot)), function(i) unname(rot[i, ]))),
       loadings = unname(lapply(seq_len(nrow(load)), function(i) unname(load[i, ]))),
       scores = unname(lapply(seq_len(min(k, 6)), function(j) unname(sc[, j]))))
}
