# Stemleaf: Design of Experiments in one op with three modes (args$mode): design, evaluate, analyze.
# The JavaScript port is ui/kit-r-doe.js; r/compare.mjs doe proves the two agree (1e-9 relative), including the seeded
# random numbers (a mulberry32 generator written identically in both, never R's RNG) behind randomized run orders,
# D-optimal starts and the fraction-of-design-space sample.
#
# Conventions shared by both implementations:
#   * A design is a matrix Z of "codes": a continuous factor in coded units (-1 at low, +1 at high, 0 at the center; a
#     central composite design has +/-alpha for axial points), a categorical factor as its 1-based level number.
#   * The model matrix is built by hand: Intercept, then every term in the order given. A continuous factor is one column
#     in coded units (no centering: coded units are already centered); a categorical factor with L levels is L - 1 columns
#     of effect coding (1 on level l, -1 on the last level, 0 elsewhere); a term with several factors is the product of
#     its factors' columns, the first factor varying fastest. "A*A" is the square of a continuous factor.
#   * Least squares is a modified Gram-Schmidt QR (as in op_fit_model.R): a column whose remaining length is below 1e-7
#     of its original length is aliased (estimate 0, reported Biased).
#   * Letters name factors in alias structures: A..H, J..Z (I is skipped, as in the classical tables).

DOE_LETTERS <- strsplit("ABCDEFGHJKLMNOPQRSTUVWXYZ", "")[[1]]
DOE_M32 <- 4294967296
DOE_ROMAN <- c("I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII")

# Standard 2^(k-p) generator tables (Box, Hunter and Hunter; NIST): key "k_p" -> "generated=word" strings. Base factors
# are the first k - p letters, so every word is written in base letters. The resolution reported is computed from the
# defining relation, not looked up.
DOE_FF <- list(
  "3_1" = "C=AB", "4_1" = "D=ABC", "5_1" = "E=ABCD", "5_2" = c("D=AB", "E=AC"),
  "6_1" = "F=ABCDE", "6_2" = c("E=ABC", "F=BCD"), "6_3" = c("D=AB", "E=AC", "F=BC"),
  "7_1" = "G=ABCDEF", "7_2" = c("F=ABCD", "G=ABDE"), "7_3" = c("E=ABC", "F=BCD", "G=ACD"), "7_4" = c("D=AB", "E=AC", "F=BC", "G=ABC"),
  "8_2" = c("G=ABCD", "H=ABEF"), "8_3" = c("F=ABC", "G=ABD", "H=BCDE"), "8_4" = c("E=BCD", "F=ACD", "G=ABC", "H=ABD"),
  "9_3" = c("G=ABCD", "H=ACEF", "J=CDEF"), "9_4" = c("F=BCDE", "G=ACDE", "H=ABDE", "J=ABCE"), "9_5" = c("E=ABC", "F=BCD", "G=ACD", "H=ABD", "J=ABCD"),
  "10_4" = c("G=BCDF", "H=ACDF", "J=ABDE", "K=ABCE"), "10_5" = c("F=BCDE", "G=ACDE", "H=ABDE", "J=ABCE", "K=ABCD"),
  "10_6" = c("E=ABC", "F=BCD", "G=ACD", "H=ABD", "J=ABCD", "K=AB"),
  "11_5" = c("G=CDE", "H=ABCD", "J=ABF", "K=BDEF", "L=ADEF"), "11_6" = c("F=ABC", "G=BCD", "H=CDE", "J=ACD", "K=ADE", "L=BDE"),
  "11_7" = c("E=ABC", "F=BCD", "G=ACD", "H=ABD", "J=ABCD", "K=AB", "L=AC"))
# Plackett-Burman first rows (cyclic shifts plus a row of minus signs).
DOE_PB <- list("12" = "++-+++---+-", "20" = "++--++++-+-+----++-", "24" = "+++++-+-++--++--+-+----")

dA <- function(v) as.list(v)
doe_rows <- function(M) lapply(seq_len(nrow(M)), function(i) as.list(M[i, ]))
doe_snap <- function(x) ifelse(abs(x) < 1e-12, 0, x)

# ---- seeded generator: mulberry32 on unsigned 32-bit integers carried in doubles --------------------------------------
doe_xor <- function(a, b) bitwXor(as.integer(a %/% 65536), as.integer(b %/% 65536)) * 65536 + bitwXor(as.integer(a %% 65536), as.integer(b %% 65536))
doe_or <- function(a, b) bitwOr(as.integer(a %/% 65536), as.integer(b %/% 65536)) * 65536 + bitwOr(as.integer(a %% 65536), as.integer(b %% 65536))
doe_imul <- function(a, b) {
  ah <- a %/% 65536; al <- a %% 65536; bh <- b %/% 65536; bl <- b %% 65536
  (((ah * bl + al * bh) %% 65536) * 65536 + al * bl) %% DOE_M32
}
doe_rng <- function(seed) {
  st <- seed %% DOE_M32
  function() {
    st <<- (st + 1831565813) %% DOE_M32
    a <- doe_xor(st, st %/% 32768)
    t <- doe_imul(a, doe_or(st, 1))
    b <- doe_xor(t, t %/% 128)
    t <- doe_xor((t + doe_imul(b, doe_or(t, 61))) %% DOE_M32, t)
    doe_xor(t, t %/% 16384) / DOE_M32
  }
}
doe_shuffle <- function(n, rng) {
  p <- seq_len(n)
  if (n > 1) for (i in n:2) { j <- floor(rng() * i) + 1; t <- p[i]; p[i] <- p[j]; p[j] <- t }
  p
}

