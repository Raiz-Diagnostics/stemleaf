# Hosting Stemleaf in an organization marketplace

How the plugin in this folder gets to the members of a claude.ai organization. This route has not been tested by
the authors; the steps follow the documentation linked below, which is the authority where the two differ. Nothing
described here is created by this repository: you make the GitHub repository and the
marketplace in your own claude.ai organization settings.

Sources: [Create a marketplace](https://code.claude.com/docs/en/plugin-marketplaces),
[Marketplace reference](https://code.claude.com/docs/en/plugins/marketplace-reference),
[Sync your organization's plugins from a repository](https://claude.com/docs/plugins/org-sync),
[Manage plugins for your organization](https://support.claude.com/en/articles/13837433-manage-plugins-for-your-organization).

## The repository

A **private** GitHub repository under your organization, here called `YOUR-ORG/claude-plugins`. The docs require
it: "on github.com and gitlab.com, the marketplace repository must be private or internal" (org-sync page). One
repository can hold every plugin of the organization; Stemleaf is one entry.

Layout of that repository, built from this folder:

```
claude-plugins/                          marketplace root (the directory that holds .claude-plugin/)
├── .claude-plugin/
│   └── marketplace.json                 <- plugin/.claude-plugin/marketplace.json, unchanged
├── README.md                            <- a short version of plugin/MARKETPLACE.md
└── plugins/
    └── stemleaf/                        <- plugin/ minus marketplace.json and MARKETPLACE.md
        ├── .claude-plugin/plugin.json
        ├── .mcp.json                    URL filled in
        ├── README.md
        └── skills/stemleaf/SKILL.md
```

Why this shape:

- The marketplace entry's `source` is `./plugins/stemleaf`, a relative path from the
  marketplace root. Org sync accepts "a relative path that starts with `./`", and relative paths
  are the way to ship private plugins: "place the plugin folders inside the marketplace
  repository and reference them with a relative path" (org-sync page). Members never need
  access to the repository; sync packages the plugin.
- The entry `name` (`stemleaf`) equals the manifest `name` in `plugin.json`, as the create
  page insists, so the install id is `stemleaf@stemleaf-plugins` everywhere.
- No top-level `bin/` directory anywhere in the plugin: claude.ai rejects plugins that have one.
- Marketplace name `stemleaf-plugins` avoids the reserved and official-looking names listed in the
  marketplace reference (`healthcare`, anything starting with `claudeai-`, names containing
  `claude` or `anthropic`).

## marketplace.json

`plugin/.claude-plugin/marketplace.json` follows the documented format: required
`name`, `owner` (with `name`), and `plugins` (each with `name` and `source`), plus the optional
`description`, `metadata.version`, and per-entry `description`, `version`, `author`, `category`,
`tags`. `version` is duplicated in the entry and in `plugin.json`; the docs say `plugin.json`
wins and `claude plugin validate` warns about the duplicate, so keep both equal or drop the
entry's.

Validate after assembling the repository (from the marketplace root):

```bash
claude plugin validate .
```

Expect `Validation passed` (a warning about the duplicated version is acceptable).

## Publishing steps (for an organization Owner with a GitHub admin)

1. Create the private repository `YOUR-ORG/claude-plugins` and push the layout above on
   its default branch. Org sync reads the default branch only.
2. In the organization settings on claude.ai, add a plugin marketplace synced from that GitHub
   repository, following the org-sync page linked above (the person doing it needs admin access
   to the repository when automatic sync is on).
3. Set who gets the plugin (installed for everyone, or available to install).
4. Members then find it among their plugins. Claude Code users can also add the repository
   directly, given repository access:

   ```bash
   claude plugin marketplace add YOUR-ORG/claude-plugins
   ```

   ```bash
   claude plugin install stemleaf@stemleaf-plugins
   ```


## Updating

Edit, bump `version` in `plugins/stemleaf/.claude-plugin/plugin.json` (and the entry), push to
the default branch. With automatic sync on, the push triggers a sync; otherwise sync by hand
from the organization settings. Users on pinned versions pick up the
new version at their next refresh.
