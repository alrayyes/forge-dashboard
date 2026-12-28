import './.storybook/app-styles.ts';
import { beforeEach } from 'vitest';
import { cdp, commands } from 'vitest/browser';

declare module 'vitest/browser' {
  interface BrowserCommands {
    parkPointer: () => Promise<void>;
  }
}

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

// Touch emulation belongs to the page too, and pick-row-press leaves it on. A
// later file then sees (hover: none), and CSS gated on (hover: hover), such as
// a pill's tip, never shows (#8413). Every test starts with it off.
beforeEach(async () => {
  await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: false });
});
