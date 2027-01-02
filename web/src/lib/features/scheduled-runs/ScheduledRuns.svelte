<!--
@component
The Scheduled runs tab of the Branches page: every scheduled workflow of every
tracked repository, with its schedule, last and next run and state. It reads
GET /api/v1/scheduled-workflows itself; the page owns the filters' saved copy,
the live control and what it knows of each forge's health.
-->
<script lang="ts">
  import { onMount, type Snippet, untrack } from "svelte";
  import { wireClearBox } from "#lib/ui/clear-box.js";
  import { goToSignIn } from "#lib/data/sign-in.js";
  import EmptyResults from "#lib/ui/EmptyResults.svelte";
  import { createFilterSheet } from "#lib/ui/filter-sheet.js";
  import FilterSheet from "#lib/ui/FilterSheet.svelte";
  import SearchActions from "#lib/ui/SearchActions.svelte";
  import SortSelect from "#lib/ui/SortSelect.svelte";
  import FilterGroup from "#lib/ui/FilterGroup.svelte";
  import FilterPill, { type CiFilterStatus } from "#lib/FilterPill.svelte";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import { passedByHand } from "#lib/hand-run-pass.js";
  import { httpHref } from "#lib/main-branches.js";
  import { forgeLabelOf } from "#lib/data/forges.js";
  import ListSkeleton from "#lib/ui/ListSkeleton.svelte";
  import type { CausedForges } from "#lib/data/live-control.js";
  import InfoButton from "#lib/ui/InfoButton.svelte";
  import type { SourceTarget } from "#lib/dialogs/index.js";
  import { pollWhileVisible } from "#lib/data/poll-while-visible.js";
  import ReadFailureAlert from "#lib/ReadFailureAlert.svelte";
  import SectionHeader from "#lib/SectionHeader.svelte";
  import { ago, formatDateTime, tickingNow } from "#lib/time.svelte.js";
  import { focusTitleSearchOnSlash } from "#lib/ui/title-search-shortcut.js";
  import ActivityDate from "#lib/ui/ActivityDate.svelte";
  import Marked from "#lib/ui/Marked.svelte";
  import { textMarks } from "#lib/ui/search-marks.js";
  import CiPill from "#lib/ui/CiPill.svelte";
  import StateRail from "#lib/ui/StateRail.svelte";
  import StatusBlock from "#lib/ui/StatusBlock.svelte";
  import { acceptedText } from "#lib/run-workflow.js";
  import { forgeTroubles, unreadSentences } from "./forge-troubles.js";
  import RunScheduledDialog from "#lib/RunScheduledDialog.svelte";
  import {
    handRunRefusal,
    isHandRunSending,
    isHandRunStarted,
    markHandRunAnswered,
    markHandRunSending,
    markHandRunStarted,
  } from "#lib/scheduled-hand-run.svelte.js";
  import {
    noteScheduledRuns,
    rerunScheduledRun,
    runSignature,
    scheduledRerunOffer,
    scheduledRerunView,
  } from "#lib/scheduled-rerun.svelte.js";
  import ScheduledRerunControl from "./ScheduledRerunControl.svelte";
  import { scheduledRunTarget } from "./scheduled-run-checks.js";
  import { scheduleWords } from "./schedule-words.js";
  import {
    DEFAULT_SCHEDULE_FILTER,
    filterRuns,
    forgesOf,
    beforeMiss,
    handRunLine,
    isOff,
    isScheduleFiltered,
    lastRunAt,
    isWaiting,
    lastRunUntimed,
    notesOf,
    pillOf,
    repoHref,
    repoOptions,
    rowKey,
    runLink,
    scheduleStateOf,
    SCHEDULE_SORTS,
    SCHEDULE_STATES,
    type ScheduledRead,
    type ScheduledRow,
    type ScheduleFilter,
    type ScheduleSort,
    type ScheduleState,
    sortRuns,
    staleReason,
    stateCounts,
    streakOf,
    until,
  } from "./scheduled-runs.js";

  let {
    saved,
    onfilter,
    forges,
    live,
    paused = false,
    refreshed = 0,
    branchOf = () => "",
    onchecks,
    onread,
  }: {
    saved: ScheduleFilter;
    onfilter: (filter: ScheduleFilter) => void;
    forges: CausedForges;
    live?: Snippet;
    paused?: boolean;
    // Counts the page's Refresh presses, each of which reads again.
    refreshed?: number;
    // The repository's default branch, for the run-by-hand form to start on.
    branchOf?: (forge: string, fullName: string) => string;
    // Opens the pipeline checks dialog on a row's last run.
    onchecks?: (target: SourceTarget) => void;
    // The rows of each read, for the count on the page's tab (#9375).
    onread?: (rows: ScheduledRow[]) => void;
  } = $props();

  // A row with no run, or with one not known, has nothing to open.
  function checksOpener(row: ScheduledRow) {
    const { lastRun } = row;
    if (!onchecks || !lastRun || scheduleStateOf(row) === "unknown") return;
    const key = rowKey(row);
    const latest = () => read?.workflows.find((r) => rowKey(r) === key);
    return (opener: HTMLElement) =>
      onchecks({
        ...scheduledRunTarget({ ...row, lastRun }),
        opener,
        runRef: branchOf(row.forge, row.fullName),
        runWorkflow: row.workflow,
        control: {
          component: ScheduledRerunControl,
          row: latest,
          onQueued: load,
        },
      });
  }

  // Leaves out a link to the run the pill's dialog already links to.
  const unless = <T extends { href: string }>(
    link: T | null,
    inDialog: string | null,
  ) => (link && link.href !== inDialog ? link : null);

  // Follows what is saved, and takes the person's own choice until it changes.
  let filter = $derived(saved);
  function change(next: Partial<ScheduleFilter>) {
    filter = { ...filter, ...next };
    onfilter(filter);
  }

  const PILL_TONES: Record<ScheduleState, CiFilterStatus> = {
    failed: "failed",
    missed: "missed",
    off: "cancelled",
    running: "running",
    passed: "passed",
    cancelled: "cancelled",
    skipped: "none",
    new: "none",
    unknown: "unknown",
  };

  let read = $state.raw<ScheduledRead | null>(null);
  let failed = $state(false);

  async function load() {
    try {
      const res = await fetch("/api/v1/scheduled-workflows", {
        headers: { Accept: "application/json" },
      });
      if (res.status === 401) return goToSignIn();
      if (!res.ok) throw new Error(String(res.status));
      read = (await res.json()) as ScheduledRead;
      noteScheduledRuns(read.workflows);
      onread?.(read.workflows);
      failed = false;
    } catch {
      // Rows already on screen stay, under a line that says they are old.
      failed = true;
    }
  }

  function retry() {
    failed = false;
    load();
  }

  onMount(() => {
    load();
    return pollWhileVisible(() => {
      if (!paused) load();
    });
  });

  let asked = untrack(() => refreshed);
  $effect(() => {
    if (refreshed === asked) return;
    asked = refreshed;
    untrack(load);
  });

  // Said once, in the tab's live region, when a rerun or a run is accepted.
  let said = $state("");

  const signatureOf = (row: ScheduledRow) =>
    runSignature(row.lastRun?.url, row.lastRun?.finishedAt);

  async function rerun(row: ScheduledRow) {
    said = "";
    const signature = signatureOf(row);
    await rerunScheduledRun(row, signature, load);
    if (scheduledRerunView(row, signature, Date.now()).queued)
      said = `Rerun queued for ${row.name} in ${row.fullName}.`;
  }

  // The row whose "Run a workflow" drawer is open.
  let running = $state.raw<ScheduledRow | null>(null);

  function started(row: ScheduledRow, workflowName: string, ref: string) {
    markHandRunStarted(row);
    said = acceptedText(forgeLabelOf(row.forge), workflowName, ref);
    // The server lists the run a while after the forge accepts it.
    for (const ms of [4000, 15_000]) setTimeout(load, ms);
  }

  // The row is taken as the run is sent: closing the drawer mid-send leaves
  // the row holding the press until the forge answers.
  function send(row: ScheduledRow, workflowName: string, ref: string) {
    markHandRunSending(row);
    return (error: string | undefined, drawerOpen: boolean) => {
      // An open drawer says a refusal itself.
      markHandRunAnswered(row, drawerOpen ? undefined : error);
      if (!error) started(row, workflowName, ref);
    };
  }

  const now = $derived(tickingNow());
  const all = $derived(read?.workflows ?? []);
  const shown = $derived(sortRuns(filterRuns(all, filter), filter.sort));
  const counts = $derived(stateCounts(all, filter));
  const forgesHere = $derived(forgesOf(all, filter));
  const forgeCount = (id: string) =>
    filterRuns(all, { ...filter, forge: id }).length;
  const repos = $derived(repoOptions(all, filter));
  const filtered = $derived(isScheduleFiltered(filter));
  const troubles = $derived(forgeTroubles(forges, all, now));
  const unreadNotes = $derived(
    unreadSentences(read?.unread ?? [], new Set(troubles.map((t) => t.forge))),
  );
  const staleWhy = (row: ScheduledRow) =>
    staleReason(
      row,
      forgeLabelOf(row.forge),
      troubles.find((t) => t.forge === row.forge)?.sentence ?? null,
      read?.unread ?? [],
      now,
    );

  // What an empty list means: never "none yet" about a repository unread since.
  function emptyWords(unread: ScheduledRead["unread"]): string {
    if (unread.length === 0)
      return "No scheduled workflows yet. They appear here once a tracked repository has one.";
    const rest =
      unread.length === 1
        ? `${unread[0].fullName} couldn’t be read since, so it may have new ones.`
        : `${unread.length} repositories couldn’t be read since, so they may have new ones.`;
    return `No scheduled workflows when last read. ${rest}`;
  }

  function clear() {
    change({ ...DEFAULT_SCHEDULE_FILTER, sort: filter.sort });
  }

  let sheet = $state<ReturnType<typeof createFilterSheet>>();
  const wireSheet = () => {
    const made = createFilterSheet();
    sheet = made;
    return () => {
      made.destroy();
      sheet = undefined;
    };
  };
  $effect(() =>
    sheet?.render({
      filters: [
        filter.status !== "all",
        filter.forge !== "all",
        filter.repo !== "",
      ].filter(Boolean).length,
      results: shown.length,
      unfiltered: !filtered,
    }),
  );

  let searchBox: HTMLInputElement | undefined = $state();
  let searchClear: HTMLButtonElement | undefined = $state();
  $effect(() => focusTitleSearchOnSlash(document, searchBox ?? null));
  $effect(() =>
    searchBox && searchClear ? wireClearBox(searchBox, searchClear) : undefined,
  );
