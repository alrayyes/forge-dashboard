<script lang="ts">
  import type { Retyped, Schema } from "#lib/data/api.js";
  import { onDestroy, onMount, setContext } from "svelte";
  import { browser } from "$app/env";
  import { afterNavigate, beforeNavigate } from "$app/navigation";
  import { createStallGuard } from "#lib/shell/stalled-navigation.js";
  import { allowLeaving } from "#lib/data/settings-leave.js";
  import { navigating, page } from "$app/state";
  import { syncThemeFromServer } from "#lib/ui/theme.js";
  import { loadTimezone } from "#lib/time.svelte.js";
  import Footer from "#lib/shell/Footer.svelte";
  // Listens from the first page load, not only once Settings is open.
  import "#lib/data/install-prompt.svelte.js";
  import type { DashboardReadData } from "#lib/data/dashboard-read.svelte.js";
  import {
    dashboardRead,
    renewDashboardRead,
    resetDashboardRead,
    setDashboardRereader,
    settleDashboardRead,
    settleFailedRead,
  } from "#lib/data/dashboard-read.svelte.js";
  import { dashboardReadFailureMessage } from "#lib/data/dashboard-read-error.js";
  import {
    endNavCountsSession,
    navCounts,
    seedNavCounts,
    setNavCounts,
  } from "#lib/nav-counts.svelte.js";
  import { currentFooterLink } from "#lib/shell/footer-links.js";
  import {
    navLinkShown,
    releasesLinkShown,
  } from "#lib/shell/nav-link-shown.js";
  import type { ServerCounts, TabCountDraw } from "#lib/nav-counts.svelte.js";
  import { keptSnapshot } from "#lib/data/kept-snapshot.svelte.js";
  import type { CountedPullRequest } from "#lib/nav-counts-live.js";
  import type { MainBranches } from "#lib/main-branches.js";
  import {
    headerLabel,
    headerTitle,
    viewTabName,
  } from "#lib/shell/nav-labels.js";
  import { adviseReadIntervalMs } from "#lib/data/read-interval.js";
  import {
    BACKGROUND_READ_HEADER,
    startPresence,
  } from "#lib/data/presence-browser.js";
  import NavPills from "#lib/shell/NavPills.svelte";
  import AccountMenu from "#lib/shell/AccountMenu.svelte";
  import NeedsYouLink from "#lib/shell/NeedsYouLink.svelte";
  import type { Identity } from "#lib/shell/account.js";
  import BottomNav from "#lib/shell/BottomNav.svelte";
  import { backClosesDialogs } from "#lib/ui/back-closes-dialog.js";
  import { firstRefreshLoading } from "#lib/data/first-refresh.js";
  import {
    firstRefresh,
    setFirstRefresh,
    settleFirstRefresh,
    startFirstRefreshWait,
  } from "#lib/data/first-refresh.svelte.js";
  import { goToSignIn, signOut } from "#lib/data/sign-in.js";
  import { ErrorBanner } from "#lib/features/forge-health/index.js";
  import {
    service,
    watchServiceStatus,
  } from "#lib/data/service-status.svelte.js";
  import { releasedRange, reloadMessage } from "#lib/data/service-status.js";
  import { WhatChanged } from "#lib/features/changelog/index.js";
  import {
    readPicture,
    session as sessionState,
  } from "#lib/session-state.svelte.js";

  let { children } = $props();

  // A page's tabs draw their counts as the menu does (#9375). Handed down
  // rather than imported by Tabs, which would move the menu's code out of this
  // chunk and add a script to every page's first load.
  setContext<TabCountDraw>("tab-counts", { Pills: NavPills, viewTabName });

  let changesShown = $state(false);
  // Each poll makes a new state. Taking the two releases out as strings keeps
  // the banner and the list from being drawn again while they are the same.
  const version = $derived(service.state.version);
  const loadedWith = $derived(service.state.loadedWith);
  const releaseRange = $derived(releasedRange(version, loadedWith));

  const reloadPrompt = $derived({
    message: reloadMessage(version, loadedWith),
    actionLabel: "Reload",
    calm: true,
    onretry: () => location.reload(),
  });

  // SvelteKit's own reactive current-URL.
  const currentPath = $derived(page.url.pathname);

  // route is the route this layout's own links mean ("/insights"). The links
  // keep their ".html" address, because that is the file the server has, and
  // src/hooks.ts reroutes it to the route on a click; the address bar, and so
  // currentPath, still carries ".html". Both forms are matched here.
  function isOpening(route: string): boolean {
    return (
      openingPath !== null &&
      (openingPath === route || openingPath === `${route}.html`)
    );
  }

  function isCurrentRoute(route: string): boolean {
    return (
      currentPath === route ||
      (route !== "/" && currentPath === `${route}.html`)
    );
  }

  // Disclaimer, privacy and Help are inside this (app) route
  // group by file location, but are meant to stay reachable without a
  // session, so this checks the path directly with isCurrentRoute's own
  // tolerant matching: no child-to-parent signaling needed.
  const PUBLIC_ROUTES = ["/disclaimer", "/licence", "/privacy"];

  // Help and its docs: the account menu's row and the More sheet's row are
  // current on both, and the page needs no session.
  const onHelp = $derived(currentFooterLink(currentPath) === "help");
  // The open page of the account menu (#8491). Help covers its docs.
  const accountPage = $derived(
    onHelp
      ? "help"
      : ((["account", "needs-you", "settings", "audit-log"] as const).find(
          (page) => isCurrentRoute(`/${page}`),
        ) ?? null),
  );

  function isPublicRoute(): boolean {
    return PUBLIC_ROUTES.some((route) => isCurrentRoute(route)) || onHelp;
  }

  // Whether the session check has found a session: null until it answers. A
  // public page shows the menu and Sign out only to a visitor it found, so a
  // signed-out reader sees the brand alone and not links that lead to sign-in.
  const showChrome = $derived(
    !isPublicRoute() || sessionState.signedIn === true,
  );

  // Who the session check found: null until it answers.
  const identity = $derived<Identity | null>(
    sessionState.kind
      ? {
          name: sessionState.name,
          login: sessionState.login,
          kind: sessionState.kind,
          picture: sessionState.picture,
        }
      : null,
  );

  // Marks the page for style.css, which keeps no room for a tab bar that is
  // not there.
  $effect(() => {
    document.documentElement.toggleAttribute("data-bare", !showChrome);
    return () => document.documentElement.removeAttribute("data-bare");
  });

  // One copy of the forge's notifications for every page's rows and pop-up,
  // asked for again each minute while signed in (#8876). Loaded on its own, so
  // a page that marks nothing doesn't start with it (#8706).
  $effect(() => {
    const { signedIn } = sessionState;
    let left = false;
    let stop: (() => void) | undefined;
    void import("#lib/forge-notices.svelte.js").then(({ forgeNotices }) => {
      if (signedIn === false) return forgeNotices.reset();
      if (left || signedIn !== true) return;
      void forgeNotices.read();
      stop = forgeNotices.poll();
    });
    return () => {
      left = true;
      stop?.();
    };
  });

  // The numbers each item shows (#1315). The pills are aria-hidden, so each
  // link's own name carries them, opening with the numbers as drawn
  // (WCAG 2.5.3, #1944): "12 3, Branches, 12 total, 3 failing" on the header
  // icon, "12 3 Branches, 3 failing" on the tab, which shows its numbers
  // before its word.
  // Until the first refresh has finished the numbers are not real, so each
  // item shows a placeholder and not a 0 (#1672).
  // The counts a page starts with, kept from the last page (#6519), stand
  // until the first answer: they are numbers, not a placeholder.
  const navPending = $derived(
    firstRefreshLoading(firstRefresh) &&
      (navCounts.value === null || firstRefresh.settled),
  );
  const branches = $derived(navCounts.value?.branches ?? null);
  const pulls = $derived(navCounts.value?.pullRequests ?? null);
  const issues = $derived(navCounts.value?.issues ?? null);
  const releases = $derived(navCounts.value?.releases ?? null);
  const bots = $derived(navCounts.value?.bots ?? null);
  const milestones = $derived(navCounts.value?.milestones ?? null);

  // The bell (#8875) shows what was last known. A failed read says so where
  // that leaves no line to show, rather than looking like "nothing".
  const needsYou = $derived(navCounts.value?.needsYou);
  const needsYouFailed = $derived(
    dashboardRead.state === "failed" || dashboardRead.lastError !== null,
  );

  const branchesLabel = $derived(headerLabel("Branches", branches));
  const pullsLabel = $derived(headerLabel("Pull requests", pulls));
  const issuesLabel = $derived(headerLabel("Issues", issues));
  const releasesLabel = $derived(headerLabel("Releases", releases));
  const botsLabel = $derived(headerLabel("Bots", bots));
  const milestonesLabel = $derived(headerLabel("Milestones", milestones));
  // The tooltip says the same counts in words, markers included (#4656).
  const branchesTitle = $derived(headerTitle("Branches", branches));
  const pullsTitle = $derived(headerTitle("Pull requests", pulls));
  const issuesTitle = $derived(headerTitle("Issues", issues));
  const releasesTitle = $derived(headerTitle("Releases", releases));
  const botsTitle = $derived(headerTitle("Bots", bots));
  const milestonesTitle = $derived(headerTitle("Milestones", milestones));

  // Releases keeps its link at zero once its count is known (#8066). A page
  // with nothing else to show leaves the navigation (#1228), and a page whose
  // count isn't known yet (null) isn't drawn either (#4276): an item appears
  // once it is known to have something, so the menu grows as the counts arrive.
  // A count that then goes to zero removes its link, and the first refresh
  // running again makes every count unknown; a snapshot without counts changes
  // nothing (#4318). The page you are on keeps its own link. Branches always
  // shows.
  const showPulls = $derived(
    navLinkShown(pulls, isCurrentRoute("/pull-requests")),
  );
  const showIssues = $derived(navLinkShown(issues, isCurrentRoute("/issues")));
  const showReleases = $derived(
    releasesLinkShown(releases, isCurrentRoute("/releases")),
  );
  const showBots = $derived(navLinkShown(bots, isCurrentRoute("/bots")));

  // Set by onMount, which owns the poller the move has to nudge.
  let onNavigated: (() => void) | undefined;
  // A tap on a tab shows at once, and a move that stalls (the next page's code
  // hangs on a weak connection) loads the page the plain way (#6740).
  let openingPath = $state<string | null>(null);
  const stallGuard = createStallGuard({
    waiting: () => navigating.to !== null,
    load: (href) => window.location.assign(href),
    onChange: () => (openingPath = stallGuard.pending),
  });
  $effect(() => () => stallGuard.finish());
  beforeNavigate(({ type, willUnload, to }) => {
    if (type !== "link" || willUnload || !to) return;
    stallGuard.start(to.url.pathname, to.url.href);
  });
  // Back closes an open dialog where the browser does not do it itself. Set up
  // here and not on mount: a page under this one mounts first, and its own
  // popstate listener would read the address before it is put right.
  const stopBackClosing = browser ? backClosesDialogs(window) : () => {};
  onDestroy(stopBackClosing);
  afterNavigate(({ type, from, to }) => {
    stallGuard.finish();
    // The first page is what onMount starts from. A move that keeps the path
    // (the link to the open page, a hash) leaves the page as it was.
    if (type === "enter") return;
    if (from && from.url.pathname === to?.url.pathname) return;
    onNavigated?.();
  });

  onMount(() => {
    // The last page's counts, so the pills are not empty until the first
    // answer. Only where a 401 sends the visitor to sign in: a public page has
    // no one to ask, so it seeds once the session has answered, below.
    if (!isPublicRoute()) seedNavCounts();
    // The header no longer has its own toggle (#352 — theme is a
    // Settings-only control now); this is the "did another device
    // change it" half, reconciling the fast local cookie theme the inline script
    // already applied against whatever's actually saved.
    syncThemeFromServer();
    resetDashboardRead();
    // The first dashboard answer can take up to 15 s on a cold start, so the
    // pages start counting now and draw their loading state if it is late.
    const stopFirstRefreshWait = startFirstRefreshWait();
    const stopServiceStatus = watchServiceStatus();
    // Times on every page below read this; a failure leaves the browser's zone.
    loadTimezone();

    // The dashboard views set the counts from their own snapshots. Every
    // other page asks, so the badges are there too, and asks again every 30
    // seconds (the server's own advice for a re-read) so a number that changes
    // while the page is open changes here (#1315). Asked only once a session
    // exists: the disclaimer and privacy pages are open to
    // visitors, who have none (#1261).
    //
    // One read at a time, like the dashboard's own poll: the next is timed from
    // this one's answer or failure, at the interval the server advises, so a
    // server that holds the read never sees a second one beside it.
    const NAV_COUNTS_POLL_MS = 30_000;
    // A half-open connection leaves fetch pending for good, which would stop
    // the polling. The server holds a read for 15 s at most.
    const READ_TIMEOUT_MS = 20_000;
    let navReadMs = NAV_COUNTS_POLL_MS;
    let navTimer: number | undefined;
    let navReadInFlight = false;
    let navAbort: AbortController | undefined;
    let polling = false;
    // Tells the server whether this tab is being looked at, so a forgotten
    // one does not keep the scheduled refresh running.
    let stopPresence: (() => void) | undefined;
    // Set on unmount, so a session answer that arrives after it starts nothing.
    let gone = false;
    // A tab shown again reads at once instead of waiting out the interval.
    const onVisible = () => {
      if (!document.hidden && polling) loadNavCounts();
    };
    document.addEventListener("visibilitychange", onVisible);
    setDashboardRereader(() => loadNavCounts());

    function scheduleNavRead() {
      window.clearTimeout(navTimer);
      if (gone) return;
      navTimer = window.setTimeout(() => {
        // A hidden tab has nobody to show it to; look again next interval.
        if (document.hidden) scheduleNavRead();
        else loadNavCounts();
      }, navReadMs);
    }

    function loadNavCounts() {
      if (navReadInFlight || gone) return;
      if (
        isCurrentRoute("/pull-requests") ||
        isCurrentRoute("/issues") ||
        isCurrentRoute("/releases") ||
        isCurrentRoute("/bots")
      ) {
        // The dashboard views read their own snapshot.
        scheduleNavRead();
        return;
      }
      navReadInFlight = true;
      window.clearTimeout(navTimer);
      const abort = new AbortController();
      navAbort = abort;
      const abortTimer = window.setTimeout(
        () => abort.abort(),
        READ_TIMEOUT_MS,
      );
      const settled = () => {
        window.clearTimeout(abortTimer);
        navReadInFlight = false;
        scheduleNavRead();
      };
      fetch("/api/v1/dashboard", {
        headers: { Accept: "application/json", ...BACKGROUND_READ_HEADER },
        signal: abort.signal,
        // This is the only read of the URL on these pages now (#1801), but the
        // browser's cache lock is shared by every tab and the dashboard views'
        // own reads: another request for the same URL would queue this one
        // behind it, and the 20 s above counts from here, not from when it
        // reaches the server. Kept, since that cannot be staged without a real
        // second tab and costs nothing: the server asks for revalidation anyway.
        cache: "no-store",
      })
        .then((res) => {
          if (res.status === 401) endNavCountsSession();
          if (!res.ok) settleFailedRead(res);
          return res.ok ? res.json() : null;
        })
        .then(
          (
            data:
              | (DashboardReadData &
                  Retyped<
                    "Dashboard",
                    {
                      countsByKind?: ServerCounts;
                      pullRequests?: CountedPullRequest[];
                      mainBranches?: MainBranches;
                      firstRefreshDone?: boolean;
                      readIntervalSeconds?: number;
                    }
                  >)
              | null,
          ) => {
            if (!data) {
              settleFirstRefresh();
              return;
            }
            settleDashboardRead(data);
            setFirstRefresh(data.firstRefreshDone);
            // The Branches page reads its own list and keeps the pill to
            // its counts, so a snapshot from before that read can't undo them.
            // A snapshot from before the first refresh ends makes them
            // unknown, so no count link is drawn. One with no countsByKind keeps
            // the last known counts (#4318); every supported server sends
            // them (#4276).
            setNavCounts(
              data.countsByKind,
              data.firstRefreshDone,
              data.mainBranches?.branches,
              isCurrentRoute("/"),
              data.pullRequests,
            );
            // The server advises a short interval while the first refresh
            // runs, so the pages that draw no snapshot of their own leave the
            // loading state at once.
            navReadMs = adviseReadIntervalMs(
              data.readIntervalSeconds,
              navReadMs,
            );
          },
        )
        .catch((err: unknown) => {
          /* no badge is better than a wrong one */
          // An aborted or failed read settles nothing for the pages that use
          // the answer: they wait for the next one. They are told it failed,
          // so an empty page is not read as a real zero (#3212).
          if (gone) return;
          settleDashboardRead(
            null,
            0,
            dashboardReadFailureMessage(
              err instanceof Error ? err : new Error(String(err)),
              abort.signal.aborted,
            ),
          );
          settleFirstRefresh();
        })
        .finally(settled);
    }

    // ---- is anyone signed in ----
    // The server's page gate only runs on a page load, so this is the gate for
    // a click too: it runs at mount and again on every move to a page that
    // needs a session. Disclaimer and privacy (see isPublicRoute above) stay
    // put on a 401 instead of redirecting.
    // When the server last said this session is good. A click soon after
    // needs no second question; a session that ended is found on a later one.
    const SESSION_FRESH_MS = 30_000;
    let sessionOkAt = 0;
    function checkSession() {
      fetch("/api/v1/auth/session", {
        headers: { Accept: "application/json" },
      })
        .then((res) => {
          if (res.status === 401) {
            // No session, so no count is this visitor's to see.
            endNavCountsSession();
            sessionState.signedIn = false;
            sessionState.picture = null;
            if (!isPublicRoute()) {
              goToSignIn();
            }
            return null;
          }
          return res.ok ? res.json() : null;
        })
        .then((session: Schema<"SessionUser"> | null) => {
          if (!session) {
            settleFirstRefresh();
            return;
          }
          if (gone) return;
          sessionOkAt = Date.now();
          sessionState.signedIn = true;
          sessionState.kind = session.kind;
          sessionState.name = session.displayName;
          sessionState.login = session.username;
          sessionState.signedInWith = session.signedInWith ?? "";
          void readPicture();
          // A session exists, so the last page's counts are this visitor's.
          seedNavCounts();
          keptSnapshot.resume();
          if (polling) return;
          // From here on every read arms the next one, answered or not.
          polling = true;
          stopPresence = startPresence();
          loadNavCounts();
        })
        .catch(() => {
          /* a transient failure here isn't worth blocking the page over */
          settleFirstRefresh();
        });
    }
    checkSession();

    // This layout stays mounted across a click, so what a page load used to
    // start over is started over here: the shared read is asked again, the
    // session is checked for the new page, and the pills read at once.
    // The answer the browser already holds stays, so the new page draws from
    // it at once and the next answer only replaces it; a failure starts over.
    // The first-refresh wait is not restarted: its state is the app's, and
    // keeps what the last answer said.
    onNavigated = () => {
      renewDashboardRead();
      if (!isPublicRoute() && Date.now() - sessionOkAt > SESSION_FRESH_MS) {
        checkSession();
      }
      if (polling) loadNavCounts();
    };

    return () => {
      gone = true;
      onNavigated = undefined;
      stopPresence?.();
      stopFirstRefreshWait();
      stopServiceStatus();
      window.clearTimeout(navTimer);
      // A read still out has nobody left to tell.
      navAbort?.abort();
      setDashboardRereader(null);
      document.removeEventListener("visibilitychange", onVisible);
    };
  });
