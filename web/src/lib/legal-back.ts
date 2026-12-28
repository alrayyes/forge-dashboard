// Where the back link on Disclaimer and Privacy goes. The address it points at
// is rebuilt from this table, never copied from a referrer, so an off-site or
// made-up value cannot become a destination (OWASP, Unvalidated Redirects and
// Forwards).

const SIGN_IN = '/login.html';
const FRONT = '/';

// The app pages a visitor can come from, by the name their nav item carries.
const PAGES: readonly { route: string; href: string; name: string }[] = [
  { route: '/', href: '/', name: 'Branches' },
  {
    route: '/pull-requests',
    href: '/pull-requests.html',
    name: 'Pull requests',
  },
  { route: '/releases', href: '/releases.html', name: 'Releases' },
  { route: '/bots', href: '/bots.html', name: 'Bots' },
  { route: '/issues', href: '/issues.html', name: 'Issues' },
  { route: '/insights', href: '/insights.html', name: 'Insights' },
  { route: '/needs-you', href: '/needs-you.html', name: 'Needs you' },
  { route: '/settings', href: '/settings.html', name: 'Settings' },
  { route: '/changelog', href: '/changelog.html', name: 'Changelog' },
];

const LEGAL = ['/disclaimer', '/privacy', '/licence'];

function pathOf(url: string, origin: string): string | null {
  try {
    const parsed = new URL(url, origin);
    if (parsed.origin !== origin) return null;
    const path = parsed.pathname.replace(/\.html$/, '');
    return path === '/index' ? '/' : path;
  } catch {
    return null;
  }
}

/** The address of a known app page, or null. */
function appPageHref(url: string, origin: string): string | null {
  if (!url) return null;
  const path = pathOf(url, origin);
  return PAGES.find((p) => p.route === path)?.href ?? null;
}

/**
 * The page to offer a way back to, given the page the visitor was on before
 * this one and the one remembered from earlier. Coming from the other legal
 * page keeps the remembered one.
 */
export function rememberedOrigin(input: {
  previous: string;
  stored: string | null;
  origin: string;
}): string | null {
  const { previous, stored, origin } = input;
  const app = appPageHref(previous, origin);
  if (app) return app;
  const path = previous ? pathOf(previous, origin) : null;
  if (path && (LEGAL.includes(path) || /^\/help(\/|$)/.test(path)) && stored)
    return appPageHref(stored, origin);
  return null;
}

/** The link's address and words. A signed-out visitor has no page to go back to. */
export function backTarget(input: {
  signedIn: boolean | null;
  origin: string | null;
}): { href: string; label: string } {
  if (input.signedIn === false)
    return { href: SIGN_IN, label: 'Back to sign in' };
  const page = PAGES.find((p) => p.href === input.origin);
  if (page) return { href: page.href, label: `Back to ${page.name}` };
  return { href: FRONT, label: 'Back to Forge Board' };
}

/**
 * Whether the link may call `history.back()`: only when this tab moved here
 * from the page named, so an entry before this one is known to exist. A page
 * loaded fresh knows its referrer, but a new tab opened from that page has
 * the referrer and no earlier entry, and Back would do nothing.
 */
export function stepsBack(input: {
  movedHere: boolean;
  previous: string;
  origin: string | null;
  site: string;
}): boolean {
  return (
    input.movedHere &&
    input.origin !== null &&
    appPageHref(input.previous, input.site) === input.origin
  );
}
