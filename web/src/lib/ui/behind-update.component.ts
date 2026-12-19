import { tick } from 'svelte';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import type { UpdateBranchOffer } from '#lib/offers.js';
import { createDrawnParts } from './drawn-parts.js';

// The Behind chip carries its own fix (#7280): a plain chip, and beside it a
// button named Update branch. No other copy of the button, no Out of date chip.

const parts = createDrawnParts();

afterEach(() => {
  parts.destroy();
  document.body.replaceChildren();
});

async function draw(update?: UpdateBranchOffer) {
  const host = document.createElement('div');
  document.body.append(host);
  parts.drawMerge(host, {
    status: 'mergeable',
    ci: 'success',
    conflict: {},
    earlier: '',
    behind: {
      label: 'Behind main',
      text: 'Behind main. Bring it up to date to unlock Merge.',
      id: 'status-area-1',
      update,
    },
  });
  await tick();
  return host;
}

describe('a Behind chip with an Update branch offer', () => {
  test('shows the chip as plain status and a separate button beside it', async () => {
    const host = await draw({ kind: 'open', press: () => {} });
    const chip = host.querySelector('.merge-pill.behind') as HTMLElement;
    await expect.element(chip).toBeVisible();
    expect(chip.textContent).toContain('Behind main');
    expect(chip.closest('button')).toBeNull();
    expect(chip.querySelector('button')).toBeNull();
    const button = page.getByRole('button', { name: 'Update branch' });
    await expect.element(button).toBeVisible();
    expect(button.element().textContent).toContain('Update');
    expect(button.element().contains(chip)).toBe(false);
    expect(host.querySelectorAll('button')).toHaveLength(1);
  });

  test('pressing the button asks for the update once', async () => {
    const press = vi.fn();
    await draw({ kind: 'open', press });
    const button = page
      .getByRole('button', { name: 'Update branch' })
      .element() as HTMLButtonElement;
    button.click();
    await tick();
    button.click();
    expect(press).toHaveBeenCalledTimes(1);
    expect(button.textContent).toContain('Queued');
  });

  test('is 44px tall on a phone', async () => {
    await page.viewport(390, 844);
    await draw({ kind: 'open', press: () => {} });
    const button = page.getByRole('button', { name: 'Update branch' });
    expect(
      button.element().getBoundingClientRect().height,
    ).toBeGreaterThanOrEqual(44);
  });

  test('a locked offer keeps the button, aria-disabled and described by its reason', async () => {
    const host = await draw({ kind: 'locked', reason: 'The forge is busy.' });
    const button = host.querySelector('button[aria-disabled="true"]');
    expect(button?.getAttribute('aria-label')).toBe('Update branch');
    const id = button?.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(id)?.textContent).toBe('The forge is busy.');
  });

  // The capsule must not clip the reason that opens from its info button
  // (#5883, #7280): every point of the open tip that is on screen paints the
  // tip, and the tip is whole inside the viewport.
  test("a locked offer's reason opens from its info button, whole and unclipped by the capsule", async () => {
    await page.viewport(390, 844);
    const reason = 'Wait for the runs to start, then update the branch.';
    const host = await draw({ kind: 'locked', reason });
    host.style.cssText = 'padding: 24px 0 0 160px';
    const info = page.getByRole('button', {
      name: 'Why Update branch is locked',
    });
    (info.element() as HTMLButtonElement).click();
    await tick();
    const tip = page
      .getByRole('status')
      .filter({ hasText: reason })
      .element() as HTMLElement;
    await expect.element(tip).toBeVisible();
    const box = tip.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
    const capsule = host.querySelector('.behind-widget') as HTMLElement;
    expect(getComputedStyle(capsule).overflow).toBe('visible');
    for (const fx of [0.05, 0.5, 0.95])
      for (const fy of [0.15, 0.5, 0.85]) {
        const hit = document.elementFromPoint(
          box.left + box.width * fx,
          box.top + box.height * fy,
        );
        expect(tip.contains(hit), `at ${fx}, ${fy}`).toBe(true);
      }
  });
});

test('a Behind chip with no offer is the chip alone', async () => {
  const host = await draw();
  await expect
    .element(host.querySelector('.merge-pill.behind') as HTMLElement)
    .toBeVisible();
  expect(host.querySelectorAll('button')).toHaveLength(0);
});
