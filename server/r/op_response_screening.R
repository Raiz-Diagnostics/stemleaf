# Stemleaf: Response Screening for many Y columns against one X.
# The JavaScript port is ui/kit-r-response_screening.js; r/compare.mjs response_screening proves the two agree.
#
# One test per Y column, all columns at once with matrix operations (indicator matrix G for the groups, colSums and
# crossprod for counts, sums and centered sums of squares, one rank() per column only for the rank tests), then the
# false discovery rate step across every column that produced a p value.
#   x nominal, two levels:   t (pooled), welch, wilcoxon (normal approximation with the tie-corrected variance, as in
#                            Y by X), and anova / kruskal (F and H tests, which also handle more than two levels)
#   x nominal, 3+ levels:    anova (F) and kruskal (H with the tie correction); t, welch and wilcoxon fall back to
#                            anova and kruskal and say so in test_used
#   x continuous:            correlation (Pearson r, t test with n - 2 df) and spearman (Pearson on midranks, t test)
#   paired_by given (x with two levels, each pair id at most once per level): paired t (t, welch, anova) or the signed
#                            rank test (wilcoxon, kruskal; normal approximation with the tie-corrected variance)
# Effect (second level minus first, levels sorted in C order): the difference of group means when log2_data, else
# log2 of the ratio of the group means (undefined, NA, when either mean is not positive). With 3+ levels the effect
# is the range of the group means (largest minus smallest, or log2 of their ratio), never negative. With a continuous
# x the effect is the correlation coefficient.
# Missing values are dropped per column. FDR: p.adjust over the columns that have a p value.
# P values below 1e-300 are plotted as 1e-300 (neglog10 columns).

rs_nl10 <- function(p) -log10(pmax(p, 1e-300))
rs_ok <- function(cond) !is.na(cond) & cond
rs_rank_cols <- function(A) { r <- apply(A, 2, rank, na.last = "keep"); matrix(r, nrow(A), ncol(A)) }

