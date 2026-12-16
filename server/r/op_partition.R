# Stemleaf: Partition, an interactively grown decision tree.
# Called by tools/partition.mjs as op "partition"; the JavaScript port is ui/kit-r-partition.js and
# r/compare.mjs partition proves the two agree.
#   args: y (response column), y_type ("continuous" or "nominal"), factors = [{name, type}], min_split (default 5),
#         adjust (Bonferroni adjustment of the p-value for the number of candidate cuts; default true),
#         target (nominal response: the level whose rate orders the levels of a nominal factor; default the first),
#         splits = [{node, column}] (the tree so far; the cut itself is the best cut of that column in that node),
#         grow (number of further automatic splits: 1 is Split, a large number is Go)
# The tree is a pure function of the data and `splits`. Node 0 is the root; split number s (1-based) divides its node
# into left child 2s - 1 and right child 2s. Rows with a missing response are dropped. A missing value of a nominal factor
# is the level "(missing)"; for a continuous factor the missing rows join the left or the right group, whichever gives the
# larger gain.
# Criterion: continuous response, gain = reduction in the sum of squares, F test on 1 and n - 2 DF; nominal response,
# gain = likelihood-ratio chi-square G2 of the 2 x K table, K - 1 DF. The split score is -log10(p), with p multiplied by the
# number of candidate cuts (Bonferroni, capped at 1) unless adjust is false, and capped at 300.
# Ties (a later candidate must beat the best so far by more than 1e-10 relative, so rounding never decides):
#   cut inside a column: the first (smallest cut value, or fewest levels on the left); missing rows: left;
#   column inside a node: the one earlier in `factors`; leaf for Split and Go: the lowest node id;
#   nominal levels with equal order keys: by level text in C-locale order.

PT_MAX_SPLITS <- 100L
PT_MAX_LEVELS <- 100L
PT_MAX_RESPONSE_LEVELS <- 30L
PT_LW_MAX <- 300

pt_gt <- function(a, b) a > b + 1e-10 * abs(b)
pt_argbest <- function(g) { b <- 1L; if (length(g) > 1) for (k in 2:length(g)) if (pt_gt(g[k], g[b])) b <- k; b }
pt_logworth <- function(p, m, adjust) { pa <- if (adjust) min(1, p * m) else p; if (pa <= 1e-300) PT_LW_MAX else -log10(pa) }

# G2 of the 2 x K table (left, right) by response level, for every cut: Lm is cuts x K left counts, nL the left sizes.
pt_g2 <- function(Lm, nL, tot, n) {
  nc <- nrow(Lm); K <- length(tot)
  Rm <- matrix(tot, nc, K, byrow = TRUE) - Lm
  nR <- n - nL
  term <- function(M, ns) {
    E <- ns %o% tot            # n_s * n_k
    ok <- M > 0
    t <- M * 0
    t[ok] <- M[ok] * log(M[ok] * n / E[ok])
    rowSums(t)
  }
  pmax(2 * (term(Lm, nL) + term(Rm, nR)), 0)
}

