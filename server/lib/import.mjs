// Reading a table from a file on the user's own machine (load_table with path, Claude Desktop local mode only). The answer is always
// text that parseTable in lib/datasets.mjs reads: delimited text, JSON, or a { columns, rows } object for a spreadsheet.
//   .csv .tsv .txt .json and anything else   read as text
//   .gz on any of those                      gunzipped first
//   .xlsx .xlsm                              one sheet, lib/xlsx.mjs (no dependency)
//   .sas7bdat .xpt .sav .zsav .por .dta      SAS, SPSS and Stata, through the R package haven (optional: asked for when missing)
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { readXlsx } from './xlsx.mjs';
import { rscriptPath } from './r.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const STATS = /\.(sas7bdat|xpt|sav|zsav|por|dta)$/i;
const KIND = { sas7bdat: 'SAS dataset', xpt: 'SAS transport file', sav: 'SPSS file', zsav: 'SPSS file', por: 'SPSS portable file', dta: 'Stata file' };
/** What load_table says it reads from a path. */
export const LOCAL_TYPES = 'CSV, TSV or other delimited text, JSON, Excel (.xlsx, .xlsm), any of the text types gzipped (.gz), and SAS (.sas7bdat, .xpt), SPSS (.sav, .zsav, .por) and Stata (.dta) files when the R package haven is installed';

function readStats(path, maxBytes) {
  return new Promise((resolve, reject) => {
    const dir = mkdtempSync(join(tmpdir(), 'stemleaf-import-')); const out = join(dir, 'table.csv');
    const done = (fn, v) => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* leave it to the system */ } fn(v); };
    const ext = STATS.exec(path)[1].toLowerCase();
    execFile(rscriptPath(), [join(here, '..', 'r', 'import_stats.R'), path, out], { timeout: 180_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, _stdout, stderr) => {
      const msg = String(stderr || '');
      if (/STEMLEAF_NEEDS_HAVEN/.test(msg)) return done(reject, new Error(`reading a ${KIND[ext]} needs the R package haven, which is not installed. Install it once in R with install.packages("haven"), then load the file again (or export the table as CSV or Excel)`));
      const failed = /STEMLEAF_READ_FAILED (.*)/s.exec(msg);
      if (failed) return done(reject, new Error(`the ${KIND[ext]} could not be read: ${failed[1].trim().slice(0, 300)}`));
      if (err) return done(reject, new Error(`the ${KIND[ext]} could not be read (${err.killed ? 'R took longer than 3 minutes' : 'R stopped with an error'})`));
      try {
        const size = statSync(out).size;
        if (size > maxBytes) throw new Error(`the ${KIND[ext]} is ${(size / 1024 / 1024).toFixed(0)} MB as text; the limit is ${maxBytes / 1024 / 1024} MB`);
        const content = readFileSync(out, 'utf8'); const lab = /labelled=(\d+)/.exec(msg);
        done(resolve, { content, notes: [`read as a ${KIND[ext]} with the R package haven`, ...(lab && Number(lab[1]) ? [`${lab[1]} column(s) with value labels were loaded as the label text`] : [])] });
      } catch (e) { done(reject, e); }
    });
  });
}

/**
 * readLocalTable(path, { sheet, maxBytes, maxRows, maxColumns }) -> { content, notes, name }
 *   content: text for createDataset; notes: what the user should know about how the file was read; name: the file name without its
 *   extension(s). Throws with a plain message when the file cannot be read.
 */
export async function readLocalTable(path, opts = {}) {
  const maxBytes = opts.maxBytes ?? 200 * 1024 * 1024;
  const st = statSync(path); if (!st.isFile()) throw new Error(`${path} is not a file`);
  if (st.size > maxBytes) throw new Error(`${path} is ${(st.size / 1024 / 1024).toFixed(0)} MB; the limit for a local file is ${maxBytes / 1024 / 1024} MB`);
  const base = path.replace(/^.*[\\/]/, ''); const name = base.replace(/\.gz$/i, '').replace(/\.[^.]+$/, '') || base;
  if (/\.(xlsx|xlsm)$/i.test(path)) {
    const x = readXlsx(readFileSync(path), { sheet: opts.sheet, maxRows: opts.maxRows, maxColumns: opts.maxColumns });
    return { content: JSON.stringify({ columns: x.header, rows: x.rows }), notes: [`read sheet '${x.sheet}' of the Excel workbook`, ...x.notes.filter((n) => !n.startsWith('read sheet')), ...(x.sheets.length > 1 ? [`other sheets: ${x.sheets.filter((s) => s !== x.sheet).join(', ')} (pass sheet to read one)`] : [])], name: x.sheets.length > 1 ? `${name} ${x.sheet}` : name, sheets: x.sheets };
  }
  if (opts.sheet != null && opts.sheet !== '') throw new Error('sheet applies to Excel workbooks only');
  if (/\.xls$/i.test(path)) throw new Error('the old Excel format .xls is not read; open the file in Excel and save it as .xlsx or CSV');
  if (/\.(xlsb|ods|numbers)$/i.test(path)) throw new Error(`${base.replace(/^.*\./, '.')} files are not read; save the sheet as .xlsx or CSV`);
  if (/\.jmp$/i.test(path)) throw new Error('Data tables with the .jmp extension are not read: the format is not published. Export the table from the program that made it as CSV or Excel, then load that');
  if (/\.(rds|rdata|rda|parquet|feather|h5|h5ad|zip|7z)$/i.test(path)) throw new Error(`${base.replace(/^.*\./, '.')} files are not read; export the table as CSV, TSV or Excel`);
  if (STATS.test(path)) { const r = await readStats(path, maxBytes); return { ...r, name }; }
  if (/\.gz$/i.test(path)) {
    let buf; try { buf = gunzipSync(readFileSync(path), { maxOutputLength: maxBytes }); } catch (e) { throw new Error(/maxOutputLength|larger than/i.test(e.message) ? `${base} is more than ${maxBytes / 1024 / 1024} MB when unpacked` : `${base} could not be unpacked (${e.message})`); }
    return { content: buf.toString('utf8'), notes: ['unpacked from gzip'], name };
  }
  return { content: readFileSync(path, 'utf8'), notes: [], name };
}
