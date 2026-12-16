<script module lang="ts">
  import type {
    MilestoneIssue,
    MilestoneTarget,
  } from "#lib/milestone-issues.js";
  import type { MilestoneHandlers } from "#lib/milestone-rows.js";

  /** What the milestone chip hands the dialog to open it. */
  export type MilestoneDialogTarget = {
    /** The milestone's title, shown before the first read arrives. */
    title: string;
    /** One repository each: the dialog makes one call for every one. */
    targets: MilestoneTarget[];
    /** The control to give focus back to when the dialog closes. */
    opener?: HTMLElement | null;
    /** Its id: the control may be drawn again while the dialog is open. */
    openerId?: string;
    /**
     * Asks the page that owns the issue and pull request pop-ups to open one,
     * as its own rows do. The dialog closes first, so the pop-up replaces it
     * and Escape or Close ends the chain, with focus going back to the control
     * that opened this dialog. `triggerId` is that control's id.
     */
    onOpenIssue: (item: MilestoneIssue, triggerId: string) => void;
    onOpenLinked: MilestoneHandlers["openLinked"];
  };
</script>

<script lang="ts">
  // One milestone's issues, In progress above Open above Closed, drawn as the
  // Issues overview's own rows. A native modal like the advisories dialog:
  // Escape, the close button and a click on the backdrop close it, and focus
  // goes back to the chip that opened it. The first read is what the server
  // kept, so the list shows at once. A complete one the server calls current is
  // final; any other, such as one built from the board's open issues alone, is
  // replaced by a live read.
  import { onDestroy, tick } from "svelte";
  import { latestIssues, onIssuesLanded } from "#lib/data/issues-landed.js";
  import { createMilestoneFollow } from "#lib/milestone-follow.js";
  import { goToSignIn } from "#lib/data/sign-in.js";
  import { retryRestartRead } from "#lib/features/forge-health/read-retry.js";
  import { UPDATING_MESSAGE } from "#lib/features/forge-health/updating.js";
  import { POPUP_CANDIDATES } from "#lib/address-focus.js";
  import { drawnFallback, focusFirstDrawn } from "#lib/ui/dom.js";
  import {
    createRowCells,
    relativeTime,
    whenWritten,
  } from "#lib/features/rows/index.js";
  import ExternalLinkIcon from "#lib/ExternalLinkIcon.svelte";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import StateIcon from "#lib/features/rows/StateIcon.svelte";
  import ListSkeleton from "#lib/ListSkeleton.svelte";
  import MilestoneDescription from "#lib/MilestoneDescription.svelte";
  import {
    dateFacts,
    dueFacts,
    footerText,
    readText,
    summaryOf,
  } from "#lib/milestone-issues.js";
  import {
    createMilestonePager,
    type PagerView,
  } from "#lib/milestone-pager.js";
  import {
    groupOf,
    inProgress,
    MILESTONE_KEY_ATTR,
    milestonePart,
    rowKeyOf,
  } from "#lib/milestone-rows.js";
  import { createTitleHover } from "#lib/title-hover.js";

  const PAGE = 30;
  type Group = "progress" | "open" | "closed";

  let dialog: HTMLDialogElement;
  let target = $state<MilestoneDialogTarget | null>(null);
  let phase = $state<"loading" | "ready" | "error">("loading");
  let message = $state("");
  // The first live read is waiting out a restart (#7471): say so, not an error.
  let updating = $state(false);
  let view = $state.raw<PagerView | null>(null);
  // The live read is on its way, or it failed and the list is what was kept.
  let refreshing = $state(false);
  let refreshFailed = $state(false);
  let loadingMore = $state(false);
  let moreFailed = $state(false);
  // Said in a live region once a page arrives: "30 more loaded, 60 shown". The
  // running total keeps two pages of one size from reading the same twice.
  let announcement = $state("");
  let moreButton = $state<HTMLButtonElement>();
  let footerStatus = $state<HTMLElement>();
  // What the reader folded or opened; a group not in it has its default.
  let chosen = $state<Partial<Record<Group, boolean>>>({});
  let request = 0;
  let pager: ReturnType<typeof createMilestonePager> | null = null;

  // The board's snapshots keep an open dialog in step with the milestone.
  const follow = createMilestoneFollow(() => void reread());
  let unfollow: (() => void) | null = null;

  const titleHover = createTitleHover();
  const cells = createRowCells({
    ago: relativeTime,
    titleHover,
    prefetch: { enter() {}, leave() {} },
  });
  onDestroy(() => {
    request++;
    unfollow?.();
    cells.destroy();
    titleHover.destroy();
  });

  // A row's title and pills ask the page that opened the dialog.
  // The pop-up replaces the dialog, so one dialog is open and Escape ends the
  // chain. The row's own control is gone with the dialog, so focus goes back to
  // what opened it, which the page is told as the trigger.
  let afterClose: (() => void) | null = null;
  function replaceWith(
    ask: (to: MilestoneDialogTarget, triggerId: string) => void,
    own: string,
  ) {
    const to = target;
    if (!to) return;
    afterClose = () => ask(to, to.openerId ?? to.opener?.id ?? own);
    dialog.close();
  }
  const handlers: MilestoneHandlers = {
    openIssue: (item, own) =>
      replaceWith((to, id) => to.onOpenIssue(item, id), own),
    openLinked: (pr, own) =>
      replaceWith((to, id) => to.onOpenLinked(pr, id), own),
  };

  const allOpen = $derived(view ? groupOf(view.items, "open") : []);
  const progressItems = $derived(allOpen.filter(inProgress));
  const openItems = $derived(allOpen.filter((item) => !inProgress(item)));
  // What Open counts, loaded or not.
  const openLeft = $derived((view?.openCount ?? 0) - progressItems.length);
  const closedItems = $derived(view ? groupOf(view.items, "closed") : []);
  // Null until every reply is the forge's read: the closed ones are unknown.
  const closedKnown = $derived(view?.closedCount != null);
  const closedCount = $derived(view?.closedCount ?? 0);
  // What the next press adds: a page, or what is left of the total. Null while
  // the total is unknown (the closed ones are not read yet).
  const moreCount = $derived(
    closedKnown
      ? Math.max(
          1,
          Math.min(
            PAGE,
            (view?.openCount ?? 0) + closedCount - (view?.items.length ?? 0),
          ),
        )
      : null,
  );
  const total = $derived(view ? view.openCount + closedCount : 0);
  const due = $derived(view ? dueFacts(view.dueOn, view.state) : null);
  // As the pipeline dialog folds its passed checks: the closed issues are
  // folded away while there is open work to read, and only then. The first
  // read of an opening decides it: a later one must not fold a row away from
  // under its reader.
  let nothingOpen = $state(false);
  const unfolded = $derived({
    progress: chosen.progress ?? true,
    open: chosen.open ?? true,
    closed: chosen.closed ?? nothingOpen,
  });
  const stale = $derived(Boolean(view?.stale) || refreshFailed);
  const meter = $derived(
    view && closedKnown && total > 0
      ? Math.round((closedCount / total) * 100)
      : 0,
  );

  const partsOf = (items: typeof openItems) =>
    items.map((item) =>
      milestonePart(
        item,
        view?.pullRequests ?? {},
        {
          forge: new Set(view?.items.map((i) => i.forge)).size > 1,
          // One repository: its name is in the header, not on every row.
          repo: (view?.repos.length ?? 2) !== 1,
        },
        handlers,
      ),
    );

  // One keyed list in a group's element, drawn again as its issues change.
  const listFor = (items: () => typeof openItems) => (el: HTMLElement) => {
    const list = cells.issueList<never>(el);
    let gone = false;
    // A draw flushes the page's pending effects, which cannot be done from
    // inside one: it waits for the turn after.
    $effect(() => {
      const parts = partsOf(items());
      queueMicrotask(() => {
        if (!gone) list.draw(parts as never);
      });
    });
    return () => {
      gone = true;
      list.destroy();
    };
  };

  // Retry is gone once the read starts again: focus moves to the status so a
  // keyboard user stays in the body, not back at the dialog.
  const keepFocus = (el: HTMLElement) => {
    if (retried) el.focus();
    retried = false;
  };
  let retried = false;

  export function open(next: MilestoneDialogTarget) {
    if (dialog.open) return;
    target = next;
    view = null;
    chosen = {};
    nothingOpen = false;
    follow.opened(next.targets, latestIssues());
    unfollow = onIssuesLanded((issues) => follow.follow(issues));
    void load(next);
    dialog.showModal();
  }

  async function load(next: MilestoneDialogTarget) {
    const mine = ++request;
    phase = "loading";
    refreshing = false;
    updating = false;
    refreshFailed = false;
    moreFailed = false;
    loadingMore = false;
    announcement = "";
    changed = false;
    pager = createMilestonePager(
      // Only the live read of a dialog still loading waits out a restart. The
      // kept copy is a shortcut, so a failure there falls through to it.
      (input, init) =>
        phase !== "loading" || input.includes("cached=true")
          ? fetch(input, init)
          : retryRestartRead(() => fetch(input, init), {
              shouldStop: () => mine !== request,
              onWaiting: () => {
                if (mine === request && phase === "loading") updating = true;
              },
            }),
      next.targets,
      {
        first: PAGE,
        more: PAGE,
      },
    );
    const kept = await pager.first({ cached: true });
    if (mine !== request) return;
    if (kept.kind === "signed-out") return goToSignIn();
    if (kept.kind === "ready") {
      view = kept.view;
      nothingOpen = view.openCount === 0;
      phase = "ready";
      // A kept read is the whole answer only while the server vouches for it.
      // Otherwise, or with the board's open issues alone, the live read follows.
      if (kept.view.complete && kept.view.current) return settled();
      refreshing = true;
    }
    const live = await pager.first();
    if (mine !== request) return;
    refreshing = false;
    updating = false;
    if (live.kind === "signed-out") return goToSignIn();
    if (live.kind === "ready") {
      if (!view) nothingOpen = live.view.openCount === 0;
      view = live.view;
      phase = "ready";
      settled();
      return;
    }
    if (view) {
      // What was kept stays, and says it may be old.
      refreshFailed = true;
      return;
    }
    message =
      live.kind === "missing"
        ? "This milestone is not on the forge any more."
        : "Could not load this milestone's issues.";
    phase = "error";
  }

  // An issue came into the milestone, changed or left it: the list stays on
  // screen while the live read replaces it. A change that lands while the
  // dialog is reading is not lost: it is read again when that read ends. The
  // new read uses a pager of its own, so one that fails leaves the list and
  // its pages as they were, and it asks for as many issues as are shown.
  let changed = false;
  function settled() {
    if (changed && phase === "ready" && !refreshing && !loadingMore) {
      changed = false;
      void reread();
    }
  }

  async function reread() {
    if (!pager || !target) return;
    if (phase !== "ready" || refreshing || loadingMore) {
      changed = true;
      return;
    }
    const mine = request;
    const shown = view?.items.length ?? 0;
    const next = createMilestonePager(
      (input, init) => fetch(input, init),
      target.targets,
      { first: Math.max(PAGE, shown), more: PAGE },
    );
    refreshing = true;
    const live = await next.first();
    if (mine !== request) return;
    refreshing = false;
    if (live.kind === "ready") {
      pager = next;
      view = live.view;
      refreshFailed = false;
      moreFailed = false;
      announcement = "";
    } else refreshFailed = true;
    settled();
  }

  async function more() {
    if (!pager || loadingMore || refreshing) return;
    const mine = request;
    const before = view?.items.length ?? 0;
    loadingMore = true;
    moreFailed = false;
    const result = await pager.more();
    if (mine !== request) return;
    loadingMore = false;
    if (result.kind === "signed-out") return goToSignIn();
    if (result.kind !== "ready") {
      moreFailed = true;
      return;
    }
    // The button is removed with the last page: if it held focus, focus must
    // land somewhere in the body, not fall back to the dialog.
    const held = document.activeElement === moreButton;
    const added = result.view.items.slice(before);
    view = result.view;
    announcement = `${added.length} more loaded, ${result.view.items.length} shown`;
    if (held && !result.view.hasMore) await settleFocus(mine, added);
    settled();
  }

  // The first new row in the order they are drawn (In progress, Open, then
  // Closed), else the footer status.
  async function settleFocus(mine: number, added: typeof openItems) {
    await tick();
    await new Promise((resolve) => setTimeout(resolve));
    if (mine !== request) return;
    const first =
      (unfolded.progress ? added.find(inProgress) : undefined) ??
      (unfolded.open
        ? added.find((i) => i.state === "open" && !inProgress(i))
        : undefined) ??
      (unfolded.closed ? added.find((i) => i.state !== "open") : undefined);
    const row = first
      ? dialog.querySelector<HTMLElement>(
          `[${MILESTONE_KEY_ATTR}="${CSS.escape(rowKeyOf(first))}"]`,
        )
      : null;
    const inRow = row?.querySelector<HTMLElement>("a[href], button");
    if (row && !inRow) row.tabIndex = -1;
    (inRow ?? row ?? footerStatus)?.focus();
  }

  function closed() {
    unfollow?.();
    unfollow = null;
    request++;
    loadingMore = false;
    moreFailed = false;
    const done = target;
    target = null;
    view = null;
    pager = null;
    const next = afterClose;
    afterClose = null;
    // Replaced: the page opens its pop-up, which places focus itself.
    if (next) return next();
    const back = done?.openerId && document.getElementById(done.openerId);
    focusFirstDrawn([
      back || done?.opener,
      document.getElementById(drawnFallback(POPUP_CANDIDATES)),
    ]);
  }

  function outside(event: MouseEvent) {
    if (event.target === dialog) dialog.close();
  }

  // Known only once a read has arrived.
  const stateWord = $derived(
    view?.state === "closed" ? "Closed" : view?.state === "open" ? "Open" : "",
  );
  // One link per repository to its milestone on the forge, in the header: the
  // one repository's own page, or each merged repository's.
  const repoPages = $derived.by(() => {
    if (!view) return [];
    const pages =
      view.repos.length === 1 && view.url
        ? [{ repo: view.repos[0] ?? "", url: view.url }]
        : view.pages;
    return pages.map((p) => ({
      ...p,
      forge: target?.targets.find((t) => t.repo === p.repo)?.forge,
    }));
  });

  const dates = $derived(
    view ? dateFacts(view.createdAt, view.closedAt, view.state) : [],
  );

  const readAge = $derived(view ? whenWritten(view.readAt) : "");
