# Stemleaf: Tabulate (an interactive summary table).
# Called by tools/tabulate.mjs as op "tabulate"; the JavaScript port is ui/kit-r-tabulate.js and r/compare.mjs tabulate
# proves the two agree.
#   args: row_groups (up to 3 column names, outermost first), column_groups (up to 2), analysis (continuous columns),
#         statistics (ids, in display order), all_rows, all_columns (an "All" margin), subtotals (an "All" at the end of
#         every group that has nested groups below it)
# Rows with a missing (or empty) value in any grouping column are left out of the table, margins included.
# Groups are the combinations that occur in the data (nested), ordered by level: numerically when every level
# of a column is a number, otherwise by byte order (C locale). A cell is the set of rows whose groups match the cell's
# row path and column path; the margins ("All") match every level below the point where the path is empty.
#   n          non-missing values of the analysis column (the number of rows when there is no analysis column)
#   n_missing  rows in the cell minus n
#   std_dev    n - 1 denominator; std_err = std_dev / sqrt(n); cv = 100 std_dev / mean
#   q25, q75   quartiles by the (n + 1) p rule (R quantile type 6)
#   geomean    exp(mean(log(x))), only when every value is positive
#   pct_total, col_pct, row_pct   100 n / (n of the whole table), 100 n / (n of the same column group over all rows),
#                                 100 n / (n of the same row group over all columns)
# A statistic that cannot be computed (n too small, a zero mean, a non-positive value for geomean) is null.

TB_STATS <- c("n", "mean", "std_dev", "std_err", "min", "max", "median", "sum", "range", "cv", "q25", "q75", "geomean", "n_missing", "pct_total", "col_pct", "row_pct")
TB_COUNT_ONLY <- c("n", "pct_total", "col_pct", "row_pct")
TB_NUM_RE <- "^[-+]?([0-9]+\\.?[0-9]*|\\.[0-9]+)([eE][-+]?[0-9]+)?$"

# Levels of one grouping column: numeric order when every level looks like a number, else byte order.
tb_levels <- function(g) {
  u <- unique(g[!is.na(g)])
  if (!length(u)) return(character(0))
  if (all(grepl(TB_NUM_RE, u))) return(u[order(as.numeric(u))])
  sort(u, method = "radix")
}

# Keys of one axis: the leaf combinations M (U x L integer ranks, sorted), then the optional subtotals and grand total.
tb_gen_keys <- function(M, subtotals) {
  L <- ncol(M); keys <- list()
  rec <- function(idx, depth, prefix) {
    if (depth == L) { keys[[length(keys) + 1]] <<- list(ranks = prefix, leaves = idx, kind = "cell"); return(invisible()) }
    vals <- unique(M[idx, depth + 1])
    for (v in vals) {
      sub <- idx[M[idx, depth + 1] == v]
      rec(sub, depth + 1, c(prefix, v))
      if (subtotals && depth + 1 < L) keys[[length(keys) + 1]] <<- list(ranks = c(prefix, v, rep(NA_integer_, L - depth - 1)), leaves = sub, kind = "subtotal")
    }
  }
  rec(seq_len(nrow(M)), 0, integer(0))
  keys
}

