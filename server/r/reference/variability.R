# Reference for Variability / Attribute Gauge Chart (op variability), balanced designs. Cell statistics, the nested and the
# two-factor crossed variance components by the method of moments from aov() mean squares (expected-mean-square formulas
# written out from the textbook, Searle, Casella and McCulloch 1992 ch. 4-5; Montgomery, Design and Analysis of Experiments),
# the AIAG two-way Gauge R&R from the same mean squares (interaction pooled when its p value exceeds the alpha given), and the
# Levene, Brown-Forsythe and Bartlett tests. Unbalanced designs are out of scope here: the op uses a different, hierarchical sums of
# squares route for them and no package in this installation computes the same quantity. nlme::lme (REML) is used as a
# cross-check of the nested components (ref name variability_nlme).

vrr_levels <- function(v) { u <- unique(v[!is.na(v)]); if (length(u) && all(!is.na(suppressWarnings(as.numeric(u))))) u[order(as.numeric(u))] else sort(u, method = "radix") }
vrr_data <- function(cols, args) {
  y <- cnum(cols[[args$y]]); xs <- unlist(args$x); ok <- is.finite(y)
  X <- lapply(xs, function(f) cchr(cols[[f]])); for (v in X) ok <- ok & !is.na(v) & v != ""
  d <- data.frame(y = y[ok]); for (i in seq_along(xs)) d[[xs[i]]] <- factor(X[[i]][ok], levels = vrr_levels(X[[i]][ok]))
  list(d = d, xs = xs)
}
vrr_f <- function(ms, dfn, dfd) { f <- ms / dfd$ms; list(f_ratio = f, df_den = dfd$df, prob_f = pf(f, dfn, dfd$df, lower.tail = FALSE)) }

ref_variability <- function(cols, args) {
  D <- vrr_data(cols, args); d <- D$d; xs <- D$xs; k <- length(xs); n <- nrow(d)
  cell <- interaction(d[xs], drop = TRUE, lex.order = TRUE); cl <- levels(cell)
  out <- list(n = n, grand_mean = mean(d$y))
  out$cells <- lapply(cl, function(l) { v <- d$y[cell == l]; list(n = length(v), mean = mean(v), sd = if (length(v) > 1) sd(v) else NULL) })
  within <- sum(tapply(d$y, cell, function(v) sum((v - mean(v))^2))); dfw <- n - length(cl)
  if (dfw > 0) out$pooled_sd <- sqrt(within / dfw)
  mdl <- if (is.null(args$model)) "nested" else args$model
  if (isTRUE(args$variance_components)) {
    if (mdl == "nested" || (k == 1)) {
      xn <- if (n == length(cl)) xs[-k] else xs; kk <- length(xn); cln <- levels(interaction(d[xn], drop = TRUE, lex.order = TRUE))   # one observation per cell: the last factor is the residual
      fm <- as.formula(paste("y ~", paste(xn, collapse = "/"))); tab <- summary(aov(fm, data = d))[[1]]
      # tab rows: x1, x1:x2, ..., Residuals (aov row order for nested terms follows the formula)
      m <- nrow(tab); ms <- tab$`Mean Sq`; dfv <- tab$Df; ss <- tab$`Sum Sq`
      # balanced nested: coefficient of factor j = (replicates per lowest cell) * product of the numbers of levels below it
      nrep <- n / length(cln); lev <- sapply(seq_len(kk), function(j) length(unique(interaction(d[xn[1:j]], drop = TRUE))))
      below <- vapply(seq_len(kk), function(j) if (j == kk) 1 else prod(lev[(j + 1):kk] / lev[j:(kk - 1)]), numeric(1))
      coef <- nrep * below; raw <- numeric(kk + 1)
      for (j in seq_len(kk)) raw[j] <- (ms[j] - ms[j + 1]) / coef[j]; raw[kk + 1] <- ms[kk + 1]; k <- kk
      v <- pmax(raw, 0); tot <- sum(v)
      rws <- lapply(seq_len(k + 1), function(j) list(df = dfv[j], ss = ss[j], ms = ms[j], raw = raw[j], variance = v[j], percent_of_total = 100 * v[j] / tot, std_dev = sqrt(v[j])))
      an <- c(lapply(seq_len(k), function(j) c(list(df = dfv[j], ss = ss[j], ms = ms[j]), vrr_f(ms[j], dfv[j], list(ms = ms[j + 1], df = dfv[j + 1])))), list(list(df = dfv[k + 1], ss = ss[k + 1], ms = ms[k + 1]), list(df = sum(dfv), ss = sum(ss))))
      out$variance_components <- list(rows = rws, total = list(variance = tot, std_dev = sqrt(tot)), anova = an)
    } else if (mdl == "crossed" && k == 2) {
      tab <- summary(aov(as.formula(paste("y ~", xs[1], "*", xs[2])), data = d))[[1]]; ms <- tab$`Mean Sq`; dfv <- tab$Df; ss <- tab$`Sum Sq`
      a <- nlevels(d[[xs[1]]]); b <- nlevels(d[[xs[2]]]); r <- n / (a * b)
      raw <- c((ms[1] - ms[3]) / (b * r), (ms[2] - ms[3]) / (a * r), (ms[3] - ms[4]) / r, ms[4]); v <- pmax(raw, 0); tot <- sum(v)
      rws <- lapply(1:4, function(j) list(df = dfv[j], ss = ss[j], ms = ms[j], raw = raw[j], variance = v[j], percent_of_total = 100 * v[j] / tot, std_dev = sqrt(v[j])))
      an <- list(c(list(df = dfv[1], ss = ss[1], ms = ms[1]), vrr_f(ms[1], dfv[1], list(ms = ms[3], df = dfv[3]))), c(list(df = dfv[2], ss = ss[2], ms = ms[2]), vrr_f(ms[2], dfv[2], list(ms = ms[3], df = dfv[3]))),
                 c(list(df = dfv[3], ss = ss[3], ms = ms[3]), vrr_f(ms[3], dfv[3], list(ms = ms[4], df = dfv[4]))), list(df = dfv[4], ss = ss[4], ms = ms[4]), list(df = sum(dfv), ss = sum(ss)))
      out$variance_components <- list(rows = rws, total = list(variance = tot, std_dev = sqrt(tot)), anova = an)
    }
  }
  if (isTRUE(args$heterogeneity_of_variance)) {
    het <- function(g, label) { g <- factor(g); if (nlevels(g) < 2 || all(table(g) < 2)) return(NULL)
      av <- function(z) { s <- summary(aov(z ~ g))[[1]]; list(statistic = s$`F value`[1], df_num = s$Df[1], df_den = s$Df[2], prob = s$`Pr(>F)`[1]) }
      bt <- tryCatch(bartlett.test(d$y, g), error = function(e) NULL)
      tests <- list(c(list(test = "Levene"), av(abs(d$y - ave(d$y, g, FUN = mean)))), c(list(test = "Brown-Forsythe"), av(abs(d$y - ave(d$y, g, FUN = median)))))
      if (!is.null(bt)) tests[[3]] <- list(test = "Bartlett", statistic = unname(bt$statistic), df_num = unname(bt$parameter), prob = bt$p.value)
      list(by = label, groups = nlevels(g), tests = tests) }
    hs <- list(); if (k > 1) hs[[1]] <- het(cell, "Cells"); for (f in xs) hs[[length(hs) + 1]] <- het(d[[f]], f)
    out$heterogeneity <- Filter(Negate(is.null), hs)
  }
  out
}