# ---- linear algebra (shared algorithms with the port) -------------------------------------------------------------------
doe_inv <- function(M) {   # Gauss-Jordan with partial pivoting (first maximum)
  n <- nrow(M); B <- cbind(M, diag(n))
  for (c in seq_len(n)) {
    piv <- c - 1L + which.max(abs(B[c:n, c]))
    if (B[piv, c] == 0) return(NULL)
    if (piv != c) { tmp <- B[c, ]; B[c, ] <- B[piv, ]; B[piv, ] <- tmp }
    B[c, ] <- B[c, ] / B[c, c]
    for (r in seq_len(n)) if (r != c) { f <- B[r, c]; B[r, ] <- B[r, ] - f * B[c, ] }
  }
  B[, (n + 1):(2 * n), drop = FALSE]
}
doe_lsq <- function(X, tol = 1e-7) {
  n <- nrow(X); p <- ncol(X)
  Q <- matrix(0, n, p); keep <- logical(p); Rcols <- list(); r <- 0L
  for (j in seq_len(p)) {
    v <- X[, j]; nrm0 <- sqrt(sum(v * v)); cf <- numeric(r)
    if (r > 0) for (pass in 1:2) for (k in seq_len(r)) { cc <- sum(Q[, k] * v); v <- v - cc * Q[, k]; cf[k] <- cf[k] + cc }
    nrm <- sqrt(sum(v * v))
    if (nrm0 > 0 && nrm > tol * nrm0) { r <- r + 1L; Q[, r] <- v / nrm; keep[j] <- TRUE; Rcols[[r]] <- c(cf, nrm) }
  }
  Rk <- matrix(0, r, r); for (k in seq_len(r)) Rk[seq_len(k), k] <- Rcols[[k]]
  list(Q = Q[, seq_len(r), drop = FALSE], R = Rk, keep = keep, r = r)
}
doe_backsolve <- function(Rk, b) {
  r <- nrow(Rk); x <- numeric(r)
  for (i in rev(seq_len(r))) { s <- b[i]; if (i < r) for (j in (i + 1):r) s <- s - Rk[i, j] * x[j]; x[i] <- s / Rk[i, i] }
  x
}
doe_rinv <- function(Rk) {
  r <- nrow(Rk); out <- matrix(0, r, r)
  for (c in seq_len(r)) { e <- numeric(r); e[c] <- 1; out[, c] <- doe_backsolve(Rk, e) }
  out
}
# log det of a symmetric matrix by Cholesky; -Inf when it is not positive definite (a pivot below 1e-9 of its diagonal).
doe_logdet <- function(A) {
  p <- nrow(A); L <- matrix(0, p, p); ld <- 0
  for (j in seq_len(p)) {
    s <- A[j, j]; if (j > 1) s <- s - sum(L[j, 1:(j - 1)]^2)
    if (!(s > 1e-9 * A[j, j])) return(-Inf)
    L[j, j] <- sqrt(s); ld <- ld + 2 * log(L[j, j])
    if (j < p) {
      idx <- (j + 1):p; v <- A[idx, j]
      if (j > 1) v <- v - as.numeric(L[idx, 1:(j - 1), drop = FALSE] %*% L[j, 1:(j - 1)])
      L[idx, j] <- v / L[j, j]
    }
  }
  ld
}
doe_median <- function(x) median(x)

# ---- factors and the model ------------------------------------------------------------------------------------------------
doe_factors <- function(fs) {
  if (length(fs) < 1) stop("at least one factor is required")
  if (length(fs) > length(DOE_LETTERS)) stop(sprintf("at most %d factors", length(DOE_LETTERS)))
  out <- lapply(seq_along(fs), function(i) {
    f <- fs[[i]]; nm <- as.character(f$name)
    if (length(nm) != 1 || is.na(nm) || nchar(nm) < 1) stop(sprintf("factor %d needs a name", i))
    type <- if (identical(f$type, "categorical")) "categorical" else "continuous"
    if (type == "continuous") {
      lo <- suppressWarnings(as.numeric(f$low)); hi <- suppressWarnings(as.numeric(f$high))
      if (length(lo) != 1 || length(hi) != 1 || is.na(lo) || is.na(hi)) stop(sprintf("continuous factor '%s' needs numeric low and high", nm))
      if (!(hi > lo)) stop(sprintf("factor '%s': high must be greater than low", nm))
      list(name = nm, type = type, lo = lo, hi = hi, levels = character(0), L = 0L, letter = DOE_LETTERS[i])
    } else {
      lv <- as.character(unlist(f$levels))
      if (length(lv) < 2) stop(sprintf("categorical factor '%s' needs at least two levels", nm))
      if (anyDuplicated(lv)) stop(sprintf("factor '%s' has repeated levels", nm))
      list(name = nm, type = type, lo = NA_real_, hi = NA_real_, levels = lv, L = length(lv), letter = DOE_LETTERS[i])
    }
  })
  nms <- vapply(out, function(x) x$name, "")
  if (anyDuplicated(nms)) stop("factor names must be unique")
  out
}
doe_factor_out <- function(F) lapply(F, function(f) list(name = f$name, type = f$type, low = if (f$type == "continuous") f$lo else NULL,
  high = if (f$type == "continuous") f$hi else NULL, levels = dA(f$levels), letter = f$letter))
doe_default_terms <- function(F, type) {
  nm <- vapply(F, function(f) f$name, ""); k <- length(nm)
  mains <- lapply(nm, function(x) x)
  if (type == "main") return(mains)
  if (type == "interactions" || type == "quadratic") {
    out <- mains
    if (k >= 2) for (c in combn(k, 2, simplify = FALSE)) out[[length(out) + 1]] <- nm[c]
    if (type == "quadratic") for (f in F) if (f$type == "continuous") out[[length(out) + 1]] <- c(f$name, f$name)
    return(out)
  }
  if (type == "full_factorial") {
    if (k > 8) stop("a full factorial model with more than 8 factors has too many terms; list the terms instead")
    out <- mains
    if (k >= 2) for (m in 2:k) for (c in combn(k, m, simplify = FALSE)) out[[length(out) + 1]] <- nm[c]
    return(out)
  }
  stop(sprintf("unknown model_type '%s'; use main, interactions, quadratic or full_factorial", type))
}
doe_terms <- function(F, args) {
  if (!is.null(args$terms) && length(args$terms) > 0) {
    terms <- lapply(args$terms, function(t) as.character(unlist(t)))
    nm <- vapply(F, function(f) f$name, "")
    for (t in terms) for (x in t) if (!(x %in% nm)) stop(sprintf("unknown factor '%s' in the model terms", x))
    for (t in terms) if (length(t) == 2 && t[1] == t[2]) { f <- F[[match(t[1], nm)]]; if (f$type != "continuous") stop(sprintf("'%s' is categorical and cannot have a quadratic term", t[1])) }
    return(terms)
  }
  doe_default_terms(F, if (is.null(args$model_type)) "main" else as.character(args$model_type))
}
doe_pieces <- function(fi, fidx) {
  if (fi$type == "continuous") list(list(label = fi$name, f = fidx, kind = "c", lev = 0L, nlev = 0L))
  else lapply(seq_len(fi$L - 1), function(l) list(label = paste0(fi$name, "[", fi$levels[l], "]"), f = fidx, kind = "n", lev = l, nlev = fi$L))
}
doe_columns <- function(F, terms) {
  idx <- seq_along(F); names(idx) <- vapply(F, function(f) f$name, "")
  cols <- list(list(label = "Intercept", parts = list(), term = 0L))
  for (ti in seq_along(terms)) {
    t <- terms[[ti]]
    pcs <- lapply(t, function(nm) doe_pieces(F[[idx[[nm]]]], idx[[nm]]))
    counts <- vapply(pcs, length, integer(1)); total <- prod(counts)
    for (m in seq_len(total) - 1L) {
      rem <- m; lab <- character(0); ps <- list()
      for (k in seq_along(t)) { ix <- rem %% counts[k] + 1L; rem <- rem %/% counts[k]; pc <- pcs[[k]][[ix]]; lab <- c(lab, pc$label); ps[[k]] <- pc }
      cols[[length(cols) + 1]] <- list(label = paste(lab, collapse = "*"), parts = ps, term = ti)
    }
  }
  cols
}
doe_value <- function(parts, z) {
  v <- 1
  for (pt in parts) { s <- z[pt$f]; v <- v * (if (pt$kind == "c") s else if (s == pt$lev) 1 else if (s == pt$nlev) -1 else 0) }
  v
}
doe_row <- function(cols, z) vapply(cols, function(cl) doe_value(cl$parts, z), numeric(1))
doe_xmat <- function(cols, Z) {
  X <- matrix(0, nrow(Z), length(cols))
  for (i in seq_len(nrow(Z))) X[i, ] <- doe_row(cols, Z[i, ])
  X
}
doe_parts_out <- function(cols) lapply(cols, function(cl) lapply(cl$parts, function(pt) list(f = pt$f, kind = pt$kind, lev = pt$lev, nlev = pt$nlev)))

