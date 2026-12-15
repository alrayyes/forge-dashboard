import { isPlainClick } from './plain-click.js';

// The one rule for links (#7205): a plain click on an issue or pull request of
// a tracked repository opens here. The link keeps its forge address, so a
// middle or modified click still goes there. A link that means to leave says
// so with `data-forge-link`.

export type TrackedRepo = { forge: string; fullName: string; url: string };

export type ForgeItem = {
  forge: string;
  repo: string;
  number: number;
  url: string;
  /** The address says it is a pull request; an issue one may still be. */
  pull: boolean;
};

// The item's own page only: its files, its checks or one comment are pages the
// dialog does not show.
const ITEM = /^\/(issues|pull|pulls)\/([0-9]+)\/?$/;

/** The tracked issue or pull request an address is the page of, if any. */
export function forgeItemAt(
  href: string,
  repos: Iterable<TrackedRepo>,
): ForgeItem | null {
  const lower = href.toLowerCase();
  for (const repo of repos) {
    const base = repo.url.replace(/\/+$/, '').toLowerCase();
    if (!base || !lower.startsWith(`${base}/`)) continue;
    const found = ITEM.exec(lower.slice(base.length));
    if (!found) continue;
    return {
      forge: repo.forge,
      repo: repo.fullName,
      number: Number(found[2]),
      url: href,
      pull: found[1] !== 'issues',
    };
  }
  return null;
}

/**
 * A link whose address is already a page of the dashboard (a pill's `pageUrl`):
 * a plain click is handed to `follow` and the browser does not follow it, any
 * other click is left alone so the link still opens in a new tab.
 */
export function onPlainClick(
  link: HTMLAnchorElement,
  follow: (event: MouseEvent) => void,
): void {
  link.addEventListener('click', (event) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    follow(event);
  });
}

/** Opens a clicked forge link here. `open` answers false when it cannot. */
export function followInApp(
  event: MouseEvent,
  repos: Iterable<TrackedRepo>,
  open: (item: ForgeItem, anchor: HTMLAnchorElement) => boolean,
): void {
  if (!isPlainClick(event)) return;
  const target = event.target as { closest?: Element['closest'] } | null;
  const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!anchor) return;
  if (anchor.hasAttribute('data-forge-link') || anchor.hasAttribute('download'))
    return;
  const item = forgeItemAt(anchor.href, repos);
  if (item && open(item, anchor)) event.preventDefault();
}

/** A pop-up the link sits in closes first, then `open` runs. */
export function openPastPopup(
  anchor: HTMLAnchorElement,
  open: (from: string) => void,
): void {
  const run = () => open(document.activeElement?.id || anchor.id);
  const host = anchor.closest('dialog');
  if (!host) {
    run();
    return;
  }
  host.addEventListener('close', () => setTimeout(run, 0), { once: true });
  host.close();
}

let linkCount = 0;

/** Two links to one item must not share the id focus returns to. */
export function nameLink(anchor: HTMLAnchorElement): void {
  anchor.id ||= `forge-link-${++linkCount}`;
}

/** The rule for a page that has no pop-ups of its own to choose between. */
export function catchItemLinks(
  repos: () => Iterable<TrackedRepo>,
  open: (item: ForgeItem, from: string) => void,
): () => void {
  const onClick = (event: MouseEvent) =>
    followInApp(event, repos(), (item, anchor) => {
      nameLink(anchor);
      openPastPopup(anchor, (from) => open(item, from));
      return true;
    });
  document.addEventListener('click', onClick);
  return () => document.removeEventListener('click', onClick);
}