# Gauge R&R, AIAG two-way with interaction (parts x operators x replicates). Operator and part columns are named in args.
ref_variability_gauge <- function(cols, args) {
  y <- cnum(cols[[args$y]]); p <- cchr(cols[[args$part]]); o <- cchr(cols[[args$operator]]); ok <- is.finite(y) & !is.na(p) & !is.na(o)
  d <- data.frame(y = y[ok], P = factor(p[ok], levels = vrr_levels(p[ok])), O = factor(o[ok], levels = vrr_levels(o[ok])))
  np <- nlevels(d$P); no <- nlevels(d$O); r <- nrow(d) / (np * no)
  tab <- summary(aov(y ~ P * O, data = d))[[1]]; ms <- tab$`Mean Sq`; dfv <- tab$Df; ss <- tab$`Sum Sq`
  k <- if (is.null(args$k_sigma)) 6 else args$k_sigma; alpha <- if (is.null(args$interaction_alpha)) 0 else args$interaction_alpha   # no pooling unless an alpha is given
  fint <- ms[3] / ms[4]; pint <- pf(fint, dfv[3], dfv[4], lower.tail = FALSE); pooled <- pint > alpha && alpha > 0
  mse <- if (pooled) (ss[3] + ss[4]) / (dfv[3] + dfv[4]) else ms[4]
  rep <- mse
  if (pooled) { op <- (ms[2] - mse) / (np * r); int <- 0; pt <- (ms[1] - mse) / (no * r) } else { op <- (ms[2] - ms[3]) / (np * r); int <- (ms[3] - ms[4]) / r; pt <- (ms[1] - ms[3]) / (no * r) }
  op <- max(op, 0); int <- max(int, 0); pt <- max(pt, 0)
  repro <- op + int; grr <- rep + repro; tot <- grr + pt
  tol <- if (!is.null(args$tolerance)) args$tolerance else if (!is.null(args$usl) && !is.null(args$lsl)) args$usl - args$lsl else NULL
  row <- function(v) { sdv <- sqrt(v); l <- list(variance = v, std_dev = sdv, study_variation = k * sdv, percent_of_total = 100 * sdv / sqrt(tot), percent_variance = 100 * v / tot); if (!is.null(tol)) l$percent_tolerance = 100 * k * sdv / tol; l }
  comps <- list(row(rep), row(repro), row(op), row(int))
  comps <- c(comps, list(row(grr), row(pt), row(tot)))
  rho <- pt / tot; dr <- sqrt(2 * rho / (1 - rho) + 1)
  out <- list(parts = np, operators = no, replicates = r, interaction_pooled = pooled, components = comps,
              anova = list(list(df = dfv[1], ss = ss[1], ms = ms[1]), list(df = dfv[2], ss = ss[2], ms = ms[2]), list(df = dfv[3], ss = ss[3], ms = ms[3]), list(df = dfv[4], ss = ss[4], ms = ms[4]), list(df = sum(dfv), ss = sum(ss))),
              discrimination_ratio = dr, distinct_categories = floor(dr))
  if (!is.null(tol)) out$precision_to_tolerance <- k * sqrt(grr) / tol
  out
}

# Cross-check of the nested components with nlme::lme (REML); in a balanced design with positive components REML equals the ANOVA estimate.
ref_variability_nlme <- function(cols, args) {
  D <- vrr_data(cols, args); d <- D$d; xs <- D$xs; k <- length(xs)
  fm <- as.formula(paste("~ 1 |", paste(xs, collapse = "/"))); fit <- nlme::lme(y ~ 1, data = d, random = fm, method = "REML")
  vc <- nlme::VarCorr(fit); v <- as.numeric(vc[, "Variance"]); v <- v[!is.na(v)]
  v <- v[!duplicated(v) | TRUE]; idx <- which(rownames(vc) %in% c("(Intercept)", "Residual")); v <- as.numeric(vc[idx, "Variance"])
  list(variance_components = list(rows = lapply(seq_along(v), function(j) list(variance = v[j]))))
}
