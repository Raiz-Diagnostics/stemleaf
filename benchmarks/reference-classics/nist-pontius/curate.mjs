// Curation: copy the data block of the NIST StRD file, digit for digit, to table.csv. No rows are dropped.
import { curateNist } from '../lib/nist.mjs';
const here = new URL('.', import.meta.url);
const r = curateNist(new URL('raw/Pontius.dat', here), new URL('table.csv', here));
console.log(r);