tb_axis <- function(gcols, names, subtotals, grand, n) {
  L <- length(names)
  lv <- lapply(gcols, tb_levels)
  keep <- rep(TRUE, n)
  for (k in seq_len(L)) keep <- keep & !is.na(gcols[[k]])
  if (L > 0 && !any(keep)) stop("no rows are left after leaving out rows with a missing group value")
  ranks <- if (L) sapply(seq_len(L), function(k) match(gcols[[k]], lv[[k]])) else matrix(0L, n, 0)
  if (L == 1) ranks <- matrix(ranks, ncol = 1)
  ranks <- matrix(as.integer(ranks), nrow = n)
  if (L == 0) {
    M <- matrix(0L, 1, 0); leaf <- rep(1L, n)
  } else {
    rk <- ranks[keep, , drop = FALSE]
    code <- if (nrow(rk)) apply(rk, 1, paste, collapse = "_") else character(0)
    first <- !duplicated(code)
    M <- rk[first, , drop = FALSE]
    ord <- do.call(order, lapply(seq_len(L), function(k) M[, k]))
    M <- M[ord, , drop = FALSE]
    mcode <- apply(M, 1, paste, collapse = "_")
    leaf <- rep(NA_integer_, n); leaf[keep] <- match(code, mcode)
  }
  keys <- tb_gen_keys(M, subtotals)
  gi <- NA_integer_
  if (L == 0) gi <- 1L
  else {
    keys[[length(keys) + 1]] <- list(ranks = rep(NA_integer_, L), leaves = seq_len(nrow(M)), kind = "grand")
    gi <- length(keys)
  }
  shown <- vapply(keys, function(k) k$kind == "cell" || (k$kind == "subtotal") || (k$kind == "grand" && grand), logical(1))
  list(L = L, lv = lv, M = M, leaf = leaf, keys = keys, grand = gi, shown = shown, keep = keep, nleaf = nrow(M))
}

tb_path <- function(ax, key) {
  out <- vector("list", ax$L)
  for (k in seq_len(ax$L)) out[[k]] <- if (is.na(key$ranks[k])) NA_character_ else ax$lv[[k]][key$ranks[k]]
  out
}

# Quantile of the sorted values by the (n + 1) p rule (R type 6).
tb_stat <- function(id, x, rows, k) {
  switch(id,
    n = k,
    n_missing = rows - k,
    mean = if (k >= 1) mean(x) else NA_real_,
    std_dev = if (k >= 2) sd(x) else NA_real_,
    std_err = if (k >= 2) sd(x) / sqrt(k) else NA_real_,
    min = if (k >= 1) min(x) else NA_real_,
    max = if (k >= 1) max(x) else NA_real_,
    median = if (k >= 1) median(x) else NA_real_,
    sum = if (k >= 1) sum(x) else NA_real_,
    range = if (k >= 1) max(x) - min(x) else NA_real_,
    cv = if (k >= 2 && mean(x) != 0) 100 * sd(x) / mean(x) else NA_real_,
    q25 = if (k >= 1) type6_quantile(x, 0.25) else NA_real_,
    q75 = if (k >= 1) type6_quantile(x, 0.75) else NA_real_,
    geomean = if (k >= 1 && all(x > 0)) exp(mean(log(x))) else NA_real_,
    NA_real_)
}

