// Links that lead to another pop-up, moved out of Dashboard (#5182): a
// followed reference, and the forge links nothing else handles (#7205).

import { POPUP_CANDIDATES } from './address-focus.js';
import { findAddressedIssue } from './closing-issues.js';
import { sameAddress } from './data/pull-key.js';
import { repoKey } from './data/repo-ref.js';
import type {
  IssueDialogItem,
  IssueItem,
  PullRequestItem,
} from './data/wire.js';
import {
  type ForgeItem,
  followInApp,
  type TrackedRepo,
} from './in-app-links.js';
import type { LinkedPullRequest } from './linked-pull-requests.js';
import { drawnFallback } from './ui/dom.js';

type Reference = {
  forge: string;
  repo: string;
  number: number;
  url: string;
  untracked?: boolean;
};

export type PopupLinks = {
  dashboard: {
    repos: Map<string, TrackedRepo>;
    pulls: PullRequestItem[];
    issues: IssueItem[];
  };
  pullsView: () => boolean;
  detailsDialog: () => { isOpen(): boolean; close(): void } | undefined;
  swapFocus: (triggerId: string) => string;
  afterDetailsClosed: (run: () => void) => void;
  untrackedReady: (ref: Omit<Reference, 'url' | 'untracked'>) => boolean;
  openPull: (item: PullRequestItem, from: string, fallback: string) => void;
  openIssue: (item: IssueDialogItem, from: string, fallback: string) => void;
  openLinked: (linked: LinkedPullRequest, from: string) => void;
};

export function createPopupLinks(page: PopupLinks) {
  const { dashboard } = page;
  let linkCount = 0;

  // One dialog at a time: the open one closes, and the reference's opens once
  // its close has run.
  function followReference(ref: Reference, triggerId: string): boolean {
    const wanted = { forge: ref.forge, repo: ref.repo, number: ref.number };
    if (ref.untracked && !page.untrackedReady(wanted)) return false;
    const back = page.swapFocus(triggerId);
    page.afterDetailsClosed(() => {
      const pr = page.pullsView()
        ? dashboard.pulls.find((p) => sameAddress(wanted, p))
        : undefined;
      if (pr) {
        page.openPull(pr, back, drawnFallback(POPUP_CANDIDATES));
        return;
      }
      page.openIssue(
        findAddressedIssue(dashboard.issues, wanted) ?? {
          ...wanted,
          title: `Issue #${ref.number}`,
          url: ref.url,
        },
        back,
        drawnFallback(POPUP_CANDIDATES),
      );
    });
    page.detailsDialog()?.close();
    return true;
  }

  // Whether the dashboard tracks a repository: the forge's snapshot lists it,
  // or it has an item on this page.
  function trackedRepo(forge: string, repo: string): boolean {
    const key = repoKey(forge, repo).toLowerCase();
    for (const k of dashboard.repos.keys())
      if (k.toLowerCase() === key) return true;
    const here = (i: { forge: string; repo: string }) =>
      i.forge === forge && i.repo.toLowerCase() === repo.toLowerCase();
    return dashboard.pulls.some(here) || dashboard.issues.some(here);
  }

  // A pop-up the link sits in closes first; the item's own pop-up swaps.
  function openForgeItem(item: ForgeItem, anchor: HTMLAnchorElement): boolean {
    // Two links to one item must not share the id focus returns to.
    anchor.id ||= `forge-link-${++linkCount}`;
    if (
      page.detailsDialog()?.isOpen() &&
      anchor.closest('dialog.details-dialog')
    )
      return followReference(item, anchor.id);
    const open = () => {
      const from = document.activeElement?.id || anchor.id;
      if (item.pull) {
        page.openLinked(item as unknown as LinkedPullRequest, from);
        return;
      }
      page.openIssue(
        findAddressedIssue(dashboard.issues, item) ?? {
          ...item,
          title: `Issue #${item.number}`,
        },
        from,
        drawnFallback(POPUP_CANDIDATES),
      );
    };
    const host = anchor.closest('dialog');
    if (!host) open();
    else {
      host.addEventListener('close', () => setTimeout(open, 0), { once: true });
      host.close();
    }
    return true;
  }

  const onClick = (event: MouseEvent) =>
    followInApp(event, dashboard.repos.values(), openForgeItem);
  document.addEventListener('click', onClick);

  return {
    followReference,
    trackedRepo,
    destroy: () => document.removeEventListener('click', onClick),
  };
}