# ---- designs --------------------------------------------------------------------------------------------------------------
doe_symdiff <- function(a, b) sort(c(setdiff(a, b), setdiff(b, a)))
doe_ff_gens <- function(key) lapply(DOE_FF[[key]], function(s) {
  parts <- strsplit(s, "=")[[1]]
  list(gen = match(parts[1], DOE_LETTERS), word = match(strsplit(parts[2], "")[[1]], DOE_LETTERS))
})
doe_defining <- function(gens) {
  words <- lapply(gens, function(g) sort(c(g$gen, g$word))); p <- length(words); out <- list()
  for (m in seq_len(2^p - 1)) {
    s <- integer(0)
    for (j in seq_len(p)) if (bitwAnd(m, 2^(j - 1)) > 0) s <- doe_symdiff(s, words[[j]])
    out[[length(out) + 1]] <- s
  }
  out
}
doe_resolution <- function(gens) min(vapply(doe_defining(gens), length, integer(1)))
doe_word <- function(w) paste(DOE_LETTERS[w], collapse = "")
doe_ff_pick <- function(k, p, res) {
  av <- sort(as.integer(sub(paste0("^", k, "_"), "", grep(paste0("^", k, "_"), names(DOE_FF), value = TRUE))))
  if (!length(av)) stop(sprintf("no standard fractional factorial for %d factors; the tables cover 3 to 11 factors", k))
  if (!is.null(p)) {
    if (!(p %in% av)) stop(sprintf("no standard 2^(%d-%d) design in the table; fractions available for %d factors: %s", k, p, k, paste(av, collapse = ", ")))
    return(p)
  }
  rs <- vapply(av, function(pp) doe_resolution(doe_ff_gens(paste0(k, "_", pp))), numeric(1))
  ok <- which(rs >= res)
  if (length(ok)) return(av[max(ok)])
  av[max(which(rs == max(rs)))]
}
doe_base_signs <- function(nb) {
  N <- 2^nb; S <- matrix(0, N, nb)
  for (j in seq_len(nb)) S[, j] <- ifelse(((seq_len(N) - 1) %/% 2^(j - 1)) %% 2 == 0, -1, 1)
  S
}
doe_ff_signs <- function(k, p) {
  gens <- doe_ff_gens(paste0(k, "_", p)); nb <- k - p
  B <- doe_base_signs(nb); S <- cbind(B, matrix(0, nrow(B), p))
  for (j in seq_along(gens)) { g <- gens[[j]]; v <- rep(1, nrow(B)); for (w in g$word) v <- v * B[, w]; S[, g$gen] <- v }
  list(S = S, gens = gens, base = B)
}
doe_alias_list <- function(k, words) {
  effects <- lapply(seq_len(k), function(i) i)
  if (k >= 2) for (c in combn(k, 2, simplify = FALSE)) effects[[length(effects) + 1]] <- c
  seen <- character(0); out <- list()
  for (e in effects) {
    key <- doe_word(e); if (key %in% seen) next
    mem <- lapply(words, function(w) doe_symdiff(e, w))
    ks <- vapply(mem, doe_word, ""); ln <- vapply(mem, length, integer(1))
    o <- order(ln, ks, method = "radix"); ks <- ks[o]
    seen <- c(seen, key, ks)
    out[[length(out) + 1]] <- list(effect = key, aliases = dA(head(ks, 8)), n_aliases = length(ks))
  }
  out
}
doe_chi9 <- function() {   # squares of GF(9) = GF(3)[i], elements 3*a + b for a + b*i
  mul <- function(x, y) c((x[1] * y[1] - x[2] * y[2] + 9) %% 3, (x[1] * y[2] + x[2] * y[1]) %% 3)
  sq <- character(0)
  for (a in 0:2) for (b in 0:2) if (a != 0 || b != 0) sq <- c(sq, paste(mul(c(a, b), c(a, b)), collapse = ","))
  C <- matrix(0, 10, 10)
  for (j in 2:10) { C[1, j] <- 1; C[j, 1] <- 1 }
  for (i in 0:8) for (j in 0:8) {
    d <- c((i %/% 3 - j %/% 3) %% 3, (i %% 3 - j %% 3) %% 3)
    C[i + 2, j + 2] <- if (d[1] == 0 && d[2] == 0) 0 else if (paste(d, collapse = ",") %in% sq) 1 else -1
  }
  C
}
doe_paley <- function(q) {   # Paley conference matrix of order q + 1 (q prime, q = 3 mod 4 skew, q = 1 mod 4 symmetric)
  sq <- (seq_len(q - 1)^2) %% q; n <- q + 1; C <- matrix(0, n, n); eps <- if (q %% 4 == 1) 1 else -1
  for (j in 2:n) { C[1, j] <- 1; C[j, 1] <- eps }
  for (i in 0:(q - 1)) for (j in 0:(q - 1)) { z <- (i - j) %% q; C[i + 2, j + 2] <- if (z == 0) 0 else if (z %in% sq) 1 else -1 }
  C
}
doe_conference <- function(n) {
  if (n == 4) doe_paley(3) else if (n == 6) doe_paley(5) else if (n == 8) doe_paley(7) else if (n == 10) doe_chi9() else if (n == 12) doe_paley(11)
  else stop("no conference matrix of that order")
}
doe_blocks_check <- function(blocks, type, reps) {
  if (blocks > 1 && !(type %in% c("full", "fractional") && blocks == 2) && blocks != reps)
    stop("blocks: use 2 blocks with a two-level full or fractional factorial (the highest interaction is confounded with blocks), or set blocks equal to replicates")
}

