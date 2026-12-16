# Stemleaf: gene-set enrichment on a per-feature results table, in one op with two methods (args$method):
#   ora         over-representation: the hypergeometric test of a set against the flagged features
#   preranked   preranked enrichment: a weighted running-sum statistic with seeded permutations of the feature labels
# The JavaScript port is ui/kit-r-enrichment.js; r/compare.mjs enrichment proves the two agree (1e-9 relative), including
# the seeded permutations (one mulberry32 stream written identically in both, never R's RNG). The op is a pure function of
# its inputs: the gene sets arrive as an argument (args$sets), so a saved document carries them and reruns locally.
#
# Inputs. columns: feature (text), and hit (0/1, for ora) or stat (numeric, for preranked). Rows with a missing feature name or
# a missing hit or statistic are left out. A feature may appear once (a duplicate is an error). args$sets: a list of
# { name, description, members, n_total }; members are matched to the feature names exactly (or after upper-casing the
# ASCII letters of both when args$ignore_case), a member that is not in the table is ignored, and a set is tested only when
# between min_size and max_size of its members are in the table (size K).
#
# ora. N = features with a hit value (background "table") or those that belong to at least one of the sets ("annotated"),
#   n = flagged features in the background, K = members of the set in the background, k = flagged members.
#   p = P(X >= k), X hypergeometric(N, K, n), summed from the pmf at k upward through the ratio of successive terms; the log
#   pmf uses a Stirling-series log factorial written the same way in both engines. fold = (k / n) / (K / N), expected = n K / N.
#   FDR = Benjamini-Hochberg across the tested sets.
# preranked. Features ranked by stat from high to low (ties in table order). Weights w_j = |stat_j|^weight at rank j.
#   For a set with K members at ranks h_1 < ... < h_K: NR = sum w(h), running sum after the k-th member
#   A_k = sum_{i<=k} w(h_i) / NR - (h_k - k) / (N - K), and just before it B_k = A_k - w(h_k) / NR. The running sum rises at
#   members and falls by 1 / (N - K) at the others, so its largest value is some A_k and its smallest some B_k. ES = max A
#   when max A >= -min B (within 1e-12), else min B (the signed maximum deviation, Subramanian et al. 2005).
#   Permutations: for permutation b (1-based) draw N uniforms u from positions (b - 1) N + 1 .. b N of the one mulberry32
#   stream started at the seed; feature i takes rank rank(u)_i (ties by position), so each permutation assigns the ranked
#   statistics to the features in a random order (feature labels permuted; every set sees the same permutation). The null ES
#   of each set is its ES under that permutation.
#   Same-sign nulls: nulls of the sign of the observed ES (ES >= 0 counts as positive). NES = ES / mean(|same-sign nulls|).
#   p = (1 + #{same-sign nulls with |null| >= |ES| - 1e-12}) / (1 + number of same-sign nulls).
#   FDR (GSEA's pooled NES procedure): every null is normalized by its own set's same-sign mean, the nulls of all sets are pooled by sign,
#   raw FDR = (fraction of the pooled same-sign nulls with |NES| >= |NES_set|) / (fraction of the observed same-sign NES with
#   |NES| >= |NES_set|), capped at 1, then made monotone (the q is the smallest raw FDR among sets with |NES| no larger).
#   Leading edge: members up to (ES > 0) or from (ES < 0) the rank where the extreme occurs.
# Tolerance 1e-12 in every comparison of floating sums, so the two engines agree on ties.

ENR_M32 <- 4294967296
ENR_TOL <- 1e-12

