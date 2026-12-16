# Citations

Every source cited in the product, checked on 2026-11-10. "Verified" means the work exists with the authors, year, title, journal or publisher, volume and pages shown, checked against the record named in the Status column. It does not mean that the tile reproduces the paper. Where a tile says it follows a method, it computes what its description states and does not claim to reproduce the paper or to comply with any guideline.

Sources of the checks: PubMed (metadata tool, by PMID), Crossref (api.crossref.org, by title and author), publisher or library records found by web search, and for ICH Q1E the guideline PDF itself. Where a detail could not be confirmed it is left out of the product or marked "could not verify" here. A DOI or PMID is listed only when it was seen in a record.

Totals: 78 sources. Verified 73, corrected 3 (Box and Cox, Frick, CLSI C28-A3), could not verify 2 (Murtagh 1985 publisher, CLSI EP05-A3 and EP15-A3). Several of the verified rows carry a named caveat in the Status column (one page, an ISBN or a claim about what the work says that was not confirmed), and C28-A3 also has an unconfirmed claim about its text.

## Biomedical and clinical chemistry (PubMed)

| Source | Identifier | Used in | Status |
|---|---|---|---|
| Kroll MH, Emancipator K (1993). A theoretical evaluation of linearity. Clin Chem 39(3): 405-413. | PMID 8448849 | Linearity (`linearity.mjs`), plugin skill | verified, PubMed |
| Kroll MH, Emancipator K, Floering D, Tholen D (1999). An algorithm for finding the linear region in a nonlinear data set. Comput Biol Med 29(5): 289-301. | PMID 10463796, DOI 10.1016/s0010-4825(99)00011-6 | Linearity | verified, PubMed |
| Armbruster DA, Pry T (2008). Limit of blank, limit of detection and limit of quantitation. Clin Biochem Rev 29 Suppl 1: S49-52. | PMID 18852857 | Limit of Detection (`limit_of_detection.mjs`, UI, `op_limit_of_detection.R`), plugin skill | verified, PubMed |
| Horn PS, Pesce AJ, Copeland BE (1998). A robust approach to reference interval estimation and evaluation. Clin Chem 44(3): 622-631. | PMID 9510871 | Reference Interval | verified, PubMed |
| Harris EK, Boyd JC (1990). On dividing reference data into subgroups to produce separate reference ranges. Clin Chem 36(2): 265-270. | PMID 2302771 | Reference Interval | verified, PubMed |
| Reed AH, Henry RJ, Mason WB (1971). Influence of statistical method used on the resulting estimate of normal range. Clin Chem 17(4): 275-284. | PMID 5552364 | Reference Interval | verified, PubMed |
| Robinson MD, Oshlack A (2010). A scaling normalization method for differential expression analysis of RNA-seq data. Genome Biol 11(3): R25. | PMID 20196867, DOI 10.1186/gb-2010-11-3-r25 | `lib/matrix.mjs` (TMM) | verified, PubMed |
| Anders S, Huber W (2010). Differential expression analysis for sequence count data. Genome Biol 11(10): R106. | PMID 20979621, DOI 10.1186/gb-2010-11-10-r106 | `lib/matrix.mjs` (median ratio) | verified, PubMed |
| Bullard JH, Purdom E, Hansen KD, Dudoit S (2010). Evaluation of statistical methods for normalization and differential expression in mRNA-Seq experiments. BMC Bioinformatics 11: 94. | PMID 20167110, DOI 10.1186/1471-2105-11-94 | `lib/matrix.mjs` (upper quartile) | verified, PubMed |
| Bolstad BM, Irizarry RA, Astrand M, Speed TP (2003). A comparison of normalization methods for high density oligonucleotide array data based on variance and bias. Bioinformatics 19(2): 185-193. | PMID 12538238, DOI 10.1093/bioinformatics/19.2.185 | `lib/matrix.mjs` (quantile normalization) | verified, PubMed |
| Smyth GK (2004). Linear models and empirical Bayes methods for assessing differential expression in microarray experiments. Stat Appl Genet Mol Biol 3: Article 3. | PMID 16646809, DOI 10.2202/1544-6115.1027 | Differential Expression (tool, op) | verified, PubMed |
| Subramanian A, Tamayo P, Mootha VK, et al. (2005). Gene set enrichment analysis: a knowledge-based approach for interpreting genome-wide expression profiles. PNAS 102(43): 15545-15550. | PMID 16199517, DOI 10.1073/pnas.0506580102 | Enrichment (tool, UI, op) | verified, PubMed |
| Foroutan M, Bhuva DD, Lyu R, Horan K, Cursons J, Davis MJ (2018). Single sample scoring of molecular phenotypes. BMC Bioinformatics 19: 404. | PMID 30400809, DOI 10.1186/s12859-018-2435-4 | `plain/gene_sets.mjs` (signature_score rank) | verified, PubMed |
| Gandolfo LC, Speed TP (2018). RLE plots: Visualizing unwanted variation in high dimensional data. PLoS ONE 13(2): e0191629. | PMID 29401521, DOI 10.1371/journal.pone.0191629 | Expression QC (tool, op) | verified, PubMed |
| Tibshirani R, Hastie T, Narasimhan B, Chu G (2002). Diagnosis of multiple cancer types by shrunken centroids of gene expression. PNAS 99(10): 6567-6572. | PMID 12011421, DOI 10.1073/pnas.082099299 | Classifier (tool, UI, op) | verified, PubMed |
| Wright G, Tan B, Rosenwald A, Hurt EH, Wiestner A, Staudt LM (2003). A gene expression-based method to diagnose clinically distinct subgroups of diffuse large B cell lymphoma. PNAS 100(17): 9991-9996. | PMID 12900505, DOI 10.1073/pnas.1732008100 | Classifier (linear predictor score) | verified, PubMed |
| Friedman J, Hastie T, Tibshirani R (2010). Regularization paths for generalized linear models via coordinate descent. J Stat Softw 33(1): 1-22. | PMID 20808728 | Classifier (elastic net) | verified, PubMed (DOI not looked up) |
| Senbabaoglu Y, Michailidis G, Li JZ (2014). Critical limitations of consensus clustering in class discovery. Sci Rep 4: 6207. | PMID 25158761, DOI 10.1038/srep06207 | Consensus Clustering | verified, PubMed |
| Eisen MB, Spellman PT, Brown PO, Botstein D (1998). Cluster analysis and display of genome-wide expression patterns. PNAS 95(25): 14863-14868. | PMID 9843981, DOI 10.1073/pnas.95.25.14863 | Heatmap | verified, PubMed |
| Bland JM, Altman DG (1986). Statistical methods for assessing agreement between two methods of clinical measurement. Lancet 1(8476): 307-310. | DOI 10.1016/s0140-6736(86)90837-8 | Matched Pairs, assumptions (`op_assumptions.R`) | verified, Crossref |
| Bland JM, Altman DG (1999). Measuring agreement in method comparison studies. Stat Methods Med Res 8(2): 135-160. | DOI 10.1177/096228029900800204 | Matched Pairs, assumptions | verified, Crossref |
| Passing H, Bablok W (1983). A new biometrical procedure for testing the equality of measurements from two different analytical methods. J Clin Chem Clin Biochem 21(11): 709-720. | DOI 10.1515/cclm.1983.21.11.709 | Matched Pairs, Y by X | verified, Crossref (the record title is truncated; the cited short title matches) |

