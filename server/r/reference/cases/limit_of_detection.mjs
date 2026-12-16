// Cases for Limit of Detection: the classical (blank and low-level) and probit (hit rate) studies of
// r/compare-cases/limit_of_detection.mjs against quantile(type = 5), pooled sums of squares, glm(probit) and MASS::dose.p. The
// precision-profile (loq) mode and the error cases are not referenced.
import { cases as src } from '../../compare-cases/limit_of_detection.mjs';

const skip = /error|message|no blank|no low|not found|few blanks|single blank|constant|whole table|numeric type|missing values|zero is listed|separat|ties|loq|precision profile|power fit|everything|nothing|slope not positive|hits above|non-integer|negative/i;
export const cases = src.filter((c) => !skip.test(c.label) && ['classical', 'probit'].includes(c.args.mode)).map((c) => ({
  platform: 'Limit of Detection', label: c.label, op: c.op, ref: c.args.mode === 'classical' ? 'lod_classical' : 'lod_probit', columns: c.columns, args: c.args,
}));
