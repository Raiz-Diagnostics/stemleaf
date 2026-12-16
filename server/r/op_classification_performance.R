# Stemleaf: classification performance (agreement of categorical calls with a reference, per-class rates with
# intervals, indeterminate calls, kappa, bootstrap intervals, multi-class AUC, reproducibility across runs).
# The JavaScript port is ui/kit-r-classification_performance.js; r/compare.mjs classification_performance proves the two
# agree. Conventions (kept identical in the port):
#
#  Rows and classes
#  - A row is used for accuracy when its truth is present and its call is present, or blank-but-counted: a blank call is
#    dropped unless `missing_is_indeterminate` (then it counts as an indeterminate call). A call equal to the
#    `indeterminate` label is an indeterminate call. The truth column may not contain the indeterminate label.
#  - Classes are the sorted union of the truth levels and the called levels (C collation), or `ordered` when given (which
#    must list exactly those classes). The confusion matrix M has one row per class (truth) and K + 1 columns: the K
#    classes as called, then "indeterminate" (always present internally; all zero when there are none).
#
#  Two views of every table: "all samples" (an indeterminate call is a call that does not agree) and "called samples"
#  (indeterminate rows removed from numerator and denominator). With no indeterminate calls the two are identical and only
#  "all" is returned.
#  For class k, with r_k the samples whose truth is k, c_k the samples called k, tp_k the samples both, N the samples in the view:
#    PPA_k (positive percent agreement)  = tp_k / r_k
#    NPA_k (negative percent agreement)  = (N - r_k - (c_k - tp_k)) / (N - r_k)   samples not of class k that were not called k
#    PPV_k  = tp_k / c_k
#    NPV_k  = (N - c_k - (r_k - tp_k)) / (N - c_k)   samples not called k that are not of class k (indeterminate included in "all")
#    overall percent agreement = sum_k tp_k / N
#    F1_k = 2 tp_k / (r_k + c_k); balanced accuracy = mean of PPA_k, macro F1 = mean of F1_k, both over the classes with r_k > 0.
#  Every proportion carries the Wilson and the Clopper-Pearson (exact) interval at conf_level.
#  Kappa (Cohen 1960; weighted, Cohen 1968) with the standard error of Fleiss, Cohen and Everitt (1969): with agreement
#  weights v_ij (identity, or 1 - |i-j|/(K-1) linear, 1 - ((i-j)/(K-1))^2 quadratic), p_ij the cell proportions, r_i and c_j the
#  margins, vbar_i = sum_j c_j v_ij and vbar_j = sum_i r_i v_ij:
#    po = sum v p, pe = sum v r c, kappa = (po - pe) / (1 - pe),
#    var(kappa) = [ sum p_ij (v_ij - (vbar_i + vbar_j)(1 - kappa))^2 - (kappa - pe (1 - kappa))^2 ] / (N (1 - pe)^2),
#    var0 (no agreement) = [ sum r_i c_j (v_ij - (vbar_i + vbar_j))^2 - pe^2 ] / (N (1 - pe)^2); z = kappa / sqrt(var0).
#    The interval is kappa +/- z_(1 - alpha/2) SE, clipped to [-1, 1]. In "all" the indeterminate column has weight 0 in
#    every row (a call that never agrees, with truth prevalence 0). Weighted kappa is for `ordered` classes, on called samples.
#  Bootstrap (balanced accuracy, macro F1): percentile intervals (R quantile type 7) of n_boot resamples of the units, a unit
#  being a sample (all its rows) when a sample column is given and a row otherwise. mulberry32(seed) draws in order,
#  ns draws per resample, unit = floor(u * ns) + 1. Resamples where a statistic is undefined are skipped (n_valid reports it).
#  Multi-class AUC: one against rest per class (Mann-Whitney; DeLong standard error as in op_diagnostic.R, normal interval
#  clipped to [0, 1]) and the Hand and Till (2001) M, the mean over class pairs of (A(i|j) + A(j|i)) / 2, where A(i|j) is the
#  probability that a sample of class i has a larger p_i than a sample of class j (ties 1/2). Probabilities are taken as given.
#  Reproducibility: samples (the sample column) with at least two calls; indeterminate is a category (or excluded when
#  repro_indeterminate = "exclude"). Per sample P_i = (sum_j n_ij^2 - m_i) / (m_i (m_i - 1)); pairwise agreement is the mean of
#  P_i over those samples (and the pooled version, sum(sum n^2 - m) / sum m (m - 1)); "all calls identical" is a proportion of
#  samples; Fleiss' kappa (1971) is computed on the samples having the modal number m* of calls (the larger on ties):
#  kappa = (Pbar - Pe) / (1 - Pe), Pe = sum p_j^2, with the null standard error
#  sqrt(2 / (S^2 N m (m - 1)) (S^2 - sum p_j q_j (1 - 2 p_j))), S = sum p_j q_j (as irr::kappam.fleiss); its interval and the
#  interval of the pairwise agreement are percentile bootstrap over samples (mulberry32(seed + 1)).

cp_M32 <- 4294967296
cp_unif <- function(seed, m, offset = 0) {   # draws offset+1 .. offset+m of mulberry32(seed), the stream of doe_rng() in op_doe.R
  if (m <= 0) return(numeric(0))
  k <- offset + seq_len(m); kh <- k %/% 65536; kl <- k %% 65536; C <- 1831565813
  st <- (seed + kl * C + ((kh * C) %% cp_M32) * 65536) %% cp_M32
  a <- doe_xor(st, st %/% 32768)
  t <- doe_imul(a, doe_or(st, 1))
  b <- doe_xor(t, t %/% 128)
  t <- doe_xor((t + doe_imul(b, doe_or(t, 61))) %% cp_M32, t)
  doe_xor(t, t %/% 16384) / cp_M32
}

