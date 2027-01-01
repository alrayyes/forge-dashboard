import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import '../../../.storybook/app-styles.ts';
import { AdvisoriesDialog } from '#lib/features/main-branches/index.js';
import { MilestoneDialog } from '#lib/features/milestones/index.js';
import { mockFeed } from '../../../.storybook/mock-feed';
import DeploymentHistoryDialog from '../deployments/DeploymentHistoryDialog.svelte';
import { AuditEventDialog } from '../features/audit-log/index.js';
import { ImageViewer } from '../features/details/index.js';
import { createRowCells, relativeTime } from '../features/rows/index.js';
import LiveDetails from '../LiveDetails.svelte';
import RunScheduledDialog from '../scheduled-runs/RunScheduledDialog.svelte';
import BottomNav from '../shell/BottomNav.svelte';
import CommitHash from '../ui/CommitHash.svelte';
import PipelineDialog from './PipelineDialog.svelte';
import PullRequestDetailsDialog from './PullRequestDetailsDialog.svelte';

// One walk over every dialog the app can open (#8315). Each one is opened at a
// phone, a tablet and a desktop width and held to the same chrome: a heading
// the dialog is named by, a close X in the top-right corner of the same size
// and shape, and Escape, a click on the backdrop and focus returning to the
// opener. The confirms (Rebase all, Rerun failed checks, Update all) sit in
// the bulk-actions feature, which this file can't import from, so their
// component tests cover them and dialog-registry.test.ts reads their source.
// The Filters sheets and the wide log dialog open from deep inside a page; the
// source walk covers those.

type Entry = {
  name: string;
  kind: 'panel';
  open: (opener: HTMLElement) => Promise<unknown> | unknown;
  /** The dialog opens from its own button, not the test's opener. */
  ownOpener?: boolean;
  /** The X sits under the title on a phone, which can wrap over many lines. */
  closeBelowTitle?: boolean;
};