enr_xor <- function(a, b) bitwXor(as.integer(a %/% 65536), as.integer(b %/% 65536)) * 65536 + bitwXor(as.integer(a %% 65536), as.integer(b %% 65536))
enr_or <- function(a, b) bitwOr(as.integer(a %/% 65536), as.integer(b %/% 65536)) * 65536 + bitwOr(as.integer(a %% 65536), as.integer(b %% 65536))
enr_imul <- function(a, b) {
  ah <- a %/% 65536; al <- a %% 65536; bh <- b %/% 65536; bl <- b %% 65536
  (((ah * bl + al * bh) %% 65536) * 65536 + al * bl) %% ENR_M32
}
# draws k0 + 1 .. k0 + n of the mulberry32 stream started at `seed`, all at once (the state is seed + k * 0x6D2B79F5 mod 2^32)
enr_unif <- function(seed, k0, n) {
  k <- k0 + seq_len(n)
  st <- ((seed %% ENR_M32) + enr_imul(k, 1831565813)) %% ENR_M32
  a <- enr_xor(st, st %/% 32768)
  t <- enr_imul(a, enr_or(st, 1))
  b <- enr_xor(t, t %/% 128)
  t <- enr_xor((t + enr_imul(b, enr_or(t, 61))) %% ENR_M32, t)
  enr_xor(t, t %/% 16384) / ENR_M32
}

# log n! : exact sums of logs up to 20, Stirling series beyond
ENR_LF <- c(0, cumsum(log(2:20)))
enr_lfact <- function(n) {
  if (n <= 1) return(0)
  if (n <= 20) return(ENR_LF[n])
  n * log(n) - n + 0.5 * log(2 * pi * n) + 1 / (12 * n) - 1 / (360 * n^3) + 1 / (1260 * n^5) - 1 / (1680 * n^7)
}
enr_lchoose <- function(n, k) enr_lfact(n) - enr_lfact(k) - enr_lfact(n - k)

# P(X >= k) and its natural log, X ~ hypergeometric: N items, K successes, n draws
enr_hyper_upper <- function(k, K, N, n) {
  hi <- min(K, n); lo <- max(0, n - (N - K))
  if (k <= lo) return(c(1, 0))
  if (k > hi) return(c(0, -Inf))
  ld <- enr_lchoose(K, k) + enr_lchoose(N - K, n - k) - enr_lchoose(N, n)
  S <- 1
  if (k < hi) {
    i <- k:(hi - 1)
    r <- (K - i) * (n - i) / ((i + 1) * (N - K - n + i + 1))
    S <- 1 + sum(cumprod(r))
  }
  lp <- min(0, ld + log(S))
  c(exp(lp), lp)
}

enr_bh <- function(p) {
  n <- length(p); out <- rep(NA_real_, n); if (!n) return(out)
  o <- order(p, decreasing = TRUE); i <- n:1
  out[o] <- pmin(1, cummin(n / i * p[o]))
  out
}

enr_fold <- function(x) if (is.null(x)) x else chartr("abcdefghijklmnopqrstuvwxyz", "ABCDEFGHIJKLMNOPQRSTUVWXYZ", x)

# signed maximum deviation of the weighted running sum for members at sorted ranks h (see the header); w = weight by rank
enr_es <- function(h, w, N, full = FALSE) {
  K <- length(h); wh <- w[h]; NR <- sum(wh)
  if (!(NR > 0)) return(if (full) NULL else NA_real_)
  cw <- cumsum(wh); miss <- (h - seq_len(K)) / (N - K)
  after <- cw / NR - miss; before <- (cw - wh) / NR - miss
  mx <- max(after); mn <- min(before)
  pos <- mx >= -mn - ENR_TOL
  es <- if (pos) mx else mn
  if (!full) return(es)
  kstar <- if (pos) which(after >= mx - ENR_TOL)[1] else which(before <= mn + ENR_TOL)[1]
  list(es = es, kstar = kstar, after = after, before = before, positive = pos)
}

