// Catalogue entry of the Workbench: several linked reports of one table in one window. It has no roles (the window opens
// with the top suggestions, and the Analyze menu inside it adds reports). Inside a workbench itself the shell removes this
// entry from its menu, since a window does not open another window.
StemleafPlatforms.add({
  tool: 'workbench', label: 'Workbench (linked reports)', group: 'Tables',
  when: 'Several reports of one table in one window, linked: select points in one and they are selected in all, Exclude or color rows once for every report, one Data Filter for the window, add reports from its own Analyze menu, save the open reports as a journal.',
  roles: [],
  args: () => ({}),
});