</script>

{#snippet heading(group: Group, name: string, count: number | string | null)}
  <h3 class="ms-group" id="ms-{group}-heading" data-state={group}>
    <button
      type="button"
      class="ms-group-toggle"
      aria-expanded={unfolded[group]}
      onclick={() => (chosen[group] = !unfolded[group])}
    >
      <span aria-hidden="true">{unfolded[group] ? "▾" : "▸"}</span>
      <StateIcon state={group} />
      {name}
      {#if count === null}
        <span class="group-count ms-count-pending" aria-hidden="true">
          &hellip;
        </span>
      {:else}
        <span class="group-count">{count}</span>
      {/if}
    </button>
  </h3>
{/snippet}

<dialog
  bind:this={dialog}
  id="milestone-dialog"
  class="ms-dialog"
  aria-labelledby="ms-title"
  onclose={closed}
  onclick={outside}
  data-testid="milestone-dialog"
>
  <div class="ms-header">
    <div class="ms-heading">
      <div class="ms-titlerow">
        <h2 class="ms-title" id="ms-title">
          <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <path d="M3.5 14V2.5M3.5 3h8.5l-2 3 2 3H3.5" />
          </svg>
          <span>{view?.title ?? target?.title ?? ""}</span>
        </h2>
        {#if stateWord}
          <span class="ms-state" class:closed={view?.state === "closed"}>
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              {#if view?.state === "closed"}
                <circle cx="8" cy="8" r="6" /><path
                  d="m5.5 8 1.8 1.8L10.8 6.3"
                />
              {:else}
                <circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="1.5" />
              {/if}
            </svg>{stateWord}
          </span>
        {/if}
      </div>
      {#if target}
        <p class="ms-sub">
          {summaryOf(view?.repos ?? target.targets.map((t) => t.repo))}
        </p>
      {/if}
      {#if repoPages.length > 0}
        <ul class="ms-repos">
          {#each repoPages as repoPage, i (i)}
            <li>
              <a href={repoPage.url} target="_blank" rel="noopener noreferrer">
                <ForgeMark forge={repoPage.forge} />{repoPage.repo}<span
                  class="sr-only"
                >
                  (opens in a new tab)
                </span><ExternalLinkIcon />
              </a>
            </li>
          {/each}
        </ul>
      {/if}
      {#if view?.description}
        <MilestoneDescription
          text={view.description}
          others={view.otherDescriptions}
        />
      {/if}
      {#if due}
        <p class="ms-due" class:overdue={due.overdue}>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            {#if due.overdue}
              <path d="M12 4l9 16H3zM12 10v4M12 17.5v.01" />
            {:else}
              <path
                d="M7 3v4M17 3v4M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"
              />
            {/if}
          </svg>
          <span>{due.text}</span>
        </p>
      {/if}
      {#if view && closedKnown && total > 0}
        <div class="ms-progress">
          <p class="ms-progress-text" id="ms-progress">
            {closedCount} of {total} closed
          </p>
          <div
            class="ms-meter"
            role="meter"
            aria-labelledby="ms-progress"
            aria-valuemin="0"
            aria-valuemax={total}
            aria-valuenow={closedCount}
            aria-valuetext="{closedCount} of {total} closed"
          >
            <span style:width="{meter}%"></span>
          </div>
        </div>
      {/if}
      {#if view}
        <p class="ms-read">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
          </svg>
          <span>{readText(readAge)}</span>
          {#if stale}<span class="ms-stale">
              This list may be out of date.
            </span>{/if}
        </p>
      {/if}
      {#if dates.length > 0}
        <p class="ms-dates">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path
              d="M7 3v4M17 3v4M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"
            />
          </svg>
          {#each dates as date (date)}<span>{date}</span>{/each}
        </p>
      {/if}
    </div>
    <button
      type="button"
      class="ms-close-x"
      aria-label="Close"
      onclick={() => dialog.close()}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  </div>

  <div class="ms-body" aria-busy={phase === "loading"}>
    {#if phase === "loading"}
      <p class="ms-loading" role="status" tabindex="-1" {@attach keepFocus}>
        {updating ? UPDATING_MESSAGE : "Loading issues"}
      </p>
      <ListSkeleton rows={5} />
    {:else if phase === "error"}
      <div class="ms-error" role="alert">
        <p>{message}</p>
        <button
          type="button"
          class="ms-btn"
          onclick={() => {
            retried = true;
            if (target) void load(target);
          }}
        >
          Retry
        </button>
      </div>
    {:else if view && view.items.length === 0}
      <p class="ms-empty">No issues in this milestone.</p>
    {/if}
    <section
      class="ms-section"
      aria-labelledby="ms-progress-heading"
      hidden={phase !== "ready" || progressItems.length === 0}
    >
      {@render heading(
        "progress",
        "In progress",
        `${progressItems.length}${view?.openHasMore ? "+" : ""}`,
      )}
      <div
        class="ms-list"
        hidden={!unfolded.progress}
        {@attach listFor(() => progressItems)}
      ></div>
    </section>
    <section
      class="ms-section"
      aria-labelledby="ms-open-heading"
      hidden={phase !== "ready" || openLeft <= 0}
    >
      {@render heading("open", "Open", openLeft)}
      <div
        class="ms-list"
        hidden={!unfolded.open}
        {@attach listFor(() => openItems)}
      ></div>
    </section>
    <section
      class="ms-section"
      aria-labelledby="ms-closed-heading"
      hidden={phase !== "ready" || (closedKnown && closedItems.length === 0)}
    >
      {@render heading("closed", "Closed", closedKnown ? closedCount : null)}
      <!-- One status for loading, failed and arrived: its text changes, so the
           change is announced once. It is never inside the busy region. -->
      <p class="ms-loading" role="status">
        {#if closedKnown}{:else if refreshing}Loading closed issues{:else}Closed
          issues could not be loaded.{/if}
      </p>
      {#if closedKnown}
        <div
          class="ms-list"
          hidden={!unfolded.closed}
          {@attach listFor(() => closedItems)}
        ></div>
      {:else if refreshing && unfolded.closed}
        <div class="ms-closed-pending" aria-hidden="true">
          <ListSkeleton rows={2} />
        </div>
      {/if}
    </section>
    <div class="ms-end">
      {#if phase === "ready" && view}
        <p class="ms-end-text" tabindex="-1" bind:this={footerStatus}>
          {footerText(
            view.items.length,
            closedKnown ? total : view.items.length,
          )}{#if view.hasMore && view.moreUrl}.
            <a href={view.moreUrl} target="_blank" rel="noopener noreferrer">
              More on the forge<span class="sr-only">
                (opens in a new tab)
              </span>
            </a>{/if}
          {#if view.hasMore}
            &middot;
            <button
              type="button"
              class="ms-more"
              bind:this={moreButton}
              aria-disabled={loadingMore || refreshing}
              onclick={more}
            >
              {loadingMore
                ? "Loading"
                : moreCount === null
                  ? "Show more"
                  : `Show ${moreCount} more`}
            </button>
          {/if}
          {#if moreFailed}<span class="ms-more-error" role="alert">
              Could not load more.
            </span>{/if}
        </p>
      {/if}
      <p class="sr-only" role="status" data-testid="ms-announce">
        {announcement}
      </p>
    </div>
  </div>
</dialog>

<style>
  .ms-dialog {
    position: fixed;
    inset: 0;
    margin: auto;
    box-sizing: border-box;
    width: min(
      980px,
      calc(100vw - env(safe-area-inset-left) - env(safe-area-inset-right))
    );
    max-width: 100vw;
    height: min(86vh, 900px);
    max-height: 100%;
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 0 0 env(safe-area-inset-bottom, 0px);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow);
  }
  .ms-dialog[open] {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .ms-dialog::backdrop {
    background: var(--backdrop);
  }
  .ms-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 16px 18px 12px;
    border-bottom: 1px solid var(--border);
    flex: none;
  }
  .ms-heading {
    min-width: 0;
    flex: 1;
  }
  .ms-titlerow {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 6px 10px;
  }
  .ms-state {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
    margin-top: 1px;
    padding: 1px 8px;
    border: 1px solid var(--good);
    border-radius: 999px;
    font-size: 0.75rem;
    line-height: 1.5;
    color: var(--good);
    background: var(--good-bg);
  }
  .ms-state.closed {
    border-color: var(--merged);
    color: var(--merged);
    background: var(--merged-bg);
  }
  .ms-state svg {
    flex: none;
    width: 12px;
    height: 12px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.75;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .ms-repos {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
    font-size: 0.78125rem;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
  }
  .ms-repos a {
    display: inline-flex;
    align-items: center;
    color: var(--accent);
    text-underline-offset: 2px;
  }
  .ms-title {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
    overflow-wrap: anywhere;
    display: flex;
    gap: 8px;
    align-items: flex-start;
  }
  .ms-title svg {
    flex: none;
    width: 16px;
    height: 16px;
    margin-top: 3px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
    color: var(--ink-2);
  }
  .ms-sub {
    margin: 4px 0 0;
    font-size: 0.78125rem;
    color: var(--ink-2);
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    overflow-wrap: anywhere;
  }
  .ms-due,
  .ms-read,
  .ms-dates {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--ink-2);
  }
  .ms-due {
    margin: 8px 0 0;
    font-size: 0.8125rem;
  }
  .ms-read {
    margin: 6px 0 0;
    flex-wrap: wrap;
    gap: 4px 6px;
    font-size: 0.78125rem;
  }
  .ms-dates {
    margin: 4px 0 0;
    font-size: 0.78125rem;
    white-space: nowrap;
  }
  .ms-dates span + span {
    margin-left: 6px;
  }
  .ms-due svg,
  .ms-read svg,
  .ms-dates svg,
  .ms-close-x svg {
    flex: none;
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.75;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .ms-due.overdue {
    color: var(--critical);
    font-weight: 500;
  }
  .ms-stale {
    font-weight: 600;
    color: var(--warning);
  }
  .ms-progress {
    margin: 10px 0 0;
    max-width: 420px;
  }
  .ms-progress-text {
    font-size: 0.8125rem;
    color: var(--ink);
    margin: 0 0 4px;
    font-variant-numeric: tabular-nums;
  }
  .ms-meter {
    height: 8px;
    border-radius: 999px;
    background: var(--surface-sunken);
    border: 1px solid var(--control-border);
    overflow: hidden;
  }
  .ms-meter > span {
    display: block;
    height: 100%;
    background: var(--good);
    border-radius: 999px;
  }
  .ms-close-x {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    border: 1px solid var(--control-border);
    background: var(--surface-sunken);
    color: var(--ink-2);
    flex: none;
    cursor: pointer;
  }
  .ms-close-x svg {
    width: 16px;
    height: 16px;
    stroke-width: 2;
  }
  .ms-body {
    padding: 0 0 8px;
    overflow-y: auto;
    flex: 1 1 auto;
  }
  .ms-section[hidden] {
    display: none;
  }
  /* Each list is the container the rows' column rules measure. */
  .ms-list {
    container-type: inline-size;
  }
  .ms-list :global(.row:last-child) {
    border-bottom: 0;
  }
  .ms-list[hidden] {
    display: none;
  }
  .ms-group-toggle {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    letter-spacing: inherit;
    text-transform: inherit;
    cursor: pointer;
  }
  .ms-group {
    margin: 0;
    padding: 4px 18px;
    font-size: 0.75rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-2);
    display: flex;
    gap: 8px;
    align-items: center;
    position: sticky;
    top: 0;
    background: var(--surface);
    z-index: 2;
    border-bottom: 1px solid var(--border);
  }
  .group-count {
    font-weight: 500;
  }
  .ms-empty {
    margin: 0;
    padding: 28px 18px;
    color: var(--ink-2);
    font-size: 0.84375rem;
  }
  .ms-loading:empty {
    display: none;
  }
  .ms-loading {
    margin: 0;
    padding: 14px 18px 0;
    color: var(--ink-2);
    font-size: 0.84375rem;
  }
  .ms-body :global(.list-skeleton) {
    padding: 0 18px;
  }
  .ms-error {
    padding: 24px 18px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
  }
  .ms-error p {
    margin: 0;
    color: var(--critical);
    font-size: 0.84375rem;
    font-weight: 500;
  }
  .ms-end {
    padding: 12px 18px;
    border-top: 1px solid var(--border);
  }
  .ms-end-text {
    margin: 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
    font-variant-numeric: tabular-nums;
  }
  .ms-end-text a,
  .ms-more {
    color: var(--accent);
    text-underline-offset: 2px;
  }
  .ms-more {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    cursor: pointer;
  }
  .ms-more[aria-disabled="true"] {
    cursor: default;
    opacity: 0.7;
  }
  .ms-more-error {
    color: var(--critical);
  }
  .ms-group {
    border-inline-start: 3px solid var(--ink-3);
  }
  .ms-group[data-state="progress"] {
    border-inline-start-color: var(--warning);
  }
  .ms-group[data-state="open"] {
    border-inline-start-color: var(--good);
  }
  .ms-group[data-state="closed"] {
    border-inline-start-color: var(--merged);
  }
  @media (forced-colors: active) {
    .ms-group,
    .ms-group[data-state] {
      border-inline-start-color: CanvasText;
    }
  }
  .ms-list :global(.row) {
    position: relative;
    padding-inline-start: 44px;
  }
  .ms-list :global(.row-state) {
    position: absolute;
    inset-inline-start: 18px;
    top: 14px;
    display: inline-flex;
  }
  /* A one-repository milestone leaves the repository cell empty. On a phone
     its line still sat above the title and pushed the icon off it, so the
     title takes that line, beside the icon and the arrow. */
  .ms-list :global(.row .repo:not(:has(*))) {
    display: none;
  }
  @media (width <= 760px) {
    .ms-list :global(.row:not(:has(.repo > *))) {
      grid-template-areas: "title go" "meta meta";
      grid-template-rows: auto auto;
    }
  }
  .ms-btn {
    display: inline-flex;
    align-items: center;
    min-height: 32px;
    padding: 0 14px;
    border: 1px solid var(--control-border);
    border-radius: 8px;
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
  }
  @media (width <= 760px) {
    .ms-group-toggle,
    .ms-more,
    .ms-repos a {
      min-height: 44px;
    }
    .ms-dialog {
      inset: 0;
      margin: 0 auto;
      width: calc(
        100vw - env(safe-area-inset-left) - env(safe-area-inset-right)
      );
      max-width: 100vw;
      height: 100dvh;
      max-height: 100dvh;
      border: 0;
      border-radius: 0;
      /* The header and its Close clear the notch. */
      padding-top: env(safe-area-inset-top, 0px);
    }
  }
</style>
