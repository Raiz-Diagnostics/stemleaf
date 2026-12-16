# Stemleaf R layer: shared helpers. Nothing here touches the disk.
suppressPackageStartupMessages(library(jsonlite))

# Quantiles report rows, top to bottom.
QUANTILE_TABLE_PROBS <- c(1, 0.995, 0.975, 0.9, 0.75, 0.5, 0.25, 0.1, 0.025, 0.005, 0)
QUANTILE_TABLE_LABELS <- c("100.0% maximum", "99.5%", "97.5%", "90.0%", "75.0% quartile", "50.0% median",
                         "25.0% quartile", "10.0%", "2.5%", "0.5%", "0.0% minimum")

# Column arrays arrive as JSON lists with null for missing.
unlist_na <- function(v) unlist(lapply(v, function(x) if (is.null(x)) NA else x))
num <- function(v) suppressWarnings(as.numeric(unlist_na(v)))
chr <- function(v) { x <- unlist_na(v); ifelse(is.na(x), NA_character_, as.character(x)) }

is_numeric_col <- function(v) {
  # A declared type wins over the values (analysis.R puts attr "declared" on a column the table declares nominal).
  if (identical(attr(v, "declared"), "nominal")) return(FALSE)
  x <- unlist_na(v)
  if (is.numeric(x)) return(TRUE)
  if (is.logical(x)) return(FALSE)
  s <- x[!is.na(x) & x != ""]
  if (length(s) == 0) return(FALSE)
  mean(!is.na(suppressWarnings(as.numeric(s)))) > 0.95
}
col_type <- function(v) if (is_numeric_col(v)) "continuous" else "nominal"

# The quantile definition is R's type 6, the (n+1)p rule.
type6_quantile <- function(x, p) unname(quantile(x, probs = p, type = 6, names = FALSE))

# Outlier box plot statistics as drawn here: quartiles, whiskers at the last point inside 1.5 IQR.
box_stats <- function(x) {
  q <- type6_quantile(x, c(0.25, 0.5, 0.75)); iqr <- q[3] - q[1]
  lo <- q[1] - 1.5 * iqr; hi <- q[3] + 1.5 * iqr
  inside <- x[x >= lo & x <= hi]
  list(q1 = q[1], median = q[2], q3 = q[3], whisker_low = min(inside), whisker_high = max(inside),
       outliers = as.list(x[x < lo | x > hi]), mean = mean(x))
}

hist_bins <- function(x, bins = NULL) {
  h <- if (is.null(bins)) hist(x, plot = FALSE) else hist(x, breaks = pretty(range(x), n = as.integer(bins)), plot = FALSE)
  list(breaks = h$breaks, counts = h$counts)
}

numeric_frame <- function(cols, names) {
  df <- as.data.frame(lapply(names, function(nm) num(cols[[nm]])), stringsAsFactors = FALSE)
  names(df) <- names
  df
}

# Summary of Fit, Analysis of Variance and Parameter Estimates for an lm fit, in the layout the tiles show.
fit_tables <- function(fit, y, model_label = "Model") {
  s <- summary(fit); a <- anova(fit); n <- length(y)
  k <- nrow(a)
  model_df <- sum(a$Df[-k]); model_ss <- sum(a$`Sum Sq`[-k])
  err_df <- a$Df[k]; err_ss <- a$`Sum Sq`[k]
  model_ms <- model_ss / model_df; err_ms <- err_ss / err_df; f <- model_ms / err_ms
  co <- s$coefficients
  list(
    summary_of_fit = list(rsquare = s$r.squared, rsquare_adj = s$adj.r.squared, rmse = s$sigma,
                          mean_response = mean(y), observations = n),
    anova = list(
      list(source = model_label, df = model_df, ss = model_ss, ms = model_ms, f_ratio = f,
           prob_f = pf(f, model_df, err_df, lower.tail = FALSE)),
      list(source = "Error", df = err_df, ss = err_ss, ms = err_ms),
      list(source = "C. Total", df = model_df + err_df, ss = model_ss + err_ss)),
    parameter_estimates = lapply(seq_len(nrow(co)), function(i)
      list(term = rownames(co)[i], estimate = co[i, 1], std_error = co[i, 2], t_ratio = co[i, 3], prob_t = co[i, 4]))
  )
}