op_enrichment <- function(cols, args) {
  method <- args$method
  if (is.null(method) || !method %in% c("ora", "preranked")) return(list(error = "method must be ora or preranked"))
  min_size <- if (!is.null(args$min_size)) as.numeric(args$min_size) else 5
  max_size <- if (!is.null(args$max_size)) as.numeric(args$max_size) else 500
  weight <- if (!is.null(args$weight)) as.numeric(args$weight) else 1
  B <- if (!is.null(args$permutations)) as.integer(args$permutations) else 1000L
  seed <- if (!is.null(args$seed)) as.numeric(args$seed) else 1
  alpha <- if (!is.null(args$alpha)) as.numeric(args$alpha) else 0.05
  ign <- isTRUE(args$ignore_case)
  bg <- if (!is.null(args$background)) args$background else "table"
  if (!bg %in% c("table", "annotated")) return(list(error = "background must be table or annotated"))
  if (!(min_size >= 1) || !(max_size >= min_size)) return(list(error = "min_size must be at least 1 and max_size at least min_size"))
  feat <- chr(cols$feature)
  if (is.null(cols$feature)) return(list(error = "a feature column is required"))
  nall <- length(feat)
  if (method == "ora") {
    if (is.null(cols$hit)) return(list(error = "ora needs a hit column (1 for flagged, 0 for not)"))
    hit <- num(cols$hit)
    valid <- !is.na(feat) & feat != "" & !is.na(hit)
  } else {
    if (is.null(cols$stat)) return(list(error = "preranked needs a stat column"))
    stat <- num(cols$stat)
    valid <- !is.na(feat) & feat != "" & !is.na(stat) & is.finite(stat)
  }
  fv <- feat[valid]; N <- length(fv)
  key <- if (ign) enr_fold(fv) else fv
  if (anyDuplicated(key)) {
    d <- key[duplicated(key)]
    return(list(error = paste0("feature '", fv[match(d[1], key)], "' appears more than once (", length(unique(d)), " feature name", if (length(unique(d)) == 1) "" else "s", " repeated", if (ign) ", ignoring case" else "", "); this analysis needs one row per feature, so collapse the duplicates first")))
  }
  if (N < 2) return(list(error = "need at least 2 features with values"))
  sets <- args$sets
  if (length(sets) < 1) return(list(error = "no gene sets were given"))
  S0 <- length(sets)
  snames <- character(S0); sdesc <- character(S0); stotal <- numeric(S0); sidx <- vector("list", S0)
  for (s in seq_len(S0)) {
    st <- sets[[s]]
    snames[s] <- as.character(st$name); sdesc[s] <- if (is.null(st$description)) "" else as.character(st$description)
    mk <- unique(as.character(unlist(st$members)))
    if (ign) mk <- unique(enr_fold(mk))
    stotal[s] <- if (!is.null(st$n_total)) as.numeric(st$n_total) else length(mk)
    ix <- match(mk, key); sidx[[s]] <- sort(ix[!is.na(ix)])
  }
  K0 <- vapply(sidx, length, 1)
  too_small <- sum(K0 < min_size); too_large <- sum(K0 > max_size)
  if (method == "ora" && bg == "annotated") {
    inb <- rep(FALSE, N); for (s in seq_len(S0)) inb[sidx[[s]]] <- TRUE
  } else inb <- rep(TRUE, N)
  keep <- which(K0 >= min_size & K0 <= max_size)
  if (!length(keep)) return(list(error = paste0("no gene set has between ", format(min_size, scientific = FALSE, trim = TRUE), " and ", format(max_size, scientific = FALSE, trim = TRUE), " members among the ", N, " features (", too_small, " have fewer, ", too_large, " have more); check that the feature names match the set members, or change min_size and max_size")))
  Sn <- length(keep)
  out <- list(method = method, n_features = N, n_rows = nall, n_dropped = nall - N, ignore_case = ign, min_size = min_size, max_size = max_size, alpha = alpha,
              n_sets_given = S0, n_sets_tested = Sn, n_too_small = too_small, n_too_large = too_large)
  tb <- list(name = snames[keep], description = sdesc[keep], size = K0[keep], size_total = stotal[keep])

  if (method == "ora") {
    h <- hit[valid]
    if (any(h != 0 & h != 1)) h <- ifelse(h != 0, 1, 0)
    Nb <- sum(inb); nb <- sum(h[inb] == 1)
    if (nb == 0) return(list(error = "no feature is flagged (every hit value is 0); there is nothing to test"))
    if (nb == Nb) return(list(error = "every feature is flagged; over-representation needs some features that are not"))
    kk <- numeric(Sn); pv <- numeric(Sn); lp <- numeric(Sn)
    for (j in seq_len(Sn)) {
      ix <- sidx[[keep[j]]]
      kk[j] <- sum(h[ix] == 1)
      r <- enr_hyper_upper(kk[j], length(ix), Nb, nb); pv[j] <- r[1]; lp[j] <- r[2]
    }
    K <- tb$size
    fdr <- enr_bh(pv)
    fold <- ifelse(K > 0, (kk / nb) / (K / Nb), NA_real_)
    ord <- order(pv, -kk, seq_len(Sn))
    rk <- integer(Sn); rk[ord] <- seq_len(Sn)
    tb$hits <- kk; tb$expected <- nb * K / Nb; tb$fold <- fold; tb$p <- pv; tb$fdr <- fdr
    tb$neglog10_p <- -lp / log(10); tb$neglog10_fdr <- -log10(pmax(fdr, 1e-300)); tb$rank <- rk
    tb$significant <- fdr < alpha
    out$background <- bg; out$background_size <- Nb; out$n_flagged <- nb
    chosen_j <- if (!is.null(args$curve_set) && args$curve_set != "") match(args$curve_set, tb$name) else ord[1]
    if (is.na(chosen_j)) return(list(error = paste0("curve_set '", args$curve_set, "' is not among the tested sets")))
    ix <- sidx[[keep[chosen_j]]]
    out$chosen <- list(name = tb$name[chosen_j], index = chosen_j, features = as.list(fv[ix]), flagged = as.list(h[ix] == 1))
    out$counts <- list(significant_fdr = sum(fdr < alpha), significant_raw = sum(pv < alpha), tested = Sn)
  } else {
    # ---- preranked ----
    sv <- stat[valid]
    ord_f <- order(-sv, seq_len(N))            # features from the highest statistic to the lowest, ties in table order
    pos <- integer(N); pos[ord_f] <- seq_len(N)  # rank of each feature
    ss <- sv[ord_f]
    w <- if (weight == 0) rep(1, N) else abs(ss)^weight
    es <- rep(NA_real_, Sn); kstar <- rep(NA_integer_, Sn); peak <- rep(NA_real_, Sn); le_n <- rep(NA_real_, Sn); tags <- rep(NA_real_, Sn); lst <- rep(NA_real_, Sn)
    obs <- vector("list", Sn); hs <- vector("list", Sn)
    for (j in seq_len(Sn)) {
      ix <- sidx[[keep[j]]]; K <- length(ix)
      hh <- sort(pos[ix]); hs[[j]] <- hh
      if (K >= N) next
      f <- enr_es(hh, w, N, TRUE)
      if (is.null(f)) next
      es[j] <- f$es; obs[[j]] <- f
      if (f$positive) { ks <- f$kstar; peak[j] <- hh[ks]; le_n[j] <- ks; lst[j] <- hh[ks] / N }
      else { ks <- f$kstar; peak[j] <- hh[ks] - 1; le_n[j] <- K - ks + 1; lst[j] <- (N - (hh[ks] - 1)) / N }
      tags[j] <- le_n[j] / K
    }
    scored <- which(!is.na(es))
    # permutations of the feature labels
    nullm <- matrix(NA_real_, Sn, B)
    idxs <- lapply(keep, function(s) sidx[[s]])
    for (b in seq_len(B)) {
      u <- enr_unif(seed, (b - 1) * N, N)
      pp <- rank(u, ties.method = "first")
      for (j in scored) nullm[j, b] <- enr_es(sort(pp[idxs[[j]]]), w, N)
    }
    nes <- rep(NA_real_, Sn); pv <- rep(NA_real_, Sn); fdr <- rep(NA_real_, Sn)
    mpos <- rep(NA_real_, Sn); mneg <- rep(NA_real_, Sn)
    poolp <- numeric(0); pooln <- numeric(0)
    for (j in scored) {
      nl <- nullm[j, ]; nl <- nl[!is.na(nl)]
      np <- nl[nl >= 0]; nn <- -nl[nl < 0]
      if (length(np)) mpos[j] <- mean(np)
      if (length(nn)) mneg[j] <- mean(nn)
      same <- if (es[j] >= 0) np else nn
      m <- if (es[j] >= 0) mpos[j] else mneg[j]
      pv[j] <- (1 + sum(same >= abs(es[j]) - ENR_TOL)) / (1 + length(same))
      if (!is.na(m) && m > 0) nes[j] <- abs(es[j]) / m * (if (es[j] >= 0) 1 else -1)
      if (!is.na(mpos[j]) && mpos[j] > 0) poolp <- c(poolp, np / mpos[j])
      if (!is.na(mneg[j]) && mneg[j] > 0) pooln <- c(pooln, nn / mneg[j])
    }
    poolp <- sort(poolp); pooln <- sort(pooln)
    rawq <- rep(NA_real_, Sn)
    for (sgn in c(1, -1)) {
      grp <- scored[!is.na(nes[scored]) & (if (sgn > 0) es[scored] >= 0 else es[scored] < 0)]
      if (!length(grp)) next
      pool <- if (sgn > 0) poolp else pooln
      a <- abs(nes[grp])
      obs_sorted <- sort(a)
      for (g in seq_along(grp)) {
        x <- a[g] - ENR_TOL
        fn <- if (length(pool)) (length(pool) - findInterval(x, pool, left.open = TRUE)) / length(pool) else 0
        fo <- (length(obs_sorted) - findInterval(x, obs_sorted, left.open = TRUE)) / length(obs_sorted)
        rawq[grp[g]] <- min(1, fn / fo)
      }
      o <- order(a, seq_along(grp)); cm <- cummin(rawq[grp][o])
      fdr[grp[o]] <- cm
    }
    ord <- order(ifelse(is.na(pv), Inf, pv), -ifelse(is.na(nes), 0, abs(nes)), seq_len(Sn))
    rk <- integer(Sn); rk[ord] <- seq_len(Sn)
    tb$es <- es; tb$nes <- nes; tb$p <- pv; tb$fdr <- fdr; tb$rank <- rk
    tb$leading_edge_n <- le_n; tb$tags <- tags; tb$list <- lst; tb$peak_rank <- peak
    tb$neglog10_p <- -log10(pmax(pv, 1e-300)); tb$neglog10_fdr <- -log10(pmax(fdr, 1e-300))
    tb$significant <- !is.na(fdr) & fdr < alpha
    out$weight <- weight; out$permutations <- B; out$seed <- seed; out$n_unscored <- Sn - length(scored)
    out$n_positive_stat <- sum(sv > 0)
    cj <- if (!is.null(args$curve_set) && args$curve_set != "") match(args$curve_set, tb$name) else { cand <- ord[!is.na(es[ord])]; if (length(cand)) cand[1] else NA_integer_ }
    if (is.na(cj)) return(list(error = if (!is.null(args$curve_set) && args$curve_set != "") paste0("curve_set '", args$curve_set, "' is not among the tested sets") else "no gene set could be scored"))
    if (is.na(es[cj])) return(list(error = paste0("the set '", tb$name[cj], "' could not be scored (all its members have a weight of 0)")))
    f <- obs[[cj]]; hh <- hs[[cj]]; K <- length(hh)
    ixs <- sidx[[keep[cj]]]
    inv <- fv[ord_f]                                      # features by rank
    le <- if (f$positive) seq_len(f$kstar) else f$kstar:K
    out$chosen <- list(name = tb$name[cj], index = cj, es = es[cj], positive = f$positive, ranks = as.list(hh), features = as.list(inv[hh]), stat = as.list(ss[hh]),
                       leading_edge = as.list(seq_len(K) %in% le), run_before = as.list(f$before), run_after = as.list(f$after), peak_rank = peak[cj],
                       null_es = as.list(nullm[cj, ]))
    m400 <- min(N, 400); sel <- unique(floor(1 + (0:(m400 - 1)) * ((N - 1) / (m400 - 1)) + 0.5))
    out$ranked <- list(n = N, rank = as.list(sel), stat = as.list(ss[sel]))
    out$counts <- list(significant_fdr = sum(tb$significant), up = sum(tb$significant & nes > 0, na.rm = TRUE), down = sum(tb$significant & nes < 0, na.rm = TRUE), significant_raw = sum(pv < alpha, na.rm = TRUE), tested = Sn)
  }
  out$table <- lapply(tb, as.list)
  out
}

