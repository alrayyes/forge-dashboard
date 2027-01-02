<!--
@component
The Deployments tab of the Branches page: one row for each environment of each
repository, with what is live, what failed or waits, how far it lags and who
deployed it. It draws what the page's dashboard read sends on the main branch
rows; the page owns the filters' saved copy, the live control and the read.
-->
<script lang="ts">
  import { type Snippet, untrack } from "svelte";
  import { wireClearBox } from "#lib/ui/clear-box.js";
  import ExternalLinkIcon from "#lib/ui/ExternalLinkIcon.svelte";
  import EmptyResults from "#lib/ui/EmptyResults.svelte";
  import { choiceGroup } from "#lib/data/shared-choice.js";
  import { createFilterSheet } from "#lib/ui/filter-sheet.js";
  import FilterSheet from "#lib/ui/FilterSheet.svelte";
  import SearchActions from "#lib/ui/SearchActions.svelte";
  import SortSelect from "#lib/ui/SortSelect.svelte";
  import FilterGroup from "#lib/ui/FilterGroup.svelte";
  import FilterPill, { type CiFilterStatus } from "#lib/FilterPill.svelte";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import { forgeLabelOf } from "#lib/data/forges.js";
  import ListSkeleton from "#lib/ui/ListSkeleton.svelte";
  import type { CausedForges } from "#lib/data/live-control.js";
  import ReadFailureAlert from "#lib/ReadFailureAlert.svelte";
  import SectionHeader from "#lib/SectionHeader.svelte";
  import { formatDateTime, tickingNow } from "#lib/time.svelte.js";
  import { focusTitleSearchOnSlash } from "#lib/ui/title-search-shortcut.js";
  import ActivityDate from "#lib/ui/ActivityDate.svelte";
  import CiPill from "#lib/ui/CiPill.svelte";
  import RefChip from "#lib/ui/RefChip.svelte";
  import StateRail from "#lib/ui/StateRail.svelte";
  import ApprovalAsk from "#lib/ApprovalAsk.svelte";
  import DeployActor from "./DeployActor.svelte";
  import { notesOf } from "./deployment-notes.js";
  import type CommitHash from "#lib/ui/CommitHash.svelte";
  import DeploymentHistoryDialog from "./DeploymentHistoryDialog.svelte";
  import {
    addressOf,
    APPROVED_PILL,
    behindText,
    DEFAULT_DEPLOYMENT_FILTER,
    DEPLOY_SORTS,
    DEPLOY_STATES,
    type DeploymentBranch,
    type DeploymentFilter,
    type DeploymentRow,
    type DeploySort,
    type DeployState,
    environmentOptions,
    filterRows,
    isDeploymentFiltered,
    pillOf,
    repoKey,
    repoOptions,
    rowsOf,
    sortRows,
    stateCounts,
    stillOn,
    versionOf,
    whenOf,
  } from "./deployments.js";
  import { httpHref } from "#lib/main-branches.js";
  import { deploymentRunTarget } from "./deployment-run-checks.js";
  import type { RunTarget } from "#lib/run-checks-source.js";
  import { heldRunOf, refusalOf } from "./row-approval.js";
  import { isApproved, RowApprovals } from "./row-approvals.svelte.js";

  let {
    branches,
    failed = false,
    onretry,
    saved,
    onfilter,
    forges,
    forgeKinds,
    commitHash,
    live,
    onchecks,
  }: {
    // Null until the dashboard has been read.
    branches: readonly DeploymentBranch[] | null;
    failed?: boolean;
    onretry: () => void;
    saved: DeploymentFilter;
    onfilter: (filter: DeploymentFilter) => void;
    forges: CausedForges;
    // Which connected forges record deployments.
    forgeKinds: readonly { forge: string; deployments: boolean }[];
    // The page's own, for the history window.
    commitHash: typeof CommitHash;
    live?: Snippet;
    // Opens the checks of the run that made a deployment.
    onchecks?: (target: RunTarget) => void;
  } = $props();

  // Follows what is saved, and takes the person's own choice until it changes.
  let filter = $derived(saved);
  function change(next: Partial<DeploymentFilter>) {
    filter = { ...filter, ...next };
    onfilter(filter);
  }

  const PILL_TONES: Record<DeployState, CiFilterStatus> = {
    failed: "failed",
    approval: "awaiting_approval",
    waiting: "queued",
    running: "running",
    deployed: "passed",
  };

  const now = $derived(tickingNow());
  const approvals = new RowApprovals();
  const all = $derived(
    rowsOf(branches ?? []).map((row) => approvals.seen(row)),
  );
  $effect(() => {
    // Nothing read yet is not the same as nothing waiting.
    if (!branches) return;
    const rows = all;
    untrack(() => approvals.sync(rows));
  });
  const shown = $derived(sortRows(filterRows(all, filter), filter.sort));
  const counts = $derived(stateCounts(all, filter));
  const status = $derived(choiceGroup(filter.status, "all", counts));
  const environments = $derived(environmentOptions(all, filter));
  const repos = $derived(repoOptions(all, filter));
  const manyForges = $derived(new Set(all.map((r) => r.forge)).size > 1);
  const filtered = $derived(isDeploymentFiltered(filter));
  // Rows the filters match that only the sort leaves out.
  const sortHides = $derived(
    shown.length === 0 &&
      filterRows(all, { ...filter, sort: "status" }).length > 0,
  );
  const notes = $derived(
    notesOf({
      branches: branches ?? [],
      rows: all.length,
      deploying: forgeKinds.filter((f) => f.deployments).map((f) => f.forge),
      silent: forgeKinds.filter((f) => !f.deployments).map((f) => f.forge),
      forges,
      labelOf: forgeLabelOf,
      now,
    }),
  );
  const isStale = (row: DeploymentRow) =>
    row.staleSince !== null ||
    notes.down.includes(row.forge) ||
    (branches ?? []).some(
      (b) =>
        b.environmentsError === "unreadable" && repoKey(b) === repoKey(row),
    );

  function clear() {
    change({ ...DEFAULT_DEPLOYMENT_FILTER, sort: filter.sort });
  }

  // A row whose deployment names no run has nothing to open.
  function checksOpener(row: DeploymentRow) {
    const { runId } = row.deployment;
    if (!onchecks || !runId) return;
    const latest = () =>
      all.find((r) => r.key === row.key && r.deployment.runId === runId) ?? row;
    return (opener: HTMLElement) =>
      onchecks({
        ...deploymentRunTarget({ row, runId, latest }),
        opener,
      });
  }

  // The name covers its row, so a drag across the row must not count as a press.
  // Written out here: importing drag-guard.js puts the changelog page over its
  // first-load budget. A keyboard click has detail 0 and no pointer path.
  let pressedAt: { x: number; y: number } | undefined;
  const notePress = (e: PointerEvent) => {
    pressedAt = { x: e.clientX, y: e.clientY };
  };
  function dragged(e: MouseEvent) {
    const from = pressedAt;
    pressedAt = undefined;
    return (
      e.detail > 0 &&
      from !== undefined &&
      Math.hypot(e.clientX - from.x, e.clientY - from.y) > 5
    );
  }

  let history = $state<ReturnType<typeof DeploymentHistoryDialog>>();
  let root: HTMLDivElement;
  const afterHistory = () =>
    root.querySelector<HTMLElement>(".dep-env") ?? root;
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
        filter.environment !== "",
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

