import { afterEach, expect, test } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dialogAxe } from './dialog-axe';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// How the dialog's sections are set apart (#8606): a rule above each but the
// first, and headings uppercased by CSS alone.

const none = { count: 0, logins: [] };
const reactions = { thumbsUp: none, thumbsDown: none };
const realFetch = window.fetch;
const axe = dialogAxe(
  () => document.querySelector('dialog') as HTMLDialogElement,
);

const link = (number: number) => ({
  number,
  repo: 'acme/widgets',
  title: `Step ${number}`,
  url: `https://example.com/acme/widgets/issues/${number}`,
  state: 'open',
});

async function open(subject: 'issue' | 'pull-request', bot = false) {
  window.fetch = (async () =>
    new Response(
      JSON.stringify({
        kind: subject === 'issue' ? 'issue' : 'pullRequest',
        author: { login: bot ? 'renovate[bot]' : 'alice', isBot: bot },
        description: {
          text: 'Fixes it.',
          truncated: false,
          edited: false,
          reactions,
        },
        blockers: subject === 'issue' ? [link(9)] : [],
        subIssues: subject === 'issue' ? [link(61)] : [],
        comments: [],
        commentCount: 0,
        commentsTruncated: false,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as unknown as typeof fetch;
  const target: ItemTarget = {
    forge: 'alpha',
    repo: 'acme/widgets',
    title: 'Parent',
    url: 'https://example.com/acme/widgets/issues/7',
    subject,
    number: 7,
    kind: bot ? 'dependency' : 'regular',
  };
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(target, 'none');
  await expect.element(page.getByRole('dialog')).toBeVisible();
  await expect
    .poll(() => document.querySelectorAll('.details-section').length)
    .toBeGreaterThan(1);
}

const sections = () => [
  ...document.querySelectorAll<HTMLElement>('.details-section'),
];

const rules = () =>
  sections().map((s) => {
    const style = getComputedStyle(s);
    return style.borderTopStyle === 'none' ? '0px' : style.borderTopWidth;
  });

const headingLook = (el: Element) => {
  const s = getComputedStyle(el);
  return [s.textTransform, s.fontSize, s.fontWeight, s.letterSpacing, s.color];
};

const forced = (value: 'active' | 'none') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value }],
  });

afterEach(async () => {
  window.fetch = realFetch;
  axe.reset();
  document.querySelector('dialog')?.close();
  document.documentElement.removeAttribute('data-theme');
  await forced('none');
});

for (const [subject, count] of [
  ['issue', 4],
  ['pull-request', 2],
] as const) {
  test(`a rule parts each section of the ${subject} dialog from the one before`, async () => {
    await open(subject);
    expect(rules()).toEqual(['0px', ...Array(count - 1).fill('2px')]);
  });

  for (const width of [390, 1280]) {
    for (const theme of ['light', 'dark']) {
      test(`the ${subject} dialog passes axe at ${width}px, ${theme}`, async () => {
        await page.viewport(width, 800);
        document.documentElement.setAttribute('data-theme', theme);
        await open(subject);
        expect(rules().slice(1)).toEqual(Array(count - 1).fill('2px'));
        expect(await axe.clean()).toEqual([]);
        expect(await axe.contrastClean()).toEqual([]);
      });
    }
  }
}

test('the rules stay in forced colours', async () => {
  await forced('active');
  await open('issue');
  expect(matchMedia('(forced-colors: active)').matches).toBe(true);
  for (const section of sections().slice(1)) {
    const style = getComputedStyle(section);
    expect(style.borderTopWidth).toBe('2px');
    expect(style.borderTopColor).not.toBe('rgba(0, 0, 0, 0)');
  }
  expect(await axe.clean()).toEqual([]);
});

test('headings are uppercased by CSS and keep their names', async () => {
  await open('issue');
  const names = ['Blocked by', 'Description', 'Sub-issues', 'Comments (0)'];
  const headings = sections().map((s) => s.querySelector('h3') as HTMLElement);
  expect(headings.map((h) => h.textContent)).toEqual(names);
  for (const [i, name] of names.entries()) {
    expect(getComputedStyle(headings[i]).textTransform).toBe('uppercase');
    await expect
      .element(page.getByRole('heading', { name, exact: true }))
      .toBeInTheDocument();
  }
});

test('a folded bot description is headed like the other sections', async () => {
  await open('pull-request', true);
  const summary = document.querySelector('.details-collapsed > summary');
  const heading = document.querySelector('.details-section > h3');
  expect(headingLook(summary as Element)).toEqual(
    headingLook(heading as Element),
  );
});
