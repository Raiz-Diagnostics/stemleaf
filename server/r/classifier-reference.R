# Independent reference checks for the Classifier op (r/op_classifier.R). Shares no code with the op except calling it.
#   Rscript r/classifier-reference.R            (run from server/)
# Tables are seeded and synthetic. Reference methods: textbook formulas for diagonal LDA and shrunken centroids, class::knn for
# k nearest neighbors, and optim() on the elastic net objective for penalized multinomial regression. glmnet and pamr are used
# only if installed (they were not on the machine this was written on, so the comparisons below do not need them).
here <- dirname(sub("^--file=", "", grep("^--file=", commandArgs(), value = TRUE)[1]))
source(file.path(here, "common.R")); source(file.path(here, "ops.R"))
for (f in list.files(here, pattern = "^op_.*\\.R$", full.names = TRUE)) source(f)
set.seed(11)
n <- 60; p <- 10; y <- rep(c("A", "B", "C"), each = 20)
X <- matrix(rnorm(n * p, 5), n, p); X[y == "A", 1:3] <- X[y == "A", 1:3] + 1.5; X[y == "B", 4:6] <- X[y == "B", 4:6] + 1.5
cols <- c(list(class = as.list(y)), setNames(lapply(1:p, function(j) as.list(X[, j])), paste0("f", 1:p)))
feats <- paste0("f", 1:p)
fit <- function(method, ...) op_classifier(cols, c(list(class = "class", features = as.list(feats), method = method, folds = 3, seed = 2, lock = TRUE, tune = FALSE), list(...)))
pred <- function(model, newcols) op_classifier(newcols, list(mode = "predict", model = model))
ok <- function(label, cond, detail = "") cat(if (isTRUE(cond)) "PASS " else "FAIL ", label, if (nzchar(detail)) paste0("  (", detail, ")") else "", "\n", sep = "")
cl <- sort(unique(y)); K <- 3

# --- diagonal LDA, textbook: pooled variance per feature, discriminant with log priors
m <- sapply(cl, function(c) colMeans(X[y == c, ])); s2 <- rowSums(sapply(cl, function(c) colSums((X[y == c, ] - rep(colMeans(X[y == c, ]), each = 20))^2))) / (n - K)
ref <- t(sapply(1:n, function(i) { d <- sapply(1:K, function(k) sum((X[i, ] - m[, k])^2 / s2) - 2 * log(1 / 3)); q <- exp(-(d - min(d)) / 2); q / sum(q) }))
r <- pred(fit("dlda")$model, cols); got <- t(sapply(r$probs, unlist))
ok("diagonal LDA probabilities equal the textbook formula", max(abs(got - ref)) < 1e-10, format(max(abs(got - ref))))

# --- shrunken centroids, textbook (Tibshirani et al 2002) at a fixed threshold fraction 0.3
mdl <- fit("centroids", param = 0.3)$model
s <- sqrt(rowSums(sapply(cl, function(c) colSums((X[y == c, ] - rep(colMeans(X[y == c, ]), each = 20))^2))) / (n - K)); s0 <- median(s)
mk <- sqrt(1 / 20 - 1 / n); xb <- colMeans(X); dk <- sapply(cl, function(c) (colMeans(X[y == c, ]) - xb) / (mk * (s + s0)))
delta <- 0.3 * max(abs(dk)); dd <- sign(dk) * pmax(abs(dk) - delta, 0); cent <- xb + mk * (s + s0) * dd
ref <- t(sapply(1:n, function(i) { d <- sapply(1:K, function(k) sum((X[i, ] - cent[, k])^2 / (s + s0)^2) - 2 * log(1 / 3)); q <- exp(-(d - min(d)) / 2); q / sum(q) }))
got <- t(sapply(pred(mdl, cols)$probs, unlist))
ok("shrunken centroid probabilities equal the textbook formula", max(abs(got - ref)) < 1e-10, format(max(abs(got - ref))))
if (requireNamespace("pamr", quietly = TRUE)) cat("NOTE pamr is installed: compare pamr.train here\n")

# --- k nearest neighbors against class::knn on standardized features (k = 5; ties in votes broken differently, so compare votes)
mdl <- fit("knn", param = 5)$model
Z <- scale(X); got <- t(sapply(pred(mdl, cols)$probs, unlist))
kn <- class::knn(Z, Z, factor(y), k = 5, prob = TRUE, use.all = FALSE)
maj <- apply(got, 1, max) > 0.5  # class::knn breaks vote ties at random, so compare only samples with a majority
ok("knn: the majority class equals class::knn where there is a majority", all(cl[max.col(got, ties.method = "first")][maj] == as.character(kn)[maj]), paste(sum(maj), "of", n, "samples have a majority"))

# --- penalized multinomial regression: the op's solution must (nearly) minimize the objective; compare with optim
obj <- function(B, b0, Z, Y, lam, alpha) { eta <- sweep(Z %*% B, 2, b0, "+"); mx <- apply(eta, 1, max); (sum(log(rowSums(exp(eta - mx))) + mx - rowSums(Y * eta))) / nrow(Z) + lam * sum((1 - alpha) / 2 * B^2 + alpha * abs(B)) }
mdl <- fit("logistic", param = 0.1, alpha = 0.5, n_lambda = 10)$model
fitm <- mdl$fit; B <- matrix(unlist(fitm$B), ncol = K, byrow = TRUE); b0 <- unlist(fitm$b0); lam <- fitm$lambda
Zs <- scale(X); Y <- sapply(cl, function(c) as.numeric(y == c))
f_op <- obj(B, b0, Zs, Y, lam, 0.5)
o <- optim(c(as.numeric(B), b0), function(v) obj(matrix(v[1:(p * K)], p, K), v[(p * K + 1):(p * K + K)], Zs, Y, lam, 0.5), method = "BFGS", control = list(maxit = 2000, reltol = 1e-14))
ok("logistic: the op's objective is no worse than BFGS on the smoothed problem (L1 kinks stop BFGS early, so only a one-sided check)", f_op <= o$value + 1e-6, sprintf("op %.8f, optim %.8f", f_op, o$value))
if (requireNamespace("glmnet", quietly = TRUE)) cat("NOTE glmnet is installed: compare glmnet(family='multinomial') here with a tolerance\n")