cp_wilson <- function(x, n, tail) {
  if (n <= 0) return(c(NA_real_, NA_real_))
  z <- qnorm(1 - tail); p <- x / n; d <- 1 + z * z / n
  ctr <- (p + z * z / (2 * n)) / d
  hw <- z * sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
  c(max(0, ctr - hw), min(1, ctr + hw))
}
cp_exact <- function(x, n, tail) {
  if (n <= 0) return(c(NA_real_, NA_real_))
  c(if (x == 0) 0 else qbeta(tail, x, n - x + 1), if (x == n) 1 else qbeta(1 - tail, x + 1, n - x))
}
cp_prop <- function(x, n, tail) {
  w <- cp_wilson(x, n, tail); e <- cp_exact(x, n, tail)
  list(x = x, n = n, estimate = if (n > 0) x / n else NA_real_, wilson_lower = w[1], wilson_upper = w[2], exact_lower = e[1], exact_upper = e[2])
}
cp_fin <- function(v) if (length(v) == 1 && is.finite(v)) v else NA_real_
cp_q7 <- function(x, p) {
  x <- sort(x); m <- length(x); h <- (m - 1) * p + 1; lo <- floor(h); hi <- ceiling(h)
  x[lo] + (h - lo) * (x[hi] - x[lo])
}
cp_pct <- function(x, est, alpha) {   # percentile interval of the finite values of x
  x <- x[is.finite(x)]
  if (length(x) < 2) return(list(estimate = est, lower = NA_real_, upper = NA_real_, n_valid = length(x)))
  list(estimate = est, lower = cp_q7(x, alpha / 2), upper = cp_q7(x, 1 - alpha / 2), n_valid = length(x))
}

# Kappa of a K x C count matrix M (C = K or K + 1) with a K x C agreement-weight matrix v.
cp_kappa <- function(M, v, alpha) {
  N <- sum(M); na <- list(kappa = NA_real_, se = NA_real_, lower = NA_real_, upper = NA_real_, se_null = NA_real_, z = NA_real_, prob = NA_real_, po = NA_real_, pe = NA_real_)
  if (N <= 0) return(na)
  P <- M / N; r <- rowSums(P); cc <- colSums(P)
  po <- sum(v * P); pe <- sum(v * outer(r, cc))
  na$po <- po; na$pe <- pe
  if (!(1 - pe > 0)) return(na)
  kap <- (po - pe) / (1 - pe)
  vi <- as.vector(v %*% cc); vj <- as.vector(t(v) %*% r)
  S <- outer(vi, vj, "+")
  s1 <- sum(P * (v - S * (1 - kap))^2)
  var1 <- (s1 - (kap - pe * (1 - kap))^2) / (N * (1 - pe)^2)
  se <- if (is.finite(var1) && var1 >= 0) sqrt(var1) else NA_real_
  s0 <- sum(outer(r, cc) * (v - S)^2)
  var0 <- (s0 - pe^2) / (N * (1 - pe)^2)
  se0 <- if (is.finite(var0) && var0 > 0) sqrt(var0) else NA_real_
  z <- qnorm(1 - alpha / 2); zz <- if (is.finite(se0)) kap / se0 else NA_real_
  list(kappa = kap, se = se, lower = if (is.finite(se)) max(-1, kap - z * se) else NA_real_, upper = if (is.finite(se)) min(1, kap + z * se) else NA_real_,
       se_null = se0, z = zz, prob = if (is.finite(zz)) 2 * pnorm(-abs(zz)) else NA_real_, po = po, pe = pe)
}
cp_vmat <- function(K, C, kind) {
  v <- matrix(0, K, C)
  for (i in seq_len(K)) for (j in seq_len(min(K, C))) {
    d <- if (K > 1) abs(i - j) / (K - 1) else 0
    v[i, j] <- if (kind == "linear") 1 - d else if (kind == "quadratic") 1 - d * d else as.numeric(i == j)
  }
  v
}

# Rates of one view. M is K x C with the indeterminate column last (called view: C = K).
cp_view <- function(M, K, tail, alpha, ordered_kind) {
  N <- sum(M); M1 <- M[, 1:K, drop = FALSE]
  r <- rowSums(M); cl <- colSums(M1); tp <- diag(M1)
  classes <- lapply(seq_len(K), function(k) {
    fp <- cl[k] - tp[k]; fn <- r[k] - tp[k]
    list(n_truth = r[k], n_called = cl[k],
         ppa = cp_prop(tp[k], r[k], tail), npa = cp_prop((N - r[k]) - fp, N - r[k], tail),
         ppv = cp_prop(tp[k], cl[k], tail), npv = cp_prop((N - cl[k]) - fn, N - cl[k], tail),
         f1 = if (r[k] + cl[k] > 0) 2 * tp[k] / (r[k] + cl[k]) else NA_real_,
         prevalence = if (N > 0) r[k] / N else NA_real_)
  })
  okc <- which(r > 0)
  ba <- if (length(okc)) mean(tp[okc] / r[okc]) else NA_real_
  mf <- if (length(okc)) mean(2 * tp[okc] / (r[okc] + cl[okc])) else NA_real_
  out <- list(n = N, overall = cp_prop(sum(tp), N, tail), classes = classes,
              balanced_accuracy = ba, macro_f1 = mf, kappa = cp_kappa(M, cp_vmat(K, ncol(M), "identity"), alpha))
  out
}

# Balanced accuracy and macro F1 in both views from the cell counts of one resample.
cp_ba_f1 <- function(cells, K) {
  M <- matrix(cells, K); res <- numeric(4)
  for (vw in 1:2) {
    M1 <- M[, 1:K, drop = FALSE]
    r <- if (vw == 1) rowSums(M) else rowSums(M1)
    cl <- colSums(M1); tp <- diag(M1); okc <- which(r > 0)
    res[2 * vw - 1] <- if (length(okc)) mean(tp[okc] / r[okc]) else NA_real_
    res[2 * vw] <- if (length(okc)) mean(2 * tp[okc] / (r[okc] + cl[okc])) else NA_real_
  }
  res
}

