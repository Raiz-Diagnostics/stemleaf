# Plain tools

A file `plain/<name>.mjs` adds tools that have no tile of their own. Default export:

```js
export default {
  name: 'tables',
  register(server, api) { server.registerTool('stack', { title, description, inputSchema: { ... api.z ... } }, async (args, extra) => { const owner = api.ownerOf(extra); ... }); },
  async checks(call, ctx) { const r = await call('stack', { dataset: ctx.dataset, ... }); return [{ label: '...', ok: ... }]; },
};
```

`api`: z, log, ownerOf, version, getDataset(id, owner), createDataset(content, name, owner), createDerived, listDatasets, columnsOf, summaryText,
applyFilter, filterColumns, tableOf, rowStatesOf, StemleafR (the data layer and JavaScript engine), Platforms, FILTER_SCHEMA, tiles() (tile modules),
runTile(tile, args, owner, { quiet }) (one tile call, same result as the MCP handler; args.html = true gives the standalone document),
standaloneHtml, digestOf(ds) (SHA-256 of the table), touch(ds) (call after editing a table in place), autosave (the local autosave module, lib/autosave.mjs), encodeSpec, decodeSpec, rVersion().
`ctx` in checks: { dataset (testdata/class_demo.csv), dataset2 (testdata/measures.csv) }. `node check.mjs` runs them.
