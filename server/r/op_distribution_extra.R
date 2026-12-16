# Stemleaf R layer: extras for the Distribution tile (fits, tests, intervals, CDF, stem-and-leaf, shadowgram).
# One call per column. args$want lists what to compute so the base op_distribution stays fast. A soft failure
# (for example a lognormal fit on negative values) comes back as list(message = "...") inside that item, so one
# option never takes the whole report down. Function names here are new; ops.R is untouched.

# Stem-and-leaf display (our own layout; ui/kit-r.js stem() is the same algorithm in JavaScript). A row never holds two
# different stems, so within every row the leaves are in increasing order and the rows run from the smallest value to the
# largest. The leaf unit is u = 10^p and a stem is a whole number of 10u. Each value is rounded to a multiple of u (half
# away from zero); the stem is the digits above the last one and the leaf is the last digit.
# Row unit: one row per stem (leaves 0-9), two rows per stem (0-4 marked *, 5-9 marked .) or five rows per stem (0-1 *, 2-3 t,
# 4-5 f, 6-7 s, 8-9 .). The finest of these (smallest row width on the ladder 1, 2, 5, 10, 20, 50, ... times a power of ten)
# whose rows from the smallest to the largest value, empty rows included, number at most max(5, ceiling(10 log10 n)) is
# used: 17 rows for 48 values, 30 for 1000. A negative value is shown by its magnitude under a stem with a minus sign ("-0"
# for values between -1 and 0 stem units); the leaves of such a row are magnitudes in increasing order, and the rows run
# from the most negative stem down to "-0" and then from "0" up. A row with more than width - 12 leaves shows that many
# and then "+k" for the k not shown. All values equal gives one row.
stem_leaf_lines <- function(x, width = 80) {
  x <- sort(x); n <- length(x); if (n < 2) return(character(0))
  tmax <- max(5, ceiling(10 * log10(n)))
  p10 <- function(k) as.numeric(paste0("1e", k))
  cache <- list()
  scaled <- function(p) {
    key <- as.character(p)
    if (is.null(cache[[key]])) {
      q <- if (p <= 0) x * p10(-p) else x / p10(p)
      a <- floor(abs(q) + 0.5 + 1e-9)
      cache[[key]] <<- ifelse(q < 0 & a > 0, -a, a)
    }
    cache[[key]]
  }
  ord_of <- function(v, R) { m <- abs(v); r <- floor(m / 10) * R + floor((m %% 10) / (10 / R)); ifelse(v < 0, -r - 1, r) }
  span <- function(v, R) { o <- ord_of(v, R); o[n] - o[1] + 1 }
  rng <- x[n] - x[1]
  pick <- NULL
  if (rng > 0) {
    p0 <- floor(log10(rng)) - 3
    for (p in p0:(p0 + 12)) {
      if (!is.null(pick)) break
      v <- scaled(p)
      for (R in c(5, 2, 1)) if (span(v, R) <= tmax) { pick <- list(p = p, R = R); break }
    }
    if (is.null(pick)) pick <- list(p = p0 + 12, R = 1)
  } else pick <- list(p = if (x[1] != 0) floor(log10(abs(x[1]))) - 1 else 0, R = 1)
  p <- pick$p; R <- pick$R; v <- scaled(p)
  marks <- if (R == 1) "" else if (R == 2) c("*", ".") else c("*", "t", "f", "s", ".")
  o <- ord_of(v, R); digs <- abs(v) %% 10
  first <- o[1]; last <- o[n]
  ords <- first:last
  txt <- vapply(ords, function(oo) { r <- if (oo < 0) -oo - 1 else oo; paste0(if (oo < 0) "-" else "", sprintf("%.0f", floor(r / R)), marks[(r %% R) + 1]) }, "")
  lw <- max(nchar(txt))
  pd <- p + 1
  unit <- if (p >= 0) paste0("1", strrep("0", p)) else paste0("0.", strrep("0", -p - 1), "1")
  lines <- sprintf("  The decimal point is %s; leaf unit %s", if (pd == 0) "at the |" else sprintf("%d digit(s) to the %s of the |", abs(pd), if (pd > 0) "right" else "left"), unit)
  if (R == 2) lines <- c(lines, "  Row marks: * leaves 0-4, . leaves 5-9")
  if (R == 5) lines <- c(lines, "  Row marks: * leaves 0-1, t 2-3, f 4-5, s 6-7, . 8-9")
  for (i in seq_along(ords)) {
    d <- sort(digs[o == ords[i]]); shown <- d[seq_len(min(length(d), width - 12))]
    lines <- c(lines, paste0("  ", formatC(txt[i], width = lw), " | ", paste(shown, collapse = ""), if (length(d) > length(shown)) paste0("+", length(d) - length(shown)) else ""))
  }
  lines
}