# ---- base-R reference for the harness (an R-only op; r/compare-cases/enrichment.mjs judges the numbers with it) ----------
#   ora: stats::phyper for the p value.  preranked: the textbook running sum over every position of the ranked list.
op_enrichment_base <- function(cols, args) {
  method <- args$method
  feat <- chr(cols$feature)
  ign <- isTRUE(args$ignore_case)
  if (method == "ora") {
    hit <- num(cols$hit); valid <- !is.na(feat) & feat != "" & !is.na(hit)
  } else { stat <- num(cols$stat); valid <- !is.na(feat) & feat != "" & !is.na(stat) }
  fv <- feat[valid]; key <- if (ign) toupper(fv) else fv; N <- length(fv)
  min_size <- if (!is.null(args$min_size)) as.numeric(args$min_size) else 5
  max_size <- if (!is.null(args$max_size)) as.numeric(args$max_size) else 500
  bg <- if (!is.null(args$background)) args$background else "table"
  res <- list()
  sidx <- lapply(args$sets, function(st) { mk <- unique(as.character(unlist(st$members))); if (ign) mk <- unique(toupper(mk)); ix <- match(mk, key); sort(ix[!is.na(ix)]) })
  nm <- vapply(args$sets, function(st) as.character(st$name), "")
  K0 <- vapply(sidx, length, 1); keep <- which(K0 >= min_size & K0 <= max_size)
  if (method == "ora") {
    h <- ifelse(hit[valid] != 0, 1, 0)
    inb <- rep(TRUE, N); if (bg == "annotated") { inb <- rep(FALSE, N); for (s in seq_along(sidx)) inb[sidx[[s]]] <- TRUE }
    Nb <- sum(inb); nb <- sum(h[inb] == 1)
    p <- vapply(keep, function(s) { ix <- sidx[[s]]; k <- sum(h[ix] == 1); phyper(k - 1, length(ix), Nb - length(ix), nb, lower.tail = FALSE) }, 1)
    return(list(name = nm[keep], p = p, fdr = p.adjust(p, "BH")))
  }
  sv <- num(cols$stat)[valid]; weight <- if (!is.null(args$weight)) as.numeric(args$weight) else 1
  o <- order(-sv, seq_len(N)); pos <- integer(N); pos[o] <- seq_len(N)
  w <- if (weight == 0) rep(1, N) else abs(sv[o])^weight
  es <- vapply(keep, function(s) {
    inset <- rep(FALSE, N); inset[pos[sidx[[s]]]] <- TRUE
    ph <- cumsum(ifelse(inset, w, 0)) / sum(w[inset]); pm <- cumsum(ifelse(inset, 0, 1)) / sum(!inset)
    d <- ph - pm; d <- c(0, d)
    if (max(d) >= -min(d) - 1e-12) max(d) else min(d)
  }, 1)
  list(name = nm[keep], es = es)
}