</script>

{#snippet outlined(
  row: ScheduledRow,
  link: { word: string; href: string } | null,
)}
  {#if link}
    <a
      class="row-action row-action-outlined"
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {link.word}
      <span class="sr-only">{row.name} in {row.fullName}</span>
    </a>
  {/if}
{/snippet}

{#snippet header()}
  <SectionHeader heading="Workflows" class="mb-header">
    {#snippet controls()}
      {#if read}
        <p class="result-count"><strong>{shown.length}</strong> scheduled</p>
      {/if}
      {@render live?.()}
    {/snippet}
  </SectionHeader>
{/snippet}

<div class="sched">
  <p class="sr-only" role="status">
    {read || failed ? said : "Loading scheduled runs"}
  </p>
  {#if !read}
    <div class="mb-panel">{@render header()}</div>
    {#if failed}
      <ReadFailureAlert
        message="Couldn’t load scheduled runs."
        onretry={retry}
      />
    {:else}
      <div class="list-region" aria-busy="true"><ListSkeleton /></div>
    {/if}
  {:else}
    {#if all.length === 0}
      <div class="mb-panel">{@render header()}</div>
    {:else}
      <div class="filter-bar mb-bar folds" {@attach wireSheet}>
        {@render header()}
        <div class="filter-bar-top">
          <span class="filter-group-label bar-label" aria-hidden="true">
            Search
          </span>
          <span class="search-wrap">
            <input
              type="search"
              id="sched-search"
              class="mb-search col-filter filter-field"
              aria-label="Search workflows, files, repos"
              aria-keyshortcuts="/"
              placeholder="Search workflows, files, repos"
              value={filter.query}
              oninput={(e) => change({ query: e.currentTarget.value })}
              bind:this={searchBox}
            />
            <kbd class="search-hint keyboard-only" aria-hidden="true">/</kbd>
            <button
              type="button"
              class="search-clear"
              aria-label="Clear search"
              aria-controls="sched-search"
              bind:this={searchClear}
            >
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
                aria-hidden="true"
              >
                <path
                  d="M4 4l8 8M12 4l-8 8"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  stroke-linecap="round"
                />
              </svg>
            </button>
          </span>
          <div class="board-sorting">
            <SortSelect
              id="sched-sort"
              noun="scheduled runs"
              options={SCHEDULE_SORTS}
              value={filter.sort}
              onchange={(e) =>
                change({ sort: e.currentTarget.value as ScheduleSort })}
            />
          </div>
          <SearchActions clear={{ disabled: !filtered, onclick: clear }} />
        </div>
        <div class="filter-controls" id="filter-controls">
          <FilterGroup label="Status" id="sched-status">
            <FilterPill
              pressed={filter.status === "all"}
              onclick={() => change({ status: "all" })}
            >
              All
            </FilterPill>
            {#each SCHEDULE_STATES as state (state.id)}
              {#if counts[state.id] > 0 || filter.status === state.id}
                <FilterPill
                  status={PILL_TONES[state.id]}
                  pressed={filter.status === state.id}
                  count={counts[state.id]}
                  onclick={() => change({ status: state.id })}
                >
                  {state.label}
                </FilterPill>
              {/if}
            {/each}
          </FilterGroup>
          <FilterGroup
            label="Forge"
            id="sched-forge"
            hidden={forgesHere.length < 2 && filter.forge === "all"}
          >
            <FilterPill
              pressed={filter.forge === "all"}
              onclick={() => change({ forge: "all" })}
            >
              All
            </FilterPill>
            {#each forgesHere as id (id)}
              {const count = $derived(forgeCount(id))}
              {#if count > 0 || filter.forge === id}
                <FilterPill
                  forge={id}
                  pressed={filter.forge === id}
                  {count}
                  onclick={() => change({ forge: id })}
                >
                  {forgeLabelOf(id)}
                </FilterPill>
              {/if}
            {/each}
          </FilterGroup>
          <span class="filter-group-label bar-label" aria-hidden="true">
            Narrow to
          </span>
          <div class="sheet-field">
            <span class="sheet-field-label" aria-hidden="true">Repository</span>
            <select
              class="group-select"
              id="sched-repository"
              aria-label="Repository"
              value={filter.repo}
              onchange={(e) => change({ repo: e.currentTarget.value })}
            >
              <option value="">All repos</option>
              {#each repos as repo (repo.key)}
                <option value={repo.key}>
                  {repo.fullName} · {forgeLabelOf(repo.forge)} ({repo.count})
                </option>
              {/each}
            </select>
          </div>
        </div>
      </div>
      <FilterSheet />
    {/if}

    {#if failed}
      <div class="mb-banner" role="alert">
        <p>Could not refresh the scheduled runs.</p>
      </div>
    {/if}
    {#each troubles as trouble (trouble.forge)}
      <div class="mb-banner" role="status">
        <p>{trouble.sentence}</p>
      </div>
    {/each}
    {#each unreadNotes as sentence (sentence)}
      <div class="mb-banner" role="status">
        <p>{sentence}</p>
      </div>
    {/each}

    {#if all.length === 0}
      {#if unreadNotes.length === 0}
        <div class="mb-empty">
          <p>{emptyWords(read.unread)}</p>
        </div>
      {/if}
    {:else}
      <EmptyResults
        class="mb-no-match"
        empty={shown.length === 0}
        view={{
          text: "No scheduled runs match these filters.",
          resets: [
            {
              label: "Filters",
              reset: "Clear filters",
              clear,
              focus: () => searchBox ?? null,
            },
          ],
        }}
      />
      {#if shown.length > 0}
        <ul class="mb-list" aria-label="Scheduled runs">
          {#each shown as row (rowKey(row))}
            {const words = $derived(scheduleWords(row.schedules))}
            {const notes = $derived(notesOf(row, forgeLabelOf(row.forge), now))}
            {const last = $derived(isWaiting(row) ? null : lastRunAt(row))}
            {const streak = $derived(streakOf(row, now))}
            {const repo = $derived(repoHref(row))}
            {const attempt = $derived(
              scheduledRerunView(row, signatureOf(row), now),
            )}
            {const rerunOffer = $derived(scheduledRerunOffer(row, attempt))}
            {const offer = $derived(rerunOffer.offer)}
            {const cannot = $derived(rerunOffer.cannot)}
            {const runHref = $derived(httpHref(row.lastRun?.url ?? ""))}
            {const open = $derived(checksOpener(row))}
            {const inDialog = $derived(open ? runHref : null)}
            {const link = $derived(
              unless(
                (cannot || attempt.failure?.blocked) && runHref
                  ? { word: "Open run", href: runHref }
                  : runLink(row),
                inDialog,
              ),
            )}
            {const ownLink = $derived(unless(runLink(row), inDialog))}
            {const linked = $derived([
              row.runByHand && !row.runByHand.available ? ownLink : null,
              !offer && (!row.runByHand || cannot || attempt.failure?.blocked)
                ? link
                : null,
            ])}
            {const stale = $derived(staleWhy(row))}
            {const byHand = $derived(row.runByHand ? handRunLine(row) : null)}
            {const term = $derived(filter.query.trim())}
            {const passed = $derived(
              row.runByHand && !beforeMiss(row)
                ? null
                : passedByHand(row.lastRunByHand, now),
            )}
            {const sent = $derived(isHandRunStarted(row, now))}
            {const sending = $derived(isHandRunSending(row))}
            {const busy = $derived(sent || sending)}
            {const refusal = $derived(handRunRefusal(row))}
            <li class="mb-row">
              <div class="mb-top">
                <span class="mb-name">
                  <span class="mb-forge">
                    <ForgeMark
                      forge={row.forge}
                      size={18}
                      alone
                      label={forgeLabelOf(row.forge)}
                    />
                  </span>
                  {#if repo}
                    <a
                      class="mb-repo"
                      href={repo}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="{row.fullName} (opens in a new tab)"
                    >
                      <Marked
                        text={row.fullName}
                        ranges={textMarks(row.fullName, term)}
                      />
                    </a>
                  {:else}
                    <span class="mb-repo">
                      <Marked
                        text={row.fullName}
                        ranges={textMarks(row.fullName, term)}
                      />
                    </span>
                  {/if}
                </span>
                {#if stale}
                  <span class="mb-chip mb-stale">stale</span>
                  <InfoButton label="About stale {row.name} in {row.fullName}">
                    {stale}
                  </InfoButton>
                {/if}
              </div>
              <div class="mb-commit">
                <p class="mb-subject">
                  <Marked text={row.name} ranges={textMarks(row.name, term)} />
                </p>
                <div class="mb-line">
                  <p class={["mb-meta", words.raw && "sched-raw"]}>
                    {words.text}
                  </p>
                  <p class="mb-meta mb-sha">
                    <Marked
                      text={row.workflow}
                      ranges={textMarks(row.workflow, term)}
                    />
                  </p>
                </div>
                {#if notes.line}<p class="mb-meta">{notes.line}</p>{/if}
                {#if cannot}<p class="mb-meta">{cannot}</p>{/if}
                {#if byHand?.at}
                  <p class="mb-meta">
                    <ActivityDate
                      word="run by hand"
                      iso={byHand.at}
                      age={ago(byHand.at, now)}
                      tip={formatDateTime(byHand.at)}
                      after=": {byHand.outcome}"
                    />
                  </p>
                {:else if byHand}
                  <p class="mb-meta">run by hand: {byHand.outcome}</p>
                {/if}
                {#if passed}
                  <p class="mb-meta">
                    {#if passed.url}
                      <a
                        class="sched-passed"
                        href={passed.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {passed.text}
                      </a>
                    {:else}
                      {passed.text}
                    {/if}
                  </p>
                {/if}
                {#if refusal}
                  <div class="status-area" role="alert">
                    <StatusBlock
                      id="sched-hand-{rowKey(row)}"
                      level="error"
                      message="Couldn’t start the workflow"
                      next={refusal}
                      fix={false}
                    />
                  </div>
                {/if}
                {#if attempt.failure}
                  <div class="status-area" role="alert">
                    <StatusBlock
                      id="sched-rerun-{rowKey(row)}"
                      level="error"
                      message={attempt.failure.passes
                        ? "Couldn’t rerun the failed checks"
                        : `${forgeLabelOf(row.forge)} refused the rerun`}
                      next={attempt.failure.message}
                      fix={false}
                    />
                  </div>
                {/if}
                {#if notes.box}
                  <div class="status-area">
                    <StatusBlock
                      id="sched-{rowKey(row)}"
                      level="warning"
                      message={notes.box.message}
                      next={notes.box.next}
                      fix={false}
                    />
                  </div>
                {/if}
              </div>
              <div class="mb-who">
                <p class="mb-meta">
                  {#if last}
                    <ActivityDate
                      word={row.lastRun?.status === "running"
                        ? "started"
                        : "last run"}
                      iso={last}
                      age={ago(last, now)}
                      tip={formatDateTime(last)}
                    />
                  {:else}
                    {lastRunUntimed(row)}
                  {/if}
                </p>
                {#if streak}<p class="mb-meta sched-note">{streak}</p>{/if}
                <p class="mb-meta">
                  {#if isOff(row)}
                    no next run while off
                  {:else if row.nextRunAt}
                    <ActivityDate
                      word="next run"
                      iso={row.nextRunAt}
                      age={until(row.nextRunAt, now)}
                      tip={formatDateTime(row.nextRunAt)}
                    />
                  {:else}
                    next run not known
                  {/if}
                </p>
              </div>
              <div class="ci-slot mb-status">
                <CiPill model={pillOf(row)} onopen={open} />
              </div>
              <div class="sched-act">
                {#if row.runByHand?.available}
                  <button
                    type="button"
                    class={["row-action", busy && "row-action-outlined"]}
                    aria-disabled={busy || undefined}
                    onclick={() => {
                      if (busy) return;
                      said = "";
                      running = row;
                    }}
                  >
                    {sending
                      ? "Starting…"
                      : sent
                        ? "Run started"
                        : "Run workflow"}
                    <span class="sr-only">{row.name} in {row.fullName}</span>
                  </button>
                {:else if row.runByHand}
                  {@render outlined(row, ownLink)}
                {/if}
                {#if offer}
                  <button
                    type="button"
                    class={[
                      "row-action",
                      attempt.queued && "row-action-outlined",
                    ]}
                    aria-disabled={attempt.queued ||
                      attempt.sending ||
                      undefined}
                    onclick={() => rerun(row)}
                  >
                    {attempt.queued ? "Rerun queued" : "Rerun failed checks"}
                    <span class="sr-only">{row.name} in {row.fullName}</span>
                  </button>
                {:else if !row.runByHand || cannot || attempt.failure?.blocked}
                  {@render outlined(row, link)}
                {/if}
                <!-- The last run, where neither the pill's dialog nor a button
                     above already opens it. -->
                {#if runHref && !inDialog && !linked.some((l) => l?.href === runHref)}
                  <a
                    class="sched-open"
                    href={runHref}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open run
                    <span class="sr-only">{row.name} in {row.fullName}</span>
                  </a>
                {/if}
              </div>
              <StateRail />
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  {/if}
</div>

{#if running}
  {const row = $derived(running)}
  <RunScheduledDialog
    {row}
    startRef={branchOf(row.forge, row.fullName)}
    onsend={(name, ref) => send(row, name, ref)}
    onclose={() => (running = null)}
  />
{/if}

<style>
  .sched-note {
    color: var(--critical);
    font-weight: 600;
  }
  .sched-raw {
    font-family: var(--mono, ui-monospace, monospace);
  }
  /* A link in the row's words, the same size to hit as the one in Needs you. */
  .sched-passed {
    display: flex;
    align-items: center;
    width: fit-content;
    min-height: 24px;
    color: var(--accent-text);
    text-decoration: underline;
    overflow-wrap: anywhere;
  }
  @media (width <= 760px) {
    .sched-passed {
      min-height: 44px;
    }
  }
  /* The pill and the button each have a column, as on a pull request row. */
  .sched-act {
    grid-area: act;
    justify-self: end;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .sched-act a.row-action {
    text-decoration: none;
  }
  .sched-act .row-action {
    justify-content: center;
  }
  .sched-open {
    display: flex;
    justify-content: center;
    align-items: center;
    min-height: var(--tap);
    color: var(--accent);
    font-size: 0.78125rem;
    text-decoration: underline;
  }
  .sched .mb-row {
    /* What StateRail needs of its row. */
    position: relative;
    grid-template-columns: minmax(0, 280px) minmax(0, 1fr) 184px 144px 168px;
    grid-template-areas: "repo commit who ci act";
  }
  .sched .mb-row .ci-slot {
    justify-self: start;
  }
  .sched .mb-who {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    font-size: 0.78125rem;
  }
  @media (width <= 1103px) {
    .sched .mb-row {
      grid-template-columns: minmax(0, 1fr) auto 168px;
      grid-template-areas:
        "repo ci act"
        "commit ci act"
        "who ci act";
    }
    .sched .mb-row .ci-slot {
      margin-top: 4px;
    }
    .sched .mb-who {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 12px;
    }
  }
  @media (width <= 420px) {
    .sched .mb-row {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas:
        "ci"
        "repo"
        "commit"
        "who"
        "act";
    }
    .sched .mb-row .ci-slot {
      margin-top: 0;
    }
    .sched-act {
      justify-self: stretch;
    }
  }
</style>