# The best cut of factor j in the rows idx, or NULL when there is none.
pt_cand <- function(idx, D, j) {
  f <- D$f[[j]]; n <- length(idx); nom <- D$ytype == "nominal"
  if (!nom) {
    yy <- D$y[idx]; cc <- yy - sum(yy) / n; sse0 <- sum(cc * cc)
    if (!(sse0 > 0)) return(NULL)
  } else {
    yc <- D$yc[idx]; tot <- tabulate(yc, D$K)
    if (sum(tot > 0) < 2) return(NULL)
  }
  mn <- 0; ms <- 0; mc <- NULL
  if (f$type == "continuous") {
    xv <- f$x[idx]; miss <- is.na(xv); mn <- sum(miss); present <- which(!miss); np <- length(present)
    if (np < 2) return(NULL)
    o <- present[order(xv[present], present)]; xs <- xv[o]
    bound <- which(xs[-np] < xs[-1])
    if (!length(bound)) return(NULL)
    cn <- bound; nb <- length(bound); m <- nb * (if (mn > 0) 2 else 1)
    if (!nom) {
      cs <- cumsum(cc[o])[bound]; if (mn > 0) ms <- sum(cc[miss])
    } else {
      yo <- yc[o]; Lm <- matrix(0, nb, D$K)
      for (k in seq_len(D$K)) Lm[, k] <- cumsum(yo == k)[bound]
      if (mn > 0) mc <- tabulate(yc[miss], D$K)
    }
  } else {
    s <- f$s[idx]; lv <- sort(unique(s), method = "radix"); L <- length(lv)
    if (L < 2) return(NULL)
    code <- match(s, lv); m <- L - 1
    if (!nom) {
      cnt <- tabulate(code, L); sm <- as.vector(rowsum(cc, code))
      ord <- order(sm / cnt, lv, method = "radix")
      cn <- cumsum(cnt[ord])[1:(L - 1)]; cs <- cumsum(sm[ord])[1:(L - 1)]
    } else {
      tab <- matrix(0, L, D$K)
      for (k in seq_len(D$K)) tab[, k] <- tabulate(code[yc == k], L)
      ord <- order(tab[, D$target] / rowSums(tab), lv, method = "radix")
      Lm <- apply(tab[ord, , drop = FALSE], 2, cumsum)[1:(L - 1), , drop = FALSE]
      cn <- cumsum(rowSums(tab)[ord])[1:(L - 1)]
    }
  }
  side <- NULL
  if (!nom) {
    gL <- (cs + ms)^2 * n / ((cn + mn) * (n - cn - mn))
    useR <- rep(FALSE, length(gL)); g <- gL
    if (mn > 0) { gR <- cs^2 * n / (cn * (n - cn)); useR <- gR > gL + 1e-10 * abs(gL); g[useR] <- gR[useR] }
  } else {
    gL <- pt_g2(if (!is.null(mc)) Lm + matrix(mc, nrow(Lm), D$K, byrow = TRUE) else Lm, cn + mn, tot, n)
    useR <- rep(FALSE, length(gL)); g <- gL
    if (mn > 0) { gR <- pt_g2(Lm, cn, tot, n); useR <- gR > gL + 1e-10 * abs(gL); g[useR] <- gR[useR] }
  }
  b <- pt_argbest(g); gain <- g[b]
  if (!nom) {
    if (!(gain > 1e-10 * sse0)) return(NULL)
    sse_after <- sse0 - gain; df2 <- n - 2
    p <- if (df2 < 1 || sse_after <= 1e-10 * sse0) 0 else pf(gain / (sse_after / df2), 1, df2, lower.tail = FALSE)
  } else {
    if (!(gain > 1e-9)) return(NULL)
    p <- pchisq(gain, sum(tot > 0) - 1, lower.tail = FALSE)
  }
  out <- list(column = f$name, type = f$type, gain = gain, p = p, m = m, logworth = pt_logworth(p, m, D$adjust))
  if (f$type == "continuous") {
    sd_ <- if (mn > 0) (if (useR[b]) "right" else "left") else NULL
    out$cut <- xs[bound[b] + 1]; out$missing_side <- sd_
    out$n_left <- cn[b] + (if (mn > 0 && !useR[b]) mn else 0)
  } else {
    out$left_levels <- as.list(lv[ord[1:b]]); out$right_levels <- as.list(lv[ord[(b + 1):L]])
    out$n_left <- cn[b]
  }
  out$n_right <- n - out$n_left
  out
}

pt_best <- function(cands) {
  b <- NULL
  for (cd in cands) if (!is.null(cd) && (is.null(b) || pt_gt(cd$logworth, b$logworth))) b <- cd
  b
}

# Which of the rows idx go left under the candidate cd.
pt_goes_left <- function(D, idx, cd) {
  f <- D$f[[match(cd$column, D$fnames)]]
  if (f$type == "continuous") {
    xv <- f$x[idx]; miss <- is.na(xv)
    left <- !miss & xv < cd$cut
    if (!is.null(cd$missing_side) && cd$missing_side == "left") left <- left | miss
    left
  } else f$s[idx] %in% unlist(cd$left_levels)
}