# The base runs of a classical design as sign/code rows plus point types and notes. Codes: -1/+1 (or 0, +/-alpha) for
# two-level and response surface designs; level numbers for a multilevel full factorial.
doe_base <- function(type, F, a) {
  k <- length(F); isc <- vapply(F, function(f) f$type == "continuous", logical(1)); notes <- character(0)
  res <- list(resolution = NULL, generators = list(), defining = list(), alpha = NULL, label = "", alias = list(), blockcol = NULL)
  if (type == "full") {
    L <- vapply(F, function(f) if (f$type == "continuous") 2L else as.integer(f$L), integer(1)); N <- prod(L)
    if (N > 4096) stop("the full factorial would have more than 4096 runs")
    Z <- matrix(0, N, k)
    for (j in seq_len(k)) { v <- ((seq_len(N) - 1) %/% prod(L[seq_len(j - 1)])) %% L[j]; Z[, j] <- if (isc[j]) ifelse(v == 0, -1, 1) else v + 1 }
    res$label <- if (all(L == 2)) sprintf("2^%d full factorial", k) else sprintf("full factorial (%s)", paste(L, collapse = " x "))
    if (a$blocks == 2) {
      if (!all(L == 2) || k < 3) stop("2 blocks need a two-level full factorial with at least 3 factors")
      S <- Z; for (j in seq_len(k)) if (!isc[j]) S[, j] <- ifelse(Z[, j] > 1.5, 1, -1)
      res$blockcol <- apply(S, 1, prod)
      notes <- c(notes, sprintf("Blocks confound the %d-factor interaction %s", k, paste(vapply(F, function(f) f$letter, ""), collapse = "")))
    }
    res$Z <- Z; res$pt <- rep("factorial", N)
  } else if (type == "fractional") {
    if (!all(vapply(F, function(f) f$type == "continuous" || f$L == 2, logical(1)))) stop("fractional factorial designs need two-level factors (categorical factors with exactly two levels are fine)")
    p <- doe_ff_pick(k, a$fraction, a$resolution)
    ff <- doe_ff_signs(k, p); defs <- doe_defining(ff$gens); r <- min(vapply(defs, length, integer(1)))
    Z <- ff$S; N <- nrow(Z)
    res$label <- sprintf("2^(%d-%d) fractional factorial, resolution %s", k, p, DOE_ROMAN[r])
    res$resolution <- r; res$generators <- dA(vapply(ff$gens, function(g) paste0(DOE_LETTERS[g$gen], "=", doe_word(g$word)), ""))
    res$defining <- dA(vapply(defs, doe_word, "")); res$alias <- doe_alias_list(k, defs)
    if (a$blocks == 2) {
      if (k - p < 3) stop("2 blocks need at least 3 base factors")
      res$blockcol <- apply(ff$base, 1, prod)
      notes <- c(notes, sprintf("Blocks confound the interaction of the base factors %s", paste(DOE_LETTERS[seq_len(k - p)], collapse = "")))
    }
    for (j in seq_len(k)) if (!isc[j]) Z[, j] <- ifelse(Z[, j] < 0, 1, 2)
    res$Z <- Z; res$pt <- rep("factorial", N)
  } else if (type == "plackett_burman") {
    if (!all(vapply(F, function(f) f$type == "continuous" || f$L == 2, logical(1)))) stop("Plackett-Burman designs need two-level factors")
    N <- if (!is.null(a$runs)) a$runs else c(12, 20, 24)[min(which(c(11, 19, 23) >= k))]
    if (is.na(N) || !(N %in% c(12, 20, 24))) stop("Plackett-Burman designs have 12, 20 or 24 runs")
    if (k > N - 1) stop(sprintf("a %d-run Plackett-Burman design has at most %d factors", N, N - 1))
    g <- ifelse(strsplit(DOE_PB[[as.character(N)]], "")[[1]] == "+", 1, -1); m <- N - 1
    S <- matrix(0, N, m)
    for (i in 0:(m - 1)) for (j in 0:(m - 1)) S[i + 1, j + 1] <- g[((j - i) %% m) + 1]
    S[N, ] <- -1
    Z <- S[, seq_len(k), drop = FALSE]
    for (j in seq_len(k)) if (!isc[j]) Z[, j] <- ifelse(Z[, j] < 0, 1, 2)
    res$label <- sprintf("Plackett-Burman %d runs", N); res$resolution <- 3; res$Z <- Z; res$pt <- rep("factorial", N)
  } else if (type == "box_behnken") {
    if (!all(isc)) stop("Box-Behnken designs need continuous factors")
    if (k < 3 || k > 7) stop("Box-Behnken designs are available for 3 to 7 factors")
    blocks <- if (k <= 5) combn(k, 2, simplify = FALSE) else if (k == 6) lapply(0:5, function(i) (c(0, 1, 3) + i) %% 6 + 1) else lapply(0:6, function(i) (c(0, 1, 3) + i) %% 7 + 1)
    sz <- length(blocks[[1]]); sg <- doe_base_signs(sz); rows <- list()
    for (b in blocks) for (r in seq_len(nrow(sg))) { z <- numeric(k); z[b] <- sg[r, ]; rows[[length(rows) + 1]] <- z }
    Z <- do.call(rbind, rows); N <- nrow(Z)
    res$label <- sprintf("Box-Behnken, %d factors", k); res$Z <- Z; res$pt <- rep("factorial", N)
  } else if (type == "ccd") {
    if (!all(isc)) stop("central composite designs need continuous factors")
    if (k < 2 || k > 8) stop("central composite designs are available for 2 to 8 factors")
    if (k <= 4) { S <- doe_base_signs(k); frac <- "" }
    else { p <- c("5" = 1, "6" = 1, "7" = 1, "8" = 2)[[as.character(k)]]; S <- doe_ff_signs(k, p)$S; frac <- sprintf(" with a 2^(%d-%d) factorial portion", k, p) }
    nF <- nrow(S); alpha <- if (identical(a$ccd_alpha, "rotatable")) nF^(1 / 4) else if (is.numeric(a$ccd_alpha)) a$ccd_alpha else 1
    ax <- matrix(0, 2 * k, k); for (j in seq_len(k)) { ax[2 * j - 1, j] <- -alpha; ax[2 * j, j] <- alpha }
    Z <- rbind(S, ax); N <- nrow(Z)
    res$label <- sprintf("Central composite, %d factors, %s alpha = %s%s", k, if (identical(a$ccd_alpha, "rotatable")) "rotatable" else if (is.numeric(a$ccd_alpha)) "custom" else "face-centered", trimws(formatC(alpha, digits = 6, format = "g")), frac)
    res$alpha <- alpha; res$Z <- Z; res$pt <- c(rep("factorial", nF), rep("axial", 2 * k))
    if (alpha > 1) notes <- c(notes, "Axial points lie outside the low-high range of the factors (alpha above 1)")
  } else if (type == "dsd") {
    if (!all(isc)) stop("definitive screening designs need continuous factors")
    if (k < 4 || k > 12) stop("definitive screening designs are built for 4 to 12 factors")
    n <- if (k %% 2 == 0) k else k + 1; C <- doe_conference(n)[, seq_len(k), drop = FALSE]
    Z <- rbind(C, -C, rep(0, k)); N <- nrow(Z)
    res$label <- sprintf("Definitive screening design, %d factors (conference matrix of order %d)", k, n)
    res$Z <- Z; res$pt <- c(rep("fold", 2 * n), "center")
    if (k < 6) notes <- c(notes, "With fewer than 6 factors a definitive screening design leaves few or no error degrees of freedom; add runs or center points")
  } else stop(sprintf("unknown design type '%s'", type))
  res$notes <- notes
  res
}

