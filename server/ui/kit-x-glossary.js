/* Stemleaf frame kit extension: Glossary. Inlined after the catalogue in every frame and saved document.
     K.glossary = { terms, lookup(text), attach(root), listing(root) }
   Table headers, key-value labels, row labels and outline titles that name a statistic get a dotted underline and a
   tooltip (a click or tap, keyboard focus, or the pointer resting on the term for about a second; Escape closes) with a plain-language definition, how to read it and, where it
   matters, a caution. When the frame has a host the tooltip offers "Ask Claude" (K.chat.ask with the tile, the term
   and the value in that cell). A collapsed "Glossary" node at the end of the report lists the terms found in it.
   Uses only the public window.StemleafKit surface and the DOM. Definitions are written for scientists: where a term means
   different things in different analyses the text says what holds in all of them, and terms we could not define with
   confidence are left out (an undefined label simply gets no tooltip). */
(function () {
  'use strict';
  const K = window.StemleafKit; if (!K || K.glossary) return;

  // ------------------------------------------------------------------ dictionary
  // e(names, definition, how to read it, caution): names[0] is the displayed term, the rest are aliases (labels as the
  // tiles print them). Definition at most 240 characters.
  const ENTRIES = [];
  const e = (names, def, how, caution) => { ENTRIES.push({ names: Array.isArray(names) ? names : [names], def, how: how || '', caution: caution || '' }); };
  const PATTERNS = []; // [RegExp, entry index] for labels that carry data names, e.g. "Oneway Analysis of height By sex"
  const pat = (rx, names, def, how, caution) => { e(names, def, how, caution); PATTERNS.push([rx, ENTRIES.length - 1]); };

  // ---- p-values and test statistics
  e(['Prob > F', 'Prob>F'], 'The p-value of an F test: the probability, if the null hypothesis were true, of an F ratio at least as large as the one observed.', 'Small values (for example below 0.05) are evidence against the null hypothesis.', 'It is not the probability that the null hypothesis is true, and it does not measure how large an effect is.');
  e(['Prob > |t|', 'Prob>|t|'], 'Two-sided p-value of a t test: the probability, if the null hypothesis were true, of a t statistic at least this far from 0 in either direction.', 'Small values mean the data are hard to explain by chance alone if the null hypothesis held.', 'It is not the probability that the null hypothesis is true.');
  e(['Prob > t'], 'One-sided p-value: the probability, if the null hypothesis were true, of a t statistic at least as large as the one observed (upper tail).', 'Use it only if you decided before looking that only an increase matters. Prob > t and Prob < t add to 1.');
  e(['Prob < t'], 'One-sided p-value: the probability, if the null hypothesis were true, of a t statistic at least as small as the one observed (lower tail).', 'Use it only if you decided before looking that only a decrease matters. Prob > t and Prob < t add to 1.');
  e(['Prob > ChiSq', 'Prob>ChiSq'], 'The p-value of a chi-square test: the probability, if the null hypothesis were true, of a chi-square statistic at least as large as the one observed.', 'Small values are evidence against the null hypothesis.', 'It is not the probability that the null hypothesis is true. Many chi-square tests are approximations that need adequate counts.');
  e(['Prob < ChiSq'], 'One-sided p-value from the lower tail of the chi-square distribution: the probability of a statistic at least as small as observed if the null hypothesis were true.', 'In the test of a standard deviation, small values point to a true SD below the hypothesized one.');
  e(['Prob>|z|', 'Prob > |z|', 'Prob>|Z|'], 'Two-sided p-value from the standard normal distribution: the probability, if the null hypothesis were true, of a z statistic at least this far from 0.', 'Small values are evidence against the null hypothesis.', 'It is not the probability that the null hypothesis is true.');
  e(['Prob>|ρ|'], 'p-value for Spearman rank correlation: the probability, if the two variables had no monotone association, of a rank correlation at least this far from 0.', 'Small values suggest the variables rise or fall together (or oppositely) more than chance allows.');
  e(['Prob>|τ|'], 'p-value for Kendall rank correlation: the probability, if the two variables had no association, of a tau at least this far from 0.', 'Small values suggest the variables rise or fall together (or oppositely) more than chance allows.');
  e(['Prob > |S|', 'Prob>|S|'], 'Two-sided p-value of the Wilcoxon signed-rank test: the probability, if the differences were symmetric about 0, of a statistic at least this far from 0.', 'Small values suggest the typical difference is not 0.');
  e(['Prob > S'], 'One-sided p-value of the Wilcoxon signed-rank test (upper tail): the probability, if the differences were symmetric about 0, of S at least this large.', 'Use it only if only an increase matters.');
  e(['Prob < S'], 'One-sided p-value of the Wilcoxon signed-rank test (lower tail): the probability, if the differences were symmetric about 0, of S at least this small.', 'Use it only if only a decrease matters.');
  e(['Prob >= |M|', 'Prob>=|M|'], 'Two-sided p-value of the sign test: the exact binomial probability, if positive and negative differences were equally likely, of a split at least as lopsided as observed.', 'Small values suggest the differences lean one way.');
  e(['Prob >= M'], 'One-sided p-value of the sign test (upper tail): the exact binomial probability of at least this many more positive than negative differences if both were equally likely.');
  e(['Prob <= M'], 'One-sided p-value of the sign test (lower tail): the exact binomial probability of at least this many more negative than positive differences if both were equally likely.');
  e(['Prob<W'], 'p-value of the Shapiro-Wilk test of normality: the probability, if the data came from a normal distribution, of a W as small as the one observed or smaller.', 'Small values are evidence against normality.', 'With many observations tiny departures give small p-values; with few it has little power. Also look at the plots.');
  e(['W'], 'The Shapiro-Wilk statistic: a measure of how well the ordered data match a normal distribution. It is at most 1.', 'Values near 1 mean the data look normal; smaller values mean more departure.', 'Judge it with its p-value and the quantile plot.');
  e(['Signif Prob', 'Signif. Prob', 'p-Value', 'PValue', 'P Value'], 'The significance probability (p-value): the probability of data at least as extreme as observed if the null hypothesis were true.', 'Small values are evidence against the null hypothesis.', 'It is not the probability that the null hypothesis is true, and it says nothing about effect size.');
  e(['FDR PValue', 'FDR p-Value', 'FDR p', 'Adjusted p'], 'The p-value adjusted for testing many columns at once, so that the expected share of false discoveries among the columns called significant is controlled (Benjamini-Hochberg by default).', 'A column with FDR p below 0.05 is a hit at a 5% false discovery rate.', 'It controls the share of false hits across the whole list; it is not the chance that this one column is a false positive.');
  e(['−log10 FDR p', '-log10 FDR p', '-log10 p', 'Minus log10 p'], 'Minus the base-10 logarithm of the (adjusted) p-value, so that smaller p-values give bigger numbers.', 'A value of 2 means p = 0.01 and 3 means p = 0.001; larger is more significant.');
  e(['t Ratio', 't-Ratio'], 'The estimate divided by its standard error. If the true value were 0 (or the hypothesized value) it follows a t distribution with the error degrees of freedom.', 'Values far from 0, roughly beyond 2 in absolute value with ample data, point to a real difference from 0.');
  e(['t'], 'A t statistic: an estimate minus its hypothesized value, divided by its standard error.', 'Values far from 0 suggest the estimate differs from the hypothesized value by more than chance would give.');
  e(['z', 'Z'], 'A standardized statistic compared with the standard normal distribution: (estimate minus hypothesized value) divided by its standard error.', 'Values beyond about 2 in absolute value correspond to two-sided p below 0.05.');
  e(['F Ratio', 'F Value'], 'The ratio of two mean squares, typically a term or model mean square over the error mean square. If the null hypothesis were true it follows an F distribution.', 'Values near 1 mean the term explains no more than noise would; large values give small p-values.');
  e(['F Ratio / ChiSquare'], 'The test statistic, an F ratio or a chi-square value depending on the test named in the row, each compared with its reference distribution.', 'Larger values give smaller p-values.');
  e(['Test Statistic', 'Statistic'], 'The number computed from the data that the test compares with its reference distribution to get the p-value.', 'More extreme values (further from what the null hypothesis predicts) give smaller p-values.');
  e(['ChiSquare', 'Chi Square', 'Chi-Square'], 'A chi-square statistic: a sum of squared standardized differences, compared with the chi-square distribution having the stated degrees of freedom.', 'Larger values mean the data depart more from the null hypothesis.');
  e(['DF', 'df', 'DFNum', 'DFDen', 'F Denominator'], 'Degrees of freedom: the number of independent pieces of information behind a sum of squares, variance estimate or reference distribution.', 'Error degrees of freedom are roughly the number of observations minus the number of parameters fitted. More means a more precise estimate.');
  e(['Error degrees of freedom'], 'Number of observations minus the number of parameters fitted: the independent information left to estimate the error variance.', 'More error degrees of freedom give a better-determined error estimate and narrower intervals.');
  e(['Hypothesized Value'], 'The value of the mean (or other quantity) that the null hypothesis says is true, set by you.', 'The test asks whether the data are consistent with this value.');
  e(['Actual Estimate'], 'The value computed from your data for the quantity being tested.', 'Compare it with the hypothesized value; the test statistic measures the gap in standard-error units.');
  e(['Alpha', '1-Alpha'], 'The significance level: the chance of a false positive you accept when the null hypothesis is true (for example 0.05). One minus alpha is the confidence level.', 'Smaller alpha gives wider intervals and a stricter test.');
  e(['Confidence', 'Confidence Level'], 'The confidence level of the intervals shown, for example 0.95. About that share of intervals built this way would cover the true value over repeated studies.', 'Higher confidence gives wider intervals.');

  // ---- estimates, intervals, summary statistics
  e(['Estimate', 'Estimates'], 'The value of the quantity named in the row (a coefficient, difference, proportion or similar) computed from your sample.', 'Read it together with its standard error or interval: the estimate alone does not show how precise it is.');
  e(['Std Error', 'Std Err', 'Standard Error', 'SE', 'StdErr'], 'Standard error: the estimated standard deviation of the estimate over repeated samples. It measures precision, not spread of the data.', 'Smaller is more precise. It shrinks roughly with the square root of the sample size.');
  e(['Std Error (delta method)'], 'Standard error computed by the delta method: a first-order (linear) approximation that carries the parameter uncertainty through a formula such as EC50 or an inverse prediction.', 'Treat intervals built from it as approximate, especially with few points or a curved model.');
  e(['Std Error (log10)'], 'Standard error of the estimate on the log10 scale.', 'Intervals are usually built on the log scale and then transformed back.');
  e(['Rel Std Error', 'Relative Std Error'], 'Standard error of a coefficient divided by sigma, the error standard deviation. It depends on the design only, not on the observed responses.', 'Smaller means the design estimates that term more precisely, which gives higher power.');
  e(['Std Err Mean', 'Std Error Mean'], 'Standard error of the mean: Std Dev divided by the square root of N. It describes how much the sample mean would vary from sample to sample.', 'Smaller means the mean is better determined.');
  e(['Std Dev', 'SD', 'StdDev', 'Std Deviation', 'Standard Deviation', 'Std Dev [RMSE]'], 'Sample standard deviation: the typical distance of the values from their mean, computed with divisor n - 1. Same units as the data.', 'Larger means more spread.');
  e(['Variance'], 'The average squared distance from the mean, computed with divisor n - 1. It is the square of the standard deviation.', 'It is in squared units; the standard deviation is easier to read.');
  e(['Mean'], 'The arithmetic mean: the sum of the values divided by their number.', 'It is sensitive to outliers; compare it with the median.');
  e(['Median'], 'The middle value: half the observations are below it and half above.', 'It is little affected by outliers. A median far from the mean signals skew or outliers.');
  e(['Min', 'Minimum'], 'The smallest observed value.');
  e(['Max', 'Maximum'], 'The largest observed value.');
  e(['Range'], 'The largest value minus the smallest value in the group or subgroup.', 'It depends strongly on the group size and on single extreme values.');
  e(['25th', '25th Percentile', 'Q1'], 'The first quartile: 25% of the observations are at or below this value.');
  e(['75th', '75th Percentile', 'Q3'], 'The third quartile: 75% of the observations are at or below this value.');
  e(['N', 'n', 'Count of observations'], 'The number of observations used in this row or analysis (missing values are left out).', 'Check it against the number of rows you expected.');
  e(['N Missing'], 'The number of rows with no value in this column. They are left out of the calculations.', 'Many missing values can bias results if values are not missing at random.');
  e(['Observations', 'Observations (or Sum Wgts)', 'Rows used'], 'The number of rows used in the fit (the sum of the weights when a weight column is used).');
  e(['Mean of Response'], 'The average of the response over all rows used.', 'The baseline against which RMSE or the model sum of squares is compared.');
  e(['Lower 95%', 'Upper 95%', 'Lower95%', 'Upper95%', 'Lower CL', 'Upper CL', 'LowerCL', 'UpperCL', 'Lower CI', 'Upper CI', 'Lower 95% CI', 'Upper 95% CI'], 'The ends of a 95% confidence interval. About 95% of intervals built this way over repeated studies would cover the true value.', 'A narrow interval means a precise estimate. An interval for a difference that excludes 0 agrees with p below 0.05.', 'It is a statement about the procedure, not a 95% probability that this interval holds the truth.');
  e(['Lower 95% Mean', 'Upper 95% Mean'], 'The ends of a 95% confidence interval for the population mean, based on the t distribution.', 'A narrow interval means the mean is well determined.', 'It is an interval for the mean, not for individual values.');
  e(['Upper CL Dif', 'Lower CL Dif'], 'The ends of the confidence interval for the difference between two means.', 'If the interval excludes 0, the difference is significant at the matching level.');
  e(['Difference', 'Mean Difference'], 'The difference between two group means, or the mean of the paired differences, in the units of the response.', 'Judge size by the units and by the interval, not only by the p-value.');
  e(['Std Err Dif'], 'The standard error of the difference between two means.', 'Smaller means a more precisely estimated difference.');
  e(['Quantiles'], 'The values below which a given percentage of the data fall (the median is the 50% quantile). They describe the shape without assuming a distribution.');
  e(['Summary Statistics', 'Moments'], 'Basic descriptive statistics of the column: mean, standard deviation, standard error and confidence limits of the mean, count and missing count.');
  e(['Count', 'Counts'], 'How many observations fall in the row or cell.');
  e(['Percent'], 'The share of the total, in percent (for eigenvalues: the percent of total variance carried by the component).');
  e(['Total'], 'The sum over all rows or all categories.');
  e(['Correlation', 'r', 'Pearson r', 'Pearson Correlation'], 'Pearson correlation: the strength and direction of the straight-line relationship between two variables, from -1 to 1. 0 means no linear relationship.', 'Near +1 or -1 means points lie close to a line; the sign gives the direction.', 'It misses curved relationships and one outlier can change it a lot. Correlation is not causation.');
  e(['Number'], 'The number of observations (or the component number) in the row.');

  // ---- regression and analysis of variance
  e(['Summary of Fit'], 'Overall measures of how well the model fits: R-square, adjusted R-square, root mean square error, mean of the response and number of observations.');
  e(['Analysis of Variance', 'Anova', 'Oneway Anova'], 'Splits the total variation in the response into the part explained by the model and the part left as error, and tests with an F ratio whether the model explains more than chance would.', 'A small Prob > F says at least some effect in the model is real.');
  e(['Source'], 'Where a piece of variation is attributed: a model term, the error, or the total.');
  e(['Error'], 'The variation left unexplained by the model (residual). Its mean square estimates the error variance.');
  e(['C. Total', 'C Total'], 'Corrected total: the variation of the response around its overall mean, with n - 1 degrees of freedom. It equals model plus error.');
  e(['Sum of Squares', 'SS'], 'The sum of squared deviations attributed to the source: a measure of how much variation it accounts for, in squared response units.', 'Compare sums of squares only through their mean squares and F ratios.');
  e(['Mean Square', 'MS'], 'A sum of squares divided by its degrees of freedom: an estimate of variance. The error mean square estimates the noise variance.');
  e(['SSE', 'Sum of Squares Error', 'Sum of Squared Errors'], 'The sum of squared differences between observed and fitted values: the variation the model does not explain. Least squares fits minimize it.', 'Smaller means a closer fit; compare models on the same data.');
  e(['Mean Square Error', 'MSE'], 'The error sum of squares divided by the error degrees of freedom: the estimated error variance. Its square root is the RMSE.');
  e(['RMSE', 'Root Mean Square Error', 'Std Error of Estimate'], 'Root mean square error: the square root of the error mean square. The typical size of a residual, in the units of the response.', 'Smaller means predictions are closer to the observations.');
  e(['RSquare', 'Rsquare', 'R-Square', 'R Square', 'R2', 'R²'], 'The proportion of the variation in the response explained by the model, from 0 to 1 (model sum of squares over total).', 'Closer to 1 means more of the variation is explained.', 'It never decreases when terms are added, and a high value does not mean the model is right or useful.');
  e(['RSquare Adj', 'Adj Rsquare', 'Adjusted R-Square', 'Adj R-Square', 'Adj R²'], 'R-square adjusted for the number of terms in the model, so that adding useless terms does not raise it.', 'Prefer it to R-square for comparing models with different numbers of terms.');
  e(['RSquare (U)'], 'A pseudo R-square for logistic fits: one minus the ratio of the fitted model log-likelihood to that of the intercept-only model.', 'Closer to 1 means the model explains more than the intercept alone.', 'Values are usually much lower than R-square from least squares; do not read them on the same scale.');
  e(['Lack Of Fit', 'Lack of Fit'], 'Tests whether the model form is adequate by comparing the variation among group means at repeated X values with the pure error among the replicates.', 'A small p-value says the model misses structure (for example curvature).', 'It needs replicate observations at the same X values.');
  e(['Pure Error'], 'Variation among replicate observations at identical settings of the factors. It does not depend on the model, so it is a model-free error estimate.', 'Compared with lack of fit to test whether the model form is adequate.');
  e(['Parameter Estimates'], 'The fitted coefficients of the model with their standard errors, t ratios and p-values.', 'Each t test asks whether that coefficient differs from 0 with the other terms in the model.');
  e(['Intercept'], 'The predicted response when all predictors are 0 (for centered or coded predictors, at their center).', 'It often has no direct meaning when 0 is outside the range of the data.');
  e(['Slope'], 'The change in the predicted response for a one-unit increase in X.', 'Its sign gives the direction and its interval the precision.');
  e(['Term'], 'The model term (effect or coefficient) described in the row.');
  e(['Effect Tests'], 'For each model effect, an F test of whether it explains variation beyond the other effects (partial sums of squares).', 'Small p-values mark effects that matter given the rest of the model.');
  e(['Nparm'], 'The number of parameters that the effect uses in the model; a nominal factor with k levels uses k - 1.');
  e(['Effect Details'], 'Details for each effect: least squares means and their comparisons.');
  e(['Least Sq Mean', 'LS Mean', 'LSMean', 'Least Squares Mean'], 'The mean response predicted by the model for a level, with the other effects set to a balanced average. It adjusts for imbalance and covariates.', 'Use it instead of the raw mean when the design is unbalanced.');
  e(['Least Squares Means Table'], 'Predicted (adjusted) mean response for each level of the effect, with standard errors.');
  e(['LS Means Plot'], 'Plot of the least squares means, one point per level, optionally with error bars.');
  e(['Expanded Estimates'], 'The coefficients written out for every level of each nominal effect. The last level is minus the sum of the others because this coding makes the level effects sum to zero.');
  e(['VIF', 'Variance Inflation Factor'], 'Variance inflation factor: how many times larger the variance of a coefficient is because the term is correlated with the other terms.', '1 means no collinearity. Values above about 5 to 10 are commonly taken as a sign of troublesome collinearity.');
  e(['Leverage Plots'], 'For each effect, a plot of the response against the part of the effect not explained by the other terms. It shows how the effect and individual points drive its test.', 'If the confidence band does not contain the horizontal line, the effect is significant.');
  e(['Actual by Predicted Plot'], 'Observed responses plotted against the model predictions. A perfect model puts points on the diagonal.', 'Points scattered widely about the line mean a weak model; curvature means a missed trend.');
  e(['Residual by Predicted Plot', 'Residual Plot'], 'Residuals (observed minus predicted) against the predicted values. A good fit shows a patternless band around 0.', 'A funnel suggests unequal variance; a curve suggests a missed nonlinear term.');
  e(['Residual Normal Quantile Plot', 'Normal Quantile Plot'], 'Ordered values plotted against the quantiles expected from a normal distribution. Points near a straight line mean the data look normal.', 'Systematic bends or tails away from the line mean skew or heavy tails.');
  e(['Residual by Row Plot'], 'Residuals in the order of the rows. Trends or runs can reveal drift over time or run order.');
  e(['Prediction Explorer'], 'Interactive plots of the predicted response against each factor with the others held at the settings shown. Drag a setting to see the prediction change; desirability combines several goals.');
  e(['Desirability Functions', 'Desirability'], 'Scores from 0 to 1 for how well a predicted response meets its goal (maximize, minimize or match a target). The prediction explorer combines them into one overall desirability.', 'Higher is better; it is a convenience score, not a probability.');
  e(['Whole Model Test'], 'Compares the fitted model with a model that has only an intercept. A small p-value says the model as a whole explains something.');
  e(['-LogLikelihood', '-LogLike', '-2Log(Likelihood)'], 'Minus the logarithm of the likelihood (or twice that): a measure of how poorly the model fits the data. Smaller means better fit.', 'Differences between nested models are compared with a chi-square test.');
  e(['Wald ChiSquare'], 'The Wald test statistic for a coefficient: (estimate / standard error) squared. If the true coefficient were 0 it follows a chi-square distribution with 1 degree of freedom.', 'Large values give small p-values.', 'With sparse or separated data the Wald test can be unreliable; the likelihood ratio test is safer.');
  e(['Likelihood Ratio'], 'A test based on twice the difference in log-likelihood between a model and a simpler one (or between observed and expected counts).', 'Large values mean the simpler model or the independence hypothesis fits poorly.');
  e(['Full', 'Reduced'], 'In the whole-model test of a logistic fit: Full is the fitted model, Reduced is the model with only an intercept, and Difference is the improvement in log-likelihood.');
  e(['Odds Ratio', 'Odds ratio', 'Sample odds ratio'], 'The odds of the outcome in one group divided by the odds in another (or per unit of X in logistic regression). 1 means no association.', 'Above 1 means higher odds; below 1 lower odds.', 'It is not a ratio of probabilities and is not the same as relative risk unless the outcome is rare.');
  e(['Conditional MLE (Fisher)'], 'The odds ratio estimate conditional on the margins of the 2 x 2 table, used with Fisher exact test (the conditional maximum likelihood estimate). It can differ slightly from the sample odds ratio.');
  e(['Relative Risk', 'Risk ratio', 'Risk Ratio'], 'The probability of the outcome in one group divided by its probability in another. 1 means no difference.', 'Above 1 means the outcome is more likely in the first group.');
  e(['Hazard Ratio', 'Hazard Ratio (Efron ties)', 'Hazard Ratio (Breslow ties)'], 'The ratio of the event rates (hazards) at any given time for one unit of a covariate, or for a level versus the reference level. 1 means no association.', 'Above 1 means events happen sooner or more often; below 1 later or less often.', 'It assumes proportional hazards: the ratio does not change over time.');
  e(['Effect Wald Tests'], 'Wald chi-square tests of whether each effect has coefficients all equal to 0.');
  e(['Effect Size', 'Effect size'], 'A standardized measure of how big an effect is, in units independent of sample size, as opposed to a p-value that mixes size with sample size.', 'Judge scientific importance by effect size and its interval; the p-value only tells whether chance is a poor explanation.');
  e(['Cohen\'s d', 'Cohens d'], 'Standardized difference between two means: the difference divided by the pooled standard deviation.', 'Values of about 0.2, 0.5 and 0.8 are conventionally called small, medium and large, but context should decide.', 'The conventional cutoffs are rules of thumb, not standards.');
  e(['Hedges\' g', 'Hedges g'], 'Cohen\'s d multiplied by a small-sample correction factor, which removes most of the upward bias of d when groups are small.', 'Read like Cohen\'s d.');
  e(['Glass\'s delta', 'Glass delta', 'Glass\'s Δ'], 'The difference between two means divided by the standard deviation of the control (reference) group alone.', 'Useful when the groups have clearly different spreads.');
  e(['Eta squared', 'η²', 'Eta²'], 'The sum of squares of an effect divided by the total sum of squares: the share of the total variation in the sample attributed to the effect.', 'Values are between 0 and 1.', 'It is biased upward in small samples.');
  e(['Partial eta squared', 'Partial η²', 'Partial Eta²'], 'The sum of squares of an effect divided by that sum plus the error sum of squares: the share of effect-plus-error variation attributed to the effect.', 'It is larger than eta squared when there are other effects, so do not compare it across studies with different designs.');
  e(['Omega squared', 'ω²', 'Omega²'], 'A less biased estimate of the share of population variance attributed to an effect, with the sample-size bias of eta squared reduced.');
  e(['Cohen\'s f', 'Cohens f', 'Cohen f'], 'Effect size for ANOVA: the standard deviation of the group means divided by the within-group standard deviation (the square root of eta squared / (1 - eta squared)).', 'Conventional rough anchors are 0.1, 0.25 and 0.4.');
  e(['Cramér\'s V', 'Cramers V', 'Cramér’s V'], 'Strength of association between two categorical variables: the square root of chi-square / (n x (smaller of rows and columns minus 1)). 0 means no association, 1 perfect.', 'It does not show the direction of the association.');
  e(['Risk Difference'], 'The probability of the outcome in one group minus its probability in another, in absolute terms.', '0 means no difference. It shows the absolute effect, which relative risk hides.');

  // ---- Distribution
  e(['Goodness-of-Fit Test'], 'Tests whether the data are consistent with a normal distribution (Shapiro-Wilk test).', 'A small p-value is evidence of non-normality.');
  e(['Fitted Normal', 'Fitted Lognormal', 'Fitted Exponential', 'Continuous Fit'], 'A distribution fitted to the data by maximum likelihood, drawn over the histogram, with its estimated parameters.', 'Judge the fit from the plot and a goodness-of-fit test, not only from the parameters.');
  pat(/^Test Mean\s*=/i, ['Test Mean'], 'Tests whether the population mean equals the hypothesized value, with a t test (assuming roughly normal data) and a signed-rank test (assuming symmetry about the median).', 'A small p-value says the mean (or center) differs from the hypothesized value.');
  pat(/^Test Standard Deviation\s*=/i, ['Test Standard Deviation', 'Test Std Dev'], 'Tests whether the population standard deviation equals the hypothesized value with a chi-square test.', 'A small p-value says the spread differs from the hypothesized value.', 'This test is sensitive to non-normality; check the quantile plot first.');
  e(['Min PValue'], 'The two-sided p-value for the standard deviation test: twice the smaller of the two one-sided p-values (capped at 1).', 'Small values say the standard deviation differs from the hypothesized value in either direction.');
  e(['Confidence Intervals'], 'Confidence intervals for the mean and standard deviation (or for category proportions), at the level chosen.');
  e(['Test Probabilities'], 'For a categorical column, a chi-square test of whether the category probabilities equal the hypothesized probabilities.', 'A small p-value says the observed mix differs from the hypothesis.');
  e(['Estim Prob'], 'The estimated probability of the level: its count divided by the total count.');
  e(['Hypoth Prob'], 'The probability of the level stated by the null hypothesis, set by you.');
  e(['Frequencies'], 'Counts and proportions of each level of a categorical column.');
  e(['Mosaic Plot'], 'Rectangle areas show the proportion of observations in each category combination; the width gives the share of the X level and the height the share of the Y level within it.');
  e(['CDF Plot'], 'The empirical cumulative distribution: for each value, the proportion of observations at or below it.', 'Read percentiles off the vertical axis; a steep rise marks where most values lie.');
  e(['Stem and Leaf'], 'A text histogram: the stem is the leading digits and each leaf is one observation\'s next digit. Each row has one stem, its leaves rise along the row, and rows run from the smallest value to the largest, empty stems included.', 'The header gives the decimal point and the leaf unit. A stem split in two rows is marked * (leaves 0-4) and . (5-9); in five rows * 0-1, t 2-3, f 4-5, s 6-7, . 8-9. A negative value sits under a minus stem as a magnitude. A row over 68 leaves ends in +k.');
  e(['Shadowgram'], 'Histograms drawn at several bin widths and overlaid, so that the pattern that persists across bin choices stands out.');
  e(['Outlier Box Plot', 'Box Plot'], 'A box from the 25th to the 75th percentile with a line at the median; whiskers reach the most extreme points within 1.5 times the interquartile range, and points beyond are drawn as outliers.', 'The diamond, when shown, marks the mean and its 95% confidence interval.');
  e(['Quantile Plot'], 'Ordered values against the quantiles of a normal distribution. A straight line means the data are consistent with normality.');

  // ---- Y by X
  pat(/^Bivariate Fit of /i, ['Bivariate Fit'], 'A scatterplot of Y by X with fitted curves, for two continuous variables. The reports below test whether and how Y changes with X.');
  pat(/^Oneway Analysis of /i, ['Oneway Analysis'], 'A comparison of a continuous response across the levels of a nominal factor, with points, box plots, group means and tests of equal means.');
  pat(/^Contingency Analysis of /i, ['Contingency Analysis'], 'A comparison of two categorical variables: mosaic plot, table of counts and tests of independence.');
  pat(/^Logistic Fit of /i, ['Logistic Fit'], 'A logistic regression of a two-level response on a continuous X: a curve of the probability of one level as X changes.');
  e(['Linear Fit', 'Fit Line'], 'The straight line fitted by least squares: it minimizes the sum of squared vertical distances from the points.', 'The slope says how much Y changes per unit of X.');
  pat(/^Polynomial Fit Degree/i, ['Polynomial Fit'], 'A least squares fit of a polynomial in X of the stated degree (2 is quadratic, 3 cubic).', 'Higher degrees fit the points more closely but can chase noise and extrapolate badly.');
  pat(/^Smoothing Spline Fit/i, ['Smoothing Spline Fit'], 'A flexible curve that balances closeness to the points against smoothness. Lambda is the smoothing parameter on standardized X: larger lambda gives a smoother curve.', 'Use it to see the shape, not for formal tests.');
  e(['Fit Mean'], 'A horizontal line at the mean of Y: the model with no effect of X. The other fits are judged against it.');
  pat(/^Orthogonal Fit Ratio/i, ['Orthogonal Fit'], 'A line fitted by minimizing perpendicular distances, so that error in both X and Y is allowed. The ratio sets the error variance of Y relative to X; 1 means they are equal.');
  pat(/^Bivariate Normal Ellipse/i, ['Bivariate Normal Ellipse'], 'The region expected to contain the stated proportion of points if X and Y follow a bivariate normal distribution.', 'A thin tilted ellipse means strong correlation.');
  e(['Nonparametric Measures of Association'], 'Rank-based measures of association (Spearman rho and Kendall tau) that do not assume a straight-line relationship or normal data.');
  e(['Spearman ρ', 'Spearman’s ρ', 'Spearman rho', 'ρ', 'Spearman\'s ρ'], 'Spearman rank correlation: the Pearson correlation of the ranks. It measures how consistently Y rises (or falls) with X, from -1 to 1.', 'It captures monotone but curved relationships and resists outliers.');
  e(['Kendall τ', 'Kendall τb', 'Kendall’s τb', 'Kendall\'s τb', 'τ'], 'Kendall rank correlation (tau-b): the balance of concordant and discordant pairs, with an adjustment for ties, from -1 to 1.', 'It is usually smaller in size than Spearman rho for the same data; compare each with its own p-value.');
  e(['Means for Oneway Anova', 'Means and Std Dev'], 'The mean, standard error and 95% confidence limits of each group. Standard errors in the first table use the pooled estimate of error.');
  e(['t Test', 'Student\'s t Test'], 'Compares two group means assuming equal variances: the difference of means divided by its pooled standard error.', 'A small p-value says the means differ by more than chance would give.');
  e(['Welch\'s Test', 'Welch’s Test'], 'Compares group means without assuming equal variances (Welch\'s unequal-variance t test or ANOVA).', 'A small p-value says the means differ. Prefer it when the spreads look different.');
  e(['Tests that the Variances are Equal'], 'Tests of whether the groups have the same variance (spread): Levene, Brown-Forsythe and Bartlett.', 'Small p-values say the spreads differ, which affects tests that assume equal variances.');
  e(['Levene'], 'Levene test of equal variances: an ANOVA on the absolute deviations of each value from its group mean.', 'A small p-value says the spreads differ between groups.');
  e(['Brown-Forsythe', 'Brown–Forsythe'], 'Brown-Forsythe test of equal variances: like Levene but using absolute deviations from the group median, which makes it more robust to non-normal data.', 'A small p-value says the spreads differ between groups.');
  e(['Bartlett'], 'Bartlett test of equal variances. It is powerful when the data are normal but sensitive to departures from normality.', 'A small p-value says the variances differ.', 'Do not rely on it with skewed or heavy-tailed data.');
  e(['MeanAbsDif to Mean'], 'Average absolute deviation of the values from their group mean: the spread measure that Levene\'s test compares across groups.');
  e(['MeanAbsDif to Median'], 'Average absolute deviation of the values from their group median: the spread measure that the Brown-Forsythe test compares across groups.');
  e(['Wilcoxon / Kruskal-Wallis Tests (Rank Sums)'], 'Rank-based tests of whether the groups differ in location, without assuming normality. Wilcoxon is for two groups, Kruskal-Wallis for several.', 'A small p-value says values in some group tend to be higher or lower.');
  e(['Score Sum'], 'The sum of the ranks of the observations in the group (Wilcoxon rank sum).', 'Compare it with the expected score under no difference.');
  e(['Expected Score'], 'The rank sum the group would have, on average, if the groups did not differ.');
  e(['Score Mean'], 'The average rank in the group: its rank sum divided by its count.');
  e(['(Mean-Mean0)/Std0'], 'The group\'s mean score minus its expected mean score, divided by the standard deviation expected under no difference: a standardized rank difference.', 'Values far from 0 mean the group\'s ranks are higher or lower than expected.');
  e(['2-Sample Test, Normal Approximation'], 'The Wilcoxon rank-sum test for two groups using the normal approximation: S is the rank sum of the first group and Z its standardized value.');
  e(['1-Way Test, ChiSquare Approximation'], 'The Kruskal-Wallis test using the chi-square approximation, for comparing the ranks of two or more groups.', 'A small p-value says at least one group differs.');
  e(['Comparisons for each pair using Student\'s t'], 'All pairwise comparisons of group means with t tests at the stated confidence level, with no correction for the number of comparisons.', 'The more pairs compared, the more likely some look significant by chance.');
  e(['Comparisons for all pairs using Tukey HSD', 'LSMeans Differences Tukey HSD', 'Tukey HSD'], 'Tukey honestly significant difference: all pairwise comparisons of means with the confidence level held across the whole family of comparisons.', 'Pairs whose interval excludes 0 are different at the family-wise level.');
  e(['q*'], 'The critical value used by the Tukey HSD intervals: the 95% point of the studentized range distribution divided by the square root of 2.', 'Intervals are the difference plus or minus q* times the standard error of the difference.');
  e(['Connecting Letters', 'Connecting Letters Report'], 'Levels that share a letter are not significantly different from each other; levels with no letter in common are.', '', 'Absence of significance is not evidence of equality.');
  e(['Ordered Differences Report'], 'All pairwise differences of means sorted from largest to smallest, with intervals and p-values.');
  e(['Contingency Table'], 'Counts of the observations in each combination of the two categorical variables, with percents of the total, row and column.');
  e(['Tests'], 'The statistical tests of the hypothesis for this report, each with its statistic, degrees of freedom and p-value.');
  e(['Pearson'], 'Pearson chi-square test of independence: the sum over cells of (observed - expected)^2 / expected.', 'A small p-value says the two variables are associated.', 'The chi-square approximation needs expected counts of about 5 or more per cell.');
  e(['Fisher\'s Exact Test', 'Fisher’s Exact Test'], 'An exact test for a 2 x 2 table that computes the probability of tables as extreme as observed from the hypergeometric distribution given fixed margins.', 'Use it for small counts, where the chi-square approximation fails.');
  e(['2-Tail'], 'The two-sided p-value of the test.');
  e(['F Test 2-sided'], 'F test of whether two groups have equal variances: the ratio of the two variances compared with the F distribution, two-sided.', 'A small p-value says the spreads differ.');
  e(['Expected'], 'The counts (or value) expected if the null hypothesis or the model were true. For over-representation: the flagged features expected in the set by chance, set size x flagged / background.', 'Compare with Observed: large gaps drive the test statistic.');
  e(['Observed', 'Observed count'], 'The value actually seen in the data: a count in a table, or for kappa the observed agreement.');
  e(['Deviation'], 'The difference between a value and its reference. In a contingency table: observed minus expected count for the cell. In linearity: the best polynomial minus the straight line at the level.');
  e(['Cell ChiSquare'], 'The cell\'s contribution to the Pearson chi-square: (observed - expected)^2 / expected.', 'Cells with large contributions are where the association comes from.');
  e(['(O-E)^2/E'], 'The cell\'s contribution to the Pearson chi-square: (observed - expected)^2 / expected.');
  e(['(O-E)^2/V'], 'The squared difference between observed and expected events divided by its variance; for two groups this is the log-rank chi-square statistic.');
  e(['Observed %'], 'The percent of the observed values outside the specification limit.');
  e(['Expected overall %'], 'The percent of output expected outside the specification limit under a normal model that uses the overall sigma.');
  e(['Expected within %'], 'The percent of output expected outside the specification limit under a normal model that uses the within sigma.');

  // ---- Matched Pairs and method comparison
  pat(/^Matched Pairs:/i, ['Matched Pairs'], 'Compares two measurements on the same rows by analyzing their differences: a paired t test, signed-rank and sign tests, and the difference-by-mean plot.', 'The mean difference and its interval say whether and by how much the two measurements differ.');
  pat(/^Difference:.* by Mean$/i, ['Difference by Mean Plot', 'Tukey Mean-Difference Plot'], 'The difference of the two measurements plotted against their mean (Tukey mean-difference plot). The center line is the mean difference and the band its 95% confidence interval.', 'A band that excludes 0 means a systematic difference; a slope or fan means the difference depends on the level.');
  e(['Paired Profile Plot'], 'Each pair joined by a line from the first to the second measurement, so you can see how every row changed.');
  e(['Positive differences (n+)', 'Negative differences (n-)', 'N (nonzero differences)', 'Zero differences (dropped)'], 'Counts of pairs whose difference is above 0, below 0, or not zero. Zero differences carry no information for the sign and signed-rank tests, so they are dropped.');
  e(['M = (n+ - n-) / 2'], 'The sign test statistic: half of the number of positive differences minus the number of negative differences.');
  e(['Sign Test'], 'Tests whether positive and negative differences are equally likely using only their signs, with exact binomial probabilities.', 'It makes the fewest assumptions but uses the least information.');
  e(['Wilcoxon Signed Rank'], 'Tests whether the differences are centered at 0 using the ranks of their absolute values; S is the sum of ranks of positive differences minus its expected value n(n+1)/4.', 'It assumes the differences are symmetric about their center.');
  e(['Bland-Altman Limits', 'Bland-Altman Plot', 'Limits of Agreement', 'Bland-Altman Limits, Percentage Differences', 'Bland-Altman Plot, Percentage Differences'], 'The bias (mean difference) and the limits of agreement: the mean difference plus or minus 1.96 standard deviations of the differences (2 under the 1986 convention), expected to hold about 95% of the differences.', 'Decide whether the limits are narrow enough for your purpose; there is no universal cutoff.', 'It assumes the differences are roughly normal and do not depend on the level.');
  e(['Bias (mean difference)', 'Bias (%)', 'Bias'], 'The average difference between the two measurements (or between the measurement and the standard): the systematic error.', 'Near 0 means the methods agree on average.');
  e(['Upper limit of agreement', 'Lower limit of agreement', 'Upper limit of agreement (%)', 'Lower limit of agreement (%)'], 'The mean difference plus or minus 1.96 standard deviations of the differences (or 2, if the multiplier is set to the 1986 convention): the range expected to contain about 95% of differences between the two methods.', 'Judge it against the difference that would matter in practice.');
  e(['Passing-Bablok Regression', 'Passing-Bablok'], 'A nonparametric method-comparison regression that uses the median of all pairwise slopes. It allows error in both methods and is robust to outliers.', 'If the interval of the slope includes 1 and that of the intercept includes 0, there is no evidence of proportional or constant difference.', 'It assumes a linear relationship and positively correlated measurements.');
  e(['Deming Regression'], 'A straight-line fit that allows measurement error in both methods, given the ratio of their error variances (1 gives the orthogonal fit).', 'A slope interval including 1 and an intercept interval including 0 mean no evidence of proportional or constant difference.');

  // ---- Variability and gauge studies
  pat(/^Variability Chart for /i, ['Variability Chart'], 'Points for every measurement grouped by the nested factors, with cell means, group means and a chart of cell standard deviations, to show where the variation comes from.');
  e(['Variability Summary Report'], 'The count, mean, standard deviation, minimum and maximum for each combination of the grouping factors.');
  pat(/^Variance Components/i, ['Variance Components'], 'Splits the total variance of the measurements into the share due to each factor and to residual (repeatability) error, estimated from expected mean squares.', 'The percent of total shows which source dominates.', 'Estimates can be negative by chance; they are reported as 0.');
  e(['Var Component', 'Variance Component'], 'The estimated variance contributed by the source to the measurements. Components add to the total variance.', 'Compare components to see which sources of variation dominate.');
  e(['Sqrt(Var Comp)'], 'The standard deviation of the source: the square root of its variance component, in the units of the measurement.');
  e(['% of Total', '% of Variance'], 'The variance component as a percent of the total variance.', 'It shows which source contributes most.');
  e(['Expected Mean Square'], 'The combination of variance components that the mean square of the source estimates; used to solve for the components.');
  e(['Analysis of Variance and Expected Mean Squares'], 'The ANOVA table with, for each source, the variance components that its mean square is expected to estimate.');
  e(['Gauge R&R', 'GRR'], 'Gauge repeatability and reproducibility: how much of the variation in a measurement process comes from the measurement system (repeatability plus reproducibility) instead of real differences between parts.', 'The smaller the measurement-system share, the better the system can tell parts apart.', 'Thresholds such as 10% or 30% are conventions, not rules for every purpose.');
  e(['Repeatability'], 'Variation among replicate measurements made under the same conditions (same run, operator and instrument): the within-run, equipment variation.');
  e(['Reproducibility'], 'Variation when measurements are made under changed conditions: between operators (gauge studies) or between sites and lots (precision studies), on top of repeatability.');
  e(['Part-to-Part'], 'Variation between the parts themselves: the real differences the measurement system is meant to detect.');
  e(['Total Variation'], 'The sum of the measurement-system variation and the part-to-part variation.');
  e(['Variation (6 sigma)', 'Study Variation'], 'The study variation: the standard deviation of the source times the number of sigmas chosen (6 by default), the spread that covers nearly all the values.');
  e(['% of Tolerance'], 'The study variation as a percent of the tolerance (upper minus lower specification limit).', 'It shows how much of the allowed range the measurement system uses.');
  e(['Precision to tolerance ratio'], 'The study variation of the measurement system divided by the tolerance (P/T ratio).', 'Smaller is better.');
  e(['Number of distinct categories'], 'The number of groups the measurement system can reliably tell apart: 1.41 times the part standard deviation over the measurement-system standard deviation, rounded down.', 'Values of 5 or more are commonly taken as adequate.');
  e(['Discrimination ratio'], 'sqrt(2 x part variance / measurement-system variance + 1): how well the system distinguishes parts.', 'Larger is better; 1 means no ability to distinguish parts.');
  e(['Measurement Source'], 'The source of variation in the Gauge R&R table: the measurement system, repeatability, reproducibility, interaction and part.');
  e(['Part by operator interaction'], 'Whether operators measure the same parts differently. When its p-value is large it can be pooled into repeatability.');
  e(['Pooled within-cell std dev'], 'The standard deviation of repeated measurements within the same cell (part and operator), pooled across cells: the repeatability standard deviation.');
  e(['Bias Report'], 'Compares the measurements with the standard (reference) value: the mean error (bias) and its test.');
  e(['Bias (Mean - Standard)'], 'The mean of the measurements minus the standard value: the systematic error of the measurement.', 'Near 0 means the measurement is accurate on average.');
  e(['Heterogeneity of Variance'], 'Tests of whether the variability of the measurements differs between cells or factor levels (Levene, Brown-Forsythe, Bartlett).');
  e(['Grand mean'], 'The mean of all the measurements.');
  e(['Standard (ref)'], 'The reference (true or assigned) value for the rows, used to compute bias.');

  // ---- Control charts and capability
  pat(/Control Chart of /i, ['Control Chart'], 'Plots a process over time against control limits (usually the center plus or minus 3 sigma) to show whether it is stable or has shifted, trended or become erratic.', 'Points outside the limits or non-random patterns suggest special causes.', 'A chart in control shows stability, not that the process meets specifications.');
  pat(/^Moving Range of /i, ['Moving Range chart', 'Moving Range'], 'The absolute difference between consecutive individual values: a measure of short-term variability used to estimate sigma for the individuals chart.');
  e(['Range chart'], 'The range (largest minus smallest) of each subgroup plotted over time, to monitor within-subgroup variability.');
  e(['UCL', 'Upper Control Limit'], 'Upper control limit: usually the center line plus 3 sigma. Points above it signal a possible special cause.', 'It is a limit of expected variation of the process, not a specification.');
  e(['LCL', 'Lower Control Limit'], 'Lower control limit: usually the center line minus 3 sigma. Points below it signal a possible special cause.');
  e(['Center', 'Center line', 'CL'], 'The center line of the chart: the average of the plotted statistic, or the value you supplied.');
  e(['Sigma'], 'The estimate of the process standard deviation used for the control limits, from moving ranges, subgroup ranges or subgroup standard deviations.');
  e(['MR-bar'], 'The average moving range of consecutive individual values. Sigma is estimated as MR-bar / d2 with n = 2.');
  e(['R-bar'], 'The average of the subgroup ranges. Sigma is estimated as R-bar / d2.');
  e(['Control Chart Constants'], 'The tabulated factors (A2, A3, B3, B4, c4, d2, d3, D3, D4) that turn average ranges or standard deviations into control limits for the subgroup size.');
  e(['d2'], 'Expected range of a sample of n values from a normal distribution, in units of sigma. Sigma is estimated as R-bar / d2.');
  e(['d3'], 'The standard deviation of the range of n normal values, in units of sigma; used for the limits of the range chart.');
  e(['c4'], 'The expected sample standard deviation of n normal values in units of sigma (a correction because s underestimates sigma on average). Sigma is estimated as s-bar / c4.');
  e(['A2'], 'Factor for the limits of the X-bar chart from the average range: center plus or minus A2 x R-bar.');
  e(['A3'], 'Factor for the limits of the X-bar chart from the average standard deviation: center plus or minus A3 x s-bar.');
  e(['D3', 'B3'], 'Factor for the lower control limit of the range (D3 x R-bar) or standard deviation (B3 x s-bar) chart; it is 0 for small subgroups.');
  e(['D4', 'B4'], 'Factor for the upper control limit of the range (D4 x R-bar) or standard deviation (B4 x s-bar) chart.');
  e(['Test Results', 'Tests Results'], 'The tests for special-cause patterns (Nelson / Western Electric rules) with the number of points flagged and where.', 'A flagged point is a signal to investigate, not proof of a problem.', 'Each added test raises the false alarm rate.');
  e(['Test 1'], 'Nelson test 1: one point beyond Zone A (more than 3 sigma from the center).');
  e(['Test 2'], 'Nelson test 2: nine points in a row on the same side of the center line.');
  e(['Test 3'], 'Nelson test 3: six points in a row steadily increasing or decreasing.');
  e(['Test 4'], 'Nelson test 4: fourteen points in a row alternating up and down.');
  e(['Test 5'], 'Nelson test 5: two out of three points in a row more than 2 sigma from the center, on the same side.');
  e(['Test 6'], 'Nelson test 6: four out of five points in a row more than 1 sigma from the center, on the same side.');
  e(['Test 7'], 'Nelson test 7: fifteen points in a row within 1 sigma of the center, above and below (stratification, or limits that are too wide).');
  e(['Test 8'], 'Nelson test 8: eight points in a row more than 1 sigma from the center, on both sides (mixture of two processes).');
  e(['Westgard Rules'], 'Rules for judging quality control runs of control materials on a Levey-Jennings chart: 1-2s (warning), 1-3s, 2-2s, R-4s, 4-1s and 10-x.', 'Rules that signal random error (1-3s, R-4s) differ from those for systematic error (2-2s, 4-1s, 10-x).');
  e(['1-2s'], 'Westgard 1-2s: one control value beyond 2 SD from the mean. Used as a warning to inspect the other rules, not as a rejection by itself.');
  e(['1-3s'], 'Westgard 1-3s: one control value beyond 3 SD from the mean. Mainly signals random error.');
  e(['2-2s'], 'Westgard 2-2s: two consecutive control values beyond 2 SD on the same side of the mean. Signals systematic error.');
  e(['R-4s'], 'Westgard R-4s: within a run, one control above +2 SD and another below -2 SD (a spread of more than 4 SD). Signals random error.');
  e(['4-1s'], 'Westgard 4-1s: four consecutive control values beyond 1 SD on the same side of the mean. Signals systematic error.');
  e(['10-x'], 'Westgard 10-x: ten consecutive control values on the same side of the mean. Signals systematic error.');
  e(['Levey-Jennings'], 'A control chart of control material results with the mean and SD from a baseline and limits at 1, 2 and 3 SD, interpreted with the Westgard rules.');
  e(['Zone A', 'Zone B', 'Zone C'], 'The bands of a control chart on each side of the center: Zone C is within 1 sigma, Zone B between 1 and 2 sigma, Zone A between 2 and 3 sigma.');
  e(['Process Capability', 'Capability Indices'], 'How well the process output fits within the specification limits, summarized by indices that compare the width of the specification range with the process spread.', '', 'Capability indices assume a stable process and roughly normal data.');
  e(['Cp'], 'Potential capability: (USL - LSL) / (6 x within sigma). It compares the spec width with the process spread and ignores whether the process is centered.', 'Above 1 means the spread fits in the spec; larger is better. Common targets are 1.33 or more.', 'It can look good for an off-center process; check Cpk.');
  e(['Cpk'], 'Capability that accounts for centering: the smaller of CPU and CPL, using within sigma. 3 x Cpk is the distance to the nearer spec limit in sigmas.', 'Cpk much less than Cp means the process is off center.');
  e(['CPU'], 'Upper capability: (USL - mean) / (3 x within sigma).');
  e(['CPL'], 'Lower capability: (mean - LSL) / (3 x within sigma).');
  e(['Cpm'], 'Capability relative to a target: (USL - LSL) divided by 6 times the square root of the variance plus the squared distance of the mean from the target.', 'It falls when the mean moves away from the target even if the spread is small.');
  e(['Pp'], 'Overall performance: (USL - LSL) / (6 x overall sigma), using the long-term standard deviation of all the data.');
  e(['Ppk'], 'Overall performance accounting for centering: the smaller of PPU and PPL, using overall sigma.');
  e(['PPU'], 'Upper performance: (USL - mean) / (3 x overall sigma).');
  e(['PPL'], 'Lower performance: (mean - LSL) / (3 x overall sigma).');
  e(['Within sigma'], 'Short-term process standard deviation estimated from the control chart (moving ranges, subgroup ranges or standard deviations). It reflects variation within subgroups.');
  e(['Overall sigma'], 'The ordinary standard deviation of all the data, which includes shifts and drift between subgroups.');
  e(['LSL', 'Lower Spec Limit'], 'Lower specification limit: the lowest acceptable value of the measurement, set by requirements rather than by the process.');
  e(['USL', 'Upper Spec Limit'], 'Upper specification limit: the highest acceptable value of the measurement, set by requirements rather than by the process.');
  e(['Target'], 'The desired (nominal) value of the process or response; for CUSUM, the value the chart is centered on.');
  e(['Percent Out of Spec', 'PPM'], 'The share of output outside the specification limits (percent, or parts per million), observed or expected under a normal model.', '', 'Expected values rest on the normality assumption, which is least reliable in the tails.');
  e(['Above USL', 'Below LSL', 'Total outside'], 'The count or percent of values above the upper specification limit, below the lower one, or the total outside the specification range.');
  e(['EWMA'], 'Exponentially weighted moving average chart: each point mixes the new value with the previous average (weight lambda), so it detects small sustained shifts sooner than a Shewhart chart.');
  e(['CUSUM'], 'Cumulative sum chart: accumulates deviations from the target beyond a reference value k, and signals when a sum exceeds the decision interval h. It detects small sustained shifts quickly.');
  e(['Levey-Jennings Control Chart'], 'A chart of control material values over time with limits at 1, 2 and 3 SD from a baseline mean.');

  // ---- Diagnostic tests
  e(['Sensitivity', 'Sensitivity (true positive rate)', 'True Positive Rate', 'Recall'], 'The proportion of truly positive samples that the test calls positive: true positives / (true positives + false negatives).', 'High sensitivity means few positives are missed. A negative result on a highly sensitive test is more reassuring.', 'It depends on the cutoff: raising sensitivity lowers specificity.');
  e(['Specificity', 'Specificity (true negative rate)', 'True Negative Rate'], 'The proportion of truly negative samples that the test calls negative: true negatives / (true negatives + false positives).', 'High specificity means few false alarms. A positive result on a highly specific test is more convincing.', 'It depends on the cutoff: raising specificity lowers sensitivity.');
  e(['PPV', 'Positive Predictive Value', 'Precision'], 'The proportion of positive calls that are truly positive: true positives / (true positives + false positives).', 'It tells how much to trust a positive result.', 'It depends on prevalence: the same test has a lower PPV where the condition is rarer.');
  e(['NPV', 'Negative Predictive Value'], 'The proportion of negative calls that are truly negative: true negatives / (true negatives + false negatives).', 'It tells how much to trust a negative result.', 'It depends on prevalence.');
  e(['PPV at prevalence', 'NPV at prevalence'], 'The predictive value recomputed for a prevalence you specify, from the sensitivity and specificity, by Bayes theorem.', 'Use it to see how the test would perform in a population different from the study sample.');
  e(['Prevalence'], 'The proportion of the population (or sample) that truly has the condition.', 'It sets how many of the positive calls will be true positives.');
  e(['Accuracy'], 'The proportion of all samples classified correctly: (true positives + true negatives) / total.', '', 'It can mislead when classes are very unequal: calling everything negative scores high if positives are rare.');
  e(['Balanced Accuracy'], 'The average of sensitivity and specificity; with several classes, the mean of the per-class positive percent agreement (recall). It treats the classes equally even when one is much rarer.');
  e(['F1 Score', 'F1'], 'The harmonic mean of precision (PPV) and recall (sensitivity): 2 x PPV x sensitivity / (PPV + sensitivity).', 'It is high only when both are high.', 'It ignores true negatives.');
  e(['Positive Likelihood Ratio (LR+)', 'LR+', 'Positive Likelihood Ratio'], 'How much more likely a positive result is in a truly positive sample than in a truly negative one: sensitivity / (1 - specificity).', 'Larger is better; 1 means the result carries no information. Multiply the pre-test odds by it to get post-test odds.');
  e(['Negative Likelihood Ratio (LR-)', 'LR-', 'Negative Likelihood Ratio'], 'How much more likely a negative result is in a truly positive sample than in a truly negative one: (1 - sensitivity) / specificity.', 'Smaller is better; 1 means no information. Multiply the pre-test odds by it to get post-test odds.');
  e(['Diagnostic Odds Ratio'], 'The odds of a positive result in positive samples divided by the odds in negative samples: LR+ / LR-.', 'Larger means better discrimination; 1 means none.', 'It is a single number that hides the trade-off between sensitivity and specificity.');
  e(['Youden', 'Youden index', 'Youden index (maximum of sensitivity + specificity - 1)'], 'Youden index: sensitivity + specificity - 1, from 0 (no better than chance) to 1 (perfect). The cutoff that maximizes it is a common default.', '', 'It weights false positives and false negatives equally, which may not match the cost in your use.');
  e(['AUC', 'Area Under the Curve', 'AUC 1', 'AUC 2'], 'Area under the ROC curve: the probability that a randomly chosen positive sample scores higher than a randomly chosen negative one. 0.5 is chance and 1 is perfect.', 'Higher is better at separating the classes across all cutoffs.', 'It does not tell how the test performs at the cutoff you will use, nor how well calibrated the score is.');
  e(['ROC Curve'], 'A plot of sensitivity against 1 - specificity as the cutoff moves. A curve that bows toward the top left is a better test.');
  e(['DeLong Comparison of Correlated AUCs'], 'DeLong test comparing two AUCs measured on the same samples, which accounts for their correlation.', 'A small p-value says the two scores differ in AUC.');
  e(['Cutoff', 'Threshold'], 'The score value above which (or at or below which, depending on direction) a sample is called positive.', 'Moving it trades sensitivity against specificity.');
  e(['Optimal Cutoffs'], 'Cutoffs chosen by a stated criterion: the Youden-optimal one or the point of the ROC curve closest to the perfect corner (0, 1).');
  e(['Distance to (0, 1)', 'Closest to (0, 1)'], 'The distance from the ROC point of the cutoff to the perfect corner (0 false positives, 100% sensitivity). The smallest distance gives one criterion for a cutoff.');
  e(['Criterion'], 'The rule used to pick a cutoff.');
  e(['Confusion Matrix'], 'A 2 x 2 table of the test result against the true class: true positives, false positives, false negatives and true negatives. Sensitivity, specificity and predictive values come from it.');
  e(['Performance at Cutoff'], 'The sensitivity, specificity, predictive values and other measures at the chosen cutoff, with confidence intervals.');
  e(['TP', 'TN', 'FP', 'FN'], 'Counts in the confusion matrix: TP true positives, TN true negatives, FP false positives (called positive but negative), FN false negatives (called negative but positive).');
  e(['Wilson', 'Clopper-Pearson'], 'Methods for the confidence interval of a proportion. Clopper-Pearson is exact and conservative (it tends to be wider than needed); Wilson is approximate with good coverage.');
  e(['Cohen\'s kappa', 'Cohen’s kappa', 'Kappa', 'κ', 'Cohen\'s Kappa'], 'Agreement between two classifications beyond what chance would give: (observed agreement - chance agreement) / (1 - chance agreement). 1 is perfect, 0 is chance level.', '', 'It depends on prevalence and on the marginal rates, so compare kappas only for similar data.');
  e(['SE under H0'], 'The standard error of kappa if there were no agreement beyond chance; it is used for the z test that kappa differs from 0.');
  e(['McNemar'], 'McNemar test: compares two paired classifications by looking only at the samples on which they disagree. A small p-value says one calls positive more often than the other.');
  e(['Calibration'], 'Whether predicted probabilities match observed frequencies: samples are grouped by predicted probability and the observed positive rate is compared with the mean prediction.');
  e(['Hosmer-Lemeshow ChiSquare', 'Hosmer-Lemeshow'], 'Compares observed and expected positives across groups of predicted probability. A small p-value says the probabilities are poorly calibrated.', '', 'The result depends on how the groups are formed and has low power with small samples.');
  e(['Brier score'], 'The mean squared difference between the predicted probabilities and the actual outcome (1 for the true class, 0 otherwise), summed over the classes when there are several. 0 is perfect; lower is better.');
  e(['Mean Predicted'], 'The average predicted probability in the group.', 'It should be close to the observed rate when the model is calibrated.');
  e(['Observed Rate'], 'The proportion of truly positive samples in the group.');
  e(['Positives', 'Negatives'], 'The number of truly positive and truly negative samples used for the curve.');

  // ---- Response screening
  e(['Response Screening'], 'Tests many response columns at once against one factor and adjusts the p-values for the number of tests, so the hits can be trusted at a stated false discovery rate.');
  e(['Volcano Plot'], 'Each point is a tested column: effect size on the horizontal axis against -log10 of the p-value on the vertical axis. Points far out and high up have both a large effect and strong evidence.');
  e(['FDR PValue Plot'], 'The sorted raw and adjusted p-values. Points under the line are those that pass at the chosen false discovery rate.');
  e(['log2 FC', 'log2 Fold Change'], 'Log2 of the ratio of the group means (second level over first). 1 means twice as high, -1 half as high, 0 no difference.', 'Magnitude matters scientifically, along with the FDR.', 'Means of positive values are needed for the ratio.');
  e(['Columns tested'], 'The number of response columns tested (the size of the family for the FDR adjustment).');
  pat(/^Mean \S+$/i, ['Group mean'], 'The mean of the response column within the named group.', 'Compare the group means to see the direction and size of the difference.');
  pat(/^Significant, /i, ['Significant columns'], 'The number of columns that pass the stated criterion: a raw p below alpha, or an adjusted (FDR) p below alpha, optionally also with an effect beyond the threshold.');
  e(['Selected Columns'], 'The columns you selected in the table or volcano plot, which you can send to Y by X.');
  e(['Rank'], 'The position in the sorted list.');

  // ---- Dose-response and standard curves
  pat(/^Fit Curve of /i, ['Fit Curve'], 'A nonlinear least squares fit of the response against concentration or dose, with parameter estimates, EC values and model comparison.');
  e(['logistic4', 'Logistic 4P', '4PL'], 'Four-parameter logistic curve: lower asymptote, upper asymptote, EC50 (the dose halfway between them) and slope (steepness). It is symmetric on the log-dose scale.');
  e(['logistic5', 'Logistic 5P', '5PL'], 'Five-parameter logistic curve: the four-parameter logistic plus an asymmetry parameter, so the two sides of the curve can have different steepness.');
  e(['Logistic 3P', 'logistic3'], 'Three-parameter logistic curve: a four-parameter logistic with the lower asymptote fixed at 0.');
  e(['Michaelis Menten', 'michaelis_menten'], 'The Michaelis-Menten saturating curve: the response rises with dose toward a maximum, Vmax; the dose giving half of it is the Michaelis constant.');
  e(['Gompertz 3P', 'gompertz3'], 'A three-parameter asymmetric sigmoid curve (Gompertz) that rises slowly then saturates, with a different shape on each side of the inflection.');
  e(['EC50', 'ec50', 'IC50'], 'The dose or concentration giving a response halfway between the lower and upper asymptotes (for a falling curve it is called IC50).', 'A smaller EC50 means the response occurs at a lower dose.', 'This is the midpoint of the fitted curve, which is not necessarily the dose giving half of the maximum raw response.');
  e(['EC Values'], 'The doses giving chosen percentages of the response range between the asymptotes (for example EC10, EC50, EC90) with confidence intervals.');
  e(['Lower Asymptote', 'Upper Asymptote', 'Asymptote'], 'The response the curve approaches at very low or very high doses.');
  e(['Hill slope', 'Slope factor'], 'The steepness of the dose-response curve at its midpoint. Larger magnitudes mean a sharper transition.');
  e(['Inverse Prediction'], 'Reads unknowns off the curve: for a response value, the dose that the fitted curve gives, with a confidence interval from the delta method.', '', 'Accuracy falls near the asymptotes, where the curve is flat.');
  e(['Correlation of Estimates'], 'The correlations between the estimated parameters. Values near 1 in absolute value mean the parameters are hard to estimate separately from these data.');
  e(['Model Comparison'], 'Compares several fitted models of the same data by R-square, AICc and BIC.', 'Prefer the model with the lowest AICc or BIC, unless it is no better than a simpler one.');
  e(['AICc'], 'Akaike information criterion with a small-sample correction: a measure of fit that penalizes the number of parameters. Lower is better; only differences between models on the same data mean anything.', 'A difference of about 2 or more is commonly taken as real support for the lower-AICc model.');
  e(['BIC'], 'Bayesian information criterion: like AICc but with a heavier penalty on the number of parameters. Lower is better; compare only models on the same data.');
  e(['qPCR Efficiency', 'Efficiency, 10^(-1/slope) - 1', 'Efficiency (%)', 'Amplification efficiency'], 'The amplification efficiency of a qPCR standard curve: 10^(-1/slope) - 1 from the slope of Ct against log10 quantity. 100% means the amount doubles every cycle.', 'Values between 90% and 110% are usual targets.');
  e(['Curves'], 'The curves (or the pair of curves) compared in the row.');
  e(['Parallelism', 'Test of Parallelism'], 'Tests whether the grouped curves share their slope and asymptotes and differ only by a shift in EC50, by comparing a pooled fit with separate fits using an F test.', 'A small p-value says the curves are not parallel.');

  // ---- Method validation
  e(['Power'], 'The probability that a test will reject the null hypothesis when a specified true effect exists: one minus the probability of a missed effect.', 'The usual target is 0.8 or 0.9.', 'Power depends on the effect size assumed, the variability, alpha and the sample size.');
  e(['Detectable difference', 'Minimum detectable difference'], 'The smallest true difference that the study would detect with the stated power at the stated alpha, given the sample size and variability.');
  e(['Sample size'], 'The number of observations (or samples per group) needed or used.');
  e(['Limit of Blank', 'LoB'], 'The highest measurement result expected from blank samples with a stated probability (commonly the 95th percentile of blank results).', 'Results above the LoB are unlikely to come from a blank.');
  e(['Limit of Detection', 'LoD'], 'The lowest concentration that the method detects with a stated high probability (typically 95%), that is, the lowest concentration at which results exceed the Limit of Blank often enough.', 'Samples below it may be present but are not reliably detected.');
  e(['Limit of Quantitation', 'LoQ'], 'The lowest concentration measured with acceptable precision and bias, according to goals you set beforehand (for example a maximum CV).', 'It is at or above the LoD.');
  e(['Probit', 'Probit regression'], 'A regression of the hit rate (the proportion of replicates detected) on concentration using the cumulative normal curve, used to estimate the concentration detected with 95% probability.');
  e(['Hit rate', 'Detection rate'], 'The proportion of replicates at a concentration in which the analyte is detected.');
  e(['Deviation from Linearity', 'Deviation from linearity'], 'The difference between the measured mean at a level and the value given by the fitted straight line, in the units or in percent. Small deviations mean the response is linear over the range.');
  e(['TOST', 'Two One-Sided Tests'], 'Two one-sided tests: show that a difference lies within an equivalence margin (-delta, +delta) by rejecting both "the difference is at or below -delta" and "at or above +delta".', 'The TOST p-value is the larger of the two one-sided p-values; below alpha, the groups are equivalent within the margin.', 'A non-significant ordinary test does not show equivalence; only TOST (or an interval inside the margins) does.');
  e(['Equivalence margin', 'Equivalence bound'], 'The largest difference that is considered practically unimportant, set in advance from scientific or clinical judgment. TOST tests whether the difference lies within it.', '', 'The conclusion depends entirely on this choice; justify it before analyzing.');

  // ---- Survival
  e(['Product-Limit Survival Fit', 'Kaplan-Meier'], 'The Kaplan-Meier estimate of the survival curve: at each event time it multiplies the previous survival by the fraction that survived that time, among those still at risk. Censored subjects count until they leave.');
  e(['At risk', 'Number at risk'], 'The number of subjects still under observation (event-free and not censored) just before the time.');
  e(['Failed', 'Events'], 'The number of subjects who had the event at the time, or in the interval.');
  e(['Censored'], 'Subjects observed without the event up to the time they left the study or the follow-up ended. Their true event time is later than the last observation.');
  e(['Survival'], 'The estimated probability of remaining event-free beyond the time.', 'The curve only goes down; its median is where it crosses 0.5.');
  e(['Failure'], 'The estimated probability of having had the event by the time: 1 minus the survival.');
  e(['Median survival'], 'The time at which the estimated survival curve falls to 0.5. Half the subjects are expected to have had the event by then.', '', 'It is undefined if the curve never falls below 0.5.');
  e(['Survival at Time Points'], 'The estimated survival, with confidence limits, at the times you chose.');
  e(['Log-Rank', 'Log-Rank Observed and Expected'], 'The log-rank test compares survival curves of groups across the whole follow-up by comparing observed with expected events in each group; the table gives those counts.', 'A small p-value says the survival curves differ.', 'It is most powerful when hazards are proportional, and it does not give the size of the difference.');
  e(['Tests Between Groups'], 'Tests of whether the survival curves of the groups differ (log-rank and Wilcoxon/Gehan-Breslow). Wilcoxon gives more weight to early events.');
  e(['Cumulative Hazard', 'Nelson-Aalen Cumulative Hazard', 'Cumulative Hazard Plot'], 'The Nelson-Aalen estimate of the accumulated event rate over time: the sum over event times of events divided by number at risk. Survival is approximately exp(-cumulative hazard).');
  e(['Proportional Hazards Fit'], 'The Cox regression: it relates the hazard of the event to covariates without assuming a shape for the baseline hazard, giving a hazard ratio for each covariate.');
  e(['Ties in Cox Fit', 'Tie Handling', 'Ties'], 'How the Cox fit treats several events at the same time. Efron (the default) gives each tied death a share of the other tied deaths in its risk set; Breslow counts the whole risk set for each (the Stata default). Same if no times tie.', 'Use Efron unless you are reproducing an analysis that states Breslow.'),
  e(['Proportional Hazards Test'], 'Tests (Grambsch-Therneau, from scaled Schoenfeld residuals) whether the effect of each covariate stays constant over time.', 'A small p-value says hazards are not proportional.');
  e(['Schoenfeld Residuals'], 'Residuals of the Cox model that, plotted against time, show whether the effect of a covariate changes over time.');
  e(['Hazard Ratios'], 'The estimated hazard ratio for each covariate, with confidence limits.');
  pat(/^Survival by /i, ['Survival by covariate'], 'The Cox model survival curves for chosen values of the covariate, others held at their reference or mean.');
  pat(/^Survival: /i, ['Survival Plot'], 'Kaplan-Meier curves of the time-to-event, by group if one was chosen, with censoring marks and confidence bands.');
  e(['Whole Model Tests'], 'Tests of whether the Cox model as a whole improves on one without covariates: likelihood ratio, score and Wald tests.');

  // ---- DOE
  e(['Resolution'], 'Of a fractional factorial: the shortest word in its defining relation. III: main effects are aliased with two-factor interactions. IV: main effects are clear, two-factor interactions aliased with each other. V: both clear.');
  e(['Generators'], 'The relations that define which factor columns of a fractional factorial are built from products of others.');
  e(['Alias Structure', 'Alias Matrix'], 'Which effects cannot be told apart in the design because their columns are identical or correlated.', 'Check that the effects you care about are not aliased with each other.');
  e(['Aliased with'], 'The other effects that are confounded with this effect: the design cannot separate them.');
  e(['Coded Design'], 'The design with factor levels rescaled to -1 (low) and +1 (high), which makes coefficients comparable across factors.');
  e(['Design Diagnostics'], 'Measures of the quality of the design: efficiencies, prediction variance and power for the planned model.');
  e(['D-Efficiency'], 'A measure of how well the design estimates the model coefficients: 100 x (|X\'X| to the power 1/p) / n, where p is the number of parameters. 100 is the best possible for an orthogonal design.', 'Use it to compare designs with the same run count and model.');
  e(['G-Efficiency'], 'A measure of the worst-case prediction: 100 x p / (n x the largest relative prediction variance in the design region), capped at 100. Higher means no region is predicted much worse than average.');
  e(['Average relative prediction variance', 'Max relative prediction variance', 'Median relative prediction variance'], 'The prediction variance of the model at a point, divided by the error variance, summarized over the design region. Smaller means more precise predictions.');
  e(['Fraction of Design Space Plot'], 'For each prediction variance value, the fraction of the design region where the relative prediction variance is at or below it. A curve that stays low and flat means precise predictions across the region.');
  e(['Power Analysis'], 'The probability that each term would be detected if its coefficient had the size you anticipate, given the design, alpha and error standard deviation.', 'Power below 0.8 is often marked as inadequate.');
  e(['Half Normal Plot'], 'The absolute effects plotted against half-normal quantiles. Effects that fall near the line through the small ones are noise; those far off it are probably real.');
  e(['Pareto Plot of Estimates'], 'The estimated effects sorted by absolute size, to show which matter most.');
  e(['Center points'], 'Runs at the middle of all factor ranges. They let you check for curvature and estimate pure error.');
  e(['Design Summary'], 'The factors, the number of runs, the design type and its main properties.');
  e(['Run order'], 'The order in which the runs are to be done. Randomizing it protects against drift over time.');

  // ---- Multivariate, PCA, clustering
  e(['Correlations'], 'The matrix of pairwise Pearson correlations of the columns, each from -1 to 1.', 'Strong positive or negative values show variables that move together or oppositely.');
  e(['Covariance Matrix'], 'The variances of the columns on the diagonal and the covariances (unscaled correlations, in the product of the units) off the diagonal.');
  e(['Pairwise Correlations'], 'Each pair of columns listed with its correlation, 95% limits and p-value, using all rows that have both values.');
  e(['Nonparametric Correlations'], 'Rank-based correlations (Spearman rho and Kendall tau-b) that need no straight-line relationship or normality.');
  e(['Inverse Correlations'], 'The inverse of the correlation matrix. Its diagonal entries are the variance inflation factors, which show collinearity.');
  e(['Partial Correlations'], 'The correlation between two columns after removing the linear effect of all the other columns.', 'A large raw correlation that vanishes here is explained by the other variables.');
  e(['Simple Statistics'], 'The mean, standard deviation, count, minimum and maximum of each column.');
  e(['Color Map on Correlations'], 'The correlation matrix drawn as colors, optionally ordered by clustering so that groups of related columns sit together.');
  e(['Scatterplot Matrix'], 'Every pair of columns plotted against each other, with density ellipses showing the strength of each correlation.');
  e(['Outlier Analysis'], 'Distances that measure how unusual each row is across all the columns together, with an upper control limit (UCL) above which a row is a potential outlier.');
  e(['Mahalanobis Distances'], 'The distance of each row from the multivariate center, scaled by the covariance of the columns so that correlated directions count appropriately.', 'Points beyond the limit are unusual in the combination of values, even if each value alone is ordinary.');
  e(['Jackknife Distances'], 'Mahalanobis distances computed with each row left out of the mean and covariance, so that an outlier cannot mask itself.');
  e(['T Square'], 'Hotelling T-square of each row: its squared Mahalanobis distance within the principal-component model, compared with an upper control limit.');
  e(['DModX'], 'Distance to the model in X: how far each row lies from the principal-component subspace, that is, the size of what the components do not explain.');
  e(['Item Reliability', 'Cronbach’s α', 'Cronbach\'s α', 'Cronbach\'s alpha', 'α'], 'Cronbach alpha: the internal consistency of a set of columns treated as items of one scale, from their covariances. Higher means the items vary together.', 'Values of about 0.7 or more are often called acceptable.', 'High alpha does not prove the items measure one thing, and it rises as items are added.');
  e(['Standardized α'], 'Cronbach alpha computed from the mean inter-item correlation, which treats all the items as if they had equal variances.');
  e(['Excluded Col'], 'The column left out when computing alpha in this row. If alpha rises when it is left out, that item fits the scale poorly.');
  e(['Eigenvalue', 'Eigenvalues'], 'The variance carried by a principal component. With standardized columns the eigenvalues sum to the number of columns, so an eigenvalue above 1 carries more than an average column.', 'Larger eigenvalues are the more important components.');
  e(['Cum Percent'], 'The cumulative percent of the total variance explained by this and the preceding components.');
  e(['Eigenvectors'], 'The weights (loadings) with which each original column contributes to each principal component.');
  e(['Scree Plot'], 'The eigenvalues plotted in order. The point where the curve flattens (the elbow) suggests how many components are worth keeping.');
  e(['Score Plot'], 'The rows plotted by their values on two principal components: clusters, trends and outliers become visible.');
  e(['Loading Plot'], 'The columns plotted by their weights on two components. Columns near each other are positively correlated; opposite sides, negatively.');
  e(['Biplot'], 'The score plot and the loading plot drawn together, to relate rows to the columns that drive them.');
  e(['Principal Components', 'Principal Components: on Correlations'], 'Principal components are new axes, uncorrelated, ordered by the variance they explain, built as weighted sums of the original columns.', 'The first few often capture most of the structure.', 'They are a summary of variance, not necessarily of what matters biologically.');
  e(['Hierarchical Clustering'], 'Builds a tree of nested clusters by repeatedly merging the two closest groups, using the chosen distance and linkage method. Cut the tree to get a number of clusters.');
  e(['Dendrogram'], 'The tree of the clustering. The height at which two branches join shows the distance between the groups; cut across it for k clusters.');
  e(['Distance Graph'], 'The distance at which each merge happened. A sudden jump suggests a natural number of clusters just before it.');
  e(['Clustering History'], 'The merges in order: the step, the number of clusters left, the distance at which the merge happened, and the two items joined.');
  e(['Leader', 'Joiner'], 'The two items (rows or clusters) that were joined at that step of the clustering.');
  e(['Cluster Summary'], 'For each cluster, its size and the mean of each column, with the columns that stand out.');
  e(['Two Way Clustering'], 'A heat map with both rows and columns ordered by clustering, so groups of similar rows and the columns that define them are adjacent.');
  e(['Ward', 'ward'], 'Ward linkage merges the pair of clusters that gives the smallest increase in the total within-cluster sum of squares, which tends to give compact clusters of similar size.');
  e(['Number of Clusters'], 'The number of clusters remaining after the step.');
  e(['Distance'], 'The dissimilarity at which two clusters were joined, under the chosen distance and linkage.');


  // ---- more labels the tiles print
  e(['Actual'], 'The true (observed) class or value, as opposed to the predicted one.');
  e(['Predicted'], 'The class or value predicted by the test or model.');
  e(['Actual \\ Predicted'], 'A confusion table: rows are the true class and columns the class the model predicted. Counts on the diagonal are correct calls.');
  pat(/ vs /, ['Confusion table'], 'A table of one classification against another: counts on the diagonal are agreements, those off the diagonal are disagreements.');
  e(['by Variable'], 'The second column of the pair being compared; the first column of the pair is under Variable.');
  e(['Variable'], 'The column the row describes (the first column of a pair when a by Variable is shown).');
  pat(/^FDR and effect/i, ['FDR and effect'], 'The number of columns that pass the false discovery rate and also have an effect at least as large as the stated threshold.');
  e(['L-R ChiSquare', 'LR ChiSquare'], 'The likelihood ratio chi-square for the effect: twice the loss in log-likelihood when the effect is removed from the model.', 'Large values, with a small Prob>ChiSq, say the effect matters.');
  e(['Lost DFs'], 'Degrees of freedom the effect loses because its columns are linearly dependent on the other effects (it is aliased or confounded with them).');
  e(['Lower', 'Upper'], 'The lower or upper end of the interval shown. In a curve fit, the lower or upper asymptote parameter: the response the curve approaches at very low or very high doses.');
  e(['Model parameters'], 'The number of coefficients in the planned model: the intercept, main effects, interactions and quadratic terms.');
  pat(/^Parts x operators/i, ['Study layout'], 'The layout of the gauge study: the number of parts, operators and replicate measurements.');
  e(['S'], 'The rank statistic S. In a two-sample rank test it is the sum of the ranks of the first group; in the signed-rank test it is the sum of the ranks of positive differences minus n(n+1)/4.');
  e(['Test Statistic S'], 'The signed-rank statistic S: the sum of the ranks of the positive differences minus its expected value n(n+1)/4 under the null hypothesis of symmetry about 0.');
  e(['Test Statistic ChiSquare'], 'The chi-square statistic for the standard deviation test: (n - 1) x s^2 / s0^2, where s is the sample SD and s0 the hypothesized SD.');
  e(['Tolerance'], 'The width of the allowed range, the upper minus the lower specification limit (USL - LSL).');

  // ---- assumptions, effect sizes, equivalence
  pat(/^Assumptions?$/i, ['Assumptions'], 'Checks of the assumptions behind the analysis (normality, equal variance, outliers, influence, fit), each with its result and plain advice. The checks never change an analysis by themselves.', 'Treat a flag as a prompt to look at the data, not as a verdict.');
  e(['Check'], 'The assumption or property examined in the row.');
  e(['Result'], 'The outcome of the check or test in the row. For an equivalence test: Equivalent when both one-sided p-values are below alpha, otherwise equivalence is not shown.');
  pat(/^Shapiro-Wilk,/i, ['Shapiro-Wilk on residuals or differences'], 'Shapiro-Wilk test of normality applied to the model residuals, the paired differences, or the values within a level (Royston 1995). W near 1 is normal-looking; a small p-value is evidence against normality.', 'With small n it has little power; with large n small departures are flagged. Look at the plots.');
  pat(/^(Brown-Forsythe|Levene|Bartlett), equal variances/i, ['Equal variance test'], 'Test of whether the groups have the same variance. A small p-value says the spreads differ, which affects tests that pool the variance.', '', 'Bartlett is sensitive to non-normality.');
  pat(/^Breusch-Pagan/i, ['Studentized Breusch-Pagan'], 'Tests whether the residual spread changes with X (Koenker\'s studentized form): n times R-square from regressing the squared residuals on X, compared with chi-square. A small p-value means non-constant variance.', 'Then standard errors and prediction limits are unreliable; consider a log transform or weights.');
  pat(/^Outliers, /i, ['Outliers (studentized residual)'], 'Counts observations whose externally studentized residual (residual divided by an SD estimated without that observation) is above 3 in absolute value.', 'A flag is a prompt to check the row, not a reason to delete it.');
  pat(/^Cook's distance/i, ['Cook\'s distance'], 'How much the fitted values change when one observation is left out: e^2 h / (p s^2 (1 - h)^2). Points above the rule of thumb 4/n are flagged; above 1 is a stronger caution.', 'Fit the model without the flagged rows to see how much it moves.', 'The 4/n cutoff is a rule of thumb.');
  e(['Studentized residual', 'Externally studentized residual'], 'A residual divided by its estimated standard deviation, where the SD is estimated without that observation. Values beyond about 3 in absolute value are unusual.');
  e(['Group sizes'], 'The smallest and largest number of observations in a group. Very unequal or very small groups weaken tests that assume equal variances.');
  e(['Difference on mean, slope'], 'The slope of the paired differences regressed on the pair means (proportional bias). A slope away from 0 means the disagreement changes with the level of the measurement.', 'A small p-value says the bias is proportional, so a single mean difference misleads.', 'With few pairs the slope is imprecise.');
  e(['Proportional bias'], 'A difference between two methods that grows or shrinks with the size of the measurement, so the methods disagree by a ratio instead of a constant amount.', 'Tested by regressing the differences on the pair means.');
  e(['Effect Sizes', 'Equivalence Test', 'Equivalence'], 'Effect sizes standardize group differences; the equivalence test (TOST) asks whether the difference lies inside a margin you set, rather than whether it is different from 0.');
  e(['d_z', 'd_z (mean difference / SD of differences)'], 'The paired effect size: the mean of the differences divided by their standard deviation. It depends on how the pairs were formed, so it is not comparable with a two-group d.');
  e(['Hedges\' g_z', 'g_z'], 'The paired effect size d_z with Hedges\' small-sample bias correction applied.');
  pat(/^(Lower|Upper) \d+(\.\d+)?%$/, ['Confidence limit'], 'The lower or upper end of the confidence interval at the stated level.', 'About that percentage of intervals built this way over repeated studies would cover the true value.');
  e(['95% CI', '95% interval', '90% interval', '90% CI'], 'A confidence interval at the stated level. The level is the long-run share of such intervals that cover the true value.');
  e(['p (> -margin)', 'p (difference > -margin)'], 'One-sided p-value for the first of the two TOST tests: the null hypothesis is that the true difference is at or below the lower margin. A small p-value rejects it.', 'Equivalence needs both one-sided p-values below alpha.');
  e(['p (< +margin)', 'p (difference < +margin)'], 'One-sided p-value for the second of the two TOST tests: the null hypothesis is that the true difference is at or above the upper margin. A small p-value rejects it.', 'Equivalence needs both one-sided p-values below alpha.');
  e(['TOST p'], 'The TOST p-value: the larger of the two one-sided p-values. Below alpha means the difference is shown to lie inside the margins.', 'Equivalent exactly when the 1 - 2 alpha interval (90% at alpha 0.05) lies inside the margins.');
  e(['Margin'], 'The equivalence or noninferiority margin: the largest difference you regard as unimportant, chosen before the analysis from scientific judgment.', '', 'The conclusion depends entirely on this choice.');

  // ---- Tabulate
  e(['All'], 'All rows (or all columns) combined: the summary for the whole table or the whole group, ignoring the grouping.');
  e(['Column %', 'col_pct'], 'The cell count as a percent of the total of its column.');
  e(['Row %', 'row_pct'], 'The cell count as a percent of the total of its row.');
  e(['Percent of Total', 'pct_total'], 'The count as a percent of all the rows used in the table.');
  e(['N Used', 'n_used'], 'The number of rows used in the table after the filter and the exclusions.');
  e(['CV', 'CV %', 'CV (%)', 'Coefficient of Variation'], 'Coefficient of variation: the standard deviation as a percent of the mean (100 x SD / mean). It compares spread across levels of different size.', '', 'It is meaningful only for ratio-scale values that are positive.');
  e(['Geometric Mean', 'GeoMean', 'geomean'], 'The geometric mean: the n-th root of the product of the values, or the exponential of the mean of the logs. Defined for positive values.', 'It suits quantities that vary by ratios, such as titers or copy numbers.');
  e(['Sum'], 'The sum of the values.');

  // ---- sample size and power
  e(['Calculator'], 'The sample size or power calculation chosen, such as two means, paired means, ANOVA, one or two proportions, equivalence, diagnostic accuracy, standard deviation interval or correlation.');
  e(['Solved for'], 'The quantity the calculation solves for: the sample size, the power, or the detectable effect.');
  e(['Target power'], 'The power you want: the chance of detecting the effect if it is real. Commonly 0.8 or 0.9.');
  e(['Power at this n', 'Power (at this n)'], 'The probability that the test rejects the null hypothesis at the sample size shown, if the effect is the one you specified.', '', 'It is only as good as the assumed effect size and standard deviation.');
  e(['n per group', 'n, group 1', 'n, group 2', 'n, total'], 'The number of observations needed per group (or in group 1, group 2 or in total) to reach the target power, rounded up to a whole number.');
  e(['n, continuous solution'], 'The sample size from the formula before rounding up to a whole number.');
  e(['Noncentrality'], 'The noncentrality parameter of the test statistic\'s distribution when the effect is real. Larger values mean higher power.');
  e(['Degrees of freedom'], 'The degrees of freedom of the reference distribution used in the calculation (numerator and denominator for F).');
  e(['SD of the group means'], 'The standard deviation of the true group means (with divisor k - 1 for k groups): how spread out the groups are expected to be.');
  e(['Difference in means to detect', 'Mean difference to detect', 'Difference to detect'], 'The true difference between means that the study is designed to detect: the smallest difference you care about.', 'Smaller differences need much larger samples.');
  e(['True difference'], 'The true difference between the groups assumed for the calculation (0 when you expect the groups to be identical).');
  e(['Null proportion'], 'The proportion stated by the null hypothesis, the value you test against.');
  e(['True proportion'], 'The proportion assumed to be true when computing power or sample size.');
  e(['Difference from the null proportion', 'Difference in proportions to detect'], 'The difference in proportions that the study is designed to detect.');
  e(['Proportions'], 'The two proportions assumed for the groups.');
  e(['Correlation to detect'], 'The true correlation the study is designed to detect.');
  e(['Rejection region'], 'For an exact binomial test: the counts at or beyond which the null hypothesis is rejected.');
  e(['Actual size of the test'], 'For an exact test, the real chance of a false rejection when the null hypothesis is true. Because counts are whole numbers it is usually below the nominal alpha.');
  e(['Question'], 'Whether the test asks for equivalence (the difference lies within the margin both ways) or noninferiority (the difference is not worse than the margin in one direction).');
  e(['Half-width', 'Half-width of the interval'], 'Half the width of the confidence interval: the plus-or-minus distance from the estimate. Smaller half-widths need larger samples.');
  e(['Relative half-width', 'Relative half-width of the interval'], 'The half-width of the interval as a fraction of the estimate; 0.2 means the interval is about the estimate plus or minus 20 percent.');
  pat(/^\d+(\.\d+)?% interval, times the estimate/i, ['Interval as multiples of the estimate'], 'The confidence interval for a standard deviation expressed as lower and upper multiples of the estimate.');
  pat(/^Total subjects \(prevalence/i, ['Total subjects'], 'The total number of subjects to enrol so that the required number of cases (or non-cases) is expected, given the prevalence.');
  e(['Allocation ratio'], 'The sample size of group 2 divided by that of group 1. Unequal allocation needs more subjects in total than equal allocation for the same power.');
  e(['Alpha level'], 'The significance level assumed in the calculation.');

  // ---- limits of detection and quantitation
  pat(/^Blank results \(B\)/i, ['Blank results'], 'The number of blank results (B) used for the Limit of Blank.');
  pat(/^LoB nonparametric/i, ['LoB, nonparametric'], 'The Limit of Blank from the 95th percentile of the ordered blank results, interpolating between ranks (position 0.5 + 0.95 B). It makes no distribution assumption.');
  pat(/^LoB parametric/i, ['LoB, parametric'], 'The Limit of Blank from the blank mean plus 1.645 times the blank SD (the 95th normal percentile). It assumes the blanks are roughly normal.');
  e(['LoB used'], 'The Limit of Blank carried into the LoD calculation (nonparametric or parametric, as chosen): the highest result expected from blank samples with 95% probability.');
  pat(/^Low-level results \(L\)/i, ['Low-level results'], 'The number of results (L) from the low-level samples, used to estimate the standard deviation that enters the LoD.');
  pat(/^Samples \(J\)/i, ['Low-level samples'], 'The number of different low-level samples (J) the low-level results come from.');
  e(['DF (L - J)'], 'The degrees of freedom of the pooled standard deviation: the number of low-level results minus the number of samples.');
  e(['Pooled SD (SD_L)', 'SD_L'], 'The pooled standard deviation of the low-level samples: each sample\'s variance about its own mean, pooled over samples with L - J degrees of freedom.');
  pat(/^c_p\s*=/i, ['c_p multiplier'], 'The multiplier 1.645 / (1 - 1 / (4 (L - J))): the 95th normal percentile with a small-sample correction that tends to 1.645 as L - J grows.');
  pat(/^LoD with (non)?parametric LoB/i, ['LoD with a given LoB'], 'The Limit of Detection, the LoB plus c_p times the pooled low-level SD, using the stated LoB.', 'Samples at the LoD should exceed the LoB about 95% of the time.');
  e(['LoD used'], 'The Limit of Detection carried forward: the LoB plus c_p times the pooled SD of low-level samples. The lowest level that is distinguished from a blank with 95% probability.');
  e(['Low results at or below the LoB'], 'The percent of low-level results that fall at or below the LoB. Around 5% is expected if the LoD is right.', 'Much more than 5% means the LoD is too low.');
  e(['Blanks'], 'The number of blank results (for the lot).');
  e(['Low results'], 'The number of low-level results (for the lot).');
  e(['Replicates', 'Trials'], 'The number of replicate measurements at the concentration.');
  e(['Hits'], 'The number of replicates in which the analyte was detected.');
  e(['Concentration'], 'The concentration of the analyte at the level, in the units of your data.');
  e(['Detection level'], 'The probability of detection at which the concentration is reported: 95% gives the usual LoD.');
  e(['log10'], 'The base-10 logarithm of the concentration; the probit interval is calculated on this scale.');
  pat(/^Wilson (lower|upper)/i, ['Wilson interval'], 'The lower or upper limit of the Wilson score confidence interval for the hit rate (detected / replicates). It behaves well for small counts and for rates near 0 or 1.');
  e(['Fitted'], 'The detection probability given by the fitted probit curve at the concentration.');
  e(['Pearson resid.', 'Pearson residual'], 'The difference between observed and fitted hits divided by the binomial standard deviation sqrt(n p (1 - p)). Values beyond about 2 point to a poorly fitting level.');
  e(['z Ratio'], 'The estimate divided by its standard error, compared with the standard normal distribution (a Wald test).');
  pat(/^Iterations \(IRLS\)/i, ['Iterations'], 'The number of iterations of the iteratively reweighted least squares algorithm that fits the probit model until the estimates stop changing.');
  e(['Null deviance'], 'The deviance (twice the log-likelihood gap from the saturated model) of the model with only an intercept.');
  pat(/^Deviance \(/i, ['Deviance'], 'Twice the log-likelihood difference between the saturated model and the fitted model. Compared with chi-square on the residual DF as a goodness-of-fit check.', 'A large value with a small p-value means the probit curve fits the hit rates poorly.');
  e(['Pearson ChiSquare'], 'The sum of the squared Pearson residuals: another goodness-of-fit statistic for the probit curve, compared with chi-square on the residual degrees of freedom.');
  e(['Levels in the fit', 'Levels used'], 'The number of concentration levels used in the fit (concentration 0 cannot be used on a log scale).');
  pat(/^Concentration where the fitted CV/i, ['Concentration at the CV goal'], 'The concentration at which the fitted power curve of CV against concentration reaches the CV goal. Above it the fit predicts the CV is at or below the goal.', '', 'It is an extrapolation if outside the tested levels.');
  e(['Meets goal'], 'Whether the level meets the CV goal (and the bias goal, if set). The lowest level that meets them is the LoQ.');
  e(['Mean measured'], 'The mean of the measured results at the level.');

  // ---- linearity
  e(['Assigned', 'Assigned (assigned)', 'Assigned value'], 'The expected (assigned or reference) value of the level, in the units of the measurement.');
  e(['Order 1', 'Order 2', 'Order 3'], 'The polynomial order of the fit: 1 is a straight line, 2 adds a squared term, 3 adds a cubed term.');
  e(['Polynomial'], 'The value of the best-fitting polynomial at the level, which allows curvature.');
  e(['Line'], 'The value of the straight-line fit at the level.');
  e(['SE of Regression'], 'The standard error of the regression: the typical distance of the points from the fitted curve. The polynomial order with the smallest value is taken as best.');
  e(['Weighted SSE'], 'The error sum of squares when each point is weighted (here by 1/x^2), so that low levels count as much as high levels in relative terms.');
  e(['Lack of Fit F'], 'The F ratio of lack of fit to pure error from the replicates: tests whether the straight line misses structure in the level means.', 'A small Prob > F says the line does not fit.');
  e(['Deviation %'], 'Deviation from linearity at the level: the best polynomial minus the straight line, in measurement units or as a percent of the line.', 'Compare it with the allowable nonlinearity at the level.');
  e(['Allowable', 'Allowable nonlinearity', 'Allowable nonlinearity %'], 'The largest deviation from the straight line you accept at the level, set as a percent of the line (with an optional absolute floor). A level passes if the deviation is within it.', '', 'The limit is your choice; this tile does not claim compliance with any guideline.');
  e(['Verdict'], 'Whether the deviation at the level is within the allowable nonlinearity (pass or fail), and the overall verdict for the study.');
  e(['Interval includes 100'], 'Whether the confidence interval of the percent recovery includes 100%, meaning no detectable bias at that level.');
  e(['Recovery %', 'Recovery', 'Recovery (%)'], 'Percent recovery: 100 x the mean measured value over the assigned value at the level. 100% means the assay returns the assigned value on average.');
  e(['Pooled SD'], 'The pooled standard deviation of the replicates across levels: the within-level variability (repeatability) combined into one number.');
  e(['Pooled CV %', 'Pooled CV'], 'The pooled coefficient of variation of the replicates across the levels with replicates: within-level spread as a percent of the mean.');
  e(['Goal CV %', 'Goal CV'], 'The repeatability goal you set: levels or the pooled CV above it are flagged.');
  e(['Against the goal'], 'Whether the pooled CV meets the goal CV you set.');
  e(['Linear range'], 'The widest block of consecutive levels (four or more) over which the polynomial method, refit on that block alone, finds no deviation beyond the allowable limit.');

  // ---- precision, reference intervals, stability
  e(['Satterthwaite degrees of freedom', 'Satterthwaite DF'], 'The approximate degrees of freedom of a variance built as a weighted sum of mean squares (Satterthwaite 1946). They set the chi-square confidence limits of an SD and the upper verification limit.', 'Fewer degrees of freedom give wider intervals; below 1 no limits are computed.', 'It is an approximation, rough with few days or runs.');
  e(['Between-run', 'Between-run SD'], 'Variation between runs on the same day (the run-to-run component of the nested model), after removing repeatability.');
  e(['Between-day', 'Between-day SD'], 'Variation between days (the day-to-day component of the nested model), after removing repeatability and between-run variation.');
  e(['Between-site', 'Between-lot', 'Between-site SD'], 'Variation between the sites (or lots) above the days in the nested model.');
  e(['Within-laboratory', 'Within-lab SD', 'Within-lab', 'Within-laboratory SD'], 'Within-laboratory SD: repeatability, between-run and between-day variation combined, the imprecision of one laboratory over time. Its square is the sum of those variance components.');
  e(['Within-lab CV %', 'Within-laboratory CV', 'Repeatability CV %', 'Reproducibility CV %'], 'The SD of that component divided by the mean, times 100 (the mean is treated as fixed). It makes imprecision comparable across levels.');
  e(['Reproducibility SD'], 'Reproducibility SD: the within-laboratory SD combined with the between-site (or lot) component, the imprecision when conditions change across sites.');
  pat(/^(SD|CV) (lower|upper)/i, ['SD or CV limit'], 'The lower or upper end of the confidence interval of the SD (chi-square with Satterthwaite degrees of freedom); CV limits divide the SD limits by the mean.', 'A wide interval means the study is too small to pin the imprecision down.');
  e(['% of Total Variance'], 'The variance of the component as a percent of the total variance (the components add up to the total).', 'It shows which source of variation dominates.');
  e(['Quantity'], 'The imprecision measure being verified against a claim: the repeatability or the within-laboratory SD (or CV).');
  e(['Claim'], 'The imprecision the assay claims (an SD or a CV percent), which the observed value is verified against.');
  e(['sqrt(χ²/DF)', 'sqrt(chi2/DF)'], 'The factor that turns the claim into the upper verification limit: the square root of the chi-square quantile at one minus alpha divided by its degrees of freedom.');
  e(['Upper Verification Limit', 'UVL'], 'The largest observed SD (or CV) still consistent with the claim: the claim times sqrt(chi-square at 1 - alpha / DF), one-sided. An observed value at or below it passes.', 'Passing means the study did not show imprecision worse than claimed.', 'The limit grows as degrees of freedom fall; a small study verifies less.');
  e(['Reference limits', 'Reference interval', 'Reference Interval'], 'The range that covers the central part of results from healthy subjects (by default the 2.5th to 97.5th percentile, 95%), used to judge whether a patient result is unusual.', '', 'It describes the reference population, not a clinical decision limit.');
  e(['Lower limit'], 'The lower end of the interval shown: a lower reference limit, or in an acceptance check the lower confidence limit that must reach the bound.');
  e(['Upper limit'], 'The upper end of the interval shown: an upper reference limit, or in an acceptance check the upper confidence limit that must stay under the bound.');
  e(['Nonparametric', 'Nonparametric limits'], 'Reference limits taken directly as percentiles of the results (rank (n + 1)p rule), with no assumption about the distribution. They need about 120 or more results for a 95% interval.');
  e(['Parametric', 'Parametric limits'], 'Reference limits from the mean plus or minus z SD on the chosen scale (raw, log or Box-Cox) and transformed back. They assume the data are normal on that scale.');
  e(['Robust', 'Robust limits'], 'Reference limits from the biweight location and midvariance scale, which resist outliers, with bootstrap intervals. They suit small samples that may hold outliers.');
  e(['Box-Cox lambda', 'Lambda', 'λ'], 'The power of the Box-Cox transform chosen by profile likelihood (grid -2 to 2). Lambda 1 leaves the scale as it is, 0 is the log, 0.5 a square root.', 'The transform aims to make the data close to normal.');
  e(['Biweight location', 'Biweight midvariance', 'Biweight'], 'Tukey biweight estimates of the center and spread: observations far from the center get less and less weight, so outliers have little pull.');
  e(['Tukey fences (1.5 × IQR)', 'Tukey fences'], 'The interval from the first quartile minus 1.5 x IQR to the third quartile plus 1.5 x IQR. Values outside it are flagged as possible outliers.', '', 'A flag is not a reason to delete a result.');
  e(['Flagged by Tukey'], 'The results outside the Tukey fences, with their row numbers. They are flagged, not removed.');
  e(['Dixon-Reed, low end', 'Dixon-Reed, high end', 'Dixon-Reed'], 'The Dixon-Reed outlier check: the gap between an extreme value and its neighbor divided by the range. A ratio of at least one third flags the value.');
  e(['Partitioning z', 'Harris-Boyd z'], 'A z statistic comparing the means of two groups (for example sexes) to decide whether they need separate reference intervals, judged against the critical z*.');
  e(['Critical z*'], 'The cutoff for the partitioning z: 3 x sqrt(mean group size / 120). A larger z suggests separate reference intervals.');
  e(['SD ratio'], 'The ratio of the larger to the smaller group SD. A ratio above 1.5 points to partitioning even if the means are close.');
  e(['Suggestion'], 'The recommendation from the rules above: combine the groups or partition (separate intervals).');
  e(['Groups'], 'The groups compared in the row.');
  e(['Mean, first', 'Mean, second'], 'The mean of the first and of the second group of the pair.');
  e(['Results outside'], 'How many of the results fall outside the interval being verified, and how many below and above.');
  e(['Expected outside'], 'The number (and percent) of results expected outside a reference interval of this coverage: 5% for a central 95% interval.');
  e(['Exact binomial tail'], 'The exact probability of at least as many results outside the interval as observed, if the true outside fraction were the expected one.', 'A small value says the interval does not fit these results.');
  e(['20-result rule'], 'The common check when exactly 20 results are verified against an existing interval: 2 or fewer outside accepts, 3 or 4 means test 20 more, 5 or more rejects.');
  e(['Interval being verified'], 'The existing reference interval you supplied, drawn on the plot to compare with the results.');
  e(['Poolability of Lots', 'Poolability'], 'Whether the lots can be combined: an analysis of covariance tests equal slopes first, then equal intercepts, at the pooling level (0.25 by default).', 'A large p-value (above the level) means the lots are treated as poolable.', 'The usual 0.25 level is deliberately lenient to protect against missing real differences.');
  e(['Common slope'], 'A model in which all lots share one slope but keep their own intercepts. It is used when the lots do not differ in how fast they change.');
  e(['Models Compared'], 'The shelf life under the alternative models (separate lines, common slope, one pooled line) for comparison, with the root mean square error of each.');
  e(['Shelf life', 'Shelf Life'], 'The first time at which the one-sided confidence bound of the mean response reaches the acceptance limit. Before it, the mean is expected to stay within the limit with the stated confidence.', '', 'A shelf life beyond the longest observed time is an extrapolation.');
  pat(/^Shelf life \(/i, ['Shelf life (time units)'], 'The first time at which the one-sided confidence bound of the mean response reaches the acceptance limit, in the time units of the study.', '', 'Beyond the longest observed time it is an extrapolation.');
  pat(/^Shortest shelf life/i, ['Shortest shelf life'], 'The shelf life of the lot (or line) that fails first under the model: the overall shelf life is the shortest of them.');
  e(['One-sided confidence bound'], 'A bound that the true mean response is expected to stay on one side of with the stated confidence (for example 95%). Shelf life is where this bound meets the limit.');
  e(['Fitted line reaches limit'], 'The time at which the fitted line itself (not the confidence bound) reaches the limit. It is later than the shelf life, which uses the bound.');
  e(['Limit'], 'Which acceptance limit applies in the row: lower or upper.');
  e(['Limit value'], 'The acceptance limit in the units of the measurement.');
  e(['Limited by'], 'The lot or line (and limit) that sets the shortest shelf life.');
  e(['Longest observed time'], 'The last time point in the data. A shelf life beyond it is an extrapolation.');
  e(['Extrapolated'], 'Whether the shelf life lies beyond the longest observed time, so it rests on extending the fitted line rather than on data.', 'Yes means treat it as a projection.');
  e(['Basis'], 'How the shelf life was obtained: the bound crossed the limit within the observed times, or only by extrapolation, or it did not cross.');
  e(['Baseline'], 'The lot\'s mean value at its first time, the reference for the percent change from time zero.');
  e(['Times'], 'The number of different time points observed for the lot.');
  e(['% of baseline per unit'], 'The slope expressed as a percent of the baseline value per unit of time: how fast the value changes relative to where it started.');
  e(['Change from time zero %'], 'The mean at the time minus the baseline, as a percent of the baseline.');
  pat(/^Within \+\/-/i, ['Within the allowed drift'], 'Whether the percent change from time zero stays within the allowable drift you set.');
  pat(/^At level/i, ['Pooling decision'], 'The result of the poolability test at the stated level: whether the lots can be pooled (p above the level) or not.');
  e(['Root MSE'], 'Root mean square error of the model: the typical distance of the measurements from the fitted line, in the units of the measurement.');
  e(['Error DF'], 'The error degrees of freedom of the model.');
  e(['Error SS on DF'], 'The error sum of squares and its degrees of freedom in the model that supplies the denominator of the F test.');

  // ---- partition (decision trees)
  e(['-log10(p)'], 'In this tile: minus log10 of the split\'s p-value multiplied by the number of candidate cuts of that column (a Bonferroni adjustment, capped at 1), capped at 300.', 'Larger is a stronger split: 2 means an adjusted p of 0.01.', 'It picks and ranks splits; after many candidate splits it is still a selection result, not a confirmatory test.');
  e(['p (unadjusted)'], 'The p-value of the best cut of the column before the adjustment for the number of cuts tried: an F test for a continuous response, a chi-square for G squared with a nominal one.', '', 'It is too optimistic because the best of many cuts was chosen.');
  e(['Cuts tried'], 'The number of candidate cuts of the column in the node; the p-value is multiplied by it for the adjusted -log10(p).');
  e(['G2', 'G squared', 'G²'], 'The likelihood-ratio chi-square of a split for a nominal response: twice the gain in log-likelihood from separating the two groups, with K - 1 degrees of freedom for K response levels.', 'Larger means the split separates the response levels better.');
  e(['Best split'], 'The split with the largest -log10(p) for the leaf (the factor and cut that separate the response best).');
  e(['Split', 'Splits'], 'A division of one leaf into two by a single factor: a cut value for a continuous factor, or a grouping of levels for a nominal one. Each split improves the fit to the response.');
  e(['Leaf', 'Leaves'], 'A final group of rows at the end of the tree (a node that is not split further). Its mean or class rates are the tree\'s prediction for rows that land in it.');
  e(['Node'], 'A group of rows in the tree: the whole table at the top, then the groups made by the splits.');
  e(['Number of splits', 'Number of Splits', 'Number of leaves'], 'How many splits have been made, and the number of leaves they produce (one more than the splits).');
  e(['Minimum size split'], 'The smallest number of rows a leaf needs before it can be split further.');
  e(['Portion'], 'The share of the total criterion reduction (sum of squares or G squared) that splits on the column produced: its contribution to the tree.', 'Columns with large portions drive the tree.');
  e(['Column Contributions'], 'For each factor, the reduction in the criterion (sum of squares or G squared) from the splits that use it, and its portion of the total.');
  e(['Split History'], 'The tree\'s fit after each split: how RSquare (or the log-likelihood) improved as splits were added.');
  e(['Split made'], 'The split (node and factor) that took the tree to this row of the history.');
  e(['Predicts'], 'The response level the leaf predicts: the most common one among its rows.');
  pat(/^Rate \(/i, ['Class rates in the leaf'], 'The proportion of the leaf\'s rows in each response level, in the order shown. The predicted class is the one with the largest rate.');
  e(['Misclassified'], 'The number of rows whose actual class differs from the class their leaf predicts.');
  e(['Misclassification rate'], 'The share of rows that the tree classifies wrongly (misclassified rows divided by all rows).', '', 'Measured on the same rows that grew the tree it is optimistic; check on independent data.');
  e(['Target level'], 'The response level whose rate orders the levels of a nominal factor when searching for splits.');

  // ---- expression QC
  e(['RLE', 'RLE median', 'Relative log expression'], 'Relative log expression: each feature value minus that feature\'s median over all samples, summarized per sample. Samples of a clean data set center near 0 with similar spread.', 'An RLE median far from 0 or a wide box signals a technical shift.');
  e(['Median r', 'Median correlation'], 'The median of a sample\'s correlations with every other sample. A sample far below the others (by the MAD rule) is flagged as an outlier.');
  e(['IQR'], 'Interquartile range: the 75th minus the 25th percentile of the sample\'s values, a spread measure that resists outliers.');
  e(['Detected'], 'The number of features with a value above the detection threshold in the sample. Very low counts suggest a failed or low-input sample.');
  e(['Flags'], 'The quality flags raised for the sample: low correlation with the others, few features detected, or an RLE shift.');
  pat(/^PC\d+$/, ['Principal component'], 'A principal component of the samples-by-features table: an axis of the largest remaining variation. The association table tests each against the metadata.', 'A leading component explained by batch suggests a batch effect.');

  // ---- differential expression
  e(['log FC', 'logFC', 'Log fold change'], 'The difference of the model means of the two classes in the units of the data: a log2 fold change when the values are log2.', 'Zero means no difference; 1 on a log2 scale is a doubling.');
  e(['Average expression', 'AveExpr', 'Average'], 'The average of the feature\'s values over the samples (log scale). It places the feature on the MA plot and is used when the prior variance follows the trend.');
  e(['Moderated t'], 'A t statistic whose standard error uses the empirical Bayes posterior variance, which borrows strength across features (Smyth 2004). It is steadier than the ordinary t when samples are few.', 'Larger magnitude means stronger evidence.');
  e(['Moderated F'], 'The F statistic from the same moderated model for the test that the classes differ at all, using the posterior variance.');
  e(['t (ordinary)'], 'The ordinary t statistic of the contrast with the feature\'s own residual variance, shown for comparison with the moderated t.');
  e(['Prior degrees of freedom'], 'The strength of the empirical Bayes prior, estimated from how the per-feature variances scatter. Large values pull each feature\'s variance strongly toward the common value.', 'Infinite means the variances look equal.');
  e(['Prior variance', 'Prior variance (median)'], 'The prior estimate of the variance that each feature\'s own variance is shrunk toward. With the trend option it depends on average expression; the median is shown.');
  e(['Posterior variance'], 'The shrunken variance of a feature: a weighted average of the prior variance and the feature\'s own, (d0 s0^2 + d s^2) / (d0 + d), used in the moderated statistics.');
  e(['Adjusted p-value', 'Adj p', 'adj.P.Val'], 'The p-value adjusted across all features tested in the contrast (Benjamini-Hochberg by default), controlling the false discovery rate.', 'Below alpha means a hit at that false discovery rate.');
  e(['Adjustment'], 'How the p-values were adjusted across features (for example Benjamini-Hochberg), with the alpha and the log fold change threshold used.');
  pat(/^p < /i, ['Features with p below alpha'], 'The number of features whose raw p-value is below alpha, before adjusting for the many features tested.');
  pat(/^FDR p < /i, ['Features with adjusted p below alpha'], 'The number of features whose adjusted p-value is below alpha.');
  e(['Up', 'Down'], 'The number of significant features whose log fold change exceeds the threshold upward (up) or downward (down).');
  e(['Tested'], 'The number of features tested in the contrast.');
  e(['Contrast'], 'The comparison tested: the difference between two classes (later minus earlier), one class against the rest, or a combination you named.');
  e(['Feature'], 'The measured variable analyzed, such as a gene, protein or probe (one column of the table).');
  e(['Features', 'Features used'], 'The number of feature columns analyzed.');
  e(['Samples used'], 'The number of samples (rows) used after leaving out rows with missing design values.');

  // ---- heat map, consensus clustering
  e(['Cluster of samples'], 'The cluster (from cutting the sample tree) a row of the table describes, with its size and how its samples spread over the annotation levels.');
  e(['Consensus', 'Consensus matrix'], 'For each pair of samples, the fraction of resamples in which they were clustered together, among those in which both were drawn. 1 means always together, 0 never.', 'Blocks of values near 1 with values near 0 between them mean stable clusters.');
  e(['PAC', 'Proportion of ambiguous clustering'], 'The share of sample pairs whose consensus lies strictly between the lower and upper edge (0.1 and 0.9 by default): pairs that are sometimes together and sometimes not.', 'Smaller is a more stable clustering; the k with the smallest PAC is recommended as advice only.');
  e(['Area under CDF'], 'The area under the empirical cumulative distribution of the consensus values. It equals 1 minus the mean consensus.');
  e(['Relative change'], 'The relative change in the area under the CDF from the previous k to this k. A small change suggests that more clusters add little.');
  e(['Mean silhouette'], 'The average silhouette width of the samples (here on 1 - consensus as the distance): how well each sample fits its own cluster compared with the nearest other one.', 'Values near 1 are well separated; near 0 overlapping.');
  e(['Silhouette', 'Silhouette width'], 'For a sample, (b - a) / max(a, b), where a is its average distance to its own cluster and b to the nearest other cluster. It runs from -1 to 1; here the distance is 1 minus the consensus.');
  e(['Cluster sizes'], 'The number of samples in each cluster for this k.');
  e(['Cluster consensus'], 'The average consensus between all pairs of samples within the cluster. Near 1 means the cluster was almost always found together.');
  e(['Mean item consensus (own)'], 'The average over the cluster\'s samples of their item consensus with their own cluster.');
  pat(/^to \d+$/i, ['Item consensus'], 'The item consensus of a sample with the numbered cluster: its average consensus with the members of that cluster (excluding itself).', 'A sample belongs where this is highest; two high values mean it is ambiguous.');
  e(['k'], 'The number of clusters tried.');
  e(['Adjusted Rand index', 'ARI'], 'Agreement between two partitions of the samples (for example clusters and known classes) corrected for chance: 1 is identical, 0 is what random assignment would give, and it can be slightly negative.');

  // ---- classifier and classification performance
  e(['Shrunken centroid threshold', 'Threshold (shrinkage)'], 'In nearest shrunken centroids, the amount by which each class centroid is soft-thresholded toward the overall centroid. A larger value removes more features; it is tuned by cross-validation.');
  e(['Nested cross-validation'], 'Cross-validation in which a tuning parameter is chosen by an inner cross-validation inside each outer training fold, so that the outer test folds never influence the tuning and the performance estimate stays honest.');
  e(['Learning Curve', 'Learning curve'], 'Performance of the classifier against the size of the training set. A curve still rising suggests more samples would help; a flat one suggests they would not.');
  e(['Feature Stability'], 'How often each feature was selected (or kept) across the cross-validation fits. Features chosen in nearly every fit are stable candidates.');
  e(['Share of fits'], 'The fraction of the cross-validation fits in which the feature was selected.');
  e(['Fits'], 'The number of cross-validation fits in which the feature was selected.');
  e(['Samples (classes)'], 'The number of samples and how many there are in each class.');
  e(['Validation'], 'The validation scheme: k-fold stratified or leave-one-out, repeats, grouping that keeps replicates of a subject together, and whether the parameter was tuned by nested cross-validation.');
  e(['Calibration error (ECE)', 'ECE'], 'Expected calibration error: the top predicted probability of each sample is grouped into 10 equal bins, and the gaps between accuracy and mean confidence in each bin are averaged, weighted by bin size.', 'Smaller is better; 0 means confidences match accuracy.');
  e(['Log loss'], 'The average of minus the log of the probability the classifier gave to the true class. It punishes confident wrong predictions heavily; lower is better.');
  e(['Macro F1'], 'The unweighted average of the per-class F1 scores (each the harmonic mean of that class\'s precision and recall), so every class counts equally.');
  e(['Multi-class AUC (Hand and Till)', 'Hand and Till AUC', 'Hand-Till AUC'], 'The Hand and Till multi-class AUC: the average over all pairs of classes of the pairwise AUC (each pair\'s two directions averaged). 0.5 is chance and 1 perfect.');
  e(['True \\ Predicted'], 'Confusion matrix: rows are the true class and columns the predicted class. Counts on the diagonal are correct calls.');
  pat(/^Threshold \d/i, ['Probability threshold'], 'Samples whose highest class probability is below the threshold receive no call; the share of samples that do get a call is the fraction called.');
  e(['Fraction called', 'Fraction Called'], 'The share of samples that receive a call (the rest are indeterminate or no call).', '', 'A higher threshold raises accuracy among called samples by calling fewer.');
  e(['PPA', 'Positive percent agreement'], 'Positive percent agreement: of the samples whose reference class is the one in question, the share that the test calls that class. It equals sensitivity for that class.');
  e(['NPA', 'Negative percent agreement'], 'Negative percent agreement: of the samples whose reference class is not the one in question, the share the test does not call that class. It equals specificity for that class.');
  e(['Weighted kappa', 'Kappa (weighted)'], 'Cohen\'s kappa for ordered classes in which disagreements are weighted by their distance (linear or quadratic), so near misses count less than far ones.');
  e(['Fleiss\' kappa', 'Fleiss kappa', 'Fleiss’ kappa'], 'Chance-corrected agreement among several calls on the same samples (such as repeats or runs): the observed agreement minus the agreement expected by chance, over one minus the chance agreement.', '', 'It depends on class prevalence; compare only for similar data.');
  e(['Indeterminate', 'Indeterminate rate'], 'The number (or share) of samples for which the test gives no call.', 'A high rate lowers usefulness even when the calls made are accurate.');
  pat(/^Indeterminate \(/i, ['Indeterminate calls'], 'The number of samples with the indeterminate (no call) label.');
  e(['Indeterminate / samples'], 'Indeterminate calls out of the samples in the row.');
  e(['Rate'], 'The proportion of samples in the row that are indeterminate: indeterminate calls divided by samples.');
  e(['Agreement', 'Overall percent agreement'], 'The proportion of samples whose call equals the reference class (overall percent agreement). An indeterminate call counts as not agreeing when all samples are used.');
  e(['Agree / all'], 'The number of agreeing calls out of all samples in the row.');
  e(['Agree / called'], 'The number of agreeing calls out of the samples that received a call.');
  e(['Among called'], 'Agreement among the called samples only, leaving out the indeterminate calls.');
  e(['By chance'], 'The agreement expected by chance from the marginal call and reference rates, used in kappa.');
  e(['Chance-corrected'], 'Agreement measures that remove the part expected by chance: Cohen\'s kappa, and the weighted kappa for ordered classes.');
  e(['Class-averaged'], 'Measures that average the per-class results with equal weight: balanced accuracy (mean PPA) and macro F1.');
  pat(/^Bootstrap lower/i, ['Bootstrap interval'], 'The lower or upper limit of a percentile bootstrap interval: the estimate recomputed on resampled samples and the middle part of the results taken.');
  e(['Valid resamples'], 'The number of bootstrap resamples in which the measure could be computed.');
  e(['Exact lower', 'Exact upper'], 'The lower or upper limit of the exact (Clopper-Pearson) interval for the proportion.');
  e(['Wilson half-width'], 'Half the width of the Wilson interval of the rate: the plus-or-minus uncertainty of the estimate.');
  pat(/^Samples for half-width/i, ['Samples needed'], 'The number of samples of the class needed for the Wilson interval of the PPA to have the target half-width, assuming the observed rate.');
  e(['Samples of the class'], 'The number of samples whose reference class is this class.');
  e(['Of class / others'], 'The number of samples of the class and the number of all other samples used for the one-against-rest AUC.');
  e(['Probability column'], 'The column of predicted probabilities for the class used to compute its AUC.');
  e(['Same call / samples with both'], 'The number of samples that got the same call in both runs out of the samples measured in both.');
  e(['Calls', 'Calls by run'], 'The number of calls for the sample, and the call made in each run.');
  e(['Must be at least', 'Must be at most'], 'The acceptance bound you set for the criterion: the lower confidence limit must reach it (or, for the indeterminate rate, the upper limit must stay under it).');
  pat(/\((truth|call)\)$/i, ['Reference or call column'], 'The reference class (truth) or the class called, as taken from the column you chose.');

  // ---- enrichment
  e(['Over-representation', 'ORA'], 'Over-representation analysis: tests whether a set contains more flagged features than expected by chance, with the hypergeometric test against the background.');
  e(['Hypergeometric p-value', 'Hypergeometric test'], 'The probability of at least k flagged members in a set of K members, when n of N background features are flagged and the set were a random draw: P(X >= k).', 'Small values mean the set holds more flagged features than chance.');
  e(['Fold enrichment', 'Fold'], 'Over-representation: the share of the set\'s members that are flagged, divided by the share of the background that is flagged: (k / K) / (n / N). Above 1 means enriched.');
  e(['Flagged'], 'The number of features flagged (significant) in the set, out of the flagged features in the background.');
  e(['ES', 'Enrichment score'], 'Enrichment score: the largest deviation from zero of the running sum that steps up at set members and down at other features along the ranked list.', 'Positive means the set concentrates at the top of the ranking, negative at the bottom.');
  e(['NES', 'Normalized enrichment score'], 'In this tile: the enrichment score divided by the mean absolute value of the same-sign permutation null scores of the set. It makes sets of different size comparable.', 'Magnitudes above 1 mean beyond the typical null; the sign gives the direction.', 'It is this tile\'s own normalization, not a claim to match any other program\'s.');
  e(['Leading edge', 'Leading Edge'], 'The members of the set that lie before the peak of the running sum (for a positive score). They are the members that drive the enrichment; the count is shown per set.');
  e(['Member'], 'A feature that belongs to the gene set, with its rank and statistic.');
  e(['Set'], 'A gene set (a named list of features, for example a pathway) being tested.');
  e(['Size'], 'The number of the set\'s members found in the table (the ones that can be tested).');
  e(['Gene sets', 'Sets tested'], 'The number of gene sets given, and how many were tested after dropping sets with too few or too many members in the table.');
  e(['Ranking statistic'], 'The column used to rank the features from high to low in the preranked analysis, with the number of positive values.');
  pat(/^FDR < /i, ['Sets with FDR below alpha'], 'The number of sets whose false discovery rate is below alpha.');
  pat(/^Nominal p < /i, ['Sets with p below alpha'], 'The number of sets whose unadjusted p-value is below alpha.');
  e(['p'], 'The p-value of the set: for over-representation the hypergeometric probability; for the preranked analysis from seeded permutations, (1 + same-sign null scores at least as extreme) / (1 + permutations).', 'Many sets are tested, so use the FDR.');

  e(['FDR', 'False discovery rate', 'q-value'], 'False discovery rate: the expected share of false discoveries among the items called significant at this level. Here the adjusted p-value of the set.', 'FDR below 0.05 means about 5% of such calls are expected to be false.');
  e(['Samples'], 'The number of samples (rows) in the group, cluster or row.');

  e(['Repeatability SD'], 'Repeatability SD: the standard deviation of replicate results within a run (same sample, same conditions), the smallest component of imprecision.');

  // ---- Misc labels
  e(['Data Filter'], 'Restricts every analysis in the report to the rows that match your choices. Results are recomputed on those rows.');
  e(['Rows'], 'The row states panel: exclude rows from analysis, hide them, or mark and color them.');
  e(['Phase'], 'A section of the data with its own control limits, for example before and after a change.');

  // ------------------------------------------------------------------ lookup
  const norm = (s) => /^[A-Za-z]\d$/.test(String(s).trim()) ? String(s).trim() : String(s == null ? '' : s).normalize('NFKC').toLowerCase().replace(/[’‘`´]/g, "'").replace(/[−–—]/g, '-').replace(/(\w)-(?=\w)/g, '$1').replace(/[\s_.,:'"]+/g, '');
  const INDEX = new Map(); const TERMS = [];
  ENTRIES.forEach((en, i) => {
    const t = { id: 't' + i, term: en.names[0], aliases: en.names.slice(1), def: en.def, how: en.how, caution: en.caution };
    TERMS.push(t);
    for (const n of en.names) { const k = norm(n); if (k && !INDEX.has(k)) INDEX.set(k, t); }
  });
  const PAT = PATTERNS.map(([rx, i]) => [rx, TERMS[i]]);
  /** The entry for a label as a tile prints it, or null. Trailing counts such as "(120)" or "(30 groups)" are ignored. */
  function lookup(text) {
    const s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (!s || s.length > 90) return null;
    let t = INDEX.get(norm(s)); if (t) return t;
    const stripped = s.replace(/\s*\([^)]*\)\s*$/, '').trim();
    if (stripped && stripped !== s) { t = INDEX.get(norm(stripped)); if (t) return t; }
    for (const [rx, ent] of PAT) if (rx.test(s)) return ent;
    return null;
  }

  // ------------------------------------------------------------------ attach: markers, tooltip, Ask Claude
  let tile = '';
  const origConnect = K.connect;
  if (typeof origConnect === 'function') K.connect = function (opts) { try { tile = (opts && (opts.toolName || opts.name)) || tile; } catch (err) { /* keep */ } return origConnect.apply(this, arguments); };
  const tileName = () => { if (tile) return tile; try { const sa = window.__STEMLEAF_STANDALONE; if (sa && sa.tool) return String(sa.tool); } catch (err) { /* none */ } return ''; };
  const tileLabel = () => { const n = tileName(); return n ? n.replace(/_/g, ' ') : 'Stemleaf'; };

  const css = document.createElement('style'); css.setAttribute('data-gl-style', '');
  css.textContent = [
    '.gl-term{text-decoration:underline dotted;text-decoration-color:#6b7b8c;text-underline-offset:2px;cursor:help}',
    '.gl-term:focus-visible{outline:1px dotted #333;outline-offset:1px}',
    '.gl-tip{position:fixed;z-index:95;box-sizing:border-box;max-width:min(340px,calc(100vw - 12px));background:#fffef8;color:#111;border:1px solid #8a8a8a;box-shadow:0 3px 10px rgba(0,0,0,.25);padding:7px 9px;font:12px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;text-align:left;white-space:normal;font-weight:400}',
    '.gl-tip[hidden]{display:none}',
    '.gl-tip b{display:block;font-weight:700;margin-bottom:2px}',
    '.gl-tip p{margin:3px 0 0}',
    '.gl-tip .gl-how{color:#1d3d5c}',
    '.gl-tip .gl-caution{color:#7a3b00}',
    '.gl-tip .gl-ask{margin-top:6px;display:inline-block;padding:0;border:0;background:none;color:#2f6189;text-decoration:underline;cursor:pointer;font:inherit}',
    '.gl-tip .gl-ask:disabled{color:#666;cursor:default;text-decoration:none}',
    '.gl-list{margin:4px 0 0;padding:0}',
    '.gl-list dt{font-weight:700;margin-top:5px}',
    '.gl-list dd{margin:1px 0 0 0}',
  ].join('\n');
  (document.head || document.documentElement).appendChild(css);

  const done = new WeakSet();
  const SELECTORS = 'table:not(.sl-datatable) th, .sl-title, table.sl-table:not(.sl-datatable) tbody tr > td:first-child:not(.num)';
  const found = new Map(); // term id -> term, for the report listing
  /** Mark the matching elements under root. */
  function attach(root) {
    root = root || document;
    const els = root.querySelectorAll ? root.querySelectorAll(SELECTORS) : [];
    for (const el of els) {
      if (done.has(el) || el.closest('.gl-tip, [data-gl-node]')) continue;
      done.add(el);
      const t = lookup(el.textContent); if (!t) continue;
      el.classList.add('gl-term'); el.setAttribute('data-gl', t.id); found.set(t.id, t);
      const isTitle = el.classList.contains('sl-title');
      if (!isTitle && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
    }
    return els.length;
  }

  let tip = null, tipFor = null, hideTimer = null, lastPointer = 'mouse', shownAt = 0;
  function ensureTip() {
    if (tip) return tip;
    tip = document.createElement('div'); tip.className = 'gl-tip'; tip.id = 'gl-tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true;
    tip.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    tip.addEventListener('mouseleave', () => scheduleHide(250));
    document.body.appendChild(tip); return tip;
  }
  const cellText = (c) => (c ? c.textContent.replace(/\s+/g, ' ').trim() : '');
  /** The value shown next to the label: the first body cells of a header's column, or the cells beside a row label. */
  function valueOf(el) {
    try {
      if (el.classList.contains('sl-title')) return '';
      const tr = el.closest('tr'); if (!tr) return '';
      if (el.tagName === 'TH' && el.closest('thead')) {
        const table = el.closest('table'); const i = el.cellIndex; const vals = [];
        for (const r of table.querySelectorAll('tbody tr')) { const v = cellText(r.cells[i]); if (v) vals.push(v); if (vals.length >= 3) break; }
        return vals.join(', ');
      }
      const vals = []; let c = el.nextElementSibling; while (c && vals.length < 3) { const v = cellText(c); if (v) vals.push(v); c = c.nextElementSibling; }
      return vals.join(', ');
    } catch (err) { return ''; }
  }
  function hasHost() { const c = K.chat && K.chat._ctx; return !!(c && !c.standalone && c.app); }
  function position(el) {
    const r = el.getBoundingClientRect(); const vw = document.documentElement.clientWidth || window.innerWidth, vh = document.documentElement.clientHeight || window.innerHeight;
    tip.style.left = '0px'; tip.style.top = '0px';
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = r.left; if (x + tw > vw - 6) x = vw - tw - 6; if (x < 6) x = 6;
    let y = r.bottom + 3; if (y + th > vh - 6) { const above = r.top - th - 3; y = above >= 6 ? above : Math.max(6, vh - th - 6); }
    tip.style.left = Math.round(x) + 'px'; tip.style.top = Math.round(y) + 'px';
  }
  function show(el) {
    const t = TERMS.find((x) => x.id === el.getAttribute('data-gl')); if (!t) return;
    clearTimeout(hideTimer);
    ensureTip(); if (tipFor && tipFor !== el) tipFor.removeAttribute('aria-describedby');
    tipFor = el; tip.textContent = '';
    const head = document.createElement('b'); head.textContent = t.term; tip.appendChild(head);
    const add = (cls, label, text) => { if (!text) return; const p = document.createElement('p'); if (cls) p.className = cls; if (label) { const s = document.createElement('strong'); s.textContent = label + ' '; p.appendChild(s); } p.appendChild(document.createTextNode(text)); tip.appendChild(p); };
    add('gl-def', '', t.def); add('gl-how', 'How to read it:', t.how); add('gl-caution', 'Caution:', t.caution);
    if (hasHost()) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'gl-ask'; b.textContent = 'Ask Claude';
      b.addEventListener('click', async (ev) => {
        ev.preventDefault(); ev.stopPropagation(); const v = valueOf(el);
        const q = `In the ${tileLabel()} report, what does "${t.term}" mean for my data${v ? ` (the value shown is ${v})` : ''}? Please explain in plain terms and say how to read this number.`;
        b.disabled = true; b.textContent = 'sending…';
        let r = { ok: false }; try { r = await K.chat.ask(q, {}, {}); } catch (err) { r = { ok: false }; }
        b.textContent = r.ok ? 'sent' : 'in context; type your question in the chat'; setTimeout(hide, 2500);
      });
      tip.appendChild(b);
    }
    tip.hidden = false; shownAt = Date.now(); el.setAttribute('aria-describedby', 'gl-tip'); position(el);
  }
  function hide() { clearTimeout(hideTimer); if (tip) tip.hidden = true; if (tipFor) { tipFor.removeAttribute('aria-describedby'); tipFor = null; } }
  function scheduleHide(ms) { clearTimeout(hideTimer); hideTimer = setTimeout(hide, ms); }
  const termOf = (target) => (target && target.closest ? target.closest('.gl-term') : null);

  // A tip opens after the pointer has rested on a term for HOVER_MS (so passing over a table does not open one), or at once on a
  // click, a tap or keyboard focus.
  const HOVER_MS = 900; let hoverTimer = null, hoverEl = null;
  const cancelHover = () => { clearTimeout(hoverTimer); hoverTimer = null; hoverEl = null; };
  document.addEventListener('pointerdown', (ev) => { lastPointer = ev.pointerType || 'mouse'; cancelHover(); if (tip && !tip.hidden && !tip.contains(ev.target) && !termOf(ev.target)) hide(); }, true);
  document.addEventListener('mouseover', (ev) => { const el = termOf(ev.target); if (el && el !== tipFor && lastPointer !== 'touch') { if (hoverEl !== el) { cancelHover(); hoverEl = el; hoverTimer = setTimeout(() => { const t = hoverEl; cancelHover(); if (t && t.isConnected) show(t); }, HOVER_MS); } } else if (el && el === tipFor) clearTimeout(hideTimer); });
  document.addEventListener('mouseout', (ev) => { const el = termOf(ev.target); if (el && !(ev.relatedTarget && el.contains(ev.relatedTarget))) { if (hoverEl === el) cancelHover(); if (!(ev.relatedTarget && tip && tip.contains(ev.relatedTarget))) scheduleHide(250); } });
  document.addEventListener('focusin', (ev) => { const el = termOf(ev.target); if (el && lastPointer === 'key') show(el); });
  document.addEventListener('focusout', (ev) => { const el = termOf(ev.target); if (el && !(ev.relatedTarget && tip && tip.contains(ev.relatedTarget))) scheduleHide(150); });
  document.addEventListener('click', (ev) => {
    const el = termOf(ev.target); if (!el || el.classList.contains('sl-title')) return; // a title click toggles its node
    cancelHover(); if (tipFor === el && tip && !tip.hidden && Date.now() - shownAt > 400) hide(); else show(el); // a click or tap opens the tip, a second one closes it
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Tab') lastPointer = 'key'; if (ev.key === 'Escape') { cancelHover(); if (tip && !tip.hidden) hide(); } }, true);
  window.addEventListener('scroll', () => { if (tip && !tip.hidden && Date.now() - shownAt > 400) hide(); }, true);
  window.addEventListener('resize', () => { if (tip && !tip.hidden) hide(); });

  // ------------------------------------------------------------------ report listing (collapsed node at the end of the report)
  let listSig = '';
  function listing(root) {
    const rep = (root && root.querySelector ? root : document).querySelector('.sl-report') || document.getElementById('root'); if (!rep) return [];
    const ids = new Set(); rep.querySelectorAll('.gl-term[data-gl]').forEach((el) => { if (!el.closest('[data-gl-node]')) ids.add(el.getAttribute('data-gl')); });
    return TERMS.filter((t) => ids.has(t.id));
  }
  function syncListing() {
    const rep = document.querySelector('.sl-report'); if (!rep || typeof K.node !== 'function') return;
    const terms = listing(document); const sig = terms.map((t) => t.id).join(',');
    const existing = rep.querySelector(':scope > [data-gl-node]');
    if (existing && existing.getAttribute('data-gl-node') === sig) return;
    if (existing) existing.remove();
    if (!terms.length) return;
    const dl = document.createElement('dl'); dl.className = 'gl-list';
    for (const t of terms) { const dt = document.createElement('dt'); dt.textContent = t.term; const dd = document.createElement('dd'); dd.textContent = t.def + (t.how ? ' ' + t.how : ''); dl.append(dt, dd); }
    const node = K.node(`Glossary (${terms.length} term${terms.length === 1 ? '' : 's'} in this report)`, [dl], { collapsed: true });
    node.setAttribute('data-gl-node', sig); rep.appendChild(node);
  }

  // ------------------------------------------------------------------ observer
  let timer = null;
  function scan() { try { attach(document); syncListing(); } catch (err) { /* never break a tile */ } }
  function schedule() { clearTimeout(timer); timer = setTimeout(scan, 120); }
  function start() {
    scan();
    try {
      new MutationObserver((muts) => { for (const m of muts) { if (m.type === 'childList' && [...m.addedNodes].some((n) => n.nodeType === 1 && !n.closest('.gl-tip') && !(n.hasAttribute && n.hasAttribute('data-gl-node')))) { schedule(); return; } } })
        .observe(document.documentElement, { childList: true, subtree: true });
    } catch (err) { /* no observer: the first scan still ran */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  K.glossary = { terms: TERMS, lookup, attach, listing };
})();
