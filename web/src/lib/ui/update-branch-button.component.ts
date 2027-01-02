import { mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import type { UpdateBranchOffer } from '#lib/data/offers.js';
import { createDrawnParts } from './drawn-parts.js';
import UpdateBranchButton from './UpdateBranchButton.svelte';

// A behind pull request has no pill (#8472): Update branch says it, and the
// words stay for a screen reader.

const parts = createDrawnParts();

afterEach(() => {
  parts.destroy();
  document.body.replaceChildren();
});

describe('the merge state of a behind pull request', () => {
  test('draws no pill and no button, only the hidden words', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    parts.drawMerge(host, {
      status: 'mergeable',
      ci: 'success',
      conflict: {},
      earlier: '',
      behind: {
        text: 'Behind main. Bring it up to date to unlock Merge.',
        id: 'status-area-1',
      },
    });
    await tick();
    expect(host.querySelector('.merge-pill')).toBeNull();
    expect(host.querySelectorAll('button')).toHaveLength(0);
    expect(document.getElementById('status-area-1')?.textContent?.trim()).toBe(
      'Behind main. Bring it up to date to unlock Merge.',
    );
  });
});

describe('the Update branch button', () => {
  let mounted: ReturnType<typeof mount> | undefined;
  afterEach(() => {
    if (mounted) void unmount(mounted);
    mounted = undefined;
  });

  async function draw(offer: UpdateBranchOffer) {
    const host = document.createElement('div');
    document.body.append(host);
    mounted = mount(UpdateBranchButton, { target: host, props: { offer } });
    await tick();
    return host.querySelector('button') as HTMLButtonElement;
  }

  test('is outlined, named and worded Update branch', async () => {
    const button = await draw({ kind: 'open', press: () => {} });
    expect(button.classList).toContain('row-action-outlined');
    await expect
      .element(page.getByRole('button', { name: 'Update branch' }))
      .toBeVisible();
    expect(button.textContent).toBe('Update branch');
  });

  test('asks once, then says it is queued', async () => {
    const press = vi.fn();
    const button = await draw({ kind: 'open', press });
    button.click();
    await tick();
    button.click();
    expect(press).toHaveBeenCalledTimes(1);
    expect(button.textContent).toBe('Queued…');
  });

  test('locked, it stays a button, described by its reason', async () => {
    const button = await draw({ kind: 'locked', reason: 'The forge is busy.' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    const id = button.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(id)?.textContent).toBe('The forge is busy.');
  });
});