{#snippet header()}
  <SectionHeader heading="Environments" class="mb-header">
    {#snippet controls()}
      {#if branches}
        <p class="result-count">
          <strong>{shown.length}</strong>
          {shown.length === 1 ? "environment" : "environments"}
        </p>
      {/if}
      {@render live?.()}
    {/snippet}
  </SectionHeader>
{/snippet}

<div class="dep" tabindex="-1" bind:this={root}>
  <p class="sr-only" role="status">
    {branches || failed ? "" : "Loading deployments"}
  </p>
  <p class="sr-only" role="status">{approvals.said}</p>
  {#if !branches}
    <div class="mb-panel">{@render header()}</div>
    {#if failed}
      <ReadFailureAlert message="Couldn’t load deployments." {onretry} />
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
              id="dep-search"
              class="mb-search col-filter filter-field"
              aria-label="Search repos, environments, versions"
              aria-keyshortcuts="/"
              placeholder="Search repos, environments, versions"
              value={filter.query}
              oninput={(e) => change({ query: e.currentTarget.value })}
              bind:this={searchBox}
            />
            <kbd class="search-hint keyboard-only" aria-hidden="true">/</kbd>
            <button
              type="button"
              class="search-clear"
              aria-label="Clear search"
              aria-controls="dep-search"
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
              id="dep-sort"
              noun="environments"
              options={DEPLOY_SORTS}
              value={filter.sort}
              onchange={(e) =>
                change({ sort: e.currentTarget.value as DeploySort })}
            />
          </div>
          <SearchActions clear={{ disabled: !filtered, onclick: clear }} />
        </div>
        <div class="filter-controls" id="filter-controls">
          <FilterGroup label="Status" id="dep-status">
            {#if !status.shared}
              <FilterPill
                pressed={status.pressed("all")}
                onclick={() => change({ status: "all" })}
              >
                All
              </FilterPill>
            {/if}
            {#each DEPLOY_STATES as state (state.id)}
              {#if counts[state.id] > 0 || filter.status === state.id}
                <FilterPill
                  status={PILL_TONES[state.id]}
                  pressed={status.pressed(state.id)}
                  count={counts[state.id]}
                  onclick={() =>
                    status.press(state.id, (id) => change({ status: id }))}
                >
                  {state.label}
                </FilterPill>
              {/if}
            {/each}
          </FilterGroup>
          <span class="filter-group-label bar-label" aria-hidden="true">
            Narrow to
          </span>
          <div class="sheet-field">
            <span class="sheet-field-label" aria-hidden="true">
              Environment
            </span>
            <select
              class="group-select"
              id="dep-environment"
              aria-label="Environment"
              value={filter.environment}
              onchange={(e) => change({ environment: e.currentTarget.value })}
            >
              <option value="">All environments</option>
              {#each environments as option (option.name)}
                <option value={option.name}>
                  {option.name} ({option.count})
                </option>
              {/each}
            </select>
          </div>
          <div class="sheet-field">
            <span class="sheet-field-label" aria-hidden="true">Repository</span>
            <select
              class="group-select"
              id="dep-repository"
              aria-label="Repository"
              value={filter.repo}
              onchange={(e) => change({ repo: e.currentTarget.value })}
            >
              <option value="">All repos</option>
              {#each repos as repo (repo.key)}
                <option value={repo.key}>
                  {repo.fullName}{manyForges
                    ? ` · ${forgeLabelOf(repo.forge)}`
                    : ""} ({repo.count})
                </option>
              {/each}
            </select>
          </div>
        </div>
      </div>
      <FilterSheet />
    {/if}

    {#each notes.banners as banner (banner.key)}
      <div class="mb-banner" role="status">
        <p>
          {banner.text}
          {#if banner.link}<a href={banner.link.href}>
              {banner.link.text}
            </a>.{/if}
        </p>
      </div>
    {/each}

    {#if notes.empty}
      <div class="mb-empty"><p>{notes.empty}</p></div>
    {:else if all.length > 0}
      <EmptyResults
        class="mb-no-match"
        empty={shown.length === 0}
        view={{
          text: sortHides
            ? "“Most behind” lists only environments whose distance is known, and none here is."
            : "No environments match these filters.",
          resets: [
            sortHides
              ? {
                  label: "Sort",
                  reset: "Sort by status",
                  clear: () => change({ sort: "status" }),
                  focus: () => searchBox ?? null,
                }
              : {
                  label: "Filters",
                  reset: "Clear filters",
                  clear,
                  focus: () => searchBox ?? null,
                },
          ],
        }}
      />
    {/if}
    {#if shown.length > 0}
      <ul class="mb-list" aria-label="Environments">
        {#each shown as row (row.key)}
          {const left = $derived(stillOn(row))}
          {const behind = $derived(behindText(row))}
          {const address = $derived(addressOf(row))}
          {const actor = $derived(row.deployment.actor)}
          {const run = $derived(row.deployment.runUrl)}
          {const done = $derived(isApproved(row))}
          {const refusal = $derived(refusalOf(row))}
          {const flow = $derived(approvals.flowOf(row))}
          {const open = $derived(checksOpener(row))}
          {const inDialog = $derived(Boolean(open && httpHref(run ?? "")))}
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
                <a
                  class="mb-repo"
                  href={row.repoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {row.fullName}
                </a>
              </span>
              {#if isStale(row)}
                <span class="mb-chip mb-stale">stale</span>
              {/if}
            </div>
            <div class="mb-commit">
              <p class="mb-subject">
                <button
                  type="button"
                  class="dep-env"
                  aria-label="{row.environment} in {row.fullName}: deployments"
                  aria-haspopup="dialog"
                  onpointerdown={notePress}
                  onclick={(e) =>
                    !dragged(e) &&
                    history?.open({
                      forge: row.forge,
                      fullName: row.fullName,
                      environment: row.environment,
                      repoUrl: row.repoUrl,
                      historyUrl: row.historyUrl,
                      opener: e.currentTarget,
                      fallback: afterHistory,
                    })}
                >
                  {row.environment}
                </button>
              </p>
              <p class="dep-line">
                <RefChip
                  icon={row.version.tag ? "tag" : undefined}
                  text={row.version.text}
                />
                {#if left && "version" in left}
                  <span>still on</span>
                  <RefChip
                    icon={left.version.tag ? "tag" : undefined}
                    text={left.version.text}
                  />
                {:else if left}
                  <span>{left.words}</span>
                {/if}
                {#if behind}<span>{behind}</span>{/if}
                {#if address}
                  <a
                    class="dep-address"
                    href={address.href}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {address.text}<ExternalLinkIcon />
                    <span class="sr-only">(opens in a new tab)</span>
                  </a>
                {/if}
              </p>
              {#if row.failedBefore}
                <p class="dep-failed">
                  {versionOf(row.failedBefore).text}
                  {whenOf(
                    { state: "failed", deployment: row.failedBefore },
                    now,
                  )}
                </p>
              {/if}
              {#if done}
                <p class="dep-why dep-approved" tabindex="-1">
                  Approved. Waiting for {forgeLabelOf(row.forge)} to start it.
                </p>
              {:else if refusal}
                <p class="dep-why">
                  {refusal.text}
                  {#if refusal.href}
                    <a href={refusal.href}>{refusal.link}</a>
                  {/if}
                </p>
              {/if}
              {#if flow}
                <ApprovalAsk
                  {flow}
                  forge={row.forge}
                  repoUrl={row.repoUrl}
                  onyes={(event) => approvals.approve(row, all, event)}
                  oncancel={(event) => approvals.cancel(row, event)}
                />
              {/if}
            </div>
            <div class="mb-who">
              {#if actor}
                <DeployActor forge={row.forge} {actor} />
              {/if}
              {const when = $derived(whenOf(row, now))}
              {#if row.deployment.at}
                <ActivityDate
                  word={when.split(" ")[0]}
                  iso={row.deployment.at}
                  age={when.slice(when.indexOf(" ") + 1)}
                  tip={formatDateTime(row.deployment.at)}
                />
              {:else}
                <span>{when}</span>
              {/if}
            </div>
            <div class="ci-slot mb-status">
              <CiPill
                model={done ? APPROVED_PILL : pillOf(row.state)}
                onopen={open}
              />
            </div>
            <div class="dep-act">
              {#if !done && heldRunOf(row)}
                <button
                  type="button"
                  class="row-action row-action-approve dep-approve"
                  disabled={flow?.sending}
                  onclick={(event) => approvals.ask(row, event)}
                >
                  Approve
                  <span class="sr-only">
                    {row.environment} in {row.fullName}
                  </span>
                </button>
              {:else if !inDialog}
                <!-- The pill's dialog links to the run, so the row need not. -->
                <a
                  class="row-action row-action-outlined"
                  href={run ?? row.historyUrl ?? row.repoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {run ? "Open run" : `Open on ${forgeLabelOf(row.forge)}`}
                  <span class="sr-only">
                    {row.environment} in {row.fullName}
                  </span>
                </a>
              {/if}
            </div>
            <StateRail />
          </li>
        {/each}
      </ul>
    {/if}
    {#each notes.capped as sentence (sentence)}
      <p class="dep-note">{sentence}</p>
    {/each}
  {/if}
</div>

<DeploymentHistoryDialog bind:this={history} {commitHash} />

<style>
  .dep-env {
    appearance: none;
    padding: 0;
    border: 0;
    background: none;
    color: var(--ink);
    font: inherit;
    text-align: left;
    text-decoration: underline;
    cursor: pointer;
  }
  /* The stretched link, as in rows/TitleAndLabels.svelte: the name is the one
     control over the row, and this covers the row so a press anywhere on it is
     a press on the name, with no control nested in another. */
  .dep-env::after {
    content: "";
    position: absolute;
    inset: 0;
    z-index: 1;
  }
  /* The row's other controls stay above that overlay. The approval question is
     one block, so a press between its buttons doesn't open the history. */
  .dep .mb-row :global(:is(a, button:not(.dep-env), .needs-you-ask)) {
    position: relative;
    z-index: 2;
  }
  .dep-address {
    color: var(--accent-text);
  }
  .dep-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    margin: 0;
    font-size: 0.78125rem;
    color: var(--ink-2);
    min-width: 0;
  }
  /* A target of its own, tall enough for a finger. */
  .dep-env,
  .dep-address {
    display: inline-block;
    min-height: 24px;
    overflow-wrap: anywhere;
  }
  .dep-failed {
    margin: 4px 0 0;
    font-size: 0.78125rem;
    font-weight: 600;
    color: var(--critical);
  }
  .dep-why {
    margin: 4px 0 0;
    font-size: 0.78125rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .dep-why a {
    display: inline-block;
    min-height: 24px;
    color: var(--accent-text);
  }
  .dep .mb-who {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    font-size: 0.78125rem;
  }
  .dep-note {
    margin: 12px 0 0;
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .dep-act {
    grid-area: act;
    justify-self: end;
  }
  .dep-act a {
    text-decoration: none;
  }
  .dep .mb-row {
    /* What StateRail needs of its row. */
    position: relative;
    grid-template-columns: minmax(0, 280px) minmax(0, 1fr) 184px 112px 136px;
    grid-template-areas: "repo commit who ci act";
  }
  .dep .mb-row .ci-slot {
    justify-self: start;
  }
  @media (width <= 1103px) {
    .dep .mb-row {
      grid-template-columns: minmax(0, 1fr) auto 136px;
      grid-template-areas:
        "repo ci act"
        "commit ci act"
        "who ci act";
    }
    .dep .mb-row .ci-slot {
      margin-top: 4px;
    }
    .dep .mb-who {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 12px;
    }
  }
  @media (width <= 420px) {
    /* The pill and the button share the first line, so the repository's name
    has the whole width under them. */
    .dep .mb-row {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-areas:
        "ci act"
        "repo repo"
        "commit commit"
        "who who";
    }
    .dep .mb-row .ci-slot {
      align-self: center;
      margin-top: 0;
    }
  }
</style>