doe_dopt <- function(F, cols, n, rng, starts, maxpass) {
  k <- length(F); p <- length(cols)
  levs <- doe_candidates(F, cols)$levs
  best <- NULL; bestld <- -Inf; sdeff <- numeric(starts); bests <- 0L
  for (s in seq_len(starts)) {
    Z <- matrix(0, n, k)
    for (i in seq_len(n)) for (f in seq_len(k)) { lv <- levs[[f]]; Z[i, f] <- lv[floor(rng() * length(lv)) + 1] }
    X <- doe_xmat(cols, Z); G <- crossprod(X); ld0 <- doe_logdet(G)
    sdeff[s] <- if (is.finite(ld0)) 100 * exp(ld0 / p) / n else 0
    Ar <- G + diag(1e-6, p); M <- solve(Ar)
    for (pass in seq_len(maxpass)) {
      improved <- FALSE
      for (i in seq_len(n)) for (f in seq_len(k)) {
        x0 <- X[i, ]; q0 <- sum(x0 * as.numeric(M %*% x0)); bestr <- 1; bl <- NA; bx <- NULL
        for (l in levs[[f]]) {
          if (l == Z[i, f]) next
          z1 <- Z[i, ]; z1[f] <- l; x1 <- doe_row(cols, z1); Mx1 <- as.numeric(M %*% x1)
          ratio <- (1 + sum(x1 * Mx1)) * (1 - q0) + sum(x0 * Mx1)^2
          if (ratio > bestr * (1 + 1e-9)) { bestr <- ratio; bl <- l; bx <- x1 }
        }
        if (!is.na(bl)) { Z[i, f] <- bl; Ar <- Ar - tcrossprod(x0) + tcrossprod(bx); X[i, ] <- bx; M <- solve(Ar); improved <- TRUE }
      }
      if (!improved) break
    }
    ld <- doe_logdet(crossprod(X))
    if (is.finite(ld) && (is.null(best) || ld > bestld + 1e-9 * max(1, abs(bestld)))) { best <- Z; bestld <- ld; bests <- s }
  }
  if (is.null(best)) stop("no nonsingular design was found; allow more runs or simplify the model")
  list(Z = best, logdet = bestld, d_eff = 100 * exp(bestld / p) / n, start_d_eff = sdeff, best_start = bests)
}

doe_actual <- function(F, Z) {
  lapply(seq_len(nrow(Z)), function(i) lapply(seq_along(F), function(j) {
    f <- F[[j]]
    if (f$type == "continuous") (f$lo + f$hi) / 2 + Z[i, j] * (f$hi - f$lo) / 2 else f$levels[Z[i, j]]
  }))
}

doe_make <- function(args) {
  F <- doe_factors(args$factors); k <- length(F)
  type <- if (is.null(args$design)) "full" else as.character(args$design)
  nz <- function(x, d) if (is.null(x)) d else x
  a <- list(blocks = nz(args$blocks, 1), fraction = args$fraction, resolution = nz(args$resolution, 4), runs = args$runs, ccd_alpha = args$ccd_alpha)
  reps <- nz(args$replicates, 1); randomize <- !identical(args$randomize, FALSE); seed <- nz(args$seed, 1234)
  if (reps < 1 || reps != floor(reps)) stop("replicates must be a whole number of at least 1")
  if (a$blocks < 1 || a$blocks != floor(a$blocks)) stop("blocks must be a whole number of at least 1")
  centers <- nz(args$center_points, if (type %in% c("box_behnken", "ccd")) 3 else 0)
  if (centers < 0 || centers != floor(centers)) stop("center_points must be a whole number, 0 or more")
  if (a$blocks > 1) doe_blocks_check(a$blocks, type, reps)
  rng <- doe_rng(seed); out <- list()
  terms <- NULL; dopt <- NULL
  if (type == "d_optimal") {
    if (a$blocks > 1) stop("blocks are not available for D-optimal designs")
    terms <- doe_terms(F, args); cols <- doe_columns(F, terms); p <- length(cols)
    n <- if (is.null(a$runs)) p + max(2, ceiling(p / 4)) else a$runs
    if (n != floor(n) || n < p) stop(sprintf("runs (%s) must be at least the number of model parameters (%d)", format(n), p))
    if (n > 500) stop("at most 500 runs")
    starts <- nz(args$starts, 8); dopt <- doe_dopt(F, cols, n, rng, starts, 30)
    Z <- dopt$Z; pt <- rep("optimal", n); label <- sprintf("Custom D-optimal, %d runs for %d parameters", n, p)
    base <- list(resolution = NULL, generators = list(), defining = list(), alpha = NULL, alias = list(), blockcol = NULL, notes = character(0))
    block <- rep(1, n)
  } else {
    base <- doe_base(type, F, a); Z <- base$Z; pt <- base$pt; label <- base$label
    if (centers > 0 && !all(vapply(F, function(f) f$type == "continuous", logical(1)))) stop("center points need continuous factors")
    nb <- nrow(Z)
    if (reps > 1) { Z <- do.call(rbind, rep(list(Z), reps)); pt <- rep(pt, reps) }
    block <- rep(1, nrow(Z))
    if (a$blocks == 2 && !is.null(base$blockcol)) block <- rep(ifelse(base$blockcol > 0, 2, 1), reps)
    else if (a$blocks > 1) block <- rep(seq_len(reps), each = nb)
    if (centers > 0) {
      Zc <- matrix(0, centers, k)
      for (j in seq_len(k)) if (F[[j]]$type == "categorical") Zc[, j] <- 1
      Z <- rbind(Z, Zc); pt <- c(pt, rep("center", centers)); block <- c(block, ((seq_len(centers) - 1) %% a$blocks) + 1)
    }
  }
  N <- nrow(Z); std <- seq_len(N)
  ord <- if (randomize) {
    o <- integer(0)
    for (b in sort(unique(block))) { ix <- which(block == b); o <- c(o, ix[doe_shuffle(length(ix), rng)]) }
    o
  } else if (a$blocks > 1) order(block, std) else std
  Z <- Z[ord, , drop = FALSE]; pt <- pt[ord]; block <- block[ord]; std <- std[ord]
  if (is.null(terms)) terms <- doe_default_terms(F, "main")
  out <- list(mode = "design", design = type, label = label, k = k, n = N, base_runs = N - centers, center_points = centers, replicates = reps, blocks = a$blocks,
    randomized = randomize, seed = seed, resolution = base$resolution, resolution_label = if (is.null(base$resolution)) NULL else DOE_ROMAN[base$resolution],
    generators = base$generators, defining = base$defining, alpha = base$alpha, alias = base$alias, notes = dA(base$notes),
    factors = doe_factor_out(F), columns = dA(vapply(F, function(f) f$name, "")), run = dA(seq_len(N)), std_order = dA(std), point_type = dA(pt),
    block = if (a$blocks > 1) dA(block) else NULL, coded = doe_rows(Z), actual = doe_actual(F, Z))
  if (!is.null(dopt)) {
    out$terms <- dA(vapply(terms, function(t) paste(t, collapse = "*"), "")); out$params <- length(doe_columns(F, terms))
    out$log_det <- dopt$logdet; out$d_efficiency <- dopt$d_eff; out$start_d_efficiency <- dA(dopt$start_d_eff); out$best_start <- dopt$best_start
  }
  out
}

