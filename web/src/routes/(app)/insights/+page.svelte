<script lang="ts">
  import type { Schema } from "#lib/data/api.js";
  import { wireClearBox } from "#lib/clear-box.js";
  import { chartHover, openShareLabel, shareLabel } from "#lib/chart-hover.js";
  import { onDestroy, onMount, untrack } from "svelte";
  import { dashboardRead } from "#lib/dashboard-read.svelte.js";
  import ReadFailureAlert from "#lib/ReadFailureAlert.svelte";
  import FirstRefreshStatus from "#lib/FirstRefreshStatus.svelte";
  import ListSkeleton from "#lib/ListSkeleton.svelte";
  import { firstRefresh } from "#lib/first-refresh.svelte.js";
  import { firstRefreshLoading, readPhase } from "#lib/first-refresh.js";
  import * as Filters from "#lib/filters.js";
  import { parsePick } from "#lib/label-filter.js";
  import { forgeIds, forgeLabelOf } from "#lib/forges.js";
  import {
    ClearFiltersButton,
    HeldPicks,
  } from "#lib/features/filters/index.js";
  import FilterGroup from "#lib/FilterGroup.svelte";
  import FilterPill from "#lib/FilterPill.svelte";
  import FilterToggle from "#lib/ui/FilterToggle.svelte";
  import { chartMotion } from "#lib/chart-motion.svelte.js";
  import CountUp from "#lib/CountUp.svelte";
  import {
    ageMotionInput,
    barSize,
    ciMotionInput,
    rankKey,
    rankMotionInput,
  } from "#lib/insights-motion.js";
  import TimeToCloseCard from "#lib/TimeToCloseCard.svelte";
  import BacklogCard from "#lib/BacklogCard.svelte";
  import { readClosedIssues } from "#lib/closed-issues.js";
  import { insightsIssueFilters } from "#lib/insights-filters.js";
  import {
    type ClosedIssue,
    type ClosePeriod,
    DEFAULT_CLOSE_PERIOD,
  } from "#lib/time-to-close.js";
  import ForgeBadge from "#lib/ui/ForgeBadge.svelte";
  import {
    releaseHeldPick as releaseHeldPickWiring,
    setHideDependencyDashboard,
    setSharedControl,
  } from "#lib/filter-wiring.js";
  import { type PickKey, savePick, SharedPicks } from "#lib/shared-picks.js";
  import type { FilterableItem, SharedFilterState } from "#lib/filters.js";
  import AgeChart from "#lib/AgeChart.svelte";
  import {
    bucketAges,
    type ChartScope,
    CI_STATES,
    ciBarOf,
    type Counted,
    countByCi,
    filteredOutNote,
    filterSummary,
    linkName,
    type ListPage,
    listHref,
    rankByRepo,
    splitByList,
  } from "#lib/insights.js";
  import {
    budgetLabel,
    budgetNamed,
    type RateLimitBudget,
  } from "#lib/rate-limit.js";
  import RateLimitGauge from "#lib/RateLimitGauge.svelte";
  import { goToSignIn } from "#lib/data/sign-in.js";

  // A forge may track REST and GraphQL as two independent budgets (#361). The
  // page draws one block for each, in this order, from the forge's list.
  const BUDGET_NAMES: RateLimitBudget["name"][] = ["graphql", "rest"];
  type Forge = Schema<"ForgeHealth">;

  // ---- shared filter state — the same cookie/object app.js reads and
  // writes (via the shared #lib/filters module), not a separate
  // preference store: filtering to a repo here or on the main dashboard
  // is one choice, not two independent ones. Only sharedState.shared
  // (forge/repo/label/author/title) and
  // sharedState.issue.hideDependencyDashboard apply here — created,
  // updated, and CI status are masked out below since each already has
  // its own chart on this page, and group-by never applied to Insights
  // at all (it's a row-layout choice with no equivalent for a chart).
  let sharedState = $state<SharedFilterState>({
    shared: {},
    pr: {},
    issue: { hideDependencyDashboard: "1" },
    view: {},
  });

  // Never lets created/updated leak into a chart just because the main
  // dashboard's own board has a value stored for them — see design.md's
  // "Insights keeps masking fields it doesn't display" decision.
  // The issue board's own rules, minus the Issues-page-only title pattern and
  // references pick, so the charts count what this page says they do.
  function issueFilters(): Record<string, string> {
    return insightsIssueFilters(sharedState.issue);
  }

  function chartFilters(): Record<string, string> {
    // Insights has no Milestone control, so a pick saved on Issues is not applied.
    return { ...sharedState.shared, created: "", updated: "", milestone: "" };
  }

  // Ticks so a gauge turns to "resets within a minute", and past exceeded,
  // without a new snapshot.
  let now = $state(Date.now());
  onMount(() => {
    const timer = setInterval(() => {
      now = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  let lastSnapshot = $state<{
    pullRequests: FilterableItem[];
    issues: FilterableItem[];
    forges: Forge[];
  }>({ pullRequests: [], issues: [], forges: [] });

  // Which budgets each forge reports: the rows of the rate limits chart.
  const limitRows = $derived(
    lastSnapshot.forges
      .map(
        (f) =>
          `${f.forge}:${BUDGET_NAMES.filter((n) => budgetNamed(f, n)).join()}`,
      )
      .join(" "),
  );

  // Until the first read has an answer worth drawing, no chart may say "No
  // open ..." and the counter may not say zero (#3367). The skeleton and the
  // status line follow the Pull requests pattern, including its show delay, so
  // a warm load draws neither.
  const awaiting = $derived(
    readPhase(dashboardRead, firstRefresh.done) === "pending",
  );
  const showSkeleton = $derived(awaiting && firstRefreshLoading(firstRefresh));
  // A failed read with nothing to draw: the chart cards say so instead of
  // claiming a real zero (#3361).
  const readFailedEmpty = $derived(
    dashboardRead.lastError !== null && !dashboardRead.data,
  );

  // How many repositories the forges report, across both (#1325).
  const trackedText = $derived.by(() => {
    if (awaiting) return "Checking tracked repositories...";
    const repos = lastSnapshot.forges.reduce(
      (sum, f) => sum + (f.repoCount || 0),
      0,
    );
    return `${repos} ${repos === 1 ? "repository" : "repositories"} tracked`;
  });

  const prItems = $derived(
    lastSnapshot.pullRequests.filter((item) =>
      Filters.matchesFilters(item, true, chartFilters(), undefined),
    ),
  );
  const issueItems = $derived(
    lastSnapshot.issues.filter((item) =>
      Filters.matchesFilters(item, false, chartFilters(), issueFilters()),
    ),
  );

  // Whether the filters or the forges left a chart empty (#6202). The
  // Dependency Dashboard checkbox is not counted: it is a standing choice.
  const hasIssues = $derived(
    lastSnapshot.issues.some((item) =>
      Filters.matchesFilters(item, false, {}, issueFilters()),
    ),
  );
  const filteredNote = $derived(
    filteredOutNote(
      { total: lastSnapshot.pullRequests.length, shown: prItems.length },
      { total: hasIssues ? 1 : 0, shown: issueItems.length },
    ),
  );
  const noPulls = $derived(
    lastSnapshot.pullRequests.length > 0
      ? "No pull requests match your filters."
      : "No open pull requests.",
  );
  const noIssues = $derived(
    hasIssues ? "No issues match your filters." : "No open issues.",
  );

  // Only what scopes these charts: the list pages' own filters stay.
  function clearFilters() {
    for (const key of ["forge", "repo", "title", "author", "label"])
      setSharedControl(sharedState, key, "");
    if (titleBox) titleBox.value = "";
    updateSharedFilterOptions();
    Filters.saveState(sharedState);
    // The button goes with the note, so focus moves to what it cleared, or on
    // a phone, where that is folded away, to the button that opens it.
    if (phoneQuery().matches) filtersButton?.focus();
    else filterBarEl?.focus();
  }

  // On a phone the controls live behind a Filters button and move into a
  // sheet while it is open, as on the list pages (#6213).
  const PHONE =
    "(width <= 760px), (max-height: 440px) and (orientation: landscape)";
  // A function, since there is no window while the page is prerendered.
  const phoneQuery = () => window.matchMedia(PHONE);
  let filtersCard: HTMLDivElement | undefined = $state();
  let filtersFields: HTMLDivElement | undefined = $state();
  let filtersButton: HTMLButtonElement | undefined = $state();
  let filterSheet: HTMLDialogElement | undefined = $state();
  let filterSheetBody: HTMLDivElement | undefined = $state();
  let sheetOpen = $state(false);
  function openFilterSheet() {
    if (!filterSheet || !filtersFields) return;
    filterSheetBody?.appendChild(filtersFields);
    filterSheet.showModal();
    sheetOpen = true;
  }

  // Escape, the buttons and the backdrop all end here.
  function filterSheetClosed() {
    if (filtersFields) filtersCard?.appendChild(filtersFields);
    sheetOpen = false;
    filtersButton?.focus();
  }

  onMount(() => {
    const query = phoneQuery();
    const widened = () => {
      if (!query.matches && filterSheet?.open) filterSheet.close();
    };
    query.addEventListener("change", widened);
    return () => query.removeEventListener("change", widened);
  });

  const ciCounts = $derived(countByCi(prItems));

  const prRepoRanking = $derived.by(() => rankByRepo(prItems));
  const issueRepoRanking = $derived.by(() => rankByRepo(issueItems));
  const LIST_LABELS: Record<ListPage, string> = {
    "pull-requests": "Pull requests",
    bots: "Bots",
    releases: "Releases",
  };
  function pullsIn(repo: { forge: string; repo: string }) {
    const key = Filters.repoKey(repo.forge, repo.repo);
    return prItems.filter(
      (item) => Filters.repoKey(item.forge, item.repo) === key,
    );
  }
  const prAgeHistogram = $derived.by(() => bucketAges(prItems));
  const issueAgeHistogram = $derived.by(() => bucketAges(issueItems));

  // Time to close (#7420): the closed issues the server keeps, which the
  // page's filters narrow by each issue's own fields like the open ones. A
  // failed read keeps what an earlier one brought.
  let closedRead = $state<{
    state: "loading" | "ready" | "failed";
    items: ClosedIssue[];
    filling: boolean;
    windowDays: number;
  }>({ state: "loading", items: [], filling: false, windowDays: 90 });
  let closePeriod = $state<ClosePeriod>(DEFAULT_CLOSE_PERIOD);
  let closedAsked = 0;
  async function loadClosedIssues() {
    const asked = ++closedAsked;
    const answer = await readClosedIssues((url, init) => fetch(url, init));
    if (asked !== closedAsked) return;
    if (answer.kind === "signed-out") return goToSignIn();
    if (answer.kind === "error") {
      if (closedRead.state !== "ready") closedRead.state = "failed";
      return;
    }
    closedRead = {
      state: "ready",
      items: answer.reply.items,
      filling: answer.reply.filling,
      windowDays: answer.reply.windowDays,
    };
  }
  // Again with each new answer of the dashboard read, so a close that lands, or
  // a first fill that finishes, shows without a reload.
  $effect(() => {
    if (dashboardRead.state === "pending") return;
    void dashboardRead.data?.generatedAt;
    untrack(loadClosedIssues);
  });
  const closedItems = $derived(
    closedRead.items.filter((item) =>
      Filters.matchesFilters(
        { ...item, updatedAt: item.closedAt },
        false,
        chartFilters(),
        issueFilters(),
      ),
    ),
  );

  // What the charts can show, for the filters' own choices (#1427): the pull
  // requests and issues that every other shared filter lets through, and the
  // issues without the Dependency Dashboard while it is hidden.
  function optionPool(excludeKey: Filters.PoolKey) {
    const shared = chartFilters();
    return [
      ...Filters.optionPool(
        lastSnapshot.pullRequests,
        false,
        shared,
        excludeKey,
        undefined,
      ),
      ...Filters.optionPool(
        lastSnapshot.issues,
        false,
        shared,
        excludeKey,
        issueFilters(),
      ),
    ];
  }

  let repoHost: HTMLDivElement | undefined = $state();
  let authorHost: HTMLDivElement | undefined = $state();
  // Each repo's own logo, by forge and name, from the snapshot's repo list.
  let repoLogos = new Map<string, string>();
  let labelHost: HTMLDivElement | undefined = $state();
  const picks = new SharedPicks((key) => repoLogos.get(key));
  let sharedTitleDatalist: HTMLDataListElement | undefined = $state();
  let titleBox: HTMLInputElement | undefined = $state();
  let titleClear: HTMLButtonElement | undefined = $state();
  // Clear button and Escape empty the title box alone (#4144).
  $effect(() =>
    titleBox && titleClear ? wireClearBox(titleBox, titleClear) : undefined,
  );
  let filterBarEl: HTMLDivElement | undefined = $state();
  // Saved picks this page does not offer, said out loud with a way to drop
  // each (#1620).
  let heldList: Filters.HeldPick[] = $state([]);

  // The forge buttons: every forge the API has reported, so a new one needs no
  // edit here. Reading the answer makes the list follow the registry (#3976).
  const forgeList = $derived.by(() => {
    void dashboardRead.data;
    return forgeIds().map((id) => ({ id, label: forgeLabelOf(id) }));
  });

  // What the Forge group draws, kept from the saved pick and the forges in
  // scope (#4273, #4615).
  let forgePick = $state("");
  let forgeOffer = $state<{ hidden: boolean; forges: Set<string> }>({
    hidden: true,
    forges: new Set(),
  });

  // What the controls offer, kept here so the summary follows it.
  let offered = $state.raw<Parameters<typeof filterSummary>[1]>({});

  const summary = $derived(
    filterSummary(
      {
        forge: forgePick ? forgeLabelOf(forgePick) : "",
        repo: parsePick(sharedState.shared.repo),
        author: parsePick(sharedState.shared.author),
        label: parsePick(sharedState.shared.label),
        title: sharedState.shared.title ?? "",
      },
      offered,
    ),
  );

  function pickForge(value: string) {
    setSharedControl(sharedState, "forge", value);
    updateSharedFilterOptions();
    Filters.saveState(sharedState, "forge");
  }

  function releaseHeldPick(pick: Filters.HeldPick) {
    heldList = releaseHeldPickWiring(sharedState, pick);
  }

  // skipTitleSuggestions: set while someone types in the title box, so the
  // suggestion list isn't rebuilt under them (#1427).
  // holdPicks: the page is reconciling its saved picks with what it offers (the
  // first snapshot, the server's copy), so one it does not offer is cleared
  // here only and stays in the saved copy for the page that does (#1620).
  function updateSharedFilterOptions(
    skipTitleSuggestions = false,
    holdPicks = !sharedControlsRestored,
  ) {
    const stalePicks = picks.refresh(
      sharedState,
      (key) => optionPool(key),
      holdPicks,
    );
    offered = {
      repo: picks.repoChoices,
      author: picks.authorChoices,
      label: picks.labelChoices,
    };
    if (!skipTitleSuggestions)
      Filters.populateDatalist(
        sharedTitleDatalist ?? null,
        Filters.distinctValues((item) => item.title, optionPool("")),
      );
    // The Forge filter is offered only while the repos in scope span several
    // forges, and a pick it would leave active out of sight is dropped (#4273).
    const forgeScope = [
      ...Filters.forgeScope(
        lastSnapshot.pullRequests,
        false,
        sharedState.shared,
        undefined,
      ),
      ...Filters.forgeScope(
        lastSnapshot.issues,
        false,
        sharedState.shared,
        issueFilters(),
      ),
    ];
    const staleForge = Filters.staleForgePick(
      forgeScope,
      sharedState.shared.forge ?? "",
      sharedState.shared.repo,
    );
    if (staleForge) {
      sharedState.shared.forge = "";
      syncSharedControlsToState();
    }
    forgeOffer = Filters.offerForges(
      new Set(forgeScope.map((item) => item.forge)),
      sharedState.shared.forge ?? "",
    );
    // A forge pick no pill offers reads as All (#4171).
    forgePick = Filters.effectiveForge(sharedState.shared.forge);
    if (!holdPicks && (stalePicks || staleForge))
      Filters.saveState(sharedState);
    heldList = Filters.heldPicks();
  }

  function syncSharedControlsToState() {
    forgePick = Filters.effectiveForge(sharedState.shared.forge);
    if (!filterBarEl) return;
    filterBarEl
      .querySelectorAll<HTMLInputElement | HTMLSelectElement>(".col-filter")
      .forEach((c) => {
        const col = (c as HTMLElement).dataset.col ?? "";
        const value = sharedState.shared[col];
        if (!value) return;
        if (c instanceof HTMLSelectElement) {
          const option = Array.from(c.options).find(
            (o) => o.value.toLowerCase() === value,
          );
          if (option) c.value = option.value;
        } else {
          c.value = value;
        }
      });
  }

  let sharedControlsRestored = false;

  function applyPicks(key: PickKey, next: string[]) {
    savePick(sharedState, key, next);
    updateSharedFilterOptions();
    Filters.saveState(sharedState);
  }

  function wireFilterBar() {
    picks.mount(
      { label: labelHost, repo: repoHost, author: authorHost },
      applyPicks,
    );
    filterBarEl
      ?.querySelectorAll<HTMLInputElement | HTMLSelectElement>(".col-filter")
      .forEach((c) => {
        const apply = () => {
          const col = (c as HTMLElement).dataset.col ?? "";
          const value = c.value.trim().toLowerCase();
          setSharedControl(sharedState, col, value);
          // Each pick narrows what the others can offer (#1427).
          if (
            col === "forge" ||
            col === "repo" ||
            col === "author" ||
            col === "label"
          )
            updateSharedFilterOptions();
          else if (col === "title") updateSharedFilterOptions(true);
          Filters.saveState(sharedState, col);
        };
        c.addEventListener("input", apply);
        c.addEventListener("change", apply);
      });
  }

  // Matches sharedState's own initial default above — resynced from the
  // real cookie/server value in onMount.
  let hideDependencyDashboard = $state(true);

  // What each count's link takes with it to the list (#6197).
  const scope = $derived<ChartScope>({
    forge: forgePick,
    repo: parsePick(sharedState.shared.repo),
    author: parsePick(sharedState.shared.author),
    label: parsePick(sharedState.shared.label),
    title: sharedState.shared.title ?? "",
    showDependencyDashboard: !hideDependencyDashboard,
  });

  // What was asked for. A new answer under the same key is a live update, a
  // changed key a change the person made (#7423).
  const view = $derived(JSON.stringify(scope));
  const ciMotion = chartMotion(() => ({
    view,
    ...ciMotionInput(ciCounts, prItems.length),
  }));
  const prAgeMotion = chartMotion(() => ({
    view,
    ...ageMotionInput(prAgeHistogram),
  }));
  const issueAgeMotion = chartMotion(() => ({
    view,
    ...ageMotionInput(issueAgeHistogram),
  }));
  const prRankMotion = chartMotion(() => ({
    view,
    ...rankMotionInput(prRepoRanking),
  }));
  const issueRankMotion = chartMotion(() => ({
    view,
    ...rankMotionInput(issueRepoRanking),
  }));

  // The Issues settings (#1630). The server leaves the issues they match out
  // of the snapshot, so this page only stops drawing the checkbox the setting
  // replaces (the page's own saved value stays and comes back) and says how
  // many it hid. Hidden until known, so the checkbox never flashes in.
  let issueSettingsKnown = $state(false);
  let settingsHideDependencyDashboard = $state(false);
  let settingsHiddenIssues = $state(0);

  function toggleHideDependencyDashboard() {
    setHideDependencyDashboard(sharedState, hideDependencyDashboard);
    Filters.saveState(sharedState);
    // What the Dependency Dashboard hides is not worth choosing from (#1427).
    updateSharedFilterOptions();
  }

  let page = -1;
  onDestroy(() => {
    Filters.leavePage(page);
    picks.destroy();
  });

  onMount(() => {
    sharedState = Filters.loadState();
    Filters.releaseAllHeld();
    hideDependencyDashboard = sharedState.issue.hideDependencyDashboard === "1";
    wireFilterBar();

    // #353: the same cross-device reconciliation app.js's own copy of
    // this does — see its comment for the full reasoning. Insights and
    // the main dashboard share the one saved filter state, so this
    // page has to pull it too rather than only ever seeing whatever
    // the cookie already has.
    page = Filters.currentPage();
    Filters.loadStateFromServer().then((got) => {
      if (page !== Filters.currentPage()) return;
      if (got) Filters.applyServerState(sharedState, got);
      if (got && Filters.hasTouched()) Filters.saveState(sharedState);
      hideDependencyDashboard =
        sharedState.issue.hideDependencyDashboard === "1";
      if (sharedControlsRestored) {
        updateSharedFilterOptions(false, true);
        syncSharedControlsToState();
      }
    });
  });

  // The layout makes the one /api/v1/dashboard read; this page follows its
  // answers until one is done (#1801). A failed read shows ReadFailureAlert,
  // so an empty page is not read as a real zero (#3212).
  $effect(() => {
    const { state, data, status } = dashboardRead;
    if (state === "pending") return;
    untrack(() => {
      if (state === "failed") {
        if (status === 401) goToSignIn();
        return;
      }
      if (!data) return;
      settingsHideDependencyDashboard = data.hideDependencyDashboard === true;
      issueSettingsKnown = true;
      settingsHiddenIssues = data.settingsHiddenIssueCount ?? 0;
      lastSnapshot.pullRequests = (data.pullRequests as FilterableItem[]) || [];
      lastSnapshot.issues = (data.issues as FilterableItem[]) || [];
      lastSnapshot.forges = (data.forges as Forge[]) || [];
      repoLogos = new Map(
        (
          (data.repos as Pick<
            Schema<"RepoStatus">,
            "forge" | "fullName" | "logoUrl"
          >[]) || []
        )
          .filter((r) => r.logoUrl)
          .map((r) => [
            Filters.repoKey(r.forge, r.fullName),
            r.logoUrl as string,
          ]),
      );
      updateSharedFilterOptions();
      if (!sharedControlsRestored) {
        sharedControlsRestored = true;
        syncSharedControlsToState();
      }
    });
  });
</script>

{#snippet countLink(
  page: ListPage | "issues",
  count: number,
  counted: Counted,
  step?: string,
)}
  <a
    class="count-link"
    href={listHref(page, scope, counted)}
    aria-label={linkName(count, page, counted)}
    title={linkName(count, page, counted)}
  >
    <CountUp value={count} {step} />
  </a>
{/snippet}

<!-- A count of pull requests spanning several list pages links to each. -->
{#snippet splitLinks(parts: ReturnType<typeof splitByList>, counted: Counted)}
  {#if parts.length > 1}
    <div class="count-split">
      {#each parts as part (part.list)}
        <span>
          <span aria-hidden="true">{LIST_LABELS[part.list]}</span>
          {@render countLink(part.list, part.count, counted)}
        </span>
      {/each}
    </div>
  {/if}
{/snippet}

<svelte:head>
  <title>Insights — Forge Board</title>
  <meta
    name="description"
    content="CI status, busiest repositories, pull request and issue age, and API rate limits across your tracked repositories."
  />
  <style>
    .settings-note {
      margin: 8px 0 0;
      font-size: 0.75rem;
      color: var(--ink-2);
    }
    .settings-note a {
      color: inherit;
      text-decoration: underline;
    }
    .insights-wrap {
      max-width: 1400px;
      margin: 0 auto;
      padding: 28px 0 64px;
    }
    /* Two columns for the charts once there is room for two (#6195). */
    @media (min-width: 1100px) {
      .insights-wrap {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        column-gap: 18px;
      }
      .insights-wrap > * {
        grid-column: 1 / -1;
      }
      .insights-wrap > .half {
        grid-column: auto;
      }
    }
    .insights-header {
      margin-bottom: 22px;
    }
    .insights-header h1 {
      font-size: 1.1875rem;
      margin: 0;
    }
    /* The repo count the dashboard's tiles used to carry (#1325): quiet, since
       it is context for the charts and not something to act on. */
    .insights-tracked {
      margin: 4px 0 0;
      font-size: 0.8125rem;
      color: var(--ink-2);
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 22px 22px 20px;
      margin-bottom: 18px;
    }
    .card h2 {
      font-size: 0.8125rem;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--ink-2);
      margin: 0 0 4px;
    }
    .card .hint {
      font-size: 0.78125rem;
      color: var(--ink-3);
      margin: 0 0 16px;
    }
    .filtered-note {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
    }
    .filtered-note p {
      margin: 0;
      font-size: 0.8125rem;
      color: var(--ink);
    }
    .filtered-note:has(button) {
      margin-bottom: 18px;
    }
    .insights-phone-filters {
      display: none;
    }
    @media (width <= 760px), (max-height: 440px) and (orientation: landscape) {
      .insights-phone-filters {
        display: flex;
        align-items: center;
        gap: 12px;
        margin-bottom: 14px;
      }
      .insights-filter-summary {
        margin: 0;
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        font-size: 0.8125rem;
        color: var(--ink-2);
      }
      .filters-card {
        display: none;
      }
    }
    .empty-state {
      font-size: 0.78125rem;
      color: var(--ink-3);
      margin: 0;
    }

    /* ---- CI status bar chart ---- */
    /* <= 24px thick per the house dataviz mark spec; the two-space gap
       between rows is what separates them, not a border. */
    .ci-bars {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin: 0 0 18px;
    }
    .ci-bar-row {
      display: grid;
      grid-template-columns: 88px 1fr 32px;
      align-items: center;
      gap: 10px;
    }
    .ci-bar-label {
      font-size: 0.78125rem;
      color: var(--ink-2);
    }
    .ci-bar-track {
      height: 16px;
      border-radius: 8px;
      background: var(--surface-sunken);
      overflow: hidden;
    }
    .ci-bar-fill {
      height: 100%;
      border-radius: 8px;
      min-width: 2px;
    }
    .ci-bar-fill.ci-good {
      background: var(--good);
    }
    .ci-bar-fill.ci-critical {
      background: var(--critical);
    }
    .ci-bar-fill.ci-warning {
      background: var(--warning);
    }
    .ci-bar-fill.ci-queued {
      background: var(--queued);
    }
    .ci-bar-fill.ci-neutral {
      background: var(--neutral);
    }
    /* Each count's link, at least 24px each way (#6197). */
    .count-link {
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      min-width: 24px;
      min-height: 24px;
      color: var(--accent-text);
      text-decoration: underline;
      text-decoration-thickness: 1px;
      text-underline-offset: 3px;
    }
    /* Heavier on hover and focus, so the link answers the pointer (#8356). */
    .count-link:hover,
    .count-link:focus-visible {
      text-decoration-thickness: 2px;
    }
    .count-split {
      grid-column: 1 / -1;
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 0 14px;
      font-size: 0.71875rem;
      color: var(--ink-2);
    }
    .count-split a {
      font-family: "IBM Plex Mono", ui-monospace, monospace;
    }
    /* A count going down is wider than its end: it grows leftwards. */
    .ci-count,
    .rank-count {
      --count-left: auto;
    }
    .ci-count {
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      font-size: 0.78125rem;
      color: var(--ink);
      text-align: right;
    }
    /* A thumb needs 44px (#1753). */
    @media (width <= 760px), (max-height: 440px) and (orientation: landscape) {
      .count-link {
        min-width: 44px;
        min-height: 44px;
      }
      .ci-bar-row {
        grid-template-columns: 88px 1fr 44px;
      }
    }

    /* ---- repo ranking (single neutral hue — repo identity rides the
       label, not a color, since a fixed categorical hue order doesn't
       scale past a handful of repos) ---- */
    .rank-columns {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 24px;
    }
    @media (max-width: 560px) {
      .rank-columns {
        grid-template-columns: 1fr;
      }
    }
    .rank-columns h3 {
      font-size: 0.75rem;
      color: var(--ink-3);
      margin: 0 0 10px;
      font-weight: 500;
    }
    .rank-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin: 0 0 8px;
      padding: 0;
      list-style: none;
    }
    .rank-row {
      display: grid;
      grid-template-columns: 1fr 28px;
      align-items: center;
      gap: 8px;
    }
    @media (width <= 760px), (max-height: 440px) and (orientation: landscape) {
      .rank-row {
        grid-template-columns: 1fr 44px;
      }
    }
    .rank-label {
      font-size: 0.78125rem;
      color: var(--ink-2);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .rank-label .forge-badge {
      margin-right: 6px;
    }
    /* The hover label (#7422) takes the name's cell, flush right, so it sits
       left of the count and never leaves the row. The name and count are
       placed outright so the label does not push them to another cell. */
    .rank-row .rank-label {
      grid-area: 1 / 1;
    }
    .rank-row .rank-count {
      grid-area: 1 / 2;
    }
    .rank-row [data-chart-label] {
      position: static;
      grid-area: 1 / 1;
      justify-self: end;
      max-width: 100%;
      transform: none;
    }
    .rank-track {
      grid-column: 1 / -1;
      height: 8px;
      border-radius: 4px;
      background: var(--surface-sunken);
      overflow: hidden;
    }
    .rank-fill {
      height: 100%;
      border-radius: 4px;
      min-width: 2px;
      background: var(--neutral);
    }
    .rank-count {
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      font-size: 0.78125rem;
      color: var(--ink);
      text-align: right;
    }
    .rank-more {
      font-size: 0.71875rem;
      color: var(--ink-3);
      margin: 4px 0 0;
    }

    /* ---- pull request age histogram — one sequential hue, a magnitude
       encoding, not identity ---- */
    .age-bars {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin: 0 0 18px;
    }
    .age-bar-row {
      display: grid;
      grid-template-columns: 88px 1fr 32px;
      align-items: center;
      gap: 10px;
    }
    .age-bar-label {
      font-size: 0.78125rem;
      color: var(--ink-2);
    }
    .age-bar-track {
      height: 16px;
      border-radius: 8px;
      background: var(--surface-sunken);
      overflow: hidden;
    }
    .age-bar-fill {
      height: 100%;
      border-radius: 8px;
      min-width: 2px;
      background: var(--accent);
    }
    .age-count {
      --count-left: auto;
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      font-size: 0.78125rem;
      color: var(--ink);
      text-align: right;
    }

    /* ---- rate-limit headroom — colored by status (how healthy the
       budget is), never by forge identity: --tone-slate/--tone-orange don't
       pass as chart-mark fills (validated against the house dataviz palette
       checker — they were designed as badge text/background, not data
       marks) ---- */
    .rate-limit-row {
      margin: 0 0 18px;
    }
    .rate-limit-row:last-child {
      margin-bottom: 0;
    }
    /* The chart's rows take 10px of padding and the chart gives it back as a
       negative margin, so what sits outside a row takes it too (#7422). */
    #rate-limit-list .rate-limit-forge-name,
    #rate-limit-list .rate-limit-note {
      padding-inline: 10px;
    }
    .rate-limit-forge-name {
      font-size: 0.8125rem;
      font-weight: 600;
      color: var(--ink);
      margin: 0 0 8px;
    }
    .rate-limit-budgets {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
    }
    @media (max-width: 480px) {
      .rate-limit-budgets {
        grid-template-columns: 1fr;
      }
    }

    /* ---- filters — one row above the content it scopes, same as the
       dataviz house rule. .filter-bar and the Forge FilterGroup's pills
       come from style.css, shared with the main dashboard's own filter
       bar. ---- */
    .issue-only-filter {
      margin: 10px 0 0;
    }
  </style>
</svelte:head>

<div class="insights-wrap">
  <div class="insights-header">
    <h1>Insights</h1>
    {#if !(dashboardRead.lastError && !dashboardRead.data)}
      <p class="insights-tracked" id="insights-tracked">{trackedText}</p>
    {/if}
  </div>
  <ReadFailureAlert />
  <FirstRefreshStatus pending={showSkeleton} subject="insights" srOnly />

  <div class="insights-phone-filters">
    <button
      type="button"
      class="filters-trigger"
      aria-haspopup="dialog"
      aria-expanded={sheetOpen}
      aria-controls="insights-filter-sheet"
      bind:this={filtersButton}
      onclick={openFilterSheet}
    >
      Filters
    </button>
    <p class="insights-filter-summary">{summary}</p>
  </div>

  <div class="card filters-card" bind:this={filtersCard}>
    <h2>Filters</h2>
    <div bind:this={filtersFields}>
      <p class="hint">
        Scopes every chart below. Shared with the list pages' filters. The pills
        show no counts: each chart counts its own data.
      </p>

      <div
        class="filter-bar"
        role="search"
        aria-label="Filter Insights charts"
        tabindex="-1"
        bind:this={filterBarEl}
      >
        <!-- Hidden until the snapshot says more than one forge is in scope, so a
             single-forge view never draws it and then takes it away (#4273). -->
        <FilterGroup
          label="Forge"
          id="insights-forge"
          hidden={forgeOffer.hidden}
        >
          <FilterPill
            data-forge-pill=""
            pressed={forgePick === ""}
            onclick={() => pickForge("")}
          >
            All
          </FilterPill>
          {#each forgeList.filter( (f) => forgeOffer.forges.has(f.id) ) as forge (forge.id)}
            <FilterPill
              data-forge-pill={forge.id}
              pressed={forgePick === forge.id}
              onclick={() => pickForge(forge.id)}
            >
              {forge.label}
            </FilterPill>
          {/each}
        </FilterGroup>
        <div id="shared-repo-filter" bind:this={repoHost}></div>
        <span class="search-wrap">
          <input
            class="col-filter filter-field"
            id="insights-title-filter"
            data-col="title"
            type="text"
            maxlength={Filters.MAX_TITLE}
            placeholder="Title"
            aria-label="Filter by title"
            list="shared-title-options"
            autocomplete="off"
            bind:this={titleBox}
          />
          <button
            type="button"
            class="search-clear"
            aria-label="Clear title filter"
            aria-controls="insights-title-filter"
            bind:this={titleClear}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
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
        <datalist id="shared-title-options" bind:this={sharedTitleDatalist}
        ></datalist>
        <div id="shared-author-filter" bind:this={authorHost}></div>
        <div id="shared-label-filter" bind:this={labelHost}></div>
      </div>

      <HeldPicks picks={heldList} onclear={releaseHeldPick} />

      <FilterToggle
        id="issue-hide-dependency-dashboard"
        class="issue-only-filter"
        pressed={hideDependencyDashboard}
        hidden={!issueSettingsKnown || settingsHideDependencyDashboard}
        onclick={() => {
          hideDependencyDashboard = !hideDependencyDashboard;
          toggleHideDependencyDashboard();
        }}
      >
        Hide Dependency Dashboard (issue charts only)
      </FilterToggle>
      {#if settingsHiddenIssues > 0}
        <p class="settings-note" id="issue-settings-note">
          {settingsHiddenIssues} hidden by your settings.
          <a href="/settings.html#issue-settings">Settings</a>
        </p>
      {/if}
    </div>
  </div>

  <!-- A click on the backdrop closes it; Escape is the dialog's own. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
  <dialog
    id="insights-filter-sheet"
    class="filter-sheet"
    aria-labelledby="insights-filter-sheet-title"
    bind:this={filterSheet}
    onclose={filterSheetClosed}
    onclick={(e) => {
      if (e.target === filterSheet) filterSheet?.close();
    }}
  >
    <div class="filter-sheet-head">
      <h2 id="insights-filter-sheet-title">Filters</h2>
      <button
        type="button"
        class="filter-sheet-close dialog-close"
        aria-label="Close filters"
        onclick={() => filterSheet?.close()}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M18 6 6 18" /><path d="M6 6l12 12" />
        </svg>
      </button>
    </div>
    <div class="filter-sheet-body" bind:this={filterSheetBody}></div>
    <div class="filter-sheet-foot">
      <button
        type="button"
        class="filter-sheet-show"
        onclick={() => filterSheet?.close()}
      >
        Done
      </button>
      <!-- The note below is inert while the sheet is open, so say it here. -->
      <span
        class="sr-only"
        id="insights-filter-sheet-status"
        role="status"
        aria-live="polite"
      >
        {sheetOpen ? filteredNote : ""}
      </span>
    </div>
  </dialog>

  <!-- Always in the page, so a screen reader hears the note arrive. -->
  <div class="filtered-note">
    <p role="status">{awaiting ? "" : filteredNote}</p>
    {#if !awaiting && filteredNote}
      <ClearFiltersButton onclick={clearFilters} />
    {/if}
  </div>

  <div class="card half" aria-busy={awaiting ? "true" : undefined}>
    <h2>CI status</h2>
    <p class="hint">
      The combined check result across every currently open pull request, broken
      out by state.
    </p>

    {#if awaiting}
      {#if showSkeleton}<ListSkeleton rows={3} />{/if}
    {:else if readFailedEmpty}
      <p class="empty-state">Data unavailable</p>
    {:else if prItems.length === 0}
      <p class="empty-state" id="ci-status-empty">{noPulls}</p>
    {:else}
      <!-- Each row names itself with its share; the table below says the same
           as a table (#6203). The links stay readable and reachable. -->
      <div
        class="ci-bars"
        id="ci-status-chart"
        role="group"
        aria-label="CI status"
        data-chart
        {@attach chartHover}
      >
        {#each CI_STATES as state (state.key)}
          {@const count = ciCounts[state.key]}
          {@const pct = prItems.length > 0 ? (count / prItems.length) * 100 : 0}
          {@const share = shareLabel(count, prItems.length)}
          {@const parts = splitByList(
            prItems.filter((item) => ciBarOf(item) === state.key),
          )}
          <div
            class="ci-bar-row"
            data-ci-status={state.key}
            data-chart-row
            data-empty={count === 0 ? "" : undefined}
            role="group"
            aria-label={`${state.label}: ${share}`}
          >
            <span class="ci-bar-label" aria-hidden="true">{state.label}</span>
            <div class="ci-bar-track" aria-hidden="true" data-chart-track>
              <div
                class={`ci-bar-fill ${state.className}`}
                data-chart-bar
                style={`width: ${ciMotion.bar(state.key, pct)}%`}
              ></div>
            </div>
            <span
              class="ci-count"
              aria-hidden={parts.length === 1 ? undefined : "true"}
            >
              {#if parts.length === 1}
                {@render countLink(
                  parts[0].list,
                  count,
                  { ci: state.key },
                  ciMotion.text(state.key),
                )}
              {:else}
                <CountUp value={count} step={ciMotion.text(state.key)} />
              {/if}
            </span>
            {@render splitLinks(parts, { ci: state.key })}
            <span data-chart-label aria-hidden="true">{share}</span>
          </div>
        {/each}
      </div>

      <div class="sr-only">
        <table id="ci-status-table">
          <caption class="sr-only">
            CI status counts across open pull requests
          </caption>
          <thead>
            <tr>
              <th scope="col">Status</th>
              <th scope="col">Count</th>
              <th scope="col">Share</th>
            </tr>
          </thead>
          <tbody>
            {#each CI_STATES as state (state.key)}
              <tr>
                <td>{state.label}</td>
                <td class="num">{ciCounts[state.key]}</td>
                <td class="num">
                  {prItems.length > 0
                    ? Math.round((ciCounts[state.key] / prItems.length) * 100)
                    : 0}%
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>

  <div class="card half" aria-busy={awaiting ? "true" : undefined}>
    <h2>Pull request age</h2>
    <p class="hint">
      How long currently open pull requests have been sitting — a stale one
      stands out here instead of just in its own row's timestamp.
    </p>

    {#if awaiting}
      {#if showSkeleton}<ListSkeleton rows={3} />{/if}
    {:else if readFailedEmpty}
      <p class="empty-state">Data unavailable</p>
    {:else if prItems.length === 0}
      <p class="empty-state" id="pr-age-empty">{noPulls}</p>
    {:else}
      <AgeChart
        id="pr-age"
        name="Pull request age"
        caption="Open pull request counts by age"
        counts={prAgeHistogram.counts}
        maxCount={prAgeHistogram.maxCount}
        motion={prAgeMotion}
      />
    {/if}
  </div>

  <div class="card half" aria-busy={awaiting ? "true" : undefined}>
    <h2>Issue age</h2>
    <p class="hint">Same idea as pull request age, for open issues.</p>

    {#if awaiting}
      {#if showSkeleton}<ListSkeleton rows={3} />{/if}
    {:else if readFailedEmpty}
      <p class="empty-state">Data unavailable</p>
    {:else if issueItems.length === 0}
      <p class="empty-state" id="issue-age-empty">{noIssues}</p>
    {:else}
      <AgeChart
        id="issue-age"
        name="Issue age"
        caption="Open issue counts by age"
        counts={issueAgeHistogram.counts}
        maxCount={issueAgeHistogram.maxCount}
        motion={issueAgeMotion}
      />
    {/if}
  </div>

  <TimeToCloseCard
    read={readFailedEmpty ? "failed" : awaiting ? "loading" : closedRead.state}
    issues={closedItems}
    filling={closedRead.filling}
    windowDays={closedRead.windowDays}
    unfiltered={closedRead.items}
    bind:period={closePeriod}
    {now}
    {showSkeleton}
    {view}
  />

  <BacklogCard
    read={readFailedEmpty ? "failed" : awaiting ? "loading" : closedRead.state}
    closed={closedItems}
    open={issueItems}
    filling={closedRead.filling}
    windowDays={closedRead.windowDays}
    unfilteredClosed={closedRead.items}
    unfilteredOpen={lastSnapshot.issues}
    bind:period={closePeriod}
    {now}
    {showSkeleton}
    {view}
  />

  <div class="card half">
    <h2>API rate limits</h2>
    <p class="hint">
      How much of each forge's API budget is left before a refresh starts
      failing. Not every forge reports one.
    </p>

    <!-- Each reported budget is a row; the list is one tab stop (#7422). The
         attachment reads the budgets so a row that appears or goes is picked up. -->
    <div
      id="rate-limit-list"
      role="group"
      aria-label="API rate limits"
      data-chart
      {@attach (list) => {
        void limitRows;
        return chartHover(list);
      }}
    >
      {#each lastSnapshot.forges as f, i (`${f.forge}#${i}`)}
        {@const label = forgeLabelOf(f.forge)}
        <div class="rate-limit-row" data-forge={f.forge}>
          <h3 class="rate-limit-forge-name">{label}</h3>
          <div class="rate-limit-budgets">
            {#each BUDGET_NAMES as name (name)}
              <RateLimitGauge
                kind={budgetLabel(name)}
                budget={budgetNamed(f, name)}
                {now}
                chart
                forge={label}
                limitKind={f.capabilities?.rateLimitKind}
              />
            {/each}
          </div>
        </div>
      {/each}
    </div>
  </div>

  <div class="card" aria-busy={awaiting ? "true" : undefined}>
    <h2>Busiest repos</h2>
    <p class="hint">
      Tracked repos ranked by how many open pull requests and issues they
      currently have — up to the ten busiest of each.
    </p>

    <div class="rank-columns">
      <section aria-labelledby="repo-pr-ranking-heading">
        <h3 id="repo-pr-ranking-heading">Pull requests</h3>
        {#if awaiting}
          {#if showSkeleton}<ListSkeleton rows={3} />{/if}
        {:else if readFailedEmpty}
          <p class="empty-state">Data unavailable</p>
        {:else if prRepoRanking.top.length === 0}
          <p class="empty-state" id="repo-pr-ranking-empty">{noPulls}</p>
        {:else}
          <!-- list-style: none drops list semantics in WebKit without the role. -->
          <ul
            class="rank-list"
            id="repo-pr-ranking"
            role="list"
            aria-labelledby="repo-pr-ranking-heading"
            data-chart
            {@attach chartHover}
          >
            {#each prRepoRanking.top as entry (Filters.repoKey(entry.forge, entry.repo))}
              {@const parts = splitByList(pullsIn(entry))}
              {@const share = openShareLabel(entry.count, prItems.length)}
              <li
                class="rank-row"
                data-repo={entry.repo}
                data-chart-row
                aria-label={`${entry.repo}: ${entry.count}, ${share}`}
              >
                <span class="rank-label" title={entry.repo}>
                  <ForgeBadge forge={entry.forge} />
                  {entry.repo}
                </span>
                <span class="rank-count">
                  {#if parts.length === 1}
                    {@render countLink(
                      parts[0].list,
                      entry.count,
                      { repo: entry },
                      prRankMotion.text(rankKey(entry)),
                    )}
                  {:else}
                    <CountUp
                      value={entry.count}
                      step={prRankMotion.text(rankKey(entry))}
                    />
                  {/if}
                </span>
                {@render splitLinks(parts, { repo: entry })}
                <div class="rank-track" aria-hidden="true">
                  <div
                    class="rank-fill"
                    data-chart-bar
                    style={`width: ${prRankMotion.bar(rankKey(entry), barSize(entry.count, prRepoRanking.maxCount))}%`}
                  ></div>
                </div>
                <span data-chart-label aria-hidden="true">{share}</span>
              </li>
            {/each}
          </ul>
          {#if prRepoRanking.remaining > 0}
            <p class="rank-more" id="repo-pr-ranking-more">
              +{prRepoRanking.remaining} more
            </p>
          {/if}
        {/if}
      </section>
      <section aria-labelledby="repo-issue-ranking-heading">
        <h3 id="repo-issue-ranking-heading">Issues</h3>
        {#if awaiting}
          {#if showSkeleton}<ListSkeleton rows={3} />{/if}
        {:else if readFailedEmpty}
          <p class="empty-state">Data unavailable</p>
        {:else if issueRepoRanking.top.length === 0}
          <p class="empty-state" id="repo-issue-ranking-empty">{noIssues}</p>
        {:else}
          <!-- list-style: none drops list semantics in WebKit without the role. -->
          <ul
            class="rank-list"
            id="repo-issue-ranking"
            role="list"
            aria-labelledby="repo-issue-ranking-heading"
            data-chart
            {@attach chartHover}
          >
            {#each issueRepoRanking.top as entry (Filters.repoKey(entry.forge, entry.repo))}
              {@const share = openShareLabel(entry.count, issueItems.length)}
              <li
                class="rank-row"
                data-repo={entry.repo}
                data-chart-row
                aria-label={`${entry.repo}: ${entry.count}, ${share}`}
              >
                <span class="rank-label" title={entry.repo}>
                  <ForgeBadge forge={entry.forge} />
                  {entry.repo}
                </span>
                <span class="rank-count">
                  {@render countLink(
                    "issues",
                    entry.count,
                    { repo: entry },
                    issueRankMotion.text(rankKey(entry)),
                  )}
                </span>
                <div class="rank-track" aria-hidden="true">
                  <div
                    class="rank-fill"
                    data-chart-bar
                    style={`width: ${issueRankMotion.bar(rankKey(entry), barSize(entry.count, issueRepoRanking.maxCount))}%`}
                  ></div>
                </div>
                <span data-chart-label aria-hidden="true">{share}</span>
              </li>
            {/each}
          </ul>
          {#if issueRepoRanking.remaining > 0}
            <p class="rank-more" id="repo-issue-ranking-more">
              +{issueRepoRanking.remaining} more
            </p>
          {/if}
        {/if}
      </section>
    </div>
  </div>
</div>