# DeLong placement values (as op_diagnostic.R)
cp_placement <- function(s, y) {
  p <- s[y == 1]; q <- s[y == 0]; sp <- sort(p); sn <- sort(q); m <- length(p); n <- length(q)
  lt <- findInterval(p, sn, left.open = TRUE); le <- findInterval(p, sn)
  v10 <- (lt + 0.5 * (le - lt)) / n
  hi <- findInterval(q, sp); lo <- findInterval(q, sp, left.open = TRUE)
  v01 <- ((m - hi) + 0.5 * (hi - lo)) / m
  list(v10 = v10, v01 = v01, m = m, n = n)
}
cp_var <- function(a) { n <- length(a); if (n < 2) return(NA_real_); mu <- mean(a); sum((a - mu) * (a - mu)) / (n - 1) }
# A(i|j): probability that a sample of class i has a larger score than a sample of class j (ties count 1/2)
cp_aij <- function(si, sj) {
  sn <- sort(sj); lt <- findInterval(si, sn, left.open = TRUE); le <- findInterval(si, sn)
  mean((lt + 0.5 * (le - lt)) / length(sj))
}

cp_fleiss <- function(Nm, mstar, w) {   # Nm: samples x categories counts, every sample with mstar calls; w: sample weights
  W <- sum(w); if (!(W > 0)) return(NA_real_)
  Pi <- (rowSums(Nm^2) - mstar) / (mstar * (mstar - 1))
  Pbar <- sum(w * Pi) / W
  pj <- colSums(w * Nm) / (W * mstar); Pe <- sum(pj^2)
  if (!(1 - Pe > 1e-12)) return(NA_real_)
  (Pbar - Pe) / (1 - Pe)
}

