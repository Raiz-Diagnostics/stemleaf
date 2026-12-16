/* Stemleaf catalogue add-on: Sample Size and Power (tools/sample_size.mjs). Needs no table, so it is always offered. */
StemleafPlatforms.add({
  tool: 'sample_size', label: 'Sample Size and Power', group: 'Method Validation',
  when: 'Plan a study before collecting data: how many samples for a t test, k groups, one or two proportions, equivalence or noninferiority, a sensitivity or specificity interval, the precision of an SD or CV, or a correlation; or the power or detectable difference at a given n. Needs no table.',
  roles: [], noDataset: true,
  args: () => StemleafPlatforms.strip({}),
});
