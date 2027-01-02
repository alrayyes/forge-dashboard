<script lang="ts">
  import type { NavCount } from "#lib/nav-counts.svelte.js";
  import { tabLabel } from "#lib/shell/nav-labels.js";
  import HelpIcon from "#lib/shell/HelpIcon.svelte";
  import DialogHeader from "#lib/ui/DialogHeader.svelte";
  import NavPills from "#lib/shell/NavPills.svelte";
  import AccountAvatar from "#lib/shell/AccountAvatar.svelte";
  import {
    ACCOUNT_HREF,
    type Identity,
    signedInWith,
  } from "#lib/shell/account.js";

  // The phone's bottom bar (#6170): Branches, PRs, Bots, Releases and More.
  // Bots is there only with content, as the header's link is. Releases is on
  // the bar while something waits; otherwise Issues keeps the slot, even on
  // /releases, and Releases is the first page row of the sheet (#7380, #8066,
  // #9155).
  // More opens a modal sheet with the account row first (#8450), then Needs you
  // (#9406), Releases
  // or Issues (whichever is off the bar), Milestones, Insights, Help (#6852),
  // Settings and Sign out last.
  let {
    branches,
    pulls,
    issues,
    releases,
    bots,
    milestones = null,
    pending,
    showPulls,
    showIssues,
    showReleases,
    showBots,
    isCurrent,
    helpCurrent,
    isOpening,
    identity,
    onsignout,
  }: {
    branches: NavCount | null;
    pulls: NavCount | null;
    issues: NavCount | null;
    releases: NavCount | null;
    bots: NavCount | null;
    milestones?: NavCount | null;
    pending: boolean;
    showPulls: boolean;
    showIssues: boolean;
    showReleases: boolean;
    showBots: boolean;
    isCurrent: (route: string) => boolean;
    // On /help or one of its docs: the Help row is current, More is not.
    helpCurrent: boolean;
    isOpening: (route: string) => boolean;
    // Null until the session check answers.
    identity: Identity | null;
    onsignout: () => void;
  } = $props();

  let sheet = $state<HTMLDialogElement>();
  let trigger = $state<HTMLButtonElement>();
  let open = $state(false);

  // Releases takes the Issues slot when something waits; Issues then moves into
  // the sheet, and Releases goes there when nothing waits. The sheet's pages have no failure state of their own, so More
  // carries no dot or count: the tabs on the bar carry theirs.
  const releasesOnBar = $derived(showReleases && (releases?.total ?? 0) > 0);
  const releasesInSheet = $derived(showReleases && !releasesOnBar);
  const issuesOnBar = $derived(showIssues && !releasesOnBar);
  const issuesInSheet = $derived(showIssues && releasesOnBar);
  // The pages the sheet holds: More is the tab for them.
  const inSheet = $derived(
    (issuesInSheet && isCurrent("/issues")) ||
      (releasesInSheet && isCurrent("/releases")) ||
      isCurrent("/needs-you") ||
      isCurrent("/milestones") ||
      isCurrent("/insights") ||
      isCurrent("/audit-log") ||
      isCurrent("/settings") ||
      isCurrent("/account"),
  );

  function openSheet() {
    sheet?.showModal();
    open = true;
  }
  // A row followed with a plain click leaves for another page, which takes the
  // focus itself; returning it to More would pull it back to the bar. Escape,
  // Close, the scrim and a modified click (a new tab) keep the page, so focus
  // goes back to More there.
  let following = false;
  function onclose() {
    open = false;
    if (following) following = false;
    else trigger?.focus();
  }
  function follow(e: MouseEvent) {
    following = !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button);
    sheet?.close();
  }
  // The page reserves the bar's height in --bottom-nav-h. Counts that wrap onto
  // two rows make the bar taller than the stylesheet's one row, so it follows
  // the row as drawn, plus the top border (#7359). The measure includes any
  // text growth, so --text-grow is zeroed with it. Hidden on wide screens, the
  // row measures nothing and the stylesheet's values stand.
  let rowHeight = $state(0);
  $effect(() => {
    if (!rowHeight) return;
    const root = document.documentElement.style;
    root.setProperty("--bottom-nav-h", `${rowHeight + 1}px`);
    root.setProperty("--text-grow", "0px");
    return () => {
      root.removeProperty("--bottom-nav-h");
      root.removeProperty("--text-grow");
    };
  });

  // A phone sheet has no place on a wider screen: close it if the window grows
  // past the phone layout (a rotation, a resize).
  $effect(() => {
    const wide = window.matchMedia("(width > 760px)");
    const shut = () => {
      if (wide.matches && sheet?.open) sheet.close();
    };
    wide.addEventListener("change", shut);
    return () => wide.removeEventListener("change", shut);
  });
  // The row being opened is not on the bar, so More shows the busy state.
  const sheetOpening = $derived(
    (issuesInSheet && isOpening("/issues")) ||
      (releasesInSheet && isOpening("/releases")) ||
      isOpening("/needs-you") ||
      isOpening("/milestones") ||
      isOpening("/insights") ||
      isOpening("/audit-log") ||
      isOpening("/help") ||
      isOpening("/settings") ||
      isOpening("/account"),
  );
  // The scrim is the dialog itself: a tap that lands on it, not on a row.
  function scrim(e: MouseEvent) {
    if (e.target === sheet) sheet?.close();
  }
