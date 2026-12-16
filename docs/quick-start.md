# Stemleaf quick start

For people using a Stemleaf installation, either their own local one (see the README) or one that someone in their group
hosts. There is no public server. Read `DISCLAIMER.md`: research and educational use, not for clinical decisions.

Stemleaf is a statistics toolkit inside Claude: interactive tiles for Distribution, Y by X, Fit Model,
Matched Pairs (Bland-Altman), Variability and Gauge R&R, Control Charts (Levey-Jennings), ROC / diagnostic performance,
Response Screening (many genes, FDR, volcano), Fit Curve (4PL standard curves), Survival, DOE, Multivariate, PCA,
Clustering, Tabulate, Chart Builder, Data Table, Sample Size and Power, Limit of Detection, Linearity, Precision, Reference Interval, Stability, Partition,
Workbench, and for expression data Expression QC, Differential Expression, Heatmap, Consensus Clustering, Classifier,
Classification Performance and Enrichment.

## 1. Get in (once)

- **Local install (Claude Desktop):** run the installer from the README, quit Claude Desktop completely and open it
  again, and the tools are there.
- **Hosted by your group:** the administrator gives you the custom connector address and tells you how to sign in.
  You add or enable the **Stemleaf** connector in Claude and sign in once with the account the administrator created
  for you. Never send a password through chat.

## 2. First chat

- Start a new chat, attach a CSV (header row, one row per sample) and say: "Load this into Stemleaf and show me the
  suggested analyses."
- You get a table id and 3 to 5 suggestions that fit your columns. Say "open suggestion 2" or name an analysis:
  "Variability chart of ct by operator and day", "ROC of score against truth", "Bland-Altman of method_a and method_b".
- "Open Stemleaf" with nothing loaded gives the Home tile: your tables, the suggestions, every analysis, and a file
  picker. No data at hand? Click one of the sample tables there.

## 3. In a tile

- Click, box or lasso points; the linked rows table highlights with them. Right-click a point for Exclude, Hide,
  Color, Label.
- The options menu holds the choices for each report. Double-click an axis for Axis Settings.
- **Analyze** in the Rows panel opens any other analysis on the same table (pick columns, click a role, OK).
- **Ask Claude about this view** sends what you are looking at into the chat.
- **Export** saves the table with its row states and subsets (CSV plus a workspace file) so you can reload it later.

## 4. Where tiles show up

- Claude Desktop and claude.ai: live tiles in the chat.
- Claude Code and other hosts that show only text: numbers as text; add "as an HTML file (html=true)" to get the
  interactive view as a file. The filter, options and Analyze menu work inside the saved file (Analyze shows a request
  to paste into the chat).

## More things to try

- **Make a new column with a formula.** Say "add a column log_ct = log10(ct)" or "add a column called bmi:
  weight / (height / 100) ^ 2". It works for ratios, z-scores, groups from a cutoff ("teen if age is 14 or more"),
  differences from the previous row and group means. The formula stays with the column.
- **Reshape tables without leaving the chat.** "Stack the three replicate columns", "spread this long table into
  columns", "join these two tables on sample_id", "put the runs together", "sort by date", "summarize by operator".
  Each makes a new table and Claude carries on with it.
- **Hover any underlined statistic** (Prob > F, Root Mean Square Error, LoD, and so on) for what it means, how to read
  it and what to be careful about. Tap it on a phone. "Ask Claude" in the tooltip asks about that number.
- **The Assumptions box** in Y by X and Matched Pairs checks normality, equal spread, outliers and proportional bias
  and gives plain advice with a button for the suggested test. It never changes your test by itself. The same tiles now
  show effect sizes and can test equivalence against a margin you set.
- **Export button on every plot and table.** Copy a figure or save it as PNG or SVG, copy a table into Excel or Word,
  save it as CSV, or "Make into data table" to analyze it further. "Print or save as PDF" prints the whole report: with a local install it opens a printable copy in your browser with the print
  dialog (the copy is kept in `Documents/stemleaf/`); on a hosted server, ask Claude to save the view as an HTML file
  and print that.
- **"Make a journal of what we did."** Claude builds one document with your headings and notes and the live analyses
  in it, which you can share or print.
- **Study tiles.** Sample Size and Power plans a study before you run it (how many samples, what power, how narrow an
  interval). Limit of Detection (blanks and low samples, or a hit-rate series), Linearity (levels in replicate) and the
  precision profile for the limit of quantitation analyze the studies a lab runs to characterize an assay. They
  compute the published methods; check any threshold you report against your own plan.
- **More study tiles.** Precision Study (days, runs and replicates), Reference Interval (from healthy subjects), Stability
  (shelf life over time, by lot) and Partition (a decision tree) work the same way. None of them claims to meet a guideline.
- **Autosave and restore (local install).** Tables you changed are saved on your own computer for 14 days. In a new
  session say "restore my Stemleaf tables".
- **Ask Claude sends a picture.** "Ask Claude about this view" hands Claude a picture of the plot along with what you
  selected, so it can describe what you see.
- **Workbench.** Say "open a workbench on this table" to get several reports of one table in one window. Selecting points in
  one report selects the same rows in all of them, and Exclude, Hide and the Data Filter apply to every report.

## Expression data and classifiers

For a gene expression table (one row per gene, one column per sample) or a table with one row per sample and one column per gene:

- Load the file (a very large file can be loaded by its path when you run Claude Desktop on your own machine). Say "profile
  this matrix": Claude tells you whether the values look like raw counts or log values and suggests steps.
- Claude can filter, normalize and transform the table into a new one ("log CPM, then keep the 2,000 most variable genes"),
  and flip it so each sample is a row. It tells you each step it applies; it never normalizes without saying so. The
  original table is never changed.
- Then: Expression QC (is the data sound, is there a batch effect), Differential Expression (what differs between classes),
  a Clustered Heatmap, Consensus Clustering (are there groups without using the labels), gene-set enrichment and signature
  scores (you supply the gene sets as a GMT file or a two-column table).
- Classifier: train on samples with known classes. The performance shown is cross-validated, which is an estimate on the
  samples you gave, not a validation. "Lock" the model, apply it to new samples, and use Classification Performance to
  compare its calls with the true classes. A locked model needs independent samples before you say how well it works.
- These are research tools. Differential Expression works on log-scale values; it is not edgeR or DESeq2 and does not model
  raw counts. Nothing here says a result is clinically valid.

## 5. Data rules

- Use data you are allowed to analyze this way. No PHI or re-identifiable patient information (names, record numbers,
  dates of birth, full service dates); use sample ids. Do not load protected health information into a server you do
  not control.
- The authors run no server and receive none of your data. A local install keeps tables on your own computer; Claude
  sees what the tools return (column names, summaries, statistics, rows you ask about, a picture when you press Ask
  Claude). Table text you paste or attach in the chat goes through the conversation; loading by file path or with
  the Home tile's file picker (local install) does not.
- On a server hosted by your group, tables live in memory only and are gone after a restart. A local install also
  autosaves changed tables to `Documents/stemleaf/autosave/` for 14 days.
- Keep your own copies: export from the tile, or ask Claude to save the workspace file.

Stuck? Say "what can Stemleaf do?" in the chat, or ask your administrator.