</script>

<!-- The header, nav and footer chrome every page shares. -->
<div class="wrap">
  <header>
    <a class="brand" href="/" aria-label="Forge Board home">
      <div class="brand-mark" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
          <circle cx="6" cy="6" r="2.4" stroke="#eef1f6" stroke-width="1.6" />
          <circle cx="6" cy="18" r="2.4" stroke="#eef1f6" stroke-width="1.6" />
          <circle cx="18" cy="12" r="2.4" stroke="#eef1f6" stroke-width="1.6" />
          <path d="M6 8.4V15.6" stroke="#eef1f6" stroke-width="1.6" />
          <path d="M8.2 7.2 15.8 10.8" stroke="#eef1f6" stroke-width="1.6" />
          <path d="M8.2 16.8 15.8 13.2" stroke="#eef1f6" stroke-width="1.6" />
        </svg>
      </div>
      <div>
        <span class="brand-name">Forge Board</span>
      </div>
    </a>
    {#if showChrome}
      <div class="header-status">
        <nav class="app-nav" aria-label="Main">
          <a
            class="theme-toggle"
            href="/"
            aria-label={branchesLabel}
            title={branchesTitle}
            aria-current={isCurrentRoute("/") ? "page" : undefined}
            style="text-decoration:none;"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <rect width="8" height="8" x="3" y="3" rx="2" /><path
                d="M7 11v4a2 2 0 0 0 2 2h4"
              /><rect width="8" height="8" x="13" y="13" rx="2" />
            </svg>
            <NavPills pending={navPending} count={branches} /><span
              class="nav-label"
            >
              Branches
            </span>
          </a>
          {#if showPulls}
            <a
              class="theme-toggle"
              href="/pull-requests.html"
              aria-label={pullsLabel}
              title={pullsTitle}
              aria-current={isCurrentRoute("/pull-requests")
                ? "page"
                : undefined}
              style="text-decoration:none;"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <circle cx="18" cy="18" r="3" /><circle
                  cx="6"
                  cy="6"
                  r="3"
                /><path d="M13 6h3a2 2 0 0 1 2 2v7" /><line
                  x1="6"
                  x2="6"
                  y1="9"
                  y2="21"
                />
              </svg><NavPills pending={navPending} count={pulls} /><span
                class="nav-label"
              >
                Pull requests
              </span>
            </a>
          {/if}
          {#if showReleases}
            <a
              class="theme-toggle"
              href="/releases.html"
              aria-label={releasesLabel}
              title={releasesTitle}
              aria-current={isCurrentRoute("/releases") ? "page" : undefined}
              style="text-decoration:none;"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path
                  d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"
                /><circle cx="7.5" cy="7.5" r=".5" fill="currentColor" />
              </svg><NavPills pending={navPending} count={releases} /><span
                class="nav-label"
              >
                Releases
              </span>
            </a>
          {/if}
          {#if showBots}
            <a
              class="theme-toggle"
              href="/bots.html"
              aria-label={botsLabel}
              title={botsTitle}
              aria-current={isCurrentRoute("/bots") ? "page" : undefined}
              style="text-decoration:none;"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M12 8V4H8" /><rect
                  width="16"
                  height="12"
                  x="4"
                  y="8"
                  rx="2"
                /><path d="M2 14h2" /><path d="M20 14h2" /><path
                  d="M15 13v2"
                /><path d="M9 13v2" />
              </svg><NavPills pending={navPending} count={bots} /><span
                class="nav-label"
              >
                Bots
              </span>
            </a>
          {/if}
          {#if showIssues}
            <a
              class="theme-toggle"
              href="/issues.html"
              aria-label={issuesLabel}
              title={issuesTitle}
              aria-current={isCurrentRoute("/issues") ? "page" : undefined}
              style="text-decoration:none;"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <circle cx="12" cy="12" r="10" /><circle
                  cx="12"
                  cy="12"
                  r="1"
                />
              </svg><NavPills pending={navPending} count={issues} /><span
                class="nav-label"
              >
                Issues
              </span>
            </a>
          {/if}
          <a
            class="theme-toggle milestones-link"
            href="/milestones.html"
            aria-label={milestonesLabel}
            title={milestonesTitle}
            aria-current={isCurrentRoute("/milestones") ? "page" : undefined}
            style="text-decoration:none;"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path
                d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"
              /><path d="M4 22v-7" />
            </svg><NavPills pending={navPending} count={milestones} /><span
              class="nav-label"
            >
              Milestones
            </span>
          </a>
          <a
            class="theme-toggle"
            href="/insights.html"
            aria-label="Insights"
            title="Insights"
            aria-current={isCurrentRoute("/insights") ? "page" : undefined}
            style="text-decoration:none;"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M3 3v18h18" /><path d="M18.7 8 13 13.7l-3-3L4 16.7" />
            </svg>
            <span class="nav-label">Insights</span>
          </a>
        </nav>
        <NeedsYouLink
          count={needsYou}
          failed={needsYouFailed}
          current={isCurrentRoute("/needs-you")}
        />
        <AccountMenu {identity} current={accountPage} onsignout={signOut} />
      </div>
    {/if}
  </header>
</div>

<!-- A deploy changed the release: the person picks when to reload, so a
  dialog or an unsaved setting is never lost to it. -->
<ErrorBanner id="reload-prompt" error={service.reload ? reloadPrompt : null}>
  {#snippet extra()}
    {#if releaseRange}
      <button
        type="button"
        class="error-banner-retry"
        aria-expanded={changesShown}
        aria-controls="what-changed"
        onclick={() => (changesShown = !changesShown)}
      >
        What changed
      </button>
    {/if}
  {/snippet}
</ErrorBanner>
{#if service.reload && releaseRange}
  <div id="what-changed">
    {#if changesShown}
      <WhatChanged {...releaseRange} />
    {/if}
  </div>
{/if}

<main>
  {@render children()}
</main>

<Footer />

<!--
  The phone's bottom bar and its More sheet (#6170): a second <nav> landmark,
  "Mobile navigation" beside the header's "Main". It sits after the footer
  because it is position: fixed at the bottom of the screen: its DOM place is
  its Tab place, so keyboard focus reaches it last, as it appears (#3263).
  Shown and hidden by CSS (style.css's 760px block) rather than an {#if}, so
  there's no flash-of-missing-nav on first paint and no matchMedia listener.
-->
{#if showChrome}
  <BottomNav
    {branches}
    {pulls}
    {milestones}
    {issues}
    {releases}
    {bots}
    pending={navPending}
    {showPulls}
    {showIssues}
    {showReleases}
    {showBots}
    isCurrent={isCurrentRoute}
    helpCurrent={onHelp}
    {isOpening}
    {identity}
    onsignout={signOut}
  />
{/if}