</script>

<nav class="bottom-nav" aria-label="Mobile navigation">
  <div class="bottom-nav-row" bind:offsetHeight={rowHeight}>
    <a
      class="bottom-nav-link"
      href="/"
      aria-label={tabLabel("Branches", branches)}
      aria-current={isCurrent("/") ? "page" : undefined}
      aria-busy={isOpening("/") || undefined}
    >
      <NavPills {pending} count={branches} stacked />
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
        <rect width="8" height="8" x="3" y="3" rx="2" /><rect
          width="8"
          height="8"
          x="13"
          y="13"
          rx="2"
        /><path d="M7 11v4a2 2 0 0 0 2 2h4" />
      </svg>
      <span class="bottom-nav-label">Branches</span>
    </a>
    {#if showPulls}
      <a
        class="bottom-nav-link"
        href="/pull-requests.html"
        aria-label={tabLabel("PRs", pulls)}
        aria-current={isCurrent("/pull-requests") ? "page" : undefined}
        aria-busy={isOpening("/pull-requests") || undefined}
      >
        <NavPills {pending} count={pulls} stacked />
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
          <circle cx="18" cy="18" r="3" /><circle cx="6" cy="6" r="3" /><path
            d="M13 6h3a2 2 0 0 1 2 2v7"
          /><line x1="6" x2="6" y1="9" y2="21" />
        </svg>
        <span class="bottom-nav-label">PRs</span>
      </a>
    {/if}
    {#if showBots}
      <a
        class="bottom-nav-link"
        href="/bots.html"
        aria-label={tabLabel("Bots", bots)}
        aria-current={isCurrent("/bots") ? "page" : undefined}
        aria-busy={isOpening("/bots") || undefined}
      >
        <NavPills {pending} count={bots} stacked />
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
          /><path d="M2 14h2" /><path d="M20 14h2" /><path d="M15 13v2" /><path
            d="M9 13v2"
          />
        </svg>
        <span class="bottom-nav-label">Bots</span>
      </a>
    {/if}
    {#if releasesOnBar}
      <a
        class="bottom-nav-link"
        href="/releases.html"
        aria-label={tabLabel("Releases", releases)}
        aria-current={isCurrent("/releases") ? "page" : undefined}
        aria-busy={isOpening("/releases") || undefined}
      >
        <NavPills {pending} count={releases} stacked />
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
        </svg>
        <span class="bottom-nav-label">Releases</span>
      </a>
    {/if}
    {#if issuesOnBar}
      <a
        class="bottom-nav-link"
        href="/issues.html"
        aria-label={tabLabel("Issues", issues)}
        aria-current={isCurrent("/issues") ? "page" : undefined}
        aria-busy={isOpening("/issues") || undefined}
      >
        <NavPills {pending} count={issues} stacked />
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
          <circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="1" />
        </svg>
        <span class="bottom-nav-label">Issues</span>
      </a>
    {/if}
    <button
      bind:this={trigger}
      class="bottom-nav-link"
      type="button"
      aria-label="More"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-current={inSheet ? "page" : undefined}
      aria-busy={sheetOpening || undefined}
      onclick={openSheet}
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
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /><circle
          cx="5"
          cy="12"
          r="1"
        />
      </svg>
      <span class="bottom-nav-label">More</span>
    </button>
  </div>
</nav>

<!-- The More sheet: a modal dialog, so the browser traps focus, closes it on
  Escape and returns focus to More. Back closes it too (backClosesDialogs). -->
<dialog
  bind:this={sheet}
  class="more-sheet"
  aria-labelledby="more-sheet-title"
  {onclose}
  onclick={scrim}
>
  <div class="more-handle" aria-hidden="true"></div>
  <DialogHeader
    class="more-head"
    title="More"
    titleId="more-sheet-title"
    closeLabel="Close"
    closeClass="more-close"
    onclose={() => sheet?.close()}
  />
  <ul class="more-list">
    <li>
      <a
        class="more-row more-account"
        href={ACCOUNT_HREF}
        aria-current={isCurrent("/account") ? "page" : undefined}
        aria-busy={isOpening("/account") || undefined}
        onclick={follow}
      >
        <AccountAvatar
          name={identity?.name ?? ""}
          picture={identity?.picture}
          size={32}
        />
        {#if identity}
          <span class="more-account-words">
            <span class="more-word">{identity.name}</span>
            <span class="more-account-note">
              Account · signed in {signedInWith(identity.kind)}
            </span>
          </span>
        {:else}
          <span class="more-word">Account</span>
        {/if}
      </a>
    </li>
    <!-- The bell is gone with nothing waiting (#9406); the page is not. -->
    <li>
      <a
        class="more-row"
        href="/needs-you.html"
        aria-current={isCurrent("/needs-you") ? "page" : undefined}
        aria-busy={isOpening("/needs-you") || undefined}
        onclick={follow}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M10.3 21a2 2 0 0 0 3.4 0" /><path
            d="M3.3 15.3A1 1 0 0 0 4 17h16a1 1 0 0 0 .7-1.7C19.4 14 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.4 6-2.7 7.3"
          />
        </svg>
        <span class="more-word">Needs you</span>
      </a>
    </li>
    {#if releasesInSheet}
      <li>
        <a
          class="more-row"
          href="/releases.html"
          aria-label={tabLabel("Releases", releases)}
          aria-current={isCurrent("/releases") ? "page" : undefined}
          aria-busy={isOpening("/releases") || undefined}
          onclick={follow}
        >
          <NavPills {pending} count={releases} />
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path
              d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"
            /><circle cx="7.5" cy="7.5" r=".5" fill="currentColor" />
          </svg>
          <span class="more-word">Releases</span>
        </a>
      </li>
    {/if}
    {#if issuesInSheet}
      <li>
        <a
          class="more-row"
          href="/issues.html"
          aria-label={tabLabel("Issues", issues)}
          aria-current={isCurrent("/issues") ? "page" : undefined}
          aria-busy={isOpening("/issues") || undefined}
          onclick={follow}
        >
          <NavPills {pending} count={issues} />
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="1" />
          </svg>
          <span class="more-word">Issues</span>
        </a>
      </li>
    {/if}
    <li>
      <a
        class="more-row"
        href="/milestones.html"
        aria-label={tabLabel("Milestones", milestones)}
        aria-current={isCurrent("/milestones") ? "page" : undefined}
        aria-busy={isOpening("/milestones") || undefined}
        onclick={follow}
      >
        <NavPills {pending} count={milestones} />
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path
            d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"
          /><path d="M4 22v-7" />
        </svg>
        <span class="more-word">Milestones</span>
      </a>
    </li>
    <li>
      <a
        class="more-row"
        href="/insights.html"
        aria-current={isCurrent("/insights") ? "page" : undefined}
        aria-busy={isOpening("/insights") || undefined}
        onclick={follow}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M3 3v18h18" /><path d="M18.7 8 13 13.7l-3-3L4 16.7" />
        </svg>
        <span class="more-word">Insights</span>
      </a>
    </li>
    <li>
      <a
        class="more-row"
        href="/audit-log.html"
        aria-current={isCurrent("/audit-log") ? "page" : undefined}
        aria-busy={isOpening("/audit-log") || undefined}
        onclick={follow}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M8 6h13M8 12h13M8 18h13" /><path
            d="M3 6h.01M3 12h.01M3 18h.01"
          />
        </svg>
        <span class="more-word">Audit log</span>
      </a>
    </li>
    <li>
      <a
        class="more-row"
        href="/help"
        aria-current={helpCurrent ? "page" : undefined}
        aria-busy={isOpening("/help") || undefined}
        onclick={follow}
      >
        <HelpIcon size={18} />
        <span class="more-word">Help</span>
      </a>
    </li>
    <li>
      <a
        class="more-row"
        href="/settings.html"
        aria-current={isCurrent("/settings") ? "page" : undefined}
        aria-busy={isOpening("/settings") || undefined}
        onclick={follow}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="3" /><path
            d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
          />
        </svg>
        <span class="more-word">Settings</span>
      </a>
    </li>
    <li>
      <button
        class="more-row more-signout"
        type="button"
        onclick={() => {
          sheet?.close();
          onsignout();
        }}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path
            d="M16 17l5-5-5-5"
          /><path d="M21 12H9" />
        </svg>
        <span class="more-word">Sign out</span>
      </button>
    </li>
  </ul>
</dialog>
