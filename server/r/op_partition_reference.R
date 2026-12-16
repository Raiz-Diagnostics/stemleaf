# Harness only (R side, no JavaScript port): an exhaustive search for the first split of the Partition op, written
# separately from op_partition.R. Every candidate split is enumerated and scored with R's own functions, with none of the
# op's ordering shortcuts:
#   continuous response: lm(y ~ g) for the two-group indicator g, gain = total sum of squares minus the residual sum of
#     squares, p from anova();
#   nominal response: G2 = 2 sum O log(O / E) of the 2 x K table of g by response level, p from pchisq;
#   continuous factor: every cut between distinct values (missing rows tried on each side);
#   nominal factor: every way of putting the levels into two non-empty groups (2^(L-1) - 1 subsets), so the claim that
#     ordering the levels by response and cutting once finds the best split is checked, not assumed.
# The number of candidate cuts m used for the -log10(p) adjustment is the op's stated convention (distinct values - 1, doubled
# with missing values; levels - 1 for a nominal factor). Used through the harness' `base` field.
op_partition_reference <- function(cols, args) {
  yname <- args$y; nominal_y <- identical(args$y_type, "nominal")
  adjust <- !identical(args$adjust, FALSE)
  if (nominal_y) { s <- chr(cols[[yname]]); keep <- !is.na(s) & s != ""; y <- factor(s[keep]) }
  else { y <- num(cols[[yname]]); keep <- is.finite(y); y <- y[keep] }
  n <- length(y)
  score <- function(g) {  # g: logical, TRUE = left; returns list(gain, p) or NULL
    if (all(g) || !any(g)) return(NULL)
    if (!nominal_y) {
      sst <- sum((y - mean(y))^2); fit <- lm(y ~ g); gain <- sst - sum(residuals(fit)^2)
      p <- if (n > 2 && sum(residuals(fit)^2) > 1e-10 * sst) anova(fit)[1, "Pr(>F)"] else 0
      list(gain = gain, p = p)
    } else {
      O <- table(g, y); E <- outer(rowSums(O), colSums(O)) / sum(O)
      ok <- O > 0; G2 <- 2 * sum(O[ok] * log(O[ok] / E[ok]))
      list(gain = G2, p = pchisq(G2, sum(colSums(O) > 0) - 1, lower.tail = FALSE))
    }
  }
  lw <- function(p, m) { pa <- if (adjust) min(1, p * m) else p; if (pa <= 1e-300) 300 else -log10(pa) }
  best <- NULL
  for (fd in args$factors) {
    nm <- fd$name; cand <- NULL
    if (identical(fd$type, "continuous")) {
      x <- num(cols[[nm]])[keep]; x[!is.finite(x)] <- NA; miss <- is.na(x)
      u <- sort(unique(x[!miss])); m <- (length(u) - 1) * (if (any(miss)) 2 else 1)
      for (cut in u[-1]) for (side in (if (any(miss)) c("left", "right") else "none")) {
        g <- !miss & x < cut; if (side == "left") g <- g | miss
        sc <- score(g); if (is.null(sc)) next
        if (is.null(cand) || sc$gain > cand$gain + 1e-10 * abs(cand$gain)) cand <- c(sc, list(cut = cut, side = side, m = m))
      }
    } else {
      s <- chr(cols[[nm]])[keep]; s[is.na(s) | s == ""] <- "(missing)"; lv <- sort(unique(s), method = "radix"); L <- length(lv)
      if (L >= 2) for (mask in 1:(2^(L - 1) - 1)) {
        inleft <- bitwAnd(mask, 2^(0:(L - 1))) > 0   # level L is always on the right: each partition once
        sc <- score(s %in% lv[inleft]); if (is.null(sc)) next
        if (is.null(cand) || sc$gain > cand$gain + 1e-10 * abs(cand$gain)) cand <- c(sc, list(left = lv[inleft], m = L - 1))
      }
    }
    if (is.null(cand)) next
    cand$logworth <- lw(cand$p, cand$m); cand$column <- nm
    if (is.null(best) || cand$logworth > best$logworth + 1e-10 * abs(best$logworth)) best <- cand
  }
  if (is.null(best)) return(list(none = TRUE))
  out <- list(column = best$column, gain = best$gain, p = best$p, logworth = best$logworth, m = best$m)
  if (!is.null(best$cut)) { out$cut <- best$cut; out$side <- best$side } else out$left <- as.list(best$left)
  out
}
