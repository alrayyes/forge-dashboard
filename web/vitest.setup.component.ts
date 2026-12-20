import './.storybook/app-styles.ts';
import { beforeEach } from 'vitest';
import { commands } from 'vitest/browser';

declare module 'vitest/browser' {
  interface BrowserCommands {
    parkPointer: () => Promise<void>;
  }
}

// So no test's page is drawn under a pointer that an earlier one left behind:
// see parkPointer in vitest.config.ts.
beforeEach(() => commands.parkPointer());