rs_run <- function(cols, args) {
  xname <- args$x
  if (is.null(xname) || is.null(cols[[xname]])) return(list(error = "x column is required"))
  ynames <- as.character(unlist(args$y)); ynames <- ynames[ynames != xname]
  pname <- args$paired_by
  if (!is.null(pname) && identical(pname, "")) pname <- NULL
  if (!is.null(pname)) ynames <- ynames[ynames != pname]
  P <- length(ynames)
  if (P < 1) return(list(error = "no response columns to screen"))
  xtype <- if (!is.null(args$x_type)) args$x_type else col_type(cols[[xname]])
  test <- if (!is.null(args$test)) args$test else NULL
  fdr_method <- if (!is.null(args$fdr_method)) args$fdr_method else "BH"
  if (!fdr_method %in% c("BH", "BY", "bonferroni", "holm")) return(list(error = paste0("unknown FDR method '", fdr_method, "'")))
  alpha <- if (!is.null(args$alpha)) as.numeric(args$alpha) else 0.05
  fc_thr <- if (!is.null(args$fc_threshold)) as.numeric(args$fc_threshold) else 1
  log2_data <- isTRUE(args$log2_data)
  detail_top <- if (!is.null(args$detail_top)) as.integer(args$detail_top) else 0L
  nall <- length(cols[[xname]])

  # ---- rows: x present (and the pair id when paired) ----
  if (xtype == "continuous") {
    xnum <- num(cols[[xname]]); keep <- !is.na(xnum)
    if (!is.null(pname)) return(list(error = "paired_by needs a nominal X with two levels"))
    if (is.null(test)) test <- "correlation"
    if (!test %in% c("correlation", "spearman")) return(list(error = paste0("test '", test, "' needs a nominal X; with a continuous X use correlation or spearman")))
    rows <- which(keep); lev <- NULL; k <- 0L
    if (length(rows) < 3) return(list(error = "fewer than 3 rows with a value of X"))
    if (length(unique(xnum[rows])) < 2) return(list(error = paste0("X '", xname, "' has no variation")))
  } else {
    g <- chr(cols[[xname]]); keep <- !is.na(g) & g != ""
    pid <- NULL
    if (!is.null(pname)) { pid <- chr(cols[[pname]]); keep <- keep & !is.na(pid) & pid != "" }
    rows <- which(keep)
    lev <- sort(unique(g[rows]), method = "radix"); k <- length(lev)
    if (k < 2) return(list(error = paste0("X '", xname, "' needs 2 levels or more (it has ", k, " among the rows with a value)")))
    if (is.null(test)) test <- if (k == 2) "welch" else "anova"
    if (test %in% c("correlation", "spearman")) return(list(error = paste0("test '", test, "' needs a continuous X; with a nominal X use t, welch, anova, wilcoxon or kruskal")))
    if (!is.null(pname) && k != 2) return(list(error = paste0("paired_by needs X with exactly two levels; '", xname, "' has ", k)))
  }
  nr <- length(rows)
  Yall <- matrix(unlist(lapply(ynames, function(nm) num(cols[[nm]]))), nrow = nall, ncol = P)
  Y <- Yall[rows, , drop = FALSE]
  M <- !is.na(Y); Mn <- M * 1.0; Y0 <- Y; Y0[!M] <- 0

  test_used <- test; note <- NULL
  res <- list(); group_n <- NULL; group_mean <- NULL; group_sd <- NULL
  statistic <- rep(NA_real_, P); pval <- rep(NA_real_, P); effect <- rep(NA_real_, P); ncol_n <- rep(NA_real_, P)
  high <- NULL; low <- NULL; n_unpaired <- 0L
  eff_of <- function(m2, m1) if (log2_data) m2 - m1 else ifelse(rs_ok(m1 > 0 & m2 > 0), suppressWarnings(log2(m2 / m1)), NA_real_)

  if (xtype == "continuous") {
    x <- xnum[rows]
    if (test == "spearman") {
      Yr <- rs_rank_cols(Y); Yr0 <- Yr; Yr0[!M] <- 0
      Xr <- matrix(rank(x), nr, P)
      for (j in which(colSums(M) < nr)) { w <- M[, j]; Xr[, j] <- 0; if (any(w)) Xr[w, j] <- rank(x[w]) }
      Xm <- Xr; Ym <- Yr0
    } else { Xm <- matrix(x, nr, P); Xm[!M] <- 0; Ym <- Y0 }
    n <- colSums(Mn); mx <- colSums(Xm * Mn) / n; my <- colSums(Ym * Mn) / n
    Xc <- (Xm - rep(mx, each = nr)) * Mn; Yc <- (Ym - rep(my, each = nr)) * Mn
    sxy <- colSums(Xc * Yc); sxx <- colSums(Xc^2); syy <- colSums(Yc^2)
    valid <- rs_ok(n >= 3 & sxx > 0 & syy > 0)
    r <- pmax(-1, pmin(1, sxy / sqrt(sxx * syy))); df <- n - 2
    tstat <- r * sqrt(df / (1 - r^2))
    pv <- 2 * pt(-abs(tstat), df)
    statistic <- ifelse(valid, tstat, NA_real_); pval <- ifelse(valid, pv, NA_real_); effect <- ifelse(valid, r, NA_real_)
    ncol_n <- n
    my_mean <- ifelse(n > 0, colSums(Y0) / n, NA_real_)
    res$stat_df <- ifelse(valid, df, NA_real_); res$mean_y <- my_mean
    effect_kind <- "correlation"; stat_label <- "t"
    test_label <- if (test == "spearman") "Spearman rank correlation (t approximation, n - 2 df)" else "Pearson correlation (t test, n - 2 df)"
  } else if (!is.null(pname)) {
    # ---- paired: reshape to one row per pair id ----
    i1 <- which(g[rows] == lev[1]); i2 <- which(g[rows] == lev[2])
    p1 <- pid[rows][i1]; p2 <- pid[rows][i2]
    if (anyDuplicated(p1) > 0) return(list(error = paste0("pair id '", p1[anyDuplicated(p1)], "' appears more than once in level '", lev[1], "'; paired tests need each id once per level")))
    if (anyDuplicated(p2) > 0) return(list(error = paste0("pair id '", p2[anyDuplicated(p2)], "' appears more than once in level '", lev[2], "'; paired tests need each id once per level")))
    common <- sort(intersect(p1, p2), method = "radix")
    n_unpaired <- length(p1) + length(p2) - 2L * length(common)
    if (length(common) < 2) return(list(error = "fewer than 2 complete pairs"))
    a <- i1[match(common, p1)]; b <- i2[match(common, p2)]
    Y1 <- Y[a, , drop = FALSE]; Y2 <- Y[b, , drop = FALSE]
    Mp <- !is.na(Y1) & !is.na(Y2); Mpn <- Mp * 1.0
    Y10 <- Y1; Y10[!Mp] <- 0; Y20 <- Y2; Y20[!Mp] <- 0
    D0 <- Y20 - Y10; np <- colSums(Mpn); npr <- length(common)
    m1 <- colSums(Y10) / np; m2 <- colSums(Y20) / np; md <- colSums(D0) / np
    Dc <- (D0 - rep(md, each = npr)) * Mpn; ssd <- colSums(Dc^2)
    ncol_n <- np
    group_n <- list(I(np), I(np)); group_mean <- list(I(ifelse(np > 0, m1, NA_real_)), I(ifelse(np > 0, m2, NA_real_)))
    s1 <- sqrt(colSums(((Y10 - rep(m1, each = npr)) * Mpn)^2) / (np - 1)); s2 <- sqrt(colSums(((Y20 - rep(m2, each = npr)) * Mpn)^2) / (np - 1))
    group_sd <- list(I(ifelse(np > 1, s1, NA_real_)), I(ifelse(np > 1, s2, NA_real_)))
    effect <- ifelse(np > 0, if (log2_data) md else ifelse(rs_ok(m1 > 0 & m2 > 0), log2(m2 / m1), NA_real_), NA_real_)
    if (test %in% c("wilcoxon", "kruskal")) {
      Dnz <- D0; Dnz[!Mp | D0 == 0] <- NA
      R <- rs_rank_cols(abs(Dnz)); Mz <- !is.na(R); R0 <- R; R0[!Mz] <- 0
      V <- colSums(R0 * ((Dnz > 0) & Mz)); nz <- colSums(Mz * 1.0); s2n <- colSums(R0^2) / 4
      z <- (V - nz * (nz + 1) / 4) / sqrt(s2n)
      valid <- rs_ok(nz >= 1 & s2n > 0)
      statistic <- ifelse(valid, z, NA_real_); pval <- ifelse(valid, 2 * pnorm(-abs(z)), NA_real_)
      test_used <- "signed_rank"; stat_label <- "z"; test_label <- "Wilcoxon signed rank test on the paired differences (normal approximation, tie-corrected variance)"
    } else {
      df <- np - 1; se <- sqrt(ssd / (np - 1) / np); tt <- md / se
      valid <- rs_ok(np >= 2 & ssd > 0)
      statistic <- ifelse(valid, tt, NA_real_); pval <- ifelse(valid, 2 * pt(-abs(tt), df), NA_real_)
      res$stat_df <- ifelse(valid, df, NA_real_)
      test_used <- "paired_t"; stat_label <- "t"; test_label <- "Paired t test on the within-pair differences"
    }
    effect_kind <- if (log2_data) "difference" else "log2_fold_change"
  } else {
    # ---- nominal x, independent groups ----
    gi <- match(g[rows], lev); G <- matrix(0, nr, k); G[cbind(seq_len(nr), gi)] <- 1
    cnt <- crossprod(G, Mn); sm <- crossprod(G, Y0)
    mn0 <- ifelse(cnt > 0, sm / cnt, 0)
    Yc <- (Y0 - G %*% mn0) * Mn
    ss <- crossprod(G, Yc^2)
    vr <- ifelse(cnt > 1, ss / (cnt - 1), NA_real_)
    ncol_n <- colSums(Mn)
    group_n <- lapply(seq_len(k), function(i) I(cnt[i, ]))
    group_mean <- lapply(seq_len(k), function(i) I(ifelse(cnt[i, ] > 0, mn0[i, ], NA_real_)))
    group_sd <- lapply(seq_len(k), function(i) I(sqrt(vr[i, ])))
    N <- colSums(cnt); keff <- colSums(cnt > 0)
    two <- k == 2
    if (!two && test %in% c("t", "welch")) { test_used <- "anova"; note <- paste0("X has ", k, " levels, so the ", test, " test was replaced by the F test (anova)") }
    if (!two && test == "wilcoxon") { test_used <- "kruskal"; note <- "X has more than two levels, so the Wilcoxon test was replaced by the Kruskal-Wallis test" }
    if (two) {
      n1 <- cnt[1, ]; n2 <- cnt[2, ]; m1 <- mn0[1, ]; m2 <- mn0[2, ]
      effect <- ifelse(n1 > 0 & n2 > 0, eff_of(m2, m1), NA_real_)
    } else {
      mmax <- apply(ifelse(cnt > 0, mn0, -Inf), 2, max); mmin <- apply(ifelse(cnt > 0, mn0, Inf), 2, min)
      high <- apply(ifelse(cnt > 0, mn0, -Inf), 2, which.max); low <- apply(ifelse(cnt > 0, mn0, Inf), 2, which.min)
      effect <- ifelse(keff >= 2, if (log2_data) mmax - mmin else ifelse(rs_ok(mmin > 0), log2(mmax / mmin), NA_real_), NA_real_)
    }
    effect_kind <- if (!two) (if (log2_data) "range" else "log2_range") else if (log2_data) "difference" else "log2_fold_change"
    if (test_used == "t") {
      df <- n1 + n2 - 2; sp2 <- (ss[1, ] + ss[2, ]) / df; se <- sqrt(sp2 * (1 / n1 + 1 / n2)); tt <- (m2 - m1) / se
      valid <- rs_ok(n1 >= 1 & n2 >= 1 & df >= 1 & se > 0)
      statistic <- ifelse(valid, tt, NA_real_); pval <- ifelse(valid, 2 * pt(-abs(tt), df), NA_real_); res$stat_df <- ifelse(valid, df, NA_real_)
      stat_label <- "t"; test_label <- "Student's t test (pooled variance)"
    } else if (test_used == "welch") {
      v1 <- vr[1, ] / n1; v2 <- vr[2, ] / n2; se2 <- v1 + v2; tt <- (m2 - m1) / sqrt(se2)
      df <- se2^2 / (v1^2 / (n1 - 1) + v2^2 / (n2 - 1))
      valid <- rs_ok(n1 >= 2 & n2 >= 2 & se2 > 0)
      statistic <- ifelse(valid, tt, NA_real_); pval <- ifelse(valid, 2 * pt(-abs(tt), df), NA_real_); res$stat_df <- ifelse(valid, df, NA_real_)
      stat_label <- "t"; test_label <- "Welch's t test (unequal variances, Welch-Satterthwaite df)"
    } else if (test_used == "anova") {
      mall <- colSums(sm) / N
      ssb <- colSums(cnt * (mn0 - rep(mall, each = k))^2); ssw <- colSums(ss)
      df1 <- keff - 1; df2 <- N - keff
      Fv <- (ssb / df1) / (ssw / df2)
      valid <- rs_ok(keff >= 2 & df2 >= 1 & ssw > 0)
      statistic <- ifelse(valid, Fv, NA_real_); pval <- ifelse(valid, pf(Fv, df1, df2, lower.tail = FALSE), NA_real_); res$stat_df <- ifelse(valid, df1, NA_real_); res$stat_df2 <- ifelse(valid, df2, NA_real_)
      stat_label <- "F"; test_label <- "One-way analysis of variance (F test)"
    } else {
      # wilcoxon (two levels) and kruskal: ranks within each column among its non-missing values
      R <- rs_rank_cols(Y); R0 <- R; R0[!M] <- 0
      S <- crossprod(G, R0); mr <- (N + 1) / 2
      sig2 <- colSums(((R0 - rep(mr, each = nr)) * Mn)^2) / N
      if (test_used == "wilcoxon") {
        e <- n2 * (N + 1) / 2; v <- n2 * sig2 * (N - n2) / (N - 1); z <- (S[2, ] - e) / sqrt(v)
        valid <- rs_ok(n1 >= 1 & n2 >= 1 & v > 0)
        statistic <- ifelse(valid, z, NA_real_); pval <- ifelse(valid, 2 * pnorm(-abs(z)), NA_real_)
        stat_label <- "z"; test_label <- "Wilcoxon rank sum test (normal approximation, tie-corrected variance)"
      } else {
        Cc <- sig2 * 12 / (N^2 - 1)
        stat <- colSums(ifelse(cnt > 0, S^2 / cnt, 0))
        H <- (12 * stat / (N * (N + 1)) - 3 * (N + 1)) / Cc
        df <- keff - 1
        valid <- rs_ok(keff >= 2 & Cc > 0)
        statistic <- ifelse(valid, H, NA_real_); pval <- ifelse(valid, pchisq(H, df, lower.tail = FALSE), NA_real_); res$stat_df <- ifelse(valid, df, NA_real_)
        stat_label <- "H"; test_label <- "Kruskal-Wallis test (chi-square approximation, tie correction)"
      }
    }
    effect <- ifelse(is.na(pval), NA_real_, effect)
  }
  if (xtype == "continuous") effect <- ifelse(is.na(pval), NA_real_, effect)
  if (!is.null(pname)) effect <- ifelse(is.na(pval), NA_real_, effect)

  # ---- false discovery rate across the columns that have a p value ----
  okp <- !is.na(pval); m <- sum(okp)
  fdr <- rep(NA_real_, P); if (m > 0) fdr[okp] <- p.adjust(pval[okp], method = fdr_method)
  nlp <- rs_nl10(pval); nlf <- rs_nl10(fdr)
  sigf <- rs_ok(fdr < alpha)
  pkey <- signif(pval, 12) # p values equal to 12 digits are ties (R and JavaScript differ in the last bits), ranked by column position
  rnk <- rank(pkey, ties.method = "first", na.last = "keep")
  both <- sigf & rs_ok(abs(effect) >= fc_thr)
  cls <- ifelse(is.na(pval), NA_integer_, ifelse(both & effect > 0, 2L, ifelse(both & effect < 0, 3L, ifelse(sigf, 1L, 0L))))
  if (xtype != "continuous" && k > 2) cls <- ifelse(is.na(pval), NA_integer_, ifelse(both, 2L, ifelse(sigf, 1L, 0L)))
  p_cut <- if (any(sigf)) max(pval[sigf]) else NULL
  o <- order(pkey[okp])
  ps <- pval[okp][o]; fs <- fdr[okp][o]
  counts <- list(tested = m, not_tested = P - m, significant_raw = sum(rs_ok(pval < alpha)), significant_fdr = sum(sigf),
                 significant_both = sum(both), up = sum(both & rs_ok(effect > 0)), down = sum(both & rs_ok(effect < 0)))

  out <- list(
    x = xname, x_type = xtype, levels = if (is.null(lev)) NULL else I(lev), paired_by = pname,
    test = test, test_used = test_used, test_label = test_label, statistic_label = stat_label, note = note,
    effect_kind = effect_kind, fdr_method = fdr_method, alpha = alpha, fc_threshold = fc_thr, log2_data = log2_data,
    n_rows = nr, n_unpaired_dropped = n_unpaired, n_columns = P,
    table = list(column = I(ynames), n = I(ncol_n), group_n = group_n, group_mean = group_mean, group_sd = group_sd,
                 effect = I(effect), statistic = I(statistic), p = I(pval), fdr_p = I(fdr),
                 neglog10_p = I(nlp), neglog10_fdr = I(nlf), significant = I(sigf), rank = I(rnk), class = I(cls)),
    counts = counts,
    pvalue_plot = list(p = I(ps), fdr_p = I(fs), bh_line = I(if (m > 0) alpha * seq_len(m) / m else numeric(0)), alpha = alpha, m = m),
    volcano = list(effect = I(effect), neglog10_p = I(nlp), neglog10_fdr = I(nlf), class = I(cls), fc_threshold = fc_thr, alpha = alpha,
                   p_cutoff = p_cut, neglog10_p_cutoff = if (is.null(p_cut)) NULL else rs_nl10(p_cut), neglog10_alpha = rs_nl10(alpha))
  )
  if (!is.null(res$stat_df)) out$table$stat_df <- I(res$stat_df)
  if (!is.null(res$stat_df2)) out$table$stat_df2 <- I(res$stat_df2)
  if (!is.null(res$mean_y)) out$table$mean_y <- I(res$mean_y)
  if (!is.null(high)) { out$table$high <- I(as.integer(high)); out$table$low <- I(as.integer(low)) }

  # ---- row-level layout, so a frame can draw a dot plot per column with data-i = the row's position in the table ----
  if (xtype == "continuous") { rx <- rep(NA_real_, nall); rx[rows] <- xnum[rows]; out$row_x <- I(rx) }
  else { rg <- rep(NA_integer_, nall); rg[rows] <- match(g[rows], lev); out$row_group <- I(rg) }

  # ---- per-group summary and raw values for the top columns (by raw p) ----
  if (detail_top > 0 && m > 0) {
    top <- which(okp)[order(pkey[okp], seq_len(P)[okp])]; top <- top[seq_len(min(detail_top, length(top)))]
    summ <- lapply(top, function(j) {
      v <- Y[, j]
      if (xtype == "continuous") return(list(list(level = "all", n = sum(!is.na(v)), mean = mean(v, na.rm = TRUE), sd = if (sum(!is.na(v)) > 1) sd(v, na.rm = TRUE) else NA_real_,
                                                   median = median(v, na.rm = TRUE), min = min(v, na.rm = TRUE), max = max(v, na.rm = TRUE))))
      gidx <- match(g[rows], lev)
      lapply(seq_len(k), function(i) { w <- v[gidx == i & !is.na(v)]; n <- length(w)
        list(level = lev[i], n = n, mean = if (n) mean(w) else NA_real_, sd = if (n > 1) sd(w) else NA_real_, median = if (n) median(w) else NA_real_,
             min = if (n) min(w) else NA_real_, max = if (n) max(w) else NA_real_) })
    })
    vals <- lapply(top, function(j) { full <- rep(NA_real_, nall); full[rows] <- Y[, j]; I(full) })
    out$detail <- list(columns = I(ynames[top]), index = I(top - 1L), summary = summ, values = vals)
  }
  out
}

op_response_screening <- function(cols, args) suppressWarnings(rs_run(cols, args))