op_tabulate <- function(cols, args) {
  rg <- unlist(args$row_groups); cg <- unlist(args$column_groups); an <- unlist(args$analysis); st <- unlist(args$statistics)
  if (is.null(rg)) rg <- character(0)
  if (is.null(cg)) cg <- character(0)
  if (is.null(an)) an <- character(0)
  if (is.null(st) || !length(st)) st <- c("n", "mean", "std_dev")
  all_rows <- isTRUE(args$all_rows); all_cols <- isTRUE(args$all_columns); subt <- isTRUE(args$subtotals)
  if (length(rg) > 3) stop("at most 3 row groups")
  if (length(cg) > 2) stop("at most 2 column groups")
  if (length(an) > 12) stop("at most 12 analysis columns")
  bad <- setdiff(st, TB_STATS)
  if (length(bad)) stop(sprintf("unknown statistic '%s'", bad[1]))
  if (anyDuplicated(st)) stop("each statistic can be listed once")
  if (anyDuplicated(c(rg, cg))) stop("a column can be used as a group once")
  if (length(intersect(an, c(rg, cg)))) stop("an analysis column cannot also be a group")
  if (!length(an) && length(setdiff(st, TB_COUNT_ONLY))) stop(sprintf("'%s' needs an analysis column; with none only n, pct_total, col_pct and row_pct are available", setdiff(st, TB_COUNT_ONLY)[1]))
  first <- if (length(c(rg, cg, an))) cols[[c(rg, cg, an)[1]]] else NULL
  n <- length(first)
  if (!length(c(rg, cg, an))) stop("choose at least one group or analysis column")
  gr <- lapply(rg, function(nm) { g <- chr(cols[[nm]]); g[!is.na(g) & g == ""] <- NA_character_; g })
  gc <- lapply(cg, function(nm) { g <- chr(cols[[nm]]); g[!is.na(g) & g == ""] <- NA_character_; g })
  ys <- lapply(an, function(nm) num(cols[[nm]]))
  R <- tb_axis(gr, rg, subt, all_rows, n)
  C <- tb_axis(gc, cg, subt, all_cols, n)
  used <- R$keep & C$keep
  nused <- sum(used)
  if (nused < 1) stop("no rows are left after leaving out rows with a missing group value")
  if (sum(R$shown) > 2000) stop("more than 2000 row groups; use fewer or coarser row groups")
  if (sum(C$shown) > 80) stop("more than 80 column groups; use fewer or coarser column groups")
  na <- max(length(an), 1)
  if (sum(R$shown) * sum(C$shown) * na * length(st) > 60000) stop("the table would have more than 60000 values; use fewer groups, columns or statistics")
  rows_all <- which(used)
  bk <- split(rows_all, paste(R$leaf[rows_all], C$leaf[rows_all], sep = "_"))
  memo <- new.env()
  cell_rows <- function(ri, ci) {
    key <- paste(ri, ci)
    if (!is.null(memo[[key]])) return(memo[[key]])
    ls <- R$keys[[ri]]$leaves; ms <- C$keys[[ci]]$leaves
    nm <- paste(rep(ls, each = length(ms)), rep(ms, times = length(ls)), sep = "_")
    got <- bk[intersect(nm, names(bk))]
    idx <- if (length(got)) sort(unlist(got, use.names = FALSE)) else integer(0)
    memo[[key]] <- idx
    idx
  }
  count_of <- function(idx, a) if (length(an)) sum(!is.na(ys[[a]][idx])) else length(idx)
  rshow <- which(R$shown); cshow <- which(C$shown)
  cells <- vector("list", length(rshow) * length(cshow)); pos <- 0
  for (ri in rshow) for (ci in cshow) {
    idx <- cell_rows(ri, ci)
    per <- vector("list", na)
    for (a in seq_len(na)) {
      x <- if (length(an)) ys[[a]][idx] else numeric(0)
      if (length(an)) x <- x[!is.na(x)]
      k <- if (length(an)) length(x) else length(idx)
      o <- list()
      for (s in st) {
        o[[s]] <- if (s == "pct_total") { d <- count_of(cell_rows(R$grand, C$grand), a); if (d > 0) 100 * k / d else NA_real_ }
        else if (s == "col_pct") { d <- count_of(cell_rows(R$grand, ci), a); if (d > 0) 100 * k / d else NA_real_ }
        else if (s == "row_pct") { d <- count_of(cell_rows(ri, C$grand), a); if (d > 0) 100 * k / d else NA_real_ }
        else tb_stat(s, x, length(idx), k)
      }
      per[[a]] <- o
    }
    pos <- pos + 1
    cells[[pos]] <- list(rows = length(idx), a = per)
  }
  key_out <- function(ax, show) lapply(which(show), function(i) { k <- ax$keys[[i]]; list(kind = k$kind, path = tb_path(ax, k)) })
  list(kind = "tabulate", row_groups = I(as.character(rg)), column_groups = I(as.character(cg)), analysis = I(as.character(an)),
       statistics = I(as.character(st)), all_rows = all_rows, all_columns = all_cols, subtotals = subt,
       n_rows = n, n_used = nused, n_dropped = n - nused,
       row_keys = key_out(R, R$shown), column_keys = key_out(C, C$shown),
       n_row_keys = length(rshow), n_col_keys = length(cshow), cells = cells)
}
