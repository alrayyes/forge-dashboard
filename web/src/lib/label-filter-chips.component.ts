import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import PullRequests from '../routes/(app)/pull-requests/+page.svelte';
import { resetForgeCapabilities } from './data/forges';
import { teachShippedForges } from './data/forges-fixture';
import { board, forgeHealth } from './page/moved-spec-server';

// Each option in the Label filter is drawn as the chip the rows use: outlined,
// in the app's own ink, with the label's colour as an 8px dot (#5890).
// The name stays text and the checkbox still carries the ticked state and the
// accessible name. A name that has different colours in different repos is
// drawn neutral: the filter never claims a colour that is only some repos'.
// https://github.com/alrayyes/forge-dashboard/issues/4274
//
// Moved whole from tests/label-filter-chips.spec.ts (#5931): the real Pull
// requests page is mounted over a stand-in answer from /api/v1/dashboard.

const NOW = new Date().toISOString();

function pr(
  number: number,
  repo: string,
  ...labels: { name: string; color: string }[]
) {
  return {
    forge: 'github',
    repo,
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'alice',
    draft: false,
    ci: 'success',
    labels,
    createdAt: NOW,
    updatedAt: NOW,
    mergeStatus: 'mergeable',
    behind: false,
  };
}

const RED = { name: 'bug', color: 'd73a4a' };
const DARK = { name: 'dark', color: '0b0f14' };
// "triage" is yellow in one repo and blue in the other.
const PRS = [
  pr(1, 'acme/app', RED, DARK),
  pr(2, 'acme/app', { name: 'triage', color: 'fbca04' }),
  pr(3, 'acme/api', { name: 'triage', color: '0075ca' }),
  // A colour the forge sent that is not six hex digits.
  pr(4, 'acme/app', { name: 'odd', color: 'red' }),
];

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': () =>
    board({
      generatedAt: NOW,
      forges: [forgeHealth('github')],
      pullRequests: PRS,
      issues: [],
      openIssueCount: 0,
      repos: [],
      hiddenDrafts: 0,
    }),
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
  '/api/v1/packages': () => ({ packages: [], registryReleases: [] }),
  '/api/v1/pull-requests/details': () => ({}),
};

const realFetch = window.fetch;
let unstubbed: string[] = [];

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

const scheme = (value: 'light' | 'dark') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value }],
  });

