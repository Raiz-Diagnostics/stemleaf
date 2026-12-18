# Stemleaf plugin

**Before you use it:** `.mcp.json` holds a placeholder address, `https://YOUR-HOST/mcp`. Loaded as it is, the plugin
gives a connector that cannot connect. Either replace the address with that of your own self-hosted server, or point
the entry at a local server over stdio (below).

The Claude Code plugin layout for Stemleaf: the skill that tells the model when and how to call the tools, and an
`.mcp.json` with the one server entry. The server itself lives in `server/`.

For a local server, replace the entry in `.mcp.json` with a stdio one (full paths; `RSCRIPT` only if `Rscript` is not
on the PATH):

```json
{
  "mcpServers": {
    "stemleaf": {
      "command": "node",
      "args": ["/full/path/to/stemleaf/server/server.mjs", "--stdio"],
      "env": { "RSCRIPT": "/full/path/to/Rscript" }
    }
  }
}
```

For Claude Desktop use the installer scripts in `scripts/` instead (root README, "Install"); the skill works the
same either way.

Where a host does not render MCP Apps, the interactive view is the `html: true` document saved as an `.html` file,
which the skill explains. What the plugin provides:

- **Claude Code**: `claude --plugin-dir ./plugin` gives the skill (`/stemleaf:stemleaf`) and the server entry from
  `.mcp.json`. Claude Code shows the text results; tiles render in Claude Desktop and claude.ai.
- **The skill for a whole organization**: an organization marketplace carries it to every member's Claude apps and
  Claude Code (`MARKETPLACE.md`; that route is untested).

## Layout

```
plugin/
├── .claude-plugin/
│   ├── plugin.json        plugin manifest (name stemleaf, version 0.5.12)
│   └── marketplace.json   marketplace catalog, see MARKETPLACE.md
├── .mcp.json              the one MCP server entry (a placeholder address until you edit it)
├── README.md              this file
├── MARKETPLACE.md         how a GitHub repository would host this as an organization marketplace
└── skills/
    └── stemleaf/
        └── SKILL.md       when and how the model calls the tools, and the html=true recipe for hosts without tiles
```

`marketplace.json` and `MARKETPLACE.md` belong to a marketplace repository, not to the plugin itself; they sit here
so the packaging is in one place.

## Keep in step

1. `.mcp.json` points at your server (`https://<host>/mcp`, or the stdio entry). Change it if the address changes.
2. Keep the server key `stemleaf`: the skill names it.
3. Bump `version` in `plugin.json` (and the entry in `marketplace.json`) whenever the skill or the tool surface
   changes. 0.2.0 added Chart Builder, Hierarchical Clustering and the `html: true` documents; 0.3.0 added
   nine more analyses, the Home tile, the `platforms` tool, load-time suggestions and the Analyze menu;
   0.4.0 added the Tables tools and formula columns, Tabulate, Sample Size and
   Power, Limit of Detection, Linearity, the assumption checks, equivalence tests and effect sizes in Y by X and
   Matched Pairs, the Journal and history, and a skill section on the formula language; 0.5.0 added
   more tools: Precision Study, Reference Interval, Stability, Partition, the Workbench, the matrix
   tools, Expression QC, Differential Expression, Clustered Heatmap, Consensus Clustering, the Classifier with
   `lock_classifier` and `predict_classes`, Classification Performance, Enrichment, the gene-set tools and
   `signature_score`, `load_table` with `path` in local mode, and a skill section on expression tables with its rules;
   0.5.7 brought the skill in step with the server (sample tables, `discard_autosave`, `view_picture`, the current
   limits and arguments) and describes saved HTML views for any host that does not render tiles.

## Check it

```bash
claude plugin validate ./plugin
```

```bash
claude --plugin-dir ./plugin
```

## Data posture

Root README, "Security and data handling". In short: a self-hosted HTTP server keeps tables in memory under the
signed-in user and stores nothing; a local server keeps them on your own machine, in memory, with autosave files in
`Documents/stemleaf/autosave` and exports in `Documents/stemleaf`. Table values are not logged. The authors operate
no server. No PHI on a server you do not control.

## References

- Plugin manifest reference: https://code.claude.com/docs/en/plugins-reference
- Create a marketplace: https://code.claude.com/docs/en/plugin-marketplaces
- Marketplace reference: https://code.claude.com/docs/en/plugins/marketplace-reference
- Sync your organization's plugins from a repository: https://claude.com/docs/plugins/org-sync