# ---- evaluate -------------------------------------------------------------------------------------------------------------
# Noncentral F by the Poisson mixture of incomplete betas (used for terms with more than one column).
doe_pnf <- function(f, df1, df2, lambda) {
  x <- df1 * f / (df1 * f + df2); h <- lambda / 2; w <- exp(-h); tot <- 0
  for (j in 0:5000) {
    tot <- tot + w * pbeta(x, df1 / 2 + j, df2 / 2)
    w <- w * h / (j + 1)
    if (j > h && w < 1e-18) break
  }
  min(tot, 1)
}
doe_qint <- function(v, probs) {   # type 7 quantiles of a sorted vector
  N <- length(v)
  vapply(probs, function(p) { h <- (N - 1) * p; lo <- floor(h); fr <- h - lo; if (lo + 2 > N) v[N] else v[lo + 1] + fr * (v[lo + 2] - v[lo + 1]) }, numeric(1))
}
doe_candidates <- function(F, cols) {
  k <- length(F)
  levs <- lapply(seq_len(k), function(i) if (F[[i]]$type == "categorical") seq_len(F[[i]]$L) else if (any(vapply(cols, function(cl) length(cl$parts) == 2 && cl$parts[[1]]$f == i && cl$parts[[2]]$f == i && cl$parts[[1]]$kind == "c", logical(1)))) c(-1, 0, 1) else c(-1, 1))
  counts <- vapply(levs, length, integer(1)); total <- prod(counts)
  list(levs = levs, counts = counts, total = total)
}
doe_evaluate <- function(F, Z, terms, args) {
  n <- nrow(Z); cols <- doe_columns(F, terms); p <- length(cols); X <- doe_xmat(cols, Z); G <- crossprod(X)
  ld <- doe_logdet(G)
  if (!is.finite(ld)) stop("the model matrix is singular for this design: some terms cannot be estimated separately (aliased or too few runs)")
  M <- doe_inv(G); labels <- vapply(cols, function(cl) cl$label, "")
  alpha <- if (is.null(args$alpha)) 0.05 else args$alpha; delta <- if (is.null(args$anticipated)) 1 else args$anticipated
  nt <- length(terms); dfe <- n - p
  # correlation of the model columns (intercept left out)
  Xs <- X[, -1, drop = FALSE]; q <- ncol(Xs)
  cm <- matrix(NA_real_, q, q)
  if (q > 0) {
    ctr <- sweep(Xs, 2, colMeans(Xs)); ss <- colSums(ctr^2)
    for (i in seq_len(q)) for (j in seq_len(q)) cm[i, j] <- if (ss[i] > 1e-12 && ss[j] > 1e-12) doe_snap(sum(ctr[, i] * ctr[, j]) / sqrt(ss[i] * ss[j])) else NA_real_
  }
  # power per term (anticipated coefficient delta in standard deviations of the error)
  tl <- vapply(terms, function(t) paste(t, collapse = "*"), ""); pw <- list()
  tix <- vapply(cols, function(cl) cl$term, integer(1))
  for (ti in seq_len(nt)) {
    S <- which(tix == ti); df1 <- length(S)
    pwr <- NULL; ncp <- NULL
    if (dfe >= 1) {
      if (df1 == 1) {
        ncp <- delta / sqrt(M[S, S]); tc <- qt(1 - alpha / 2, dfe)
        pwr <- pt(tc, dfe, ncp = ncp, lower.tail = FALSE) + pt(-tc, dfe, ncp = ncp)
      } else {
        Bi <- doe_inv(M[S, S, drop = FALSE]); lam <- delta^2 * sum(Bi); fc <- qf(1 - alpha, df1, dfe)
        ncp <- lam; pwr <- 1 - doe_pnf(fc, df1, dfe, lam)
      }
    }
    pw[[ti]] <- list(term = tl[ti], df = df1, ncp = ncp, power = pwr, rel_std_error = if (df1 == 1) sqrt(M[S, S]) else NULL)
  }
  # fraction of design space: relative prediction variance over a seeded uniform sample of the (coded) space
  rng <- doe_rng(if (is.null(args$seed)) 1234 else args$seed); N <- if (is.null(args$fds_samples)) 1000 else args$fds_samples; k <- length(F)
  vs <- numeric(N)
  for (i in seq_len(N)) {
    z <- numeric(k)
    for (f in seq_len(k)) { u <- rng(); z[f] <- if (F[[f]]$type == "continuous") -1 + 2 * u else floor(u * F[[f]]$L) + 1 }
    x <- doe_row(cols, z); vs[i] <- sum(x * as.numeric(M %*% x))
  }
  probs <- (0:100) / 100; fds <- doe_qint(sort(vs), probs)
  cand <- doe_candidates(F, cols); gbasis <- "candidates"
  if (cand$total <= 5000) {
    mx <- 0
    for (m in seq_len(cand$total) - 1) {
      rem <- m; z <- numeric(k)
      for (f in seq_len(k)) { z[f] <- cand$levs[[f]][rem %% cand$counts[f] + 1]; rem <- rem %/% cand$counts[f] }
      x <- doe_row(cols, z); v <- sum(x * as.numeric(M %*% x)); if (v > mx) mx <- v
    }
  } else { mx <- max(vs); gbasis <- "sample" }
  # alias matrix: model columns against the two-factor interactions the model leaves out
  nm <- vapply(F, function(f) f$name, ""); have <- vapply(terms, function(t) paste(sort(t), collapse = "\r"), "")
  om <- list()
  if (k >= 2) for (c in combn(k, 2, simplify = FALSE)) { t <- nm[c]; if (!(paste(sort(t), collapse = "\r") %in% have)) om[[length(om) + 1]] <- t }
  alias <- list(rows = dA(labels), cols = list(), matrix = list())
  if (length(om)) {
    oc <- doe_columns(F, om); X2 <- doe_xmat(oc, Z)[, -1, drop = FALSE]
    A <- doe_snap(M %*% crossprod(X, X2))
    alias$cols <- dA(vapply(oc[-1], function(cl) cl$label, "")); alias$matrix <- doe_rows(A)
  }
  list(mode = "evaluate", n = n, p = p, error_df = dfe, factors = doe_factor_out(F), terms = dA(tl), columns = dA(labels), alpha = alpha, anticipated = delta,
    correlation = list(names = dA(labels[-1]), matrix = doe_rows(cm)), power = pw,
    fds = list(probs = dA(probs), quantiles = dA(fds), samples = N, seed = if (is.null(args$seed)) 1234 else args$seed, max = max(vs), median = doe_qint(sort(vs), 0.5), mean = mean(vs)),
    log_det = ld, d_efficiency = 100 * exp(ld / p) / n, g_efficiency = min(100, 100 * p / (n * mx)), max_prediction_variance = mx, g_basis = gbasis,
    alias = alias)
}