beforeEach(() => {
  clearState();
  teachShippedForges();
  // The live stream never connects: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    // A tick is saved to the server, which answers with the new revision.
    const saving = path === '/api/v1/settings/filter-state' && init?.method;
    const body = saving ? () => ({ rev: 1 }) : bodies[path];
    if (body === undefined) unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(
      new Response(JSON.stringify(body?.() ?? { error: 'not stubbed' }), {
        status: body === undefined ? 404 : 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  }) as typeof fetch;
});

afterEach(async () => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const all = (selector: string, within: ParentNode = document) => [
  ...within.querySelectorAll<HTMLElement>(selector),
];
const rows = () => all('#pr-rows > .row');
const labelButton = () =>
  document.querySelector('#shared-label-filter-button') as HTMLButtonElement;
const labelPanel = () =>
  document.querySelector('#shared-label-filter-panel') as HTMLElement;
const checkbox = (name: string) =>
  page
    .elementLocator(labelPanel())
    .getByRole('checkbox', { name, exact: true });
const box = (name: string) => checkbox(name).element() as HTMLInputElement;

async function open(width = 1280) {
  await page.viewport(width, 800);
  await render(PullRequests);
  await expect.poll(() => rows().length, { timeout: 5000 }).toBe(PRS.length);
  await document.fonts.ready;
  // On a phone the filters live in a sheet.
  if (width < 600) await page.getByRole('button', { name: /^Filters/ }).click();
  await page.elementLocator(labelButton()).click();
  await expect.element(labelPanel()).toBeVisible();
}

const chip = (name: string) =>
  box(name)
    .closest('.label-filter-option')
    ?.querySelector('.pick-name') as HTMLElement;

// The dot colour a chip carries (--label-dot), its fill and its ink.
const style = (name: string) => {
  const el = chip(name);
  return {
    dot: el.style.getPropertyValue('--label-dot'),
    dotFill: getComputedStyle(el, '::before').backgroundColor,
    bg: getComputedStyle(el).backgroundColor,
  };
};

// The same, for the label chip on the first row that carries it.
const rowStyle = (name: string) => {
  const el = all('#pr-rows > .row .label-chip').find((c) =>
    c.textContent?.includes(name),
  ) as HTMLElement;
  return {
    dot: el.style.getPropertyValue('--label-dot'),
    dotFill: getComputedStyle(el, '::before').backgroundColor,
    bg: getComputedStyle(el).backgroundColor,
    inline: el.style.cssText,
  };
};

async function expectAxeClean() {
  const results = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(results.violations.map((v) => v.id)).toEqual([]);
}

describe('Label filter: outlined chips with a colour dot', () => {
  test('an option is outlined with its label colour as a dot', async () => {
    await open();
    await expect
      .poll(() => style('bug'))
      .toEqual({
        dot: '#d73a4a',
        dotFill: 'rgb(215, 58, 74)',
        bg: 'rgba(0, 0, 0, 0)',
      });
    await expect.poll(() => style('dark').dotFill).toBe('rgb(11, 15, 20)');
  });

  test('the option matches the chip on the row', async () => {
    await open();
    // Retries until the row chip and the option are both styled and agree.
    await expect
      .poll(() => {
        const row = rowStyle('bug');
        const option = style('bug');
        return row.dot !== '' && row.dot === option.dot && row.bg === option.bg;
      })
      .toBe(true);
  });

  test('a malformed colour is the same dotless chip in the row and the filter', async () => {
    await open();
    await expect
      .poll(() => {
        const row = rowStyle('odd');
        const option = style('odd');
        return {
          inline: row.inline,
          optionDot: option.dot,
          same: row.bg === option.bg,
        };
      })
      .toEqual({ inline: '', optionDot: '', same: true });
    expect(chip('odd').style.cssText).toBe('');
  });

  test('a name with different colours in different repos has no dot', async () => {
    await open();
    expect(chip('triage').classList.contains('pick-chip')).toBe(true);
    expect(chip('triage').style.cssText).toBe('');
  });

  test('the name stays text and the accessible name is unchanged', async () => {
    await open();
    expect(chip('bug').textContent?.trim()).toBe('bug');
    await expect.element(checkbox('bug')).toBeVisible();
    await expect
      .element(labelButton())
      .toHaveAccessibleName('Filter by label: All labels');
  });

  test('ticking keeps the colour and shows a tick', async () => {
    await open();
    await checkbox('bug').click();
    await expect.element(checkbox('bug')).toBeChecked();
    expect(style('bug').dot).toBe('#d73a4a');
  });

  test('keyboard: a chip option takes focus and ticks with Space', async () => {
    await open();
    box('bug').focus();
    expect(document.activeElement).toBe(box('bug'));
    await userEvent.keyboard(' ');
    await expect.element(checkbox('bug')).toBeChecked();
  });

  test('has no axe violations, light and dark', async () => {
    await scheme('light');
    await open();
    await expectAxeClean();
    await scheme('dark');
    expect(matchMedia('(prefers-color-scheme: dark)').matches).toBe(true);
    await expectAxeClean();
  });

  test('at phone width the options wrap and stay 24px tall', async () => {
    await open(360);
    const options = all('.label-filter-option', labelPanel());
    expect(options).toHaveLength(4);
    for (const option of options) {
      const { height, right } = option.getBoundingClientRect();
      expect(height).toBeGreaterThanOrEqual(24);
      expect(right).toBeLessThanOrEqual(360);
    }
    await expectAxeClean();
  });

  test('still filters', async () => {
    await open();
    await checkbox('bug').click();
    await expect.poll(() => rows().length).toBe(1);
  });
});
