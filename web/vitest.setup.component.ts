import './.storybook/app-styles.ts';
import { beforeEach } from 'vitest';
import { cdp, commands } from 'vitest/browser';

declare module 'vitest/browser' {
  interface BrowserCommands {
    parkPointer: () => Promise<void>;
    resetPermissions: () => Promise<void>;
  }
}

// Cookies and storage outlive the file that wrote them, and Vitest orders files
// by how they went last time. A saved author pick left behind drew a line above
// the Insights cards once the closed items were read, and failed the layout
// tests in whichever file came next (#9010). Each file starts with none of it.
for (const cookie of document.cookie.split(';')) {
  const name = cookie.split('=')[0].trim();
  // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
  if (name) document.cookie = `${name}=; max-age=0; path=/`;
}
localStorage.clear();
sessionStorage.clear();

// Above phone width the list pages' filters start shut (#5896). Most tests are
// about the filters themselves, so each starts as a reader who left them open.
// A test about the Filters button shuts them again.
beforeEach(() => {
  localStorage.setItem('forge-board-filters-open', 'yes');
  document.documentElement.setAttribute('data-filters-open', '');
});

// So no test's page is drawn under a pointer that an earlier one left behind:
// see parkPointer in vitest.config.ts.
beforeEach(() => commands.parkPointer());

// Nor does it hold a permission an earlier one was granted: see
// resetPermissions in vitest.config.ts. A test that needs one asks for it.
beforeEach(() => commands.resetPermissions());

// Touch emulation belongs to the page too, and pick-row-press leaves it on. A
// later file then sees (hover: none), and CSS gated on (hover: hover), such as
// a pill's tip, never shows (#8413). Every test starts with it off.
beforeEach(async () => {
  await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: false });
});