# ---- analyze --------------------------------------------------------------------------------------------------------------
doe_infer <- function(cols, args) {
  fs <- args$factors; nm <- vapply(fs, function(f) as.character(f$name), "")
  out <- lapply(seq_along(fs), function(i) {
    f <- fs[[i]]; v <- cols[[nm[i]]]
    if (is.null(v)) stop(sprintf("unknown column '%s'", nm[i]))
    type <- if (identical(f$type, "categorical")) "categorical" else if (identical(f$type, "continuous")) "continuous" else col_type(v)
    type <- if (type == "nominal") "categorical" else type
    if (type == "continuous") {
      x <- num(v); x <- x[!is.na(x)]
      if (is.null(f$low) || is.null(f$high)) { f$low <- min(x); f$high <- max(x) }
      if (length(x) && !(f$high > f$low)) stop(sprintf("factor '%s' does not vary", nm[i]))
      list(name = nm[i], type = "continuous", low = f$low, high = f$high)
    } else {
      lv <- if (is.null(f$levels) || length(f$levels) == 0) { s <- chr(v); s <- s[!is.na(s)]; u <- unique(s); nn <- suppressWarnings(as.numeric(u)); if (length(u) && !any(is.na(nn))) u[order(nn)] else sort(u, method = "radix") } else as.character(unlist(f$levels))
      list(name = nm[i], type = "categorical", levels = dA(lv))
    }
  })
  out
}
doe_codes <- function(F, cols) {
  n <- length(cols[[F[[1]]$name]]); Z <- matrix(NA_real_, n, length(F))
  for (j in seq_along(F)) {
    f <- F[[j]]; v <- cols[[f$name]]
    if (is.null(v)) stop(sprintf("unknown column '%s'", f$name))
    if (f$type == "continuous") { x <- num(v); Z[, j] <- (x - (f$lo + f$hi) / 2) / ((f$hi - f$lo) / 2) }
    else { s <- chr(v); Z[, j] <- match(s, f$levels) }
  }
  Z
}
doe_dfun <- function(goal, y, lo, hi, tg) {
  cl <- function(v) min(1, max(0, v))
  if (goal == "minimize") { if (hi > lo) cl((hi - y) / (hi - lo)) else 1 }
  else if (goal == "match") {
    left <- if (tg > lo) cl((y - lo) / (tg - lo)) else 1; right <- if (hi > tg) cl((hi - y) / (hi - tg)) else 1
    if (y <= tg) left else right
  } else { if (hi > lo) cl((y - lo) / (hi - lo)) else 1 }
}
doe_overall <- function(d) if (any(d <= 0)) 0 else prod(d)^(1 / length(d))
doe_predict <- function(cols, beta, z) sum(doe_row(cols, z) * beta)