dist_numeric <- function(v, log) {
  x <- num(v); x <- x[!is.na(x)]
  if (isTRUE(log)) x <- log10(x[x > 0])
  x
}
dist_aicc <- function(neg2ll, k, n) if (n - k - 1 > 0) neg2ll + 2 * k + 2 * k * (k + 1) / (n - k - 1) else NA_real_

op_distribution_extra <- function(cols, args) {
  nm <- args$column; v <- cols[[nm]]
  if (is.null(v)) return(list(error = paste0("unknown column: ", nm)))
  want <- unlist(args$want); has <- function(k) k %in% want
  level <- if (is.null(args$level)) 0.95 else as.numeric(args$level)
  if (!is.finite(level) || level <= 0 || level >= 1) return(list(error = "confidence level must be between 0 and 1"))
  alpha <- 1 - level

  # ---- nominal columns: score intervals and the Test Probabilities report
  if (col_type(v) != "continuous") {
    s <- chr(v); s <- s[!is.na(s) & s != ""]; tb <- table(s); n <- sum(tb); lev <- names(tb); k <- length(lev)
    out <- list(kind = "nominal")
    if (n == 0 || k == 0) return(out)
    if (has("ci")) {   # Wilson score interval, the usual choice for categorical levels
      z <- qnorm(1 - alpha / 2); p <- as.numeric(tb) / n; den <- 1 + z^2 / n
      centre <- (p + z^2 / (2 * n)) / den; half <- z * sqrt(p * (1 - p) / n + z^2 / (4 * n^2)) / den
      out$ci <- list(level = level, rows = lapply(seq_len(k), function(i)
        list(level = lev[i], lower = max(0, centre[i] - half[i]), upper = min(1, centre[i] + half[i]))))
    }
    if (has("test_probs")) {
      if (k < 2) out$test_probs <- list(message = "Test Probabilities needs at least two levels")
      else {
        hyp <- rep(1 / k, k); names(hyp) <- lev
        given <- args$probs
        if (!is.null(given) && length(given)) for (g in names(given)) if (g %in% lev) hyp[g] <- as.numeric(given[[g]])
        if (any(!is.finite(hyp)) || any(hyp < 0) || sum(hyp) <= 0) out$test_probs <- list(message = "hypothesized probabilities must be non-negative and not all zero")
        else {
          hyp <- hyp / sum(hyp)   # rescaled to sum to one
          obs <- as.numeric(tb); e <- n * as.numeric(hyp); df <- k - 1
          if (any(e <= 0)) out$test_probs <- list(message = "a hypothesized probability of zero cannot be tested")
          else {
            pearson <- sum((obs - e)^2 / e); lr <- 2 * sum(ifelse(obs > 0, obs * log(obs / e), 0))
            out$test_probs <- list(levels = as.list(lev), estimated = as.list(obs / n), hypothesized = as.list(as.numeric(hyp)), df = df,
              tests = list(list(test = "Likelihood Ratio", chisq = lr, df = df, prob = pchisq(lr, df, lower.tail = FALSE)),
                           list(test = "Pearson", chisq = pearson, df = df, prob = pchisq(pearson, df, lower.tail = FALSE))))
          }
        }
      }
    }
    return(out)
  }

  # ---- continuous columns
  x <- dist_numeric(v, args$log); n <- length(x)
  if (n < 2) return(list(error = "fewer than 2 non-missing values"))
  m <- mean(x); s <- sd(x); se <- s / sqrt(n)
  out <- list(kind = "continuous")

  if (has("fit_normal")) {   # the normal fit uses the unbiased standard deviation
    tq <- qt(0.975, n - 1)
    if (s > 0) {
      ll <- -2 * sum(dnorm(x, m, s, log = TRUE))
      out$fit_normal <- list(mu = m, sigma = s, mu_lower = m - tq * se, mu_upper = m + tq * se,
        sigma_lower = s * sqrt((n - 1) / qchisq(0.975, n - 1)), sigma_upper = s * sqrt((n - 1) / qchisq(0.025, n - 1)),
        neg2loglik = ll, aicc = dist_aicc(ll, 2, n), n = n)
    } else out$fit_normal <- list(message = "Std Dev is zero; a normal curve cannot be fit")
  }
  if (has("fit_lognormal")) {   # maximum likelihood
    if (any(x <= 0)) out$fit_lognormal <- list(message = "Lognormal needs all values greater than zero")
    else {
      lx <- log(x); mu <- mean(lx); sig <- sqrt(mean((lx - mu)^2)); z <- qnorm(0.975)
      if (sig > 0) {
        ll <- -2 * sum(dlnorm(x, mu, sig, log = TRUE))
        out$fit_lognormal <- list(mu = mu, sigma = sig, mu_lower = mu - z * sig / sqrt(n), mu_upper = mu + z * sig / sqrt(n),
          sigma_lower = sig - z * sig / sqrt(2 * n), sigma_upper = sig + z * sig / sqrt(2 * n),
          neg2loglik = ll, aicc = dist_aicc(ll, 2, n), n = n)
      } else out$fit_lognormal <- list(message = "all values are equal; a lognormal curve cannot be fit")
    }
  }
  if (has("fit_exponential")) {
    if (any(x < 0)) out$fit_exponential <- list(message = "Exponential needs all values to be non-negative")
    else if (m <= 0) out$fit_exponential <- list(message = "the mean must be greater than zero for an exponential fit")
    else {
      ll <- -2 * sum(dexp(x, 1 / m, log = TRUE))
      out$fit_exponential <- list(theta = m, theta_lower = 2 * n * m / qchisq(0.975, 2 * n), theta_upper = 2 * n * m / qchisq(0.025, 2 * n),
        neg2loglik = ll, aicc = dist_aicc(ll, 1, n), n = n)
    }
  }

  if (has("test_mean")) {
    mu0 <- if (is.null(args$mu0)) 0 else as.numeric(args$mu0); df <- n - 1
    if (!is.finite(mu0)) out$test_mean <- list(message = "hypothesized mean must be a number")
    else if (s <= 0) out$test_mean <- list(message = "Std Dev is zero; the t test is not defined")
    else {
      tr <- (m - mu0) / se
      tt <- list(statistic = tr, prob_two = 2 * pt(-abs(tr), df), prob_gt = pt(tr, df, lower.tail = FALSE), prob_lt = pt(tr, df))
      d <- x - mu0; d <- d[d != 0]; nz <- length(d)
      sr <- if (nz < 1) list(message = "every value equals the hypothesized mean") else {
        r <- rank(abs(d)); tplus <- sum(r[d > 0]); exact <- nz < 50 && length(unique(abs(d))) == nz
        pw <- function(alt) suppressWarnings(wilcox.test(d, mu = 0, alternative = alt, exact = exact)$p.value)
        list(statistic = tplus - nz * (nz + 1) / 4, prob_two = pw("two.sided"), prob_gt = pw("greater"), prob_lt = pw("less"), exact = exact, n = nz)
      }
      out$test_mean <- list(mu0 = mu0, estimate = m, df = df, std_dev = s, t = tt, signed_rank = sr)
    }
  }
  if (has("test_sd")) {
    sd0 <- if (is.null(args$sd0)) 1 else as.numeric(args$sd0)
    if (!is.finite(sd0) || sd0 <= 0) out$test_sd <- list(message = "hypothesized standard deviation must be positive")
    else {
      df <- n - 1; chi <- df * s^2 / sd0^2; plt <- pchisq(chi, df); pgt <- pchisq(chi, df, lower.tail = FALSE)
      out$test_sd <- list(sd0 = sd0, estimate = s, df = df, chisq = chi, prob_min = min(1, 2 * min(plt, pgt)), prob_gt = pgt, prob_lt = plt)
    }
  }
  if (has("ci")) {
    tq <- qt(1 - alpha / 2, n - 1)
    out$ci <- list(level = level, mean = list(estimate = m, lower = m - tq * se, upper = m + tq * se),
      std_dev = list(estimate = s, lower = s * sqrt((n - 1) / qchisq(1 - alpha / 2, n - 1)), upper = s * sqrt((n - 1) / qchisq(alpha / 2, n - 1))))
  }
  if (has("cdf")) {
    xs <- sort(x); ux <- unique(xs); p <- cumsum(tabulate(match(xs, ux), nbins = length(ux))) / n
    if (length(ux) > 2000) { idx <- unique(round(seq(1, length(ux), length.out = 2000))); ux <- ux[idx]; p <- p[idx] }
    out$cdf <- list(x = as.list(ux), p = as.list(p))
  }
  if (has("stem")) {
    out$stem <- as.list(suppressWarnings(stem_leaf_lines(x)))
  }
  if (has("shadowgram")) {   # many histograms of different bin widths, drawn faintly on top of each other
    top <- max(4, min(60, ceiling(sqrt(n) * 3)))
    nb <- unique(round(seq(3, top, length.out = 24)))
    out$shadow <- tryCatch(lapply(nb, function(b) { h <- hist(x, breaks = pretty(range(x), n = b), plot = FALSE); list(breaks = as.list(h$breaks), counts = as.list(h$counts)) }),
                           error = function(e) list())
  }
  out
}
