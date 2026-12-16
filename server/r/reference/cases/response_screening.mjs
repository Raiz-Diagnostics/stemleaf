// Cases for Response Screening: the inputs of r/compare-cases/response_screening.mjs (measures gene_ columns by group, qc and score,
// seeded 200- and 2000-column tables, ties, missing values, continuous X) against t.test, oneway.test/aov, kruskal.test, wilcox.test,
// cor.test and p.adjust. Paired designs, error cases and columns that are constant are not referenced.
import { cases as src } from '../../compare-cases/response_screening.mjs';

export const cases = src.filter((c) => !/error|paired|constant|empty|perfectly|degenerate/i.test(c.label) && !c.args.paired_by)
  .map((c) => ({ platform: 'Response Screening', label: c.label, op: c.op, ref: 'response_screening', columns: c.columns, args: c.args }));