op_classification_performance <- function(cols, args) {
  tn <- args$truth; cn <- args$call
  if (is.null(tn) || !nzchar(tn) || is.null(cn) || !nzchar(cn)) return(list(error = "truth (the reference column) and call (the column of calls) are required"))
  if (identical(tn, cn)) return(list(error = "truth and call must be different columns"))
  conf <- if (is.null(args$conf_level)) 0.95 else as.numeric(args$conf_level)
  if (!(is.finite(conf) && conf > 0.5 && conf < 1)) return(list(error = "conf_level must be between 0.5 and 1"))
  alpha <- 1 - conf; tail <- alpha / 2
  indet <- if (is.null(args$indeterminate) || !nzchar(args$indeterminate)) NULL else as.character(args$indeterminate)
  mis_ind <- isTRUE(args$missing_is_indeterminate)
  nboot <- if (is.null(args$n_boot)) 1000 else as.integer(args$n_boot)
  if (!is.finite(nboot) || nboot < 0 || nboot > 5000) return(list(error = "n_boot must be between 0 and 5000"))
  seed <- if (is.null(args$seed)) 2026 else as.numeric(args$seed)
  if (!is.finite(seed) || seed < 0 || seed > 2147483647 || seed != floor(seed)) return(list(error = "seed must be an integer between 0 and 2147483647"))
  wkind <- if (identical(args$weights, "quadratic")) "quadratic" else "linear"
  rep_excl <- identical(args$repro_indeterminate, "exclude")

  tv <- chr(cols[[tn]]); cv <- chr(cols[[cn]])
  total <- length(tv)
  if (total > 20000) return(list(error = "more than 20,000 rows; filter the table first"))
  tpres <- !is.na(tv) & tv != ""; cpres <- !is.na(cv) & cv != ""
  if (!is.null(indet) && any(tv[tpres] == indet)) return(list(error = paste0("truth '", tn, "' contains the indeterminate label '", indet, "'; the reference must be a definite class")))
  is_ind <- if (is.null(indet)) rep(FALSE, total) else (cpres & !is.na(cv) & cv == indet)
  is_ind <- is_ind | (mis_ind & !cpres)
  ok <- tpres & (cpres | mis_ind)
  n_miss_truth <- sum(!tpres); n_miss_call <- sum(tpres & !cpres & !mis_ind)
  ix <- which(ok); n <- length(ix)
  if (n < 2) return(list(error = "fewer than 2 rows have both a truth and a call"))
  lev_t <- sort(unique(tv[ix]), method = "radix")
  lev_c <- sort(unique(cv[ix][!is_ind[ix]]), method = "radix")
  classes <- sort(unique(c(lev_t, lev_c)), method = "radix")
  if (!is.null(args$ordered)) {
    ord <- as.character(unlist(args$ordered))
    if (!setequal(ord, classes) || length(ord) != length(classes)) return(list(error = paste0("ordered must list every class once (classes: ", paste(classes, collapse = ", "), ")")))
    classes <- ord
  }
  K <- length(classes)
  if (K < 2) return(list(error = "fewer than two classes in the truth and call columns"))
  if (K > 30) return(list(error = paste0(K, " classes; at most 30 are supported")))
  ti <- match(tv[ix], classes); ci <- ifelse(is_ind[ix], K + 1L, match(cv[ix], classes))
  C <- K + 1L; cell <- (ci - 1L) * K + ti
  M <- matrix(tabulate(cell, K * C), K, C)
  n_ind <- sum(M[, C]); has_ind <- n_ind > 0

  sv <- if (!is.null(args$sample) && nzchar(args$sample)) chr(cols[[args$sample]]) else NULL
  rv <- if (!is.null(args$run) && nzchar(args$run)) chr(cols[[args$run]]) else NULL
  if (!is.null(rv)) { rl <- sort(unique(rv[!is.na(rv) & rv != ""]), method = "radix"); if (length(rl) > 24) return(list(error = paste0("run column '", args$run, "' has ", length(rl), " levels; at most 24 are supported"))) }

  # ---- accuracy views
  all_v <- cp_view(M, K, tail, alpha, NULL)
  M2 <- M[, 1:K, drop = FALSE]
  called_v <- if (has_ind) cp_view(M2, K, tail, alpha, NULL) else NULL
  ordered_on <- !is.null(args$ordered)
  if (ordered_on) {
    wk <- cp_kappa(M2, cp_vmat(K, K, wkind), alpha)
    wk$weights <- wkind
    if (has_ind) called_v$weighted_kappa <- wk else all_v$weighted_kappa <- wk
  }
  ind <- NULL
  if (!is.null(indet) || mis_ind) {
    rt <- rowSums(M)
    ind <- list(overall = cp_prop(n_ind, n, tail),
                classes = lapply(seq_len(K), function(k) cp_prop(M[k, C], rt[k], tail)))
  }

  # ---- bootstrap
  units <- NULL
  if (!is.null(sv)) { sk <- sv[ix]; sk[is.na(sk) | sk == ""] <- paste0("\r", which(is.na(sk) | sk == "")); units <- match(sk, unique(sk)) } else units <- seq_len(n)
  ns <- max(units)
  boot <- NULL
  if (nboot > 0 && ns >= 2) {
    Ucell <- matrix(tabulate(units + (cell - 1L) * ns, ns * K * C), ns)
    st <- matrix(NA_real_, nboot, 4)
    for (b in seq_len(nboot)) {
      u <- floor(cp_unif(seed, ns, (b - 1) * ns) * ns) + 1
      st[b, ] <- cp_ba_f1(as.vector(tabulate(u, ns) %*% Ucell), K)
    }
    pt <- cp_ba_f1(as.vector(M), K)
    boot <- list(n_boot = nboot, seed = seed, units = if (!is.null(sv)) "samples" else "rows", n_units = ns,
                 all = list(balanced_accuracy = cp_pct(st[, 1], pt[1], alpha), macro_f1 = cp_pct(st[, 2], pt[2], alpha)))
    if (has_ind) boot$called <- list(balanced_accuracy = cp_pct(st[, 3], pt[3], alpha), macro_f1 = cp_pct(st[, 4], pt[4], alpha))
  }

  # ---- probabilities and AUC
  auc <- NULL
  pnames <- as.character(unlist(args$prob)); pprefix <- if (is.null(args$prob_prefix)) "" else as.character(args$prob_prefix)
  if (length(pnames) > 0) {
    ntruth <- rowSums(M)
    pcol <- rep(NA_character_, K)
    for (k in seq_len(K)) { hit <- pnames[pnames == classes[k] | (nzchar(pprefix) & pnames == paste0(pprefix, classes[k]))]; if (length(hit) >= 1) pcol[k] <- hit[1] }
    need <- which(ntruth > 0)
    miss <- classes[need][is.na(pcol[need])]
    if (length(miss) > 0) return(list(error = paste0("no probability column for class ", paste(miss, collapse = ", "), "; name a column after the class or give prob_prefix (columns: ", paste(pnames, collapse = ", "), ")")))
    P <- matrix(NA_real_, n, K)
    for (k in need) P[, k] <- num(cols[[pcol[k]]])[ix]
    okp <- rep(TRUE, n); for (k in need) okp <- okp & !is.na(P[, k])
    for (k in need) if (any(P[okp, k] < 0 | P[okp, k] > 1)) return(list(error = paste0("probability column '", pcol[k], "' has values outside [0, 1]")))
    ia <- which(okp); na <- length(ia); tia <- ti[ia]
    ovr <- lapply(need, function(k) {
      yy <- as.integer(tia == k); m1 <- sum(yy); m0 <- na - m1
      if (m1 < 1 || m0 < 1) return(list(class = classes[k], column = pcol[k], n_pos = m1, n_neg = m0, auc = NA_real_, se = NA_real_, lower = NA_real_, upper = NA_real_))
      pl <- cp_placement(P[ia, k], yy); a <- mean(pl$v10)
      va <- if (pl$m > 1 && pl$n > 1) cp_var(pl$v10) / pl$m + cp_var(pl$v01) / pl$n else NA_real_
      se <- if (is.finite(va)) sqrt(va) else NA_real_; z <- qnorm(1 - tail)
      list(class = classes[k], column = pcol[k], n_pos = m1, n_neg = m0, auc = a, se = se,
           lower = if (is.finite(se)) max(0, a - z * se) else NA_real_, upper = if (is.finite(se)) min(1, a + z * se) else NA_real_)
    })
    aucs <- vapply(ovr, function(o) o$auc, numeric(1))
    ht <- NA_real_; npair <- 0L; tot <- 0
    present <- need[vapply(need, function(k) sum(tia == k) > 0, logical(1))]
    if (length(present) >= 2) for (a in seq_len(length(present) - 1)) for (b in (a + 1):length(present)) {
      i <- present[a]; j <- present[b]
      tot <- tot + (cp_aij(P[ia[tia == i], i], P[ia[tia == j], i]) + cp_aij(P[ia[tia == j], j], P[ia[tia == i], j])) / 2; npair <- npair + 1L
    }
    if (npair > 0) ht <- tot / npair
    auc <- list(n = na, n_dropped = n - na, one_vs_rest = ovr, macro = if (any(is.finite(aucs))) mean(aucs[is.finite(aucs)]) else NA_real_, hand_till = ht, n_pairs = npair)
  }

  # ---- accuracy by run
  by_run <- NULL
  if (!is.null(rv)) {
    rk <- rv[ix]
    by_run <- lapply(rl, function(lv) {
      sel <- which(!is.na(rk) & rk == lv); nn <- length(sel)
      ag <- sum(ti[sel] == ci[sel]); ni <- sum(ci[sel] == C); cd <- nn - ni
      list(run = lv, n = nn, agreement_all = cp_prop(ag, nn, tail), agreement_called = cp_prop(ag, cd, tail), indeterminate = cp_prop(ni, nn, tail))
    })
  }

  # ---- reproducibility
  repro <- NULL
  if (!is.null(sv)) {
    callstr <- ifelse(is_ind, if (is.null(indet)) "(no call)" else indet, cv)
    rp <- which(!is.na(sv) & sv != "" & (cpres | mis_ind) )
    if (rep_excl) rp <- rp[!is_ind[rp]]
    sids <- sort(unique(sv[rp]), method = "radix"); S <- length(sids)
    if (S > 0) {
      sidx <- match(sv[rp], sids); cs <- callstr[rp]; cats <- sort(unique(cs), method = "radix"); Cn <- length(cats); cidx <- match(cs, cats)
      Nm <- matrix(tabulate(sidx + (cidx - 1L) * S, S * Cn), S)
      m <- rowSums(Nm); rep_i <- which(m >= 2); S2 <- length(rep_i)
      repro <- list(n_samples = S, n_replicated = S2, n_rows = length(rp), categories = as.list(cats), indeterminate_as = if (rep_excl) "excluded" else "category")
      if (S2 > 0) {
        Pi <- (rowSums(Nm^2) - m) / (m * (m - 1))
        ident <- apply(Nm, 1, max) == m
        pw <- mean(Pi[rep_i]); pooled <- sum(rowSums(Nm[rep_i, , drop = FALSE]^2) - m[rep_i]) / sum(m[rep_i] * (m[rep_i] - 1))
        tabm <- tabulate(m[rep_i]); mstar <- max(which(tabm == max(tabm)))
        sub <- rep_i[m[rep_i] == mstar]; Ns <- length(sub)
        fk <- NULL
        if (Ns >= 2 && mstar >= 2) {
          Nsub <- Nm[sub, , drop = FALSE]
          kap <- cp_fleiss(Nsub, mstar, rep(1, Ns))
          pj <- colSums(Nsub) / (Ns * mstar); qj <- 1 - pj; Sx <- sum(pj * qj)
          var0 <- if (Sx > 0) 2 / (Sx^2 * Ns * mstar * (mstar - 1)) * (Sx^2 - sum(pj * qj * (1 - 2 * pj))) else NA_real_
          se0 <- if (is.finite(var0) && var0 > 0) sqrt(var0) else NA_real_
          zz <- if (is.finite(se0) && is.finite(kap)) kap / se0 else NA_real_
          fk <- list(kappa = kap, n_samples = Ns, m = mstar, se_null = se0, z = zz, prob = if (is.finite(zz)) 2 * pnorm(-abs(zz)) else NA_real_, pe = sum(pj^2))
        }
        # bootstrap over the replicated samples
        bs <- NULL
        if (nboot > 0 && S2 >= 2) {
          stp <- numeric(nboot); stk <- rep(NA_real_, nboot); pos <- match(sub, rep_i)
          for (b in seq_len(nboot)) {
            u <- floor(cp_unif(seed + 1, S2, (b - 1) * S2) * S2) + 1
            w <- tabulate(u, S2)
            stp[b] <- sum(w * Pi[rep_i]) / S2
            if (!is.null(fk)) stk[b] <- cp_fleiss(Nsub, mstar, w[pos])
          }
          bs <- list(n_boot = nboot, seed = seed + 1, pairwise = cp_pct(stp, pw, alpha), fleiss = if (!is.null(fk)) cp_pct(stk, fk$kappa, alpha) else NULL)
        }
        repro$pairwise_agreement <- pw; repro$pairwise_pooled <- pooled
        repro$all_identical <- cp_prop(sum(ident[rep_i]), S2, tail)
        repro$fleiss <- fk; repro$bootstrap <- bs
        # discordant samples
        disc <- list()
        rows_of <- split(seq_along(rp), factor(sidx, levels = seq_len(S)))
        for (si in rep_i[!ident[rep_i]]) {
          rr <- rows_of[[si]]; pos_all <- rp[rr]
          tvs <- tv[pos_all]; tvs <- tvs[!is.na(tvs) & tvs != ""]
          disc[[length(disc) + 1]] <- list(sample = sids[si], n_calls = m[si], rows = as.list(as.integer(pos_all - 1L)),
            truth = if (length(tvs)) tvs[1] else NA_character_,
            runs = as.list(if (is.null(rv)) paste0("#", seq_along(rr)) else ifelse(is.na(rv[pos_all]) | rv[pos_all] == "", paste0("#", seq_along(rr)), rv[pos_all])),
            calls = as.list(callstr[pos_all]))
          if (length(disc) >= 2000) break
        }
        repro$discordant <- disc
        repro$n_discordant <- sum(!ident[rep_i])
        # pairs of runs
        if (!is.null(rv)) {
          rrun <- rv[rp]; keep <- !is.na(rrun) & rrun != ""
          key <- paste(sidx, rrun, sep = "\r"); first <- keep & !duplicated(key)
          fs <- sidx[first]; fr <- rrun[first]; fc <- cs[first]
          lv <- sort(unique(fr), method = "radix"); pairs <- list()
          if (length(lv) >= 2) for (a in seq_len(length(lv) - 1)) for (b in (a + 1):length(lv)) {
            ia2 <- which(fr == lv[a]); ib2 <- which(fr == lv[b])
            mm <- match(fs[ia2], fs[ib2]); has <- !is.na(mm)
            nn <- sum(has); ag <- sum(fc[ia2][has] == fc[ib2][mm[has]])
            pairs[[length(pairs) + 1]] <- c(list(run_a = lv[a], run_b = lv[b]), cp_prop(ag, nn, tail))
          }
          repro$run_pairs <- pairs
        }
      }
    } else repro <- list(n_samples = 0, n_replicated = 0, n_rows = 0)
  }

  # ---- acceptance criterion
  crit <- NULL
  cmeas <- args$criterion_measure; cmin <- if (is.null(args$criterion_min)) NULL else as.numeric(args$criterion_min)
  if (!is.null(cmeas) && nzchar(cmeas) && !is.null(cmin)) {
    if (!(is.finite(cmin) && cmin > 0 && cmin < 1)) return(list(error = "criterion_min must be strictly between 0 and 1"))
    if (!(cmeas %in% c("overall_agreement", "ppa", "npa", "ppv", "npv", "indeterminate_rate"))) return(list(error = "criterion_measure must be one of overall_agreement, ppa, npa, ppv, npv, indeterminate_rate"))
    cview <- if (identical(args$criterion_mode, "called") && has_ind) "called" else "all"
    cmeth <- if (identical(args$ci_method, "clopper_pearson")) "exact" else "wilson"
    ctail <- if (isTRUE(args$criterion_one_sided)) alpha else tail
    vw <- if (cview == "called") called_v else all_v
    upper_bound <- cmeas == "indeterminate_rate"
    one <- function(label, x, nn) {
      lim <- if (nn > 0) { if (cmeth == "exact") cp_exact(x, nn, ctail) else cp_wilson(x, nn, ctail) } else c(NA_real_, NA_real_)
      limit <- if (upper_bound) lim[2] else lim[1]
      list(label = label, x = x, n = nn, estimate = if (nn > 0) x / nn else NA_real_, limit = limit, bound = cmin, pass = if (is.finite(limit)) (if (upper_bound) limit <= cmin else limit >= cmin) else NA)
    }
    rows <- list()
    if (cmeas == "overall_agreement") rows <- list(one("Overall agreement", vw$overall$x, vw$overall$n))
    else if (cmeas == "indeterminate_rate") { if (!is.null(ind)) { rows <- list(one("Indeterminate (all samples)", ind$overall$x, ind$overall$n)); for (k in seq_len(K)) if (ind$classes[[k]]$n > 0) rows[[length(rows) + 1]] <- one(paste0("Indeterminate, truth ", classes[k]), ind$classes[[k]]$x, ind$classes[[k]]$n) } }
    else for (k in seq_len(K)) { p <- vw$classes[[k]][[cmeas]]; if (p$n > 0) rows[[length(rows) + 1]] <- one(paste0(toupper(cmeas), ", ", classes[k]), p$x, p$n) }
    allp <- if (length(rows)) all(vapply(rows, function(q) isTRUE(q$pass), logical(1))) else NA
    crit <- list(measure = cmeas, bound = cmin, view = cview, method = cmeth, one_sided = isTRUE(args$criterion_one_sided), tail = ctail, upper = upper_bound, rows = rows, all_pass = allp)
  }

  # ---- sample-size note
  target <- if (is.null(args$target_halfwidth)) 0.05 else as.numeric(args$target_halfwidth)
  if (!(is.finite(target) && target > 0 && target < 0.5)) return(list(error = "target_halfwidth must be between 0 and 0.5"))
  hwn <- function(p, nn) { z <- qnorm(1 - tail); z * sqrt(p * (1 - p) / nn + z * z / (4 * nn * nn)) / (1 + z * z / nn) }
  nneed <- function(p) {
    if (!is.finite(p)) return(NA_real_)
    if (hwn(p, 2) <= target) return(2)
    hi <- 4; while (hwn(p, hi) > target && hi < 1e7) hi <- hi * 2
    lo <- hi / 2
    while (hi - lo > 1) { mid <- floor((lo + hi) / 2); if (hwn(p, mid) > target) lo <- mid else hi <- mid }
    hi
  }
  zero_fail <- if (!is.null(cmin) && is.finite(cmin) && cmin > 0 && cmin < 1) ceiling(log(if (isTRUE(args$criterion_one_sided)) alpha else tail) / log(cmin)) else NA_real_
  ss <- list(target_halfwidth = target, zero_fail_n = zero_fail,
             classes = lapply(seq_len(K), function(k) {
               p <- all_v$classes[[k]]$ppa
               list(class = classes[k], n_truth = p$n, ppa = p$estimate,
                    halfwidth = if (p$n > 0) (p$wilson_upper - p$wilson_lower) / 2 else NA_real_,
                    n_needed = if (p$n > 0) nneed(p$estimate) else NA_real_)
             }))

  res <- list(kind = "classification_performance", truth = tn, call = cn, classes = as.list(classes), indeterminate = indet,
              has_indeterminate = has_ind, ordered = ordered_on, conf_level = conf, n = n, n_total = total,
              n_missing_truth = n_miss_truth, n_missing_call = n_miss_call, n_indeterminate = n_ind,
              n_samples = if (is.null(sv)) NULL else length(unique(sv[ix][!is.na(sv[ix]) & sv[ix] != ""])),
              confusion = lapply(seq_len(K), function(i) as.list(M[i, ])),
              all = all_v, called = called_v, indeterminate_rates = ind, bootstrap = boot, auc = auc, by_run = by_run,
              reproducibility = repro, criterion = crit, sample_size = ss,
              rows = list(i = as.list(as.integer(ix - 1L)), truth = as.list(as.integer(ti - 1L)), call = as.list(as.integer(ci - 1L))))
  res
}