const realFetch = window.fetch;
const mounted: ReturnType<typeof mount>[] = [];
let restoreFeed: () => void = () => {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function draw<T extends Record<string, any>>(
  component: any,
  props: Record<string, unknown> = {},
) {
  const host = document.body.appendChild(document.createElement('div'));
  const part = mount(component, { target: host, props }) as T;
  mounted.push(part);
  flushSync();
  return part;
}

const REPO = 'acme/widgets';
const advisories = {
  state: 'known',
  url: 'https://example.com/acme/widgets/security',
  advisories: [
    {
      number: 1,
      state: 'open',
      severity: 'high',
      summary: 'A flaw in a demo package',
      ghsaId: 'GHSA-aaaa-bbbb-0001',
      package: 'demo',
      ecosystem: 'npm',
      manifestPath: 'package.json',
      openedAt: new Date(Date.now() - 86_400_000).toISOString(),
      url: 'https://example.com/acme/widgets/security/1',
    },
  ],
};
const audit = {
  id: 7,
  at: new Date(Date.now() - 12 * 60_000).toISOString(),
  type: 'forge_call',
  severity: 'info',
  subject: 'merge',
  attrs: { forge: 'github', repo: REPO, number: '42', initiator: 'user' },
};

const entries: Entry[] = [
  {
    name: 'Security alerts',
    kind: 'panel',
    open: (from) => {
      window.fetch = (async () => json(advisories)) as unknown as typeof fetch;
      draw<any>(AdvisoriesDialog).open({
        forge: 'alpha',
        fullName: REPO,
        branch: 'main',
        opener: from,
        advisories: {
          state: 'known',
          count: 1,
          highest: 'high',
          url: advisories.url,
        },
      });
    },
  },
  {
    name: 'Milestone',
    kind: 'panel',
    open: (from) => {
      window.fetch = (async () => json({}, 500)) as unknown as typeof fetch;
      draw<any>(MilestoneDialog, { createRowCells, ago: relativeTime }).open({
        title: 'v1.0',
        targets: [{ forge: 'alpha', repo: REPO, number: 1 }],
        opener: from,
      });
    },
  },
  {
    name: 'Pipeline checks',
    kind: 'panel',
    open: (from) => {
      restoreFeed = mockFeed((() => ({ checks: [] })) as never);
      draw<any>(PipelineDialog).open({
        subtitle: `${REPO}#42`,
        subject: {
          kind: 'pull_request',
          forge: 'alpha',
          fullName: REPO,
          number: 42,
        },
        repo: { forge: 'alpha', fullName: REPO },
        emptyText: 'No checks.',
        errorText: "Couldn't load the checks",
        forgeName: 'Alpha',
        opener: from,
      } as never);
    },
  },
  {
    name: 'Pull request details',
    kind: 'panel',
    open: (from) => {
      window.fetch = (async () =>
        json({ comments: [], commentCount: 0 })) as unknown as typeof fetch;
      draw<any>(PullRequestDetailsDialog).open(
        {
          forge: 'alpha',
          repo: REPO,
          title: 'chore(deps): bump a thing',
          url: `https://example.com/${REPO}/pull/199`,
          subject: 'pull-request',
          number: 199,
          kind: 'regular',
        },
        'none',
        from,
      );
    },
  },
  {
    name: 'Audit event',
    kind: 'panel',
    open: (from) => {
      draw<any>(AuditEventDialog, {
        zone: 'UTC',
        heading: () => ({ label: 'Merged pull request', icon: 'merge' }),
        targetOf: () => ({
          text: `${REPO}#42`,
          href: '#',
          forge: 'github',
          link: false,
          checks: null,
        }),
        openChecks: () => {},
        copy: () => {},
        copiedKey: null,
      }).open(audit, from);
    },
  },
  {
    name: 'Run a scheduled workflow',
    kind: 'panel',
    open: () => {
      window.fetch = (async () =>
        json({
          workflows: [],
          canRun: false,
          reason: 'Your connection may not start it.',
        })) as unknown as typeof fetch;
      draw(RunScheduledDialog, {
        row: {
          forge: 'alpha',
          fullName: REPO,
          workflow: 'nightly.yml',
          name: 'Nightly',
        },
        startRef: 'main',
        onstarted: () => {},
        onclose: () => {},
      });
    },
  },
  {
    name: 'Deployment history',
    kind: 'panel',
    open: (from) => {
      window.fetch = (async () =>
        json({
          environment: 'production',
          more: false,
          items: [],
        })) as unknown as typeof fetch;
      draw<any>(DeploymentHistoryDialog, { commitHash: CommitHash }).open({
        forge: 'alpha',
        fullName: REPO,
        environment: 'production',
        repoUrl: `https://example.com/${REPO}`,
        opener: from,
      });
    },
  },
  {
    name: 'Forge status',
    kind: 'panel',
    open: (from) => draw<any>(LiveDetails).open(from),
  },
  {
    name: 'More',
    kind: 'panel',
    ownOpener: true,
    open: () => {
      const count = { total: 4, failed: 0 };
      draw(BottomNav, {
        branches: count,
        pulls: count,
        issues: count,
        releases: null,
        bots: null,
        pending: false,
        showPulls: true,
        showIssues: true,
        showReleases: false,
        showBots: false,
        isCurrent: () => false,
        helpCurrent: false,
        isOpening: () => false,
        onsignout: () => {},
      });
      (
        document.querySelector(
          'nav.bottom-nav button.bottom-nav-link',
        ) as HTMLElement
      ).click();
    },
  },
  {
    name: 'Image viewer',
    kind: 'panel',
    closeBelowTitle: true,
    open: async (from) => {
      const link = document.body.appendChild(document.createElement('a'));
      link.href = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
      link.innerHTML = '<img alt="A demo image" src="' + link.href + '">';
      await draw<any>(ImageViewer).show(link, from);
    },
  },
];

const openDialog = () =>
  document.querySelector('dialog[open]') as HTMLDialogElement | null;
const nameOf = (d: HTMLDialogElement) => {
  const by = d.getAttribute('aria-labelledby');
  const text = by
    ? document.getElementById(by)?.textContent
    : d.getAttribute('aria-label');
  return (text ?? '').trim();
};
const closers = (d: HTMLDialogElement) =>
  [...d.querySelectorAll<HTMLElement>('button')].filter((b) =>
    /^close\b/i.test(
      (b.getAttribute('aria-label') ?? b.textContent ?? '').trim(),
    ),
  );

beforeEach(() => {
  document.documentElement.setAttribute('data-theme', 'light');
});
afterEach(() => {
  restoreFeed();
  restoreFeed = () => {};
  window.fetch = realFetch;
  for (const d of document.querySelectorAll('dialog[open]'))
    (d as HTMLDialogElement).close();
  for (const p of mounted.splice(0)) void unmount(p);
  document.body.replaceChildren();
  document.body.style.minHeight = '';
  document.documentElement.removeAttribute('data-theme');
});

function xProblems(x: HTMLElement, frame: DOMRect, entry: Entry): string[] {
  const problems: string[] = [];
  const box = x.getBoundingClientRect();
  const right = Math.round(frame.right - box.right);
  const top = Math.round(box.top - frame.top);
  const side = 44;
  const look = getComputedStyle(x);
  if (right > 24) problems.push(`X is ${right}px from the right edge`);
  if (top > (entry.closeBelowTitle ? 80 : 40))
    problems.push(`X is ${top}px from the top edge`);
  if (box.width < side || box.height < side)
    problems.push(
      `X is ${Math.round(box.width)}x${Math.round(box.height)}, wants ${side}px`,
    );
  if (!x.classList.contains('dialog-close'))
    problems.push('X does not use the shared .dialog-close look');
  if (look.borderTopLeftRadius !== '8px')
    problems.push(`X radius is ${look.borderTopLeftRadius}, wants 8px`);
  if (
    look.borderTopWidth !== '1px' ||
    look.backgroundColor === 'rgba(0, 0, 0, 0)'
  )
    problems.push('X has no border or background');
  return problems;
}

function chromeProblems(d: HTMLDialogElement, entry: Entry): string[] {
  const problems: string[] = [];
  const close = closers(d);
  if (!nameOf(d)) problems.push('has no accessible name');
  if (!d.querySelector('h2')) problems.push('has no h2 heading');
  const x = close.find((b) => b.querySelector('svg'));
  if (!x) problems.push('has no close X (a button named Close with an icon)');
  else problems.push(...xProblems(x, d.getBoundingClientRect(), entry));
  return problems;
}

// What should hold focus after the dialog closes.
function focusHome(entry: Entry, opener: HTMLElement): Element | null {
  // The bottom bar, and so its More button, is a phone control.
  if (entry.ownOpener)
    return window.innerWidth > 760
      ? null
      : document.querySelector('nav.bottom-nav button.bottom-nav-link');
  return opener;
}

for (const width of [390, 768, 1280]) {
  for (const entry of entries) {
    test(`${entry.name} at ${width}px follows the shared dialog chrome`, async () => {
      await page.viewport(width, 900);
      document.body.style.minHeight = '0';
      const opener = document.body.appendChild(
        document.createElement('button'),
      );
      opener.textContent = 'Open';
      opener.focus();
      await entry.open(opener);
      await expect.poll(openDialog).not.toBeNull();
      await document.fonts.ready;
      const problems = chromeProblems(openDialog() as HTMLDialogElement, entry);

      // Escape, then focus back on the opener.
      const home = focusHome(entry, opener);
      await userEvent.keyboard('{Escape}');
      if (openDialog()) problems.push('Escape did not close it');
      else if (home && document.activeElement !== home)
        problems.push('focus did not return to the opener');

      // The backdrop: a click on the dialog element outside its box.
      opener.focus();
      await entry.open(opener);
      await expect.poll(openDialog).not.toBeNull();
      (openDialog() as HTMLDialogElement).dispatchEvent(
        new MouseEvent('click', { bubbles: true, clientX: 2, clientY: 2 }),
      );
      if (openDialog())
        problems.push('a click on the backdrop did not close it');

      expect(problems, entry.name).toEqual([]);
    });
  }
}
