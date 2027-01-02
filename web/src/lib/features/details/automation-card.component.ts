import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import type { DialogAutoMergeOffer } from '#lib/data/offers.js';
import AutomationCard from './AutomationCard.svelte';

// The Automation card (#7281): the pull request's two automatic settings, each
// a row with its switch and the words that say where it stands. The dialog
// that holds it is covered by the journeys.

const mounted: ReturnType<typeof mount>[] = [];

type Props = {
  autoMerge: DialogAutoMergeOffer | null;
  hasUpdate: boolean;
};

// Stands for the page's own switch, which the journeys cover.
const autoMergeSwitch = createRawSnippet(
  (offer: () => DialogAutoMergeOffer) => ({
    render: () => {
      const o = offer();
      const described = o.describedby
        ? ` aria-describedby="${o.describedby}"`
        : '';
      const disabled = o.unavailable ? ' aria-disabled="true"' : '';
      return `<button type="button" role="switch" aria-checked="${o.on}"${described}${disabled}>Auto-merge</button>`;
    },
  }),
);

function draw(props: Props, width = 600) {
  const host = document.body.appendChild(document.createElement('div'));
  host.style.width = `${width}px`;
  const card = mount(AutomationCard, {
    target: host,
    props: { ...props, autoMergeSwitch },
  });
  mounted.push(card);
  flushSync();
  return { host, card };
}

const offer = (
  over: Partial<DialogAutoMergeOffer> = {},
): DialogAutoMergeOffer => ({
  on: true,
  busy: false,
  press: () => {},
  ...over,
});

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('holds the Auto-merge row and says the armed wait in it', async () => {
  draw({
    autoMerge: offer({
      words: ['Waiting for CI', 'Auto-merge is waiting for checks to finish.'],
    }),
    hasUpdate: false,
  });

  await expect
    .element(page.getByRole('heading', { name: 'Automation' }))
    .toBeVisible();
  const row = page.getByRole('switch', { name: 'Auto-merge' });
  await expect.element(row).toBeVisible();
  await expect.element(row).toBeChecked();
  await expect.element(page.getByText('Waiting for CI')).toBeVisible();
  await expect
    .element(row)
    .toHaveAccessibleDescription(/Waiting for CI.*waiting for checks/);
});

test('prints the holder note after the words, in the same description', async () => {
  draw({
    autoMerge: offer({
      words: ['Auto-merge stopped', 'A check failed.'],
      note: 'Scheduled on Forgejo',
    }),
    hasUpdate: false,
  });

  await expect
    .element(page.getByRole('switch', { name: 'Auto-merge' }))
    .toHaveAccessibleDescription(
      /Auto-merge stopped.*A check failed.*Scheduled on Forgejo/,
    );
  await expect.element(page.getByText('Scheduled on Forgejo')).toBeVisible();
});

test("keeps the offer's own description beside the holder note", async () => {
  const reason = document.body.appendChild(document.createElement('p'));
  reason.id = 'the-reason';
  reason.textContent = 'The forge refused the merge.';
  draw({
    autoMerge: offer({
      describedby: reason.id,
      note: 'Scheduled on Forgejo',
    }),
    hasUpdate: false,
  });

  await expect
    .element(page.getByRole('switch', { name: 'Auto-merge' }))
    .toHaveAccessibleDescription(/refused the merge.*Scheduled on Forgejo/);
});

test('shows the auto-update row, drawn by the page, below Auto-merge', async () => {
  const { host, card } = draw({ autoMerge: offer(), hasUpdate: true });
  const update = card.updateElement() as HTMLElement;
  update.innerHTML =
    '<button role="switch" aria-checked="false" aria-label="Auto-update">Auto-update</button>' +
    "<p>Follows the repository's setting.</p>";

  await expect
    .element(page.getByText("Follows the repository's setting."))
    .toBeVisible();
  const rows = [...host.querySelectorAll('[role="switch"]')];
  expect(rows.map((r) => r.textContent?.trim())).toEqual([
    'Auto-merge',
    'Auto-update',
  ]);
  const [first, second] = rows.map((r) => r.getBoundingClientRect().top);
  expect(second).toBeGreaterThan(first as number);
});

test('is not drawn when there is nothing to automate', async () => {
  const { host } = draw({ autoMerge: null, hasUpdate: false });

  await expect
    .element(host.querySelector('.details-automation') as HTMLElement)
    .not.toBeVisible();
});

test('says why Auto-merge is off for a closed pull request', async () => {
  draw({
    autoMerge: offer({
      on: false,
      unavailable: 'This pull request is closed.',
      words: ['Off: this pull request is closed.'],
    }),
    hasUpdate: false,
  });

  const row = page.getByRole('switch', { name: 'Auto-merge' });
  await expect.element(row).not.toBeChecked();
  await expect.element(row).toHaveAttribute('aria-disabled', 'true');
  await expect
    .element(page.getByText('Off: this pull request is closed.'))
    .toBeVisible();
});

test('a long wording wraps inside the card on a phone', () => {
  const { host } = draw(
    {
      autoMerge: offer({
        words: [
          'Waiting for update',
          'The dashboard will update the branch. Auto-merge is waiting for that, so there is nothing to press.',
        ],
        note: 'Scheduled on a forge with a rather long name for the test',
      }),
      hasUpdate: false,
    },
    358,
  );

  const card = host.querySelector('.details-automation') as HTMLElement;
  expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
  expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth);
});
