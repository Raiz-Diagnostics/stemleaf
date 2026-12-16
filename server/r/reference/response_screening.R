# Reference for Response Screening (op response_screening), unpaired designs: one test per Y column with t.test, oneway.test,
# aov, kruskal.test, wilcox.test (normal approximation without continuity correction, whose p value equals the op's) and cor.test, the
# false discovery rate step with p.adjust (BH, BY, bonferroni, holm). The signed z of the Wilcoxon test is computed here from the
# rank-sum with the tie-corrected variance. Paired designs (paired_by) are not referenced.

rsr_col <- function(x, g, y, test, k) {
  ok <- !is.na(y) & !is.na(g); y <- y[ok]; g <- g[ok]; n <- length(y); lv <- levels(g); out <- list(n = n)
  gm <- sapply(lv, function(l) mean(y[g == l])); gs <- sapply(lv, function(l) sd(y[g == l])); gn <- sapply(lv, function(l) sum(g == l))
  out$gn <- gn; out$gm <- gm; out$gs <- gs
  if (k == 2) {
    if (test == "t") { t <- t.test(y ~ g, var.equal = TRUE); out$stat <- -unname(t$statistic); out$p <- t$p.value; out$df <- unname(t$parameter) }
    else if (test == "welch") { t <- t.test(y ~ g); out$stat <- -unname(t$statistic); out$p <- t$p.value; out$df <- unname(t$parameter) }
    else if (test == "wilcoxon") { w <- suppressWarnings(wilcox.test(y[g == lv[2]], y[g == lv[1]], exact = FALSE, correct = FALSE)); n1 <- gn[1]; n2 <- gn[2]; N <- n1 + n2; tt <- table(y)
      v <- n1 * n2 / 12 * ((N + 1) - sum(tt^3 - tt) / (N * (N - 1))); out$stat <- (unname(w$statistic) - n1 * n2 / 2) / sqrt(v); out$p <- w$p.value }
    else if (test == "anova") { a <- summary(aov(y ~ g))[[1]]; out$stat <- a$`F value`[1]; out$p <- a$`Pr(>F)`[1]; out$df <- a$Df[1]; out$df2 <- a$Df[2] }
    else if (test == "kruskal") { kt <- kruskal.test(y ~ g); out$stat <- unname(kt$statistic); out$p <- kt$p.value; out$df <- unname(kt$parameter) }
  } else {
    if (test %in% c("anova", "t", "welch")) { a <- summary(aov(y ~ g))[[1]]; out$stat <- a$`F value`[1]; out$p <- a$`Pr(>F)`[1]; out$df <- a$Df[1]; out$df2 <- a$Df[2] }
    else { kt <- kruskal.test(y ~ g); out$stat <- unname(kt$statistic); out$p <- kt$p.value; out$df <- unname(kt$parameter) }
  }
  out
}

ref_response_screening <- function(cols, args) {
  xn <- args$x; ys <- setdiff(as.character(unlist(args$y)), xn); fdr <- if (is.null(args$fdr_method)) "BH" else args$fdr_method; log2d <- isTRUE(args$log2_data)
  P <- list(); out <- list()
  if (identical(args$x_type, "continuous")) {
    x <- cnum(cols[[xn]]); test <- if (is.null(args$test)) "correlation" else args$test
    r <- lapply(ys, function(nm) { y <- cnum(cols[[nm]]); ok <- is.finite(x) & is.finite(y); xx <- x[ok]; yy <- y[ok]; n <- length(xx); o <- list(n = n)
      if (n >= 3 && sd(xx) > 0 && sd(yy) > 0) { if (test == "spearman") { xx <- rank(xx); yy <- rank(yy) }; ct <- cor.test(xx, yy); o$effect <- unname(ct$estimate); o$statistic <- unname(ct$statistic); o$p <- ct$p.value; o$df <- unname(ct$parameter) }; o })
    p <- sapply(r, function(o) if (is.null(o$p)) NA else o$p); fp <- rep(NA_real_, length(p)); ok <- !is.na(p); fp[ok] <- p.adjust(p[ok], fdr)
    out$table <- list(n = sapply(r, function(o) o$n), effect = sapply(r, function(o) if (is.null(o$effect)) NA else o$effect), statistic = sapply(r, function(o) if (is.null(o$statistic)) NA else o$statistic),
                      p = p, fdr_p = fp, stat_df = sapply(r, function(o) if (is.null(o$df)) NA else o$df))
    return(out)
  }
  g <- cchr(cols[[xn]]); lv <- sort(unique(g[!is.na(g) & g != ""]), method = "radix"); k <- length(lv); gf <- factor(g, levels = lv)
  test <- if (is.null(args$test)) (if (k == 2) "welch" else "anova") else args$test
  r <- lapply(ys, function(nm) rsr_col(xn, gf, cnum(cols[[nm]]), test, k))
  p <- sapply(r, function(o) if (is.null(o$p)) NA else o$p); fp <- rep(NA_real_, length(p)); ok <- !is.na(p); fp[ok] <- p.adjust(p[ok], fdr)
  eff <- sapply(r, function(o) { gm <- o$gm
    if (k == 2) { if (log2d) gm[2] - gm[1] else if (all(gm > 0)) log2(gm[2] / gm[1]) else NA }
    else { if (log2d) max(gm) - min(gm) else if (all(gm > 0)) log2(max(gm) / min(gm)) else NA } })
  out$table <- list(n = sapply(r, function(o) o$n), group_n = lapply(seq_len(k), function(j) sapply(r, function(o) o$gn[j])), group_mean = lapply(seq_len(k), function(j) sapply(r, function(o) o$gm[j])),
                    group_sd = lapply(seq_len(k), function(j) sapply(r, function(o) o$gs[j])), effect = eff, statistic = sapply(r, function(o) o$stat), p = p, fdr_p = fp,
                    stat_df = sapply(r, function(o) if (is.null(o$df)) NA else o$df))
  if (all(is.na(out$table$stat_df))) out$table$stat_df <- NULL   # the Wilcoxon z has no degrees of freedom
  out
}
