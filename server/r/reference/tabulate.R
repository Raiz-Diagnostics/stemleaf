# Reference for Tabulate (op tabulate): every cell statistic computed directly from the rows that match the cell's row path and column
# path (a wildcard in a path stands for a subtotal or an All margin), with base R's mean, sd, median, quantile(type = 6), sum, range.
# The result is a dictionary keyed by "row path & column path" so that the comparison does not depend on the order of the op's keys
# (the harness case maps the op's cells to the same dictionary).

tbr_levels <- function(g) { u <- unique(g[!is.na(g)]); if (!length(u)) return(character(0)); if (all(grepl("^[-+]?([0-9]+\\.?[0-9]*|\\.[0-9]+)([eE][-+]?[0-9]+)?$", u))) u[order(as.numeric(u))] else sort(u, method = "radix") }
tbr_paths <- function(G, subtotals, grand) {   # G: data frame of the axis's group columns; returns a list of character vectors (NA = wildcard)
  L <- ncol(G); if (L == 0) return(list(character(0)))
  u <- unique(G); lv <- lapply(G, tbr_levels)
  ord <- do.call(order, lapply(seq_len(L), function(k) match(u[[k]], lv[[k]]))); u <- u[ord, , drop = FALSE]
  out <- list(); seen <- character(0)
  for (i in seq_len(nrow(u))) { p <- as.character(unlist(u[i, ])); out[[length(out) + 1]] <- p
    if (subtotals && L > 1) for (d in (L - 1):1) { q <- c(p[seq_len(d)], rep(NA_character_, L - d)); key <- paste(ifelse(is.na(q), "*", q), collapse = "|"); if (!(key %in% seen)) { seen <- c(seen, key); out[[length(out) + 1]] <- q } } }
  if (grand) out[[length(out) + 1]] <- rep(NA_character_, L)
  out
}
tbr_stat <- function(id, x, rows, k) switch(id, n = k, n_missing = rows - k, mean = if (k >= 1) mean(x), std_dev = if (k >= 2) sd(x), std_err = if (k >= 2) sd(x) / sqrt(k), min = if (k >= 1) min(x), max = if (k >= 1) max(x),
  median = if (k >= 1) median(x), sum = if (k >= 1) sum(x), range = if (k >= 1) max(x) - min(x), cv = if (k >= 2 && mean(x) != 0) 100 * sd(x) / mean(x), q25 = if (k >= 1) unname(quantile(x, 0.25, type = 6)),
  q75 = if (k >= 1) unname(quantile(x, 0.75, type = 6)), geomean = if (k >= 1 && all(x > 0)) exp(mean(log(x))), NULL)

ref_tabulate <- function(cols, args) {
  rg <- as.character(unlist(args$row_groups)); cg <- as.character(unlist(args$column_groups)); an <- as.character(unlist(args$analysis)); st <- as.character(unlist(args$statistics))
  if (!length(st)) st <- c("n", "mean", "std_dev")   # the tile's default set
  n0 <- length(cols[[c(rg, cg, an)[1]]]); ok <- rep(TRUE, n0)
  R <- lapply(rg, function(g) cchr(cols[[g]])); C <- lapply(cg, function(g) cchr(cols[[g]]))
  for (v in c(R, C)) ok <- ok & !is.na(v) & v != ""
  RG <- as.data.frame(lapply(R, function(v) v[ok]), stringsAsFactors = FALSE); CG <- as.data.frame(lapply(C, function(v) v[ok]), stringsAsFactors = FALSE)
  if (!length(rg)) RG <- data.frame(row.names = seq_len(sum(ok))); if (!length(cg)) CG <- data.frame(row.names = seq_len(sum(ok)))
  Y <- lapply(an, function(a) cnum(cols[[a]])[ok]); nrow_all <- sum(ok)
  rp <- tbr_paths(RG, isTRUE(args$subtotals), isTRUE(args$all_rows)); cp <- tbr_paths(CG, isTRUE(args$subtotals), isTRUE(args$all_columns))
  member <- function(G, p) { m <- rep(TRUE, nrow_all); for (k in seq_along(p)) if (!is.na(p[k])) m <- m & G[[k]] == p[k]; m }
  nof <- function(m, j) if (length(an)) sum(!is.na(Y[[j]][m])) else sum(m)
  key <- function(p) paste(ifelse(is.na(p), "*", p), collapse = "|")
  cells <- list()
  for (r in rp) for (c in cp) {
    mr <- member(RG, r); mc <- member(CG, c); m <- mr & mc; rows <- sum(m)
    a <- lapply(seq_len(max(1, length(an))), function(j) {
      x <- if (length(an)) Y[[j]][m] else numeric(0); x <- x[!is.na(x)]; k <- if (length(an)) length(x) else rows; res <- list()
      for (id in st) { v <- if (id %in% c("pct_total", "col_pct", "row_pct")) {
          den <- switch(id, pct_total = nof(rep(TRUE, nrow_all), j), col_pct = nof(mc, j), row_pct = nof(mr, j)); if (den > 0) 100 * k / den else NULL
        } else tbr_stat(id, x, rows, k); res[[id]] <- v }
      res })
    cells[[paste0(key(r), "&", key(c))]] <- list(rows = rows, a = a)
  }
  list(cells = cells)
}
