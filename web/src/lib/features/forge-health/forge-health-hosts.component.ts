import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../data/forge-labels-fixture';
import ForgeHealth from './ForgeHealth.svelte';

// Several hosts of one forge kind each send an entry, so the kind alone cannot
// key the list: a second entry of one kind made Svelte throw while drawing it.

test('two hosts of one forge kind are both drawn', () => {
  const stale = new Date(Date.now() - 10 * 60_000).toISOString();
  const host = {
    forge: 'alpha',
    reachable: true,
    staleSince: stale,
  };
  render(ForgeHealth, {
    forges: [host, { ...host }],
    ago: (iso: string) => `ago(${iso})`,
  });
  expect(document.querySelectorAll('.forge-health-item').length).toBe(2);
});