op_doe <- function(cols, args) {
  mode <- if (is.null(args$mode)) "design" else as.character(args$mode)
  if (mode == "design") return(doe_make(args))
  if (mode == "evaluate") {
    if (!is.null(args$design)) {   # a built design: build it, then evaluate its coded columns
      d <- doe_make(args); F <- doe_factors(args$factors)
      Z <- do.call(rbind, lapply(d$coded, function(r) as.numeric(unlist(r))))
    } else { fs <- doe_infer(cols, args); F <- doe_factors(fs); Z <- doe_codes(F, cols); Z <- Z[stats::complete.cases(Z), , drop = FALSE] }
    if (nrow(Z) < 2) stop("the design needs at least 2 complete runs")
    terms <- doe_terms(F, args)
    r <- doe_evaluate(F, Z, terms, args)
    return(r)
  }
  if (mode != "analyze") stop(sprintf("unknown mode '%s'; use design, evaluate or analyze", mode))
  fs <- doe_infer(cols, args); F <- doe_factors(fs); k <- length(F); terms <- doe_terms(F, args)
  rs <- args$responses; if (length(rs) < 1) stop("at least one response is required")
  ynames <- vapply(rs, function(r) as.character(r$name), "")
  for (y in ynames) if (is.null(cols[[y]])) stop(sprintf("unknown column '%s'", y))
  Zall <- doe_codes(F, cols); dcols <- doe_columns(F, terms); p <- length(dcols); labels <- vapply(dcols, function(cl) cl$label, ""); tix <- vapply(dcols, function(cl) cl$term, integer(1))
  conf <- if (is.null(args$confidence)) 0.95 else args$confidence
  reports <- list(); ybar <- list(); covs <- list()
  for (ri in seq_along(rs)) {
    y <- num(cols[[ynames[ri]]]); ok <- stats::complete.cases(Zall) & !is.na(y); rows <- which(ok)
    n <- length(rows); if (n < 3) stop(sprintf("response '%s' has fewer than 3 complete runs", ynames[ri]))
    Z <- Zall[rows, , drop = FALSE]; yy <- y[rows]; X <- doe_xmat(dcols, Z)
    fit <- doe_lsq(X); r <- fit$r; qty <- as.numeric(crossprod(fit$Q, yy)); b <- doe_backsolve(fit$R, qty)
    beta <- numeric(p); beta[fit$keep] <- b; fitted <- as.numeric(fit$Q %*% qty); resid <- yy - fitted
    sse <- sum(resid^2); sst <- sum((yy - mean(yy))^2); dfe <- n - r; dfm <- r - 1L
    mse <- if (dfe > 0) sse / dfe else NA_real_; rmse <- sqrt(mse)
    Ri <- doe_rinv(fit$R); C <- Ri %*% t(Ri); kp <- which(fit$keep)
    rsq <- if (sst > 0) 1 - sse / sst else NA_real_
    rsqa <- if (dfe > 0 && sst > 0) 1 - (1 - rsq) * (n - 1) / dfe else NA_real_
    ssm <- sst - sse; fr <- if (dfe > 0 && dfm > 0) (ssm / dfm) / mse else NA_real_
    anova <- list(list(source = "Model", df = dfm, ss = ssm, ms = if (dfm > 0) ssm / dfm else NA_real_, f_ratio = fr, prob_f = if (is.na(fr)) NA_real_ else pf(fr, dfm, dfe, lower.tail = FALSE)),
                  list(source = "Error", df = dfe, ss = sse, ms = mse), list(source = "C. Total", df = n - 1L, ss = sst))
    pe <- lapply(seq_len(p), function(j) {
      if (!fit$keep[j]) return(list(term = labels[j], estimate = 0, std_error = NA_real_, t_ratio = NA_real_, prob_t = NA_real_, biased = TRUE, term_index = tix[j]))
      pos <- match(j, kp); se <- if (dfe > 0) sqrt(mse * C[pos, pos]) else NA_real_; tr <- beta[j] / se
      list(term = labels[j], estimate = beta[j], std_error = se, t_ratio = tr, prob_t = if (is.na(tr)) NA_real_ else 2 * pt(abs(tr), dfe, lower.tail = FALSE), biased = FALSE, term_index = tix[j])
    })
    et <- lapply(seq_along(terms), function(ti) {
      S <- which(tix == ti & fit$keep); df1 <- length(S); nmT <- paste(terms[[ti]], collapse = "*")
      if (df1 == 0) return(list(term = nmT, df = 0L, ss = NA_real_, f_ratio = NA_real_, prob_f = NA_real_))
      pos <- match(S, kp); Bi <- doe_inv(C[pos, pos, drop = FALSE]); bs <- beta[S]
      ss <- sum(bs * as.numeric(Bi %*% bs)); f <- if (dfe > 0) (ss / df1) / mse else NA_real_
      list(term = nmT, df = df1, ss = ss, f_ratio = f, prob_f = if (is.na(f)) NA_real_ else pf(f, df1, dfe, lower.tail = FALSE))
    })
    # scaled (coded) estimates: Pareto and half-normal data over the non-intercept estimable columns
    js <- setdiff(kp, 1L); ab <- abs(beta[js]); m <- length(js)
    # An effect that is rounding noise next to the largest one is taken as zero, so that Lenth's pseudo standard error and the
    # order of the half-normal plot do not depend on the platform's arithmetic.
    if (m) ab[ab <= 1e-10 * max(ab)] <- 0
    key <- floor(ab * 1e9 + 0.5)
    ord <- order(-key, seq_len(m)); tot <- sum(ab)
    pareto <- lapply(seq_len(m), function(i) { j <- js[ord[i]]; list(term = labels[j], estimate = beta[j], abs = ab[ord[i]], cum = if (tot > 0) sum(ab[ord[seq_len(i)]]) / tot else NA_real_) })
    lenth <- NULL; hn <- list()
    if (m >= 3) {
      s0 <- 1.5 * median(ab); keepa <- ab[ab < 2.5 * s0]; pse <- if (length(keepa)) 1.5 * median(keepa) else s0
      d <- m / 3; me <- qt(1 - (1 - conf) / 2, d) * pse; sme <- qt((1 + conf^(1 / m)) / 2, d) * pse
      lenth <- list(pse = pse, df = d, me = me, sme = sme, s0 = s0)
      o2 <- order(key, seq_len(m))
      hn <- lapply(seq_len(m), function(i) { j <- js[o2[i]]; list(term = labels[j], abs = ab[o2[i]], estimate = beta[j], q = qnorm(0.5 + 0.5 * (i - 0.5) / m), t_pse = if (pse > 0) ab[o2[i]] / pse else NA_real_) })
    }
    cov <- matrix(0, p, p); if (dfe > 0) cov[kp, kp] <- mse * C
    tcrit <- if (dfe > 0) qt(1 - (1 - conf) / 2, dfe) else NA_real_
    reports[[ri]] <- list(y = ynames[ri], n = n, rows = dA(rows - 1L),
      summary_of_fit = list(rsquare = rsq, rsquare_adj = rsqa, rmse = rmse, mean_response = mean(yy), observations = n),
      anova = anova, parameter_estimates = pe, effect_tests = et, pareto = pareto, half_normal = hn, lenth = lenth, saturated = dfe == 0,
      residuals = list(predicted = dA(fitted), residual = dA(resid)),
      model = list(beta = dA(beta), cov = doe_rows(cov), mse = mse, dfe = dfe, tcrit = tcrit, confidence = conf))
    ybar[[ri]] <- yy; covs[[ri]] <- cov
  }
  # profiler curves at the center settings, desirability and the maximizing settings by coordinate ascent
  z0 <- vapply(F, function(f) if (f$type == "continuous") 0 else 1, numeric(1))
  curve <- function(ri, f) {
    fi <- F[[f]]; mdl <- reports[[ri]]$model; beta <- unlist(mdl$beta); cv <- covs[[ri]]
    grid <- if (fi$type == "continuous") -1 + 0.05 * (0:40) else seq_len(fi$L)
    pr <- numeric(length(grid)); lo <- rep(NA_real_, length(grid)); hi <- rep(NA_real_, length(grid))
    for (g in seq_along(grid)) {
      z <- z0; z[f] <- grid[g]; x <- doe_row(dcols, z); pr[g] <- sum(x * beta)
      if (!is.na(mdl$tcrit)) { se <- sqrt(max(sum(x * as.numeric(cv %*% x)), 0)); lo[g] <- pr[g] - mdl$tcrit * se; hi[g] <- pr[g] + mdl$tcrit * se }
    }
    list(factor = fi$name, coded = dA(grid), x = dA(if (fi$type == "continuous") (fi$lo + fi$hi) / 2 + grid * (fi$hi - fi$lo) / 2 else fi$levels[grid]), pred = dA(pr), lower = dA(lo), upper = dA(hi))
  }
  for (ri in seq_along(reports)) reports[[ri]]$profiler <- lapply(seq_len(k), function(f) curve(ri, f))
  specs <- lapply(seq_along(rs), function(ri) {
    r <- rs[[ri]]; yy <- ybar[[ri]]; goal <- if (is.null(r$goal)) "maximize" else as.character(r$goal)
    if (!(goal %in% c("maximize", "minimize", "match"))) stop(sprintf("response goal must be maximize, minimize or match, not '%s'", goal))
    lo <- if (is.null(r$lower)) min(yy) else r$lower; hi <- if (is.null(r$upper)) max(yy) else r$upper
    tg <- if (is.null(r$target)) (lo + hi) / 2 else r$target
    list(y = ynames[ri], goal = goal, lower = lo, upper = hi, target = tg)
  })
  betas <- lapply(reports, function(rp) unlist(rp$model$beta))
  dall <- function(z) {
    pr <- vapply(seq_along(specs), function(i) sum(doe_row(dcols, z) * betas[[i]]), numeric(1))
    d <- vapply(seq_along(specs), function(i) doe_dfun(specs[[i]]$goal, pr[i], specs[[i]]$lower, specs[[i]]$upper, specs[[i]]$target), numeric(1))
    list(pred = pr, d = d, overall = doe_overall(d))
  }
  # start from the design run inside the cube [-1, 1] with the best desirability (the center when none is above zero)
  best <- z0; bd <- dall(z0)$overall
  isc_ <- vapply(F, function(f) f$type == "continuous", logical(1))
  for (i in seq_len(nrow(Zall))) if (!any(is.na(Zall[i, ])) && all(abs(Zall[i, isc_]) <= 1 + 1e-9)) { v <- dall(Zall[i, ])$overall; if (v > bd + 1e-12) { bd <- v; best <- Zall[i, ] } }
  z <- best; cur <- dall(z)$overall
  for (pass in 1:30) {
    imp <- FALSE
    for (f in seq_len(k)) {
      grid <- if (F[[f]]$type == "continuous") -1 + 0.02 * (0:100) else seq_len(F[[f]]$L)
      bz <- z[f]; bv <- cur
      for (g in grid) { zz <- z; zz[f] <- g; v <- dall(zz)$overall; if (v > bv + 1e-12) { bv <- v; bz <- g } }
      if (bv > cur + 1e-12) { z[f] <- bz; cur <- bv; imp <- TRUE }
    }
    if (!imp) break
  }
  fin <- dall(z); fin0 <- dall(z0)
  settings_out <- function(zz) lapply(seq_len(k), function(f) { fi <- F[[f]]; list(factor = fi$name, coded = zz[f], value = if (fi$type == "continuous") (fi$lo + fi$hi) / 2 + zz[f] * (fi$hi - fi$lo) / 2 else fi$levels[zz[f]]) })
  list(mode = "analyze", n = nrow(Zall), p = p, factors = doe_factor_out(F), terms = dA(vapply(terms, function(t) paste(t, collapse = "*"), "")), columns = dA(labels), parts = doe_parts_out(dcols),
    responses = dA(ynames), reports = reports,
    desirability = list(responses = specs, center = list(settings = settings_out(z0), predicted = dA(fin0$pred), individual = dA(fin0$d), overall = fin0$overall),
      optimum = list(settings = settings_out(z), predicted = dA(fin$pred), individual = dA(fin$d), overall = fin$overall)))
}
