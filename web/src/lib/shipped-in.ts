// Which releases shipped an issue or pull request. The server lists them
// oldest first, empty when none has (#8357). This is the one place that turns
// the list into words, so a row, a dialog and a test read the same thing.
// The web never looks at which forge a release came from.

export type ShippedRelease = {
  tag: string;
  name: string;
  url: string;
  publishedAt: string;
  prerelease: boolean;
};

/** Where the releases live: enough to open one in the dashboard. */
export type ShippedWhere = { forge: string; repo: string };

/** What a pill sends up through the page when it is clicked (#8426). A dialog
 * the pill sits in answers by setting `leave`, so it closes first. */
export const SHIPPED_OPEN = 'shipped-open';
export type ShippedOpenRequest = {
  leave?: (then: (back: string) => void) => void;
};

type ShippedLink = {
  /** The words on the pill. */
  label: string;
  href: string;
  /** The hover title: where the pill goes. */
  title: string;
  /** The release's version as written, for lists. */
  version: string;
  /** The tag, which is how the release dialog finds it. */
  tag: string;
};

export type ShippedModel = {
  /** The repository the releases belong to. Without it the pill is a plain
   * link, as there is nothing to open in the dashboard. */
  where?: ShippedWhere;
  /** The first release to carry it. */
  first: ShippedLink;
  /** Every later release, same order as the server sent them. */
  rest: ShippedLink[];
  /** What the `+N` after the first pill says on hover, and to a screen reader. */
  moreTitle: string;
};

/** 1.2.0 reads as v1.2.0; a tag that already starts with a letter stays. */
export function versionOf(tag: string): string {
  return /^\d/.test(tag) ? `v${tag}` : tag;
}

const web = (url: string) => /^https?:\/\//i.test(url);

function link(
  release: ShippedRelease,
  words: string,
  opens: boolean,
): ShippedLink {
  const version = versionOf(release.tag);
  const title =
    release.name && release.name !== release.tag
      ? `${version}, ${release.name}`
      : version;
  return {
    label: `${words} ${version}`,
    href: release.url,
    title: opens
      ? `${words} ${title}. Opens the release notes here; Ctrl or Cmd click opens it on the forge.`
      : `${words} ${title}. Opens the release.`,
    version,
    tag: release.tag,
  };
}

/** Null when nothing shipped it, so nothing is drawn, not even a placeholder. */
export function shippedModel(
  shippedIn: readonly ShippedRelease[] | null | undefined,
  where?: ShippedWhere,
): ShippedModel | null {
  const releases = (shippedIn ?? []).filter((release) => web(release.url));
  const [first, ...later] = releases;
  if (!first) return null;
  const opens = where !== undefined;
  const rest = later.map((release) => link(release, 'Also in', opens));
  return {
    ...(where ? { where } : {}),
    first: link(first, 'Shipped in', opens),
    rest,
    moreTitle:
      rest.length === 0
        ? ''
        : `Also in ${rest.map((r) => r.version).join(', ')}`,
  };
}