## Statistics journals

| Source | Identifier | Used in | Status |
|---|---|---|---|
| Benjamini Y, Hochberg Y (1995). Controlling the false discovery rate: a practical and powerful approach to multiple testing. J R Stat Soc B 57(1): 289-300. | DOI 10.1111/j.2517-6161.1995.tb02031.x | Enrichment | verified, Crossref |
| Box GEP, Cox DR (1964). An analysis of transformations. J R Stat Soc B 26(2): 211-243 (pages 244-252 are the published discussion). | DOI 10.1111/j.2517-6161.1964.tb00553.x | Reference Interval | corrected: the product said 211-252, now 211-243 (Crossref lists the paper at 211-243 and the discussion separately at 244-252) |
| Hyndman RJ, Fan Y (1996). Sample quantiles in statistical packages. Am Stat 50(4): 361-365. | DOI 10.1080/00031305.1996.10473566 | Reference Interval, Tabulate | verified, Crossref |
| Efron B (1979). Bootstrap methods: another look at the jackknife. Ann Stat 7(1): 1-26. | DOI 10.1214/aos/1176344552 | Reference Interval | verified, Crossref |
| Rousseeuw PJ, Croux C (1993). Alternatives to the median absolute deviation. J Am Stat Assoc 88(424): 1273-1283. | DOI 10.1080/01621459.1993.10476408 | Expression QC | verified, Crossref |
| Fisher WD (1958). On grouping for maximum homogeneity. J Am Stat Assoc 53(284): 789-798. | DOI 10.1080/01621459.1958.10501479 | Partition | verified, Crossref |
| Ruberg SJ, Stegeman JW (1991). Pooling data for stability studies: testing the equality of batch degradation slopes. Biometrics 47(3): 1059-1069. | DOI 10.2307/2532658 | Stability | verified, Crossref (start page) and a library record (end page) |
| Satterthwaite FE (1946). An approximate distribution of estimates of variance components. Biometrics Bulletin 2(6): 110-114. | DOI 10.2307/3002019, PMID 20287815 | Precision, Sample Size | verified, Crossref (start page) and a secondary listing (end page) |
| Lenth RV (1989). Quick and easy analysis of unreplicated factorials. Technometrics 31(4): 469-473. | DOI 10.1080/00401706.1989.10488595 | DOE (pseudo standard error) | verified, Crossref |
| Lenth RV (1989). Algorithm AS 243: cumulative distribution function of the non-central t distribution. Applied Statistics 38(1): 185-189. | DOI 10.2307/2347693 | Sample Size | verified, Crossref (start page) and Lenth's own reference list (end page) |
| Lenth RV (1987). Algorithm AS 226: computing noncentral beta probabilities. Applied Statistics 36(2): 241-. | DOI 10.2307/2347558 | Sample Size | verified for author, year, title, volume and start page, Crossref; the end page (244) could not be confirmed, so the product now gives volume and algorithm number only |
| Frick H (1990). Algorithm AS R84: a remark on algorithm AS 226: computing non-central beta probabilities. Applied Statistics 39(2): 311-312. | DOI 10.2307/2347780 | Sample Size | corrected: the product gave only "R84"; volume and pages added (Crossref and a RePEc record) |
| Royston P (1995). Remark AS R94: a remark on algorithm AS 181: the W-test for normality. Applied Statistics 44(4): 547-551. | DOI 10.2307/2986146 | Shapiro-Wilk in several tiles, `op_assumptions.R`, glossary | verified, Crossref and the journal issue listing |
| Murtagh F, Legendre P (2014). Ward's hierarchical agglomerative clustering method: which algorithms implement Ward's criterion? J Classification 31(3): 274-295. | DOI 10.1007/s00357-014-9161-z | Heatmap, Hierarchical Cluster | verified, Crossref |
| Hubert L, Arabie P (1985). Comparing partitions. J Classification 2(1): 193-218. | DOI 10.1007/bf01908075 | Consensus Clustering | verified, Crossref |
| Monti S, Tamayo P, Mesirov J, Golub T (2003). Consensus clustering: a resampling-based method for class discovery and visualization of gene expression microarray data. Machine Learning 52(1-2): 91-118. | DOI 10.1023/a:1023949509487 | Consensus Clustering | verified, Crossref |
| Hand DJ, Till RJ (2001). A simple generalisation of the area under the ROC curve for multiple class classification problems. Machine Learning 45(2): 171-186. | DOI 10.1023/a:1010920819831 | Classification Performance, Classifier | verified, Crossref |
| DeLong ER, DeLong DM, Clarke-Pearson DL (1988). Comparing the areas under two or more correlated receiver operating characteristic curves: a nonparametric approach. Biometrics 44(3): 837-845. | DOI 10.2307/2531595, PMID 3203132 | Diagnostic, Classification Performance | verified, Crossref (start page) and a library record (end page) |
| Wilson EB (1927). Probable inference, the law of succession, and statistical inference. J Am Stat Assoc 22(158): 209-212. | DOI 10.1080/01621459.1927.10502953 | Classification Performance, Sample Size, Diagnostic | verified, Crossref |
| Clopper CJ, Pearson ES (1934). The use of confidence or fiducial limits illustrated in the case of the binomial. Biometrika 26(4): 404-413. | DOI 10.1093/biomet/26.4.404 | same as Wilson | verified, Crossref |
| Brown LD, Cai TT, DasGupta A (2001). Interval estimation for a binomial proportion. Statistical Science 16(2): 101-133. | DOI 10.1214/ss/1009213286 | Sample Size (UI) | verified, Crossref |
| Welch BL (1947). The generalization of "Student's" problem when several different population variances are involved. Biometrika 34(1-2): 28-35. | DOI 10.1093/biomet/34.1-2.28 | Sample Size | verified, Crossref |
| Schuirmann DJ (1987). A comparison of the two one-sided tests procedure and the power approach for assessing the equivalence of average bioavailability. J Pharmacokinet Biopharm 15(6): 657-680. | DOI 10.1007/bf01068419 | Y by X, Matched Pairs, Sample Size, `op_assumptions.R` | verified, Crossref |
| Koenker R (1981). A note on studentizing a test for heteroscedasticity. J Econometrics 17(1): 107-112. | DOI 10.1016/0304-4076(81)90062-2 | Y by X, `op_assumptions.R` | verified, Crossref |
| Cook RD (1977). Detection of influential observation in linear regression. Technometrics 19(1): 15-18. | DOI 10.1080/00401706.1977.10489493 | `op_assumptions.R` | verified, Crossref |
| Hedges LV (1981). Distribution theory for Glass's estimator of effect size and related estimators. J Educ Stat 6(2): 107-128. | DOI 10.3102/10769986006002107 | Y by X, Matched Pairs, `op_assumptions.R` | verified, Crossref |
| Cumming G, Finch S (2001). A primer on the understanding, use, and calculation of confidence intervals that are based on central and noncentral distributions. Educ Psychol Meas 61(4): 532-574. | DOI 10.1177/0013164401614002 | same as Hedges 1981 | verified, Crossref |
| Olejnik S, Algina J (2003). Generalized eta and omega squared statistics: measures of effect size for some common research designs. Psychol Methods 8(4): 434-447. | DOI 10.1037/1082-989x.8.4.434 | `op_assumptions.R` | verified, Crossref |
| Cohen J (1960). A coefficient of agreement for nominal scales. Educ Psychol Meas 20(1): 37-46. | DOI 10.1177/001316446002000104 | Classification Performance, Diagnostic | verified, Crossref |
| Cohen J (1968). Weighted kappa: nominal scale agreement provision for scaled disagreement or partial credit. Psychol Bull 70(4): 213-220. | DOI 10.1037/h0026256 | Classification Performance | verified, Crossref |
| Fleiss JL, Cohen J, Everitt BS (1969). Large sample standard errors of kappa and weighted kappa. Psychol Bull 72(5): 323-327. | DOI 10.1037/h0028106 | Classification Performance, Diagnostic | verified, Crossref |
| Fleiss JL (1971). Measuring nominal scale agreement among many raters. Psychol Bull 76(5): 378-382. | DOI 10.1037/h0031619 | Classification Performance | verified, Crossref |
| Linnet K (1990). Estimation of the linear relationship between the measurements of two methods with proportional errors. Stat Med 9(12): 1463-1473. | DOI 10.1002/sim.4780091210 | Y by X (Deming) | verified, Crossref |
| Bissell AF (1990). How reliable is your capability index? Applied Statistics 39(3): 331-340. | DOI 10.2307/2347383 | Control Chart reference check, `docs/validation.md` | verified, Crossref (start page) and a RePEc record (pages) |
| Cronbach LJ (1951). Coefficient alpha and the internal structure of tests. Psychometrika 16(3): 297-334. | DOI 10.1007/bf02310555 | Multivariate (reliability), `r/reference/core.R` | verified, Crossref |
| Copenhaver MD, Holland B (1988). Computation of the distribution of the maximum studentized range statistic with application to multiple significance testing of means. J Stat Comput Simul 30(1): 1-15. | DOI 10.1080/00949658808811082 | studentized range in the kit | verified, Crossref |
| Fisher RA (1921). On the "probable error" of a coefficient of correlation deduced from a small sample. Metron 1: 3-32. | none found | Sample Size (correlation) | verified, a repository record and the Metron volume scan listing (not found in Crossref) |
| Fisher RA (1922). On the interpretation of chi-squared from contingency tables, and the calculation of P. J R Stat Soc 85(1): 87-94. | DOI 10.1111/j.2397-2335.1922.tb00768.x | Enrichment (Fisher exact test) | verified, Crossref |
| Beers TC, Flynn K, Gebhardt K (1990). Measures of location and scale for velocities in clusters of galaxies: a robust approach. Astron J 100: 32-46. | DOI 10.1086/115487 | Reference Interval (biweight midvariance) | verified for title, authors, volume, pages and DOI (OSTI record); that it is the usual source of the biweight location and midvariance rests on the astropy documentation and was not confirmed from the paper, so the product says so |
| Steiger JH, Fouladi RT (1997). Noncentrality interval estimation and the evaluation of statistical models. In Harlow LL, Mulaik SA, Steiger JH (eds), What if there were no significance tests? Lawrence Erlbaum, Mahwah NJ. | none found | Y by X, Matched Pairs, `op_assumptions.R` | verified for authors, year, chapter title, editors, publisher (Steiger's publication list); the page range could not be confirmed and the product does not give one |

## Books and guidelines

| Source | Identifier | Used in | Status |
|---|---|---|---|
| Searle SR, Casella G, McCulloch CE (1992). Variance Components. Wiley. | ISBN 0471621625 (Open Library) | Precision | verified, Google Books and Open Library |
| Draper NR, Smith H (1998). Applied Regression Analysis, 3rd ed. Wiley. | ISBN 0471170828 | Stability | verified, Google Books and a library record |
| ICH (2003). Q1E, Evaluation for Stability Data. Step 4, 6 February 2003. | none | Stability | verified against the guideline PDF: regression of the attribute on time (p. 7), one-sided 95% limit (p. 7), poolability tested at the 0.25 level (p. 1), analysis of covariance (p. 10) |
| Tukey JW (1977). Exploratory Data Analysis. Addison-Wesley. | ISBN 0201076160 | Reference Interval (fences) | verified, Google Books and Open Library |
| Breiman L, Friedman JH, Olshen RA, Stone CJ (1984). Classification and Regression Trees. Wadsworth. | none stated (library records disagree on the ISBN) | Partition | verified for year and publisher; the four authors were seen only in library records; no ISBN is given in the product |
| Silverman BW (1986). Density Estimation for Statistics and Data Analysis. Chapman and Hall. | ISBN 0412246201 | Expression QC | verified, Open Library and a journal review citing the book |
| Rousseeuw PJ, Leroy AM (1987). Robust Regression and Outlier Detection. Wiley. | ISBN 0471852333 | Distribution (shortest half) | verified for the book; that it describes the shortest half could not be confirmed from the text |
| Belsley DA, Kuh E, Welsch RE (1980). Regression Diagnostics: Identifying Influential Data and Sources of Collinearity. Wiley. | ISBN 0471058564 | `op_assumptions.R` | verified, Google Books and Open Library |
| Hedges LV, Olkin I (1985). Statistical Methods for Meta-Analysis. Academic Press. | ISBN 0123363802 | Y by X, Matched Pairs | verified, Google Books and Open Library |
| Hays WL (1963). Statistics for Psychologists. Holt, Rinehart and Winston. | none (pre-ISBN) | Y by X, `op_assumptions.R` | verified, a university library catalog and Open Library |
| Fleiss JL, Levin B, Paik MC (2003). Statistical Methods for Rates and Proportions, 3rd ed. Wiley. | ISBN 0471526290 | Sample Size | verified, Google Books and a library record |
| Cohen J (1988). Statistical Power Analysis for the Behavioral Sciences, 2nd ed. Lawrence Erlbaum. | ISBN 0805802835 | Sample Size | verified, Open Library and a catalog record |
| Brent RP (1973). Algorithms for Minimization without Derivatives. Prentice-Hall, Englewood Cliffs NJ. | ISBN 0-13-022335-2 | Sample Size (root finding) | verified, the author's page and catalog records |
| Murtagh F (1985). Multidimensional Clustering Algorithms. COMPSTAT Lectures 4. Physica-Verlag. | none | kit hclust notes | could not verify the publisher and place from a catalog page; year and series agree across secondary sources; the product does not state publisher or place |
| CLSI C28-A3 (2008). Defining, Establishing, and Verifying Reference Intervals in the Clinical Laboratory; Approved Guideline, 3rd ed. | none | Reference Interval | corrected for the code (CLSI now catalogs it as EP28-A3c; the edition and 2008 date are right) and could not verify that the text gives the 120-result and 20-result ideas; the product marks it [UNVERIFIED] |
| CLSI EP05-A3 (Evaluation of Precision of Quantitative Measurement Procedures) and EP15-A3 (User Verification of Precision and Estimation of Bias). | none | Precision | could not verify the text or the edition dates; the documents exist (CLSI and secondary pages); the product marks the guideline text [UNVERIFIED] |

## Corrections made in the product

- Box and Cox 1964: pages 211-252 changed to 211-243 (the paper alone) in `server/tools/reference_interval.mjs`.
- Frick 1990: "R84" expanded to "Applied Statistics 39: 311-312, AS R84" in `server/tools/sample_size.mjs` and `server/ui/sample_size.html`.
- Lenth 1987 AS 226: the end page 244 removed from `server/ui/sample_size.html` because only the start page was confirmed.
- CLSI C28-A3: the note that CLSI now catalogs it as EP28-A3c added in `server/tools/reference_interval.mjs`.
- Beers, Flynn and Gebhardt 1990: wording changed from "for the biweight midvariance" to "the usual source for the biweight midvariance (the paper exists with these details; its text was not read)".
- Stability, Precision, Reference Interval, Partition, Expression QC, `op_expression_qc.R` and `docs/validation.md`: the `[UNVERIFIED]` markers and the "citations from memory" wording removed for the sources verified above, and a sentence added that the tile computes what it describes and does not claim to reproduce the sources or comply with a guideline.