pt_stats <- function(idx, D) {
  n <- length(idx)
  if (D$ytype == "continuous") {
    yy <- D$y[idx]; mu <- sum(yy) / n; sse <- sum((yy - mu)^2)
    list(n = n, mean = mu, sd = if (n > 1) sqrt(sse / (n - 1)) else NULL, sse = sse)
  } else {
    cnt <- tabulate(D$yc[idx], D$K); xl <- cnt * 0; p <- cnt > 0; xl[p] <- cnt[p] * log(cnt[p])
    pred <- which.max(cnt)
    list(n = n, counts = as.list(cnt), neg_loglik = (if (n > 0) n * log(n) else 0) - sum(xl), predicted = D$lev[pred], misclassified = n - cnt[pred])
  }
}

op_partition <- function(cols, args) {
  yname <- args$y
  if (is.null(yname) || !nzchar(yname)) stop("y (the response column) is required", call. = FALSE)
  if (is.null(cols[[yname]])) stop(paste0("unknown column: ", yname), call. = FALSE)
  ytype <- if (identical(args$y_type, "nominal")) "nominal" else "continuous"
  fl <- args$factors
  if (!length(fl)) stop("choose at least one factor (X)", call. = FALSE)
  min_split <- if (is.null(args$min_split)) 5 else as.numeric(args$min_split)
  if (!is.finite(min_split) || min_split < 2) stop("min_split must be at least 2", call. = FALSE)
  adjust <- !identical(args$adjust, FALSE)
  D <- list(ytype = ytype, adjust = adjust)
  if (ytype == "continuous") {
    y <- num(cols[[yname]]); keep <- is.finite(y); D$y <- y[keep]
  } else {
    s <- chr(cols[[yname]]); keep <- !is.na(s) & s != ""
    lev <- sort(unique(s[keep]), method = "radix")
    if (length(lev) > PT_MAX_RESPONSE_LEVELS) stop(paste0("'", yname, "' has more than ", PT_MAX_RESPONSE_LEVELS, " distinct levels; pick a response with fewer levels"), call. = FALSE)
    D$lev <- lev; D$K <- length(lev); D$yc <- match(s[keep], lev)
    D$target <- if (is.null(args$target)) 1L else match(as.character(args$target), lev)
    if (is.na(D$target)) stop(paste0("target '", args$target, "' is not a level of '", yname, "'"), call. = FALSE)
  }
  rows <- which(keep) - 1L
  n <- length(rows)
  if (n < 2) stop("fewer than 2 rows have a response", call. = FALSE)
  if (ytype == "continuous" && !(sum((D$y - sum(D$y) / n)^2) > 0)) stop(paste0("the response '", yname, "' is constant; there is nothing to split"), call. = FALSE)
  if (ytype == "nominal" && D$K < 2) stop(paste0("the response '", yname, "' has only one level; there is nothing to split"), call. = FALSE)
  D$f <- list(); D$fnames <- character(0)
  for (fd in fl) {
    nm <- fd$name
    if (identical(nm, yname)) stop(paste0("'", nm, "' is both the response and a factor"), call. = FALSE)
    if (nm %in% D$fnames) stop(paste0("factor '", nm, "' is listed twice"), call. = FALSE)
    if (is.null(cols[[nm]])) stop(paste0("unknown column: ", nm), call. = FALSE)
    if (identical(fd$type, "continuous")) {
      x <- num(cols[[nm]])[keep]; x[!is.finite(x)] <- NA
      D$f[[length(D$f) + 1]] <- list(name = nm, type = "continuous", x = x, n_missing = sum(is.na(x)))
    } else {
      s <- chr(cols[[nm]])[keep]; miss <- is.na(s) | s == ""; s[miss] <- "(missing)"
      nl <- length(unique(s))
      if (nl > PT_MAX_LEVELS) stop(paste0("'", nm, "' has more than ", PT_MAX_LEVELS, " distinct levels; pick a column with fewer levels"), call. = FALSE)
      D$f[[length(D$f) + 1]] <- list(name = nm, type = "nominal", s = s, n_missing = sum(miss), n_levels = nl)
    }
    D$fnames <- c(D$fnames, nm)
  }
  nf <- length(D$f)
  sp_in <- args$splits; if (is.null(sp_in)) sp_in <- list()
  if (length(sp_in) > PT_MAX_SPLITS) stop(paste0("more than ", PT_MAX_SPLITS, " splits; the tree is capped at ", PT_MAX_SPLITS), call. = FALSE)
  grow <- if (is.null(args$grow)) 0 else max(0, floor(as.numeric(args$grow)))

  mk <- function(id, parent, side, depth, idx) {
    cands <- lapply(seq_len(nf), function(j) pt_cand(idx, D, j))
    list(id = id, parent = parent, side = side, depth = depth, idx = idx, split = NULL, cands = cands, best = pt_best(cands), stats = pt_stats(idx, D))
  }
  nodes <- list(mk(0L, NULL, NULL, 0L, seq_len(n)))
  splits <- list()
  do_split <- function(id, cd, auto) {
    nd <- nodes[[id + 1]]; s <- length(splits) + 1L
    left <- pt_goes_left(D, nd$idx, cd)
    lid <- 2L * s - 1L; rid <- 2L * s
    nodes[[lid + 1]] <<- mk(lid, id, "left", nd$depth + 1L, nd$idx[left])
    nodes[[rid + 1]] <<- mk(rid, id, "right", nd$depth + 1L, nd$idx[!left])
    nodes[[id + 1]]$split <<- s
    rec <- list(index = s, node = id, column = cd$column, type = cd$type, gain = cd$gain, logworth = cd$logworth, p = cd$p, m = cd$m,
                n = length(nd$idx), n_left = cd$n_left, n_right = cd$n_right, left_node = lid, right_node = rid, auto = auto)
    if (cd$type == "continuous") { rec$cut <- cd$cut; rec$missing_side <- cd$missing_side }
    else { rec$left_levels <- cd$left_levels; rec$right_levels <- cd$right_levels }
    splits[[s]] <<- rec
  }
  leaf_ids <- function() vapply(Filter(function(nd) is.null(nd$split), nodes), function(nd) nd$id, 0L)
  hist_row <- function() {
    lf <- Filter(function(nd) is.null(nd$split), nodes)
    if (ytype == "continuous") { sse <- sum(vapply(lf, function(nd) nd$stats$sse, 0)); list(splits = length(splits), leaves = length(lf), sse = sse, rsquare = 1 - sse / nodes[[1]]$stats$sse) }
    else { nl <- sum(vapply(lf, function(nd) nd$stats$neg_loglik, 0)); mis <- sum(vapply(lf, function(nd) nd$stats$misclassified, 0))
           list(splits = length(splits), leaves = length(lf), neg_loglik = nl, rsquare = 1 - nl / nodes[[1]]$stats$neg_loglik, misclassified = mis, misclassification_rate = mis / n) }
  }
  history <- list(hist_row())
  for (k in seq_along(sp_in)) {
    sp <- sp_in[[k]]; id <- as.integer(sp$node)
    if (length(id) != 1 || is.na(id) || id < 0 || id >= length(nodes) || is.null(nodes[[id + 1]])) stop(paste0("split ", k, " names node ", sp$node, ", which does not exist"), call. = FALSE)
    nd <- nodes[[id + 1]]
    if (!is.null(nd$split)) stop(paste0("split ", k, " names node ", id, ", which was already split"), call. = FALSE)
    j <- match(sp$column, D$fnames)
    if (is.na(j)) stop(paste0("split ", k, " names '", sp$column, "', which is not one of the factors"), call. = FALSE)
    cd <- nd$cands[[j]]
    if (is.null(cd)) stop(paste0("split ", k, ": no valid split of '", sp$column, "' in node ", id, " (", length(nd$idx), " rows)"), call. = FALSE)
    do_split(id, cd, FALSE)
    history[[length(history) + 1]] <- hist_row()
  }
  grown <- 0; stopped <- NULL
  while (grown < grow) {
    if (length(splits) >= PT_MAX_SPLITS) { stopped <- "cap"; break }
    pick <- NULL; pick_gain <- 0
    for (nd in nodes) {
      if (!is.null(nd$split) || length(nd$idx) < min_split || is.null(nd$best)) next
      if (is.null(pick) || pt_gt(nd$best$gain, pick_gain)) { pick <- nd; pick_gain <- nd$best$gain }
    }
    if (is.null(pick)) {
      stopped <- if (any(vapply(Filter(function(nd) is.null(nd$split), nodes), function(nd) length(nd$idx) >= min_split, TRUE))) "no_gain" else "min_split"
      break
    }
    do_split(pick$id, pick$best, TRUE); grown <- grown + 1
    history[[length(history) + 1]] <- hist_row()
  }

  leaf_of <- integer(n)
  for (nd in nodes) if (is.null(nd$split)) leaf_of[nd$idx] <- nd$id
  nodes_out <- lapply(nodes, function(nd) {
    o <- c(list(id = nd$id, parent = nd$parent, side = nd$side, depth = nd$depth, split = nd$split, leaf = is.null(nd$split)), nd$stats)
    if (is.null(nd$split)) {
      o$best_column <- if (is.null(nd$best)) NULL else nd$best$column
      o$can_split <- !is.null(nd$best) && length(nd$idx) >= min_split
      o$candidates <- lapply(seq_len(nf), function(j) { cd <- nd$cands[[j]]; if (is.null(cd)) list(column = D$fnames[j], type = D$f[[j]]$type, valid = FALSE) else c(list(valid = TRUE), cd) })
    }
    o
  })
  # Column contributions: the gain each factor produced over the splits made.
  total <- sum(vapply(splits, function(s) s$gain, 0))
  contrib <- lapply(seq_len(nf), function(j) {
    mine <- Filter(function(s) s$column == D$fnames[j], splits); g <- sum(vapply(mine, function(s) s$gain, 0))
    list(column = D$fnames[j], type = D$f[[j]]$type, n_splits = length(mine), gain = g, portion = if (total > 0) g / total else 0)
  })
  nxt <- NULL
  if (length(splits) < PT_MAX_SPLITS) {
    pick <- NULL; pick_gain <- 0
    for (nd in nodes) {
      if (!is.null(nd$split) || length(nd$idx) < min_split || is.null(nd$best)) next
      if (is.null(pick) || pt_gt(nd$best$gain, pick_gain)) { pick <- nd; pick_gain <- nd$best$gain }
    }
    if (!is.null(pick)) nxt <- list(node = pick$id, column = pick$best$column, gain = pick$best$gain, logworth = pick$best$logworth)
  }
  hl <- history[[length(history)]]
  resp <- list(name = yname, type = ytype)
  if (ytype == "nominal") { resp$levels <- as.list(D$lev); resp$target <- D$lev[D$target] }
  list(kind = "partition", response = resp, n = n, min_split = min_split, adjust = adjust,
       factors = lapply(seq_len(nf), function(j) { f <- D$f[[j]]; list(name = f$name, type = f$type, n_missing = f$n_missing) }),
       splits = splits, n_splits = length(splits), n_leaves = hl$leaves, rsquare = hl$rsquare,
       rmse = if (ytype == "continuous") sqrt(hl$sse / max(1, n - hl$leaves)) else NULL,
       misclassification_rate = if (ytype == "nominal") hl$misclassification_rate else NULL,
       history = history, nodes = nodes_out, contributions = contrib, next_split = nxt,
       grown = grown, stopped = stopped, rows = as.list(rows), leaf_of = as.list(leaf_of))
}