# ---- independent base-R reference (used only by r/compare.mjs through `base: { op, check }`; the JavaScript port has no copy) ----
# Everything here is computed a second way: Wilson and exact intervals from prop.test and binom.test, the kappa standard error by
# the delta method with numerical derivatives of kappa(p) and the multinomial covariance diag(p) - pp', bootstrap replicates drawn
# with the sequential generator doe_rng() and quantile(type = 7), AUC from rank sums and DeLong by explicit pairs, Fleiss' kappa
# from explicit rater pairs and from duplicated samples in the bootstrap.
op_classification_performance_base <- function(cols, args) {
  conf <- if (is.null(args$conf_level)) 0.95 else as.numeric(args$conf_level)
  tv0 <- chr(cols[[args$truth]]); cv0 <- chr(cols[[args$call]])
  indet <- if (is.null(args$indeterminate) || !nzchar(args$indeterminate)) NULL else as.character(args$indeterminate)
  keep <- which(!is.na(tv0) & tv0 != "" & !is.na(cv0) & cv0 != "")
  tv <- tv0[keep]; cv <- cv0[keep]; n <- length(keep)
  isi <- if (is.null(indet)) rep(FALSE, n) else cv == indet
  classes <- sort(unique(c(tv, cv[!isi])), method = "radix")
  if (!is.null(args$ordered)) classes <- as.character(unlist(args$ordered))
  K <- length(classes)
  callf <- factor(ifelse(isi, "<ind>", cv), levels = c(classes, "<ind>")); truef <- factor(tv, levels = classes)
  M <- unclass(table(truef, callf)); dimnames(M) <- NULL
  wil <- function(x, nn) if (nn > 0) as.numeric(suppressWarnings(prop.test(x, nn, conf.level = conf, correct = FALSE)$conf.int)) else c(NA, NA)
  exa <- function(x, nn) if (nn > 0) as.numeric(binom.test(x, nn, conf.level = conf)$conf.int) else c(NA, NA)
  pr <- function(x, nn) list(x = x, n = nn, wilson = wil(x, nn), exact = exa(x, nn))
  rates <- function(called_only) {
    sel <- if (called_only) !isi else rep(TRUE, n)
    t <- tv[sel]; cl <- ifelse(isi, "<ind>", cv)[sel]; N <- length(t)
    cls <- lapply(classes, function(k) {
      is_t <- t == k; is_c <- cl == k
      list(ppa = pr(sum(is_t & is_c), sum(is_t)), npa = pr(sum(!is_t & !is_c), sum(!is_t)), ppv = pr(sum(is_t & is_c), sum(is_c)), npv = pr(sum(!is_t & !is_c), sum(!is_c)))
    })
    list(overall = pr(sum(t == cl), N), classes = cls)
  }
  kap_delta <- function(Mm, v) {
    Kk <- nrow(Mm); Cc <- ncol(Mm); N <- sum(Mm); p <- as.vector(Mm) / N
    kf <- function(pp) { P <- matrix(pp, Kk, Cc); r <- rowSums(P); cc <- colSums(P); (sum(v * P) - sum(v * outer(r, cc))) / (1 - sum(v * outer(r, cc))) }
    g <- numeric(length(p)); h <- 1e-6
    for (i in seq_along(p)) { a <- p; b <- p; a[i] <- a[i] + h; b[i] <- b[i] - h; g[i] <- (kf(a) - kf(b)) / (2 * h) }
    S <- diag(p) - outer(p, p)
    k0 <- kf(p); se <- sqrt(max(0, as.numeric(t(g) %*% S %*% g) / N))
    z <- qnorm(1 - (1 - conf) / 2)
    list(kappa = k0, se = se, lower = max(-1, k0 - z * se), upper = min(1, k0 + z * se))
  }
  vm <- function(Kk, Cc, kind) { v <- matrix(0, Kk, Cc); for (i in 1:Kk) for (j in 1:min(Kk, Cc)) { d <- abs(i - j) / (Kk - 1); v[i, j] <- if (kind == "linear") 1 - d else if (kind == "quadratic") 1 - d^2 else as.numeric(i == j) }; v }
  out <- list(all = rates(FALSE), called = if (any(isi)) rates(TRUE) else NULL, kappa_all = kap_delta(M, vm(K, K + 1, "identity")))
  if (any(isi)) out$kappa_called <- kap_delta(M[, 1:K, drop = FALSE], vm(K, K, "identity"))
  if (!is.null(args$ordered)) out$wkappa <- kap_delta(M[, 1:K, drop = FALSE], vm(K, K, if (identical(args$weights, "quadratic")) "quadratic" else "linear"))
  nb <- if (is.null(args$n_boot)) 1000 else as.integer(args$n_boot)
  sk <- if (!is.null(args$sample) && nzchar(args$sample)) chr(cols[[args$sample]])[keep] else NULL
  if (nb > 0) {
    if (!is.null(sk)) { sk[is.na(sk) | sk == ""] <- paste0("\r", which(is.na(sk) | sk == "")); un <- match(sk, unique(sk)) } else un <- seq_len(n)
    ns <- max(un)
    if (ns >= 2) {
      urows <- split(seq_len(n), factor(un, levels = seq_len(ns)))
      seed <- if (is.null(args$seed)) 2026 else args$seed
      rng <- doe_rng(seed)
      stat <- function(rows, called_only) {
        t <- tv[rows]; cl <- ifelse(isi, "<ind>", cv)[rows]
        if (called_only) { k <- cl != "<ind>"; t <- t[k]; cl <- cl[k] }
        okc <- classes[vapply(classes, function(k) sum(t == k) > 0, logical(1))]
        c(mean(vapply(okc, function(k) sum(t == k & cl == k) / sum(t == k), numeric(1))),
          mean(vapply(okc, function(k) 2 * sum(t == k & cl == k) / (sum(t == k) + sum(cl == k)), numeric(1))))
      }
      res <- matrix(NA_real_, nb, 4)
      for (b in seq_len(nb)) {
        u <- vapply(seq_len(ns), function(i) floor(rng() * ns) + 1, numeric(1))
        rows <- unlist(urows[u], use.names = FALSE)
        res[b, ] <- c(stat(rows, FALSE), stat(rows, TRUE))
      }
      qq <- function(x) { x <- x[is.finite(x)]; as.numeric(quantile(x, c((1 - conf) / 2, 1 - (1 - conf) / 2), type = 7)) }
      out$boot <- list(ba_all = qq(res[, 1]), f1_all = qq(res[, 2]), ba_called = qq(res[, 3]), f1_called = qq(res[, 4]))
    }
  }
  pn <- as.character(unlist(args$prob))
  if (length(pn) > 0) {
    pref <- if (is.null(args$prob_prefix)) "" else args$prob_prefix
    Pm <- sapply(classes, function(k) { nm <- pn[pn == k | (nzchar(pref) & pn == paste0(pref, k))][1]; if (is.na(nm)) rep(NA_real_, length(keep)) else num(cols[[nm]])[keep] })
    tcount <- as.numeric(table(truef))
    use <- which(apply(Pm[, tcount > 0, drop = FALSE], 1, function(z) all(!is.na(z))))
    auc_rank <- function(sc, pos) { m <- sum(pos); nn <- sum(!pos); (sum(rank(sc)[pos]) - m * (m + 1) / 2) / (m * nn) }
    ovr <- sapply(classes, function(k) { if (sum(truef[use] == k) < 1 || sum(truef[use] != k) < 1) return(NA_real_); auc_rank(Pm[use, k], truef[use] == k) })
    present <- classes[as.numeric(table(truef[use])) > 0]; ht <- NULL
    if (length(present) >= 2) {
      pairs <- combn(present, 2)
      ht <- mean(apply(pairs, 2, function(pp) {
        i <- pp[1]; j <- pp[2]; si <- Pm[use, i]; sj <- Pm[use, j]; ti <- truef[use]
        a1 <- auc_rank(c(si[ti == i], si[ti == j]), c(rep(TRUE, sum(ti == i)), rep(FALSE, sum(ti == j))))
        a2 <- auc_rank(c(sj[ti == j], sj[ti == i]), c(rep(TRUE, sum(ti == j)), rep(FALSE, sum(ti == i))))
        (a1 + a2) / 2 }))
    }
    dl <- sapply(classes, function(k) {
      if (!is.finite(ovr[k])) return(c(NA_real_, NA_real_))
      pos <- Pm[use, k][truef[use] == k]; neg <- Pm[use, k][truef[use] != k]
      psi <- function(a, b) (a > b) + 0.5 * (a == b)
      v10 <- sapply(pos, function(a) mean(psi(a, neg))); v01 <- sapply(neg, function(b) mean(psi(pos, b)))
      se <- sqrt(var(v10) / length(pos) + var(v01) / length(neg)); z <- qnorm(1 - (1 - conf) / 2)
      c(max(0, ovr[k] - z * se), min(1, ovr[k] + z * se)) })
    out$auc <- list(ovr = as.numeric(ovr), lower = as.numeric(dl[1, ]), upper = as.numeric(dl[2, ]), hand_till = ht)
  }
  sk2 <- if (!is.null(args$sample) && nzchar(args$sample)) chr(cols[[args$sample]]) else NULL
  if (!is.null(sk2)) {
    cvr <- chr(cols[[args$call]]); lab <- if (is.null(indet)) "(no call)" else indet
    is_i <- if (is.null(indet)) rep(FALSE, length(cvr)) else (!is.na(cvr) & cvr == indet)
    cs <- ifelse(is_i, lab, cvr)
    okr <- which(!is.na(sk2) & sk2 != "" & !is.na(cs) & cs != "")
    if (identical(args$repro_indeterminate, "exclude") && !is.null(indet)) okr <- okr[cs[okr] != lab]
    by <- split(cs[okr], factor(sk2[okr], levels = sort(unique(sk2[okr]), method = "radix")))
    by <- by[lengths(by) >= 2]
    if (length(by) > 0) {
      m <- lengths(by); tb <- table(m); mstar <- max(as.integer(names(tb)[tb == max(tb)])); sub <- by[m == mstar]
      pairagree <- function(z) { pr_ <- combn(length(z), 2); mean(z[pr_[1, ]] == z[pr_[2, ]]) }
      Pi_all <- sapply(by, pairagree)
      fl <- function(lst) {
        Po <- mean(sapply(lst, pairagree))
        pj <- prop.table(table(unlist(lst))); Pe <- sum(pj^2)
        if (!(1 - Pe > 1e-12)) NA_real_ else (Po - Pe) / (1 - Pe)
      }
      fk <- if (length(sub) >= 2 && mstar >= 2) fl(sub) else NA_real_
      pjj <- as.numeric(prop.table(table(unlist(sub)))); qjj <- 1 - pjj; Sx <- sum(pjj * qjj); Ns <- length(sub)
      se0 <- sqrt(2 / (Sx^2 * Ns * mstar * (mstar - 1)) * (Sx^2 - sum(pjj * qjj * (1 - 2 * pjj))))
      out$fleiss <- list(kappa = fk, pairwise = mean(Pi_all), identical = sum(sapply(by, function(z) length(unique(z)) == 1)), n_rep = length(by), se_null = se0, mstar = mstar)
      if (nb > 0 && length(by) >= 2) {
        rng <- doe_rng((if (is.null(args$seed)) 2026 else args$seed) + 1); S2 <- length(by)
        kb <- numeric(nb); pb <- numeric(nb)
        for (b in seq_len(nb)) {
          u <- vapply(seq_len(S2), function(i) floor(rng() * S2) + 1, numeric(1))
          pb[b] <- mean(Pi_all[u]); drawn <- by[u]; drawn <- drawn[lengths(drawn) == mstar]
          kb[b] <- if (length(drawn) >= 1) fl(drawn) else NA_real_
        }
        qq <- function(x) { x <- x[is.finite(x)]; as.numeric(quantile(x, c((1 - conf) / 2, 1 - (1 - conf) / 2), type = 7)) }
        out$fleiss$boot_pairwise <- qq(pb); out$fleiss$boot_kappa <- qq(kb)
      }
    }
  }
  out
}
