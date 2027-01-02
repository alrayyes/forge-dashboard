<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { choiceGroup } from "#lib/data/shared-choice.js";
  import EmptyResults from "#lib/ui/EmptyResults.svelte";
  import ClearFiltersButton from "#lib/ui/ClearFiltersButton.svelte";
  import { createFilterSheet } from "#lib/ui/filter-sheet.js";
  import FilterSheet from "#lib/ui/FilterSheet.svelte";
  import SortSelect from "#lib/ui/SortSelect.svelte";
  import { dueChip } from "#lib/ui/due-date.js";
  import ListPager from "#lib/ui/ListPager.svelte";
  import FilterGroup from "../../ui/FilterGroup.svelte";
  import FilterPill from "../../FilterPill.svelte";
  import ForgeMark from "../../ForgeMark.svelte";
  import SectionHeader from "../../SectionHeader.svelte";
  import { forgeLabelOf } from "../../data/forges";
  import { followMilestones } from "./milestones-stream";
  import {
    type DueFilter,
    type ListedMilestone,
    type MilestoneFilters,
    type MilestoneSort,
    type StateFilter,
    defaultFilters,
    edgeOf,
    emptyText,
    isDefault,
    milestoneKey as key,
    PAGE_SIZE,
    progressNote,
    searchRanges,
  } from "./milestones-view";
  import { createMilestonesList } from "./milestones-list.svelte.ts";
  import { dayKey, effectiveZone, tickingNow } from "../../time.svelte.ts";
  import AttrChip from "../../ui/AttrChip.svelte";
  import { domSafeId } from "../../data/pull-key";
  import { fitMarkedCuts } from "../../ui/fit-marked-cuts";
  import { createMarkFlash } from "../../ui/mark-flash";
  import { watchRowFits } from "../../ui/row-fit-watch";
  import Marked from "../../ui/Marked.svelte";
  import { openMilestone } from "../../milestone-dialog";
  import MilestoneRowActions from "./MilestoneRowActions.svelte";

  // The Milestones page (#8259): every milestone of every tracked repository,
  // open and closed, 25 to a page as the other overviews have. The server
  // filters, sorts, pages and counts them (#8708): only the page shown is read.

  let filters = $state<MilestoneFilters>(defaultFilters());
  let sort = $state<MilestoneSort>("due");
  let page = $state(1);

  const list = createMilestonesList({
    query: () => ({ filters, sort, page, today }),
    given: (given) => (page = given),
    // The marks flash once the typing pauses, so after their rows are drawn.
    searched: () => flashMarks(),
  });

  const now = $derived(tickingNow());
  const zone = $derived(effectiveZone());
  const today = $derived(dayKey(new Date(now), zone));

  // The first read, and another when the reader's day turns over.
  $effect(() => {
    void today;
    untrack(() => void list.load());
  });
  onMount(() => {
    const read = () =>
      void list.load().then(() => {
        const answered = !list.stale && list.phase !== "signed-out";
        if (answered) stream.answered();
      });
    const stream = followMilestones(read);
    // Forgejo sends no milestone webhook, so a change made there shows only
    // once the list is read: the server marks such a forge as not pushed. A
    // read that failed is tried again as well.
    const timer = setInterval(() => {
      const unpushed = list.shown?.read.forges.some((f) => f.pushed === false);
      if (list.stale || unpushed) read();
    }, 60_000);
    const onVisible = () => {
      if (!document.hidden) read();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stream.stop();
      list.stop();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  });

  // The rows, their figures and the words about them all go by the query they
  // answer, so a pick still on its way never describes the old rows.
  const data = $derived(list.shown?.read);
  const answered = $derived(list.shown?.query.filters ?? filters);
  const rows = $derived<ListedMilestone[]>(data?.milestones ?? []);
  const total = $derived(data?.total ?? 0);
  // Never fewer than the page on screen: closing the only row of the last page
  // holds it there, and the pager is the way back.
  const pages = $derived(
    Math.max(1, data?.page ?? 1, Math.ceil(total / PAGE_SIZE)),
  );
  // A refusal whose row the filters have since left out is said above the list.
  const lost = $derived(
    list.refused && !rows.some((m) => key(m) === list.refused?.key)
      ? list.refused.sentence
      : "",
  );
  const refusalOf = (m: ListedMilestone) =>
    list.refused?.key === key(m) ? list.refused.sentence : "";
  // Read only once the list is ready.
  const counts = $derived(data?.counts);
  const forgeCounts = $derived.by(() => {
    const { all = 0, ...forges } = counts?.forge ?? {};
    return { "": all, ...forges } as Record<string, number>;
  });
  // Every forge set up, with or without milestones: only configuration hides
  // the Forge group (#6171).
  const forgeIds = $derived((data?.forges ?? []).map((f) => f.forge).sort());
  // A group with nothing picked shows the value all its results share. State
  // starts on Open and has no such choice.
  const due = $derived(choiceGroup(filters.due, "any", counts?.due ?? {}));
  const forge = $derived(choiceGroup(filters.forge, "", forgeCounts));
  const unreadable = $derived(
    (data?.forges ?? []).filter((f) => !f.readable).map((f) => f.forge),
  );

  const SORTS = [
    { value: "due", label: "Sorted by Due date" },
    { value: "progress", label: "Sorted by Progress" },
    { value: "updated", label: "Sorted by Recently updated" },
    { value: "repo", label: "Sorted by Repository" },
  ] as const;

  const STATES: { value: StateFilter; label: string }[] = [
    { value: "open", label: "Open" },
    { value: "closed", label: "Closed" },
    { value: "all", label: "All" },
  ];
  const DUES: { value: DueFilter; label: string }[] = [
    { value: "any", label: "Any" },
    { value: "overdue", label: "Overdue" },
    { value: "soon", label: "Next 14 days" },
    { value: "none", label: "No due date" },
  ];

  const flashMarks = createMarkFlash();
  // A description cut before its match shows whole (#8469).
  const fitCuts = (list: HTMLElement) => watchRowFits(list, fitMarkedCuts);
  const marksOf = (text: string) => searchRanges(text, answered.search);

  function pick(change: Partial<MilestoneFilters>) {
    filters = { ...filters, ...change };
    page = 1;
    void list.load();
  }
  // Typing is asked for once it pauses.
  function type(search: string) {
    filters = { ...filters, search };
    page = 1;
    list.loadAfterPause();
  }
  function turnTo(next: number) {
    page = next;
    void list.load();
  }
  function openTitle(m: ListedMilestone, opener: HTMLButtonElement) {
    openMilestone({
      title: m.title,
      targets: [{ forge: m.forge, repo: m.repo, number: m.number }],
      opener,
      openerId: opener.id,
      onOpenIssue,
      onOpenLinked,
    });
  }
  // A click on the row's body is a click on its title. Links, buttons, the
  // row's menu and question, and a text selection keep their own meaning.
  function openFromRow(event: MouseEvent & { currentTarget: HTMLElement }) {
    const target = event.target as HTMLElement;
    if (
      target.closest("a, button, .actions-menu, .mile-ask") ||
      getSelection()?.isCollapsed === false
    )
      return;
    // The dialog closes on a click that reaches the page outside it, and this
    // one is still on its way up.
    event.stopPropagation();
    event.currentTarget
      .querySelector<HTMLButtonElement>("button.mile-title")
      ?.click();
  }
  function clearFilters() {
    filters = defaultFilters();
    page = 1;
    void list.load();
  }

  const stateWord = $derived(
    answered.state === "all" ? "" : `${answered.state} `,
  );
  const noun = $derived(`${stateWord}milestone${total === 1 ? "" : "s"}`);
  const emptyView = $derived({
    text: emptyText(answered),
    resets: [
      {
        label: "Filters",
        reset: "Clear filters",
        clear: clearFilters,
        focus: () => filterBar ?? null,
      },
    ],
  });
  const filtered = $derived(!isDefault(filters));

  // The shared Filters sheet (#828): on a phone, or a short window held
  // sideways, the controls move into it while it is open and apply as they
  // change, as on the list pages (#8417). The bar and the sheet exist only
  // once the list has been read, so the sheet is wired then.
  let sheet: ReturnType<typeof createFilterSheet> | undefined = $state();
  let filterBar: HTMLDivElement | undefined = $state();
  $effect(() => {
    if (list.phase !== "ready") return;
    const made = createFilterSheet();
    sheet = made;
    return () => {
      made.destroy();
      sheet = undefined;
    };
  });

  const activeCount = $derived(
    (filters.state === "open" ? 0 : 1) +
      (filters.due === "any" ? 0 : 1) +
      (filters.forge ? 1 : 0) +
      (filters.search.trim() ? 1 : 0),
  );
  $effect(() => {
    sheet?.render({
      filters: activeCount,
      results: total,
      unfiltered: !filtered,
    });
  });

  // A choice's count and how it is drawn (#7363's rule, as the audit log): All
  // and Any take none, a choice that would leave nothing is dashed and says so.
  function tally(n: number, pressed: boolean, all = false) {
    if (all) return {};
    if (n > 0) return { count: n };
    return {
      count: pressed ? undefined : 0,
      noMatch: true,
    };
  }
  const ruledOut = (n: number, pressed: boolean) => pressed && n === 0;

  // The dialog's issues and pull requests open on their own pages from here:
  // this page has no pop-ups of its own.
  const onOpenIssue = (item: { forge: string; repo: string; number: number }) =>
    location.assign(
      `/issues.html?issue=${encodeURIComponent(item.forge)}/${item.repo}/${item.number}`,
    );
  const onOpenLinked = (pr: { pageUrl: string }) => location.assign(pr.pageUrl);
</script>

<div class="milestones">
  {#if list.phase === "loading"}
    <p class="note" role="status">Reading milestones…</p>
  {:else if list.phase === "signed-out"}
    <p class="note">
      Sign in to read the milestones. <a
        href="/login.html?next=%2Fmilestones.html"
      >
        Sign in
      </a>
    </p>
  {:else if list.phase === "error"}
    <p class="note error" role="alert">{list.message}</p>
  {:else if counts}
    <p class="mile-done" role="status">{list.done}</p>
    {#if lost}
      <p class="mile-lost" role="alert">{lost}</p>
    {/if}
    <section class="board">
      <SectionHeader heading="Milestones" class="milestones-head">
        {#snippet controls()}
          <p class="result-count" id="milestones-count">
            <strong>{total}</strong>
            {noun}
          </p>
          <div class="board-sorting">
            <SortSelect
              id="milestones-sort"
              noun="milestones"
              options={SORTS}
              value={sort}
              onchange={(event) => {
                sort = event.currentTarget.value as MilestoneSort;
                turnTo(1);
              }}
            />
          </div>
        {/snippet}
      </SectionHeader>

      <div
        class="filter-bar"
        role="search"
        aria-label="Filter milestones"
        tabindex="-1"
        bind:this={filterBar}
      >
        <div class="filter-controls" id="filter-controls">
          <FilterGroup label="State" id="milestones-state">
            {#each STATES as option (option.value)}
              {const n = $derived(counts.state[option.value])}
              {const pressed = $derived(filters.state === option.value)}
              <FilterPill
                {pressed}
                onclick={() => pick({ state: option.value })}
                {...tally(n, pressed, option.value === "all")}
              >
                {option.label}
                {#if option.value !== "all" && ruledOut(n, pressed)}
                  {@render nothing()}
                {/if}
              </FilterPill>
            {/each}
          </FilterGroup>
          <FilterGroup label="Due" id="milestones-due">
            {#each DUES as option (option.value)}
              {const n = $derived(counts.due[option.value])}
              {const pressed = $derived(due.pressed(option.value))}
              <FilterPill
                {pressed}
                hidden={option.value === "any" && due.shared !== undefined}
                onclick={() => due.press(option.value, (v) => pick({ due: v }))}
                {...tally(n, pressed, option.value === "any")}
              >
                {option.label}
                {#if option.value !== "any" && ruledOut(n, pressed)}
                  {@render nothing()}
                {/if}
              </FilterPill>
            {/each}
          </FilterGroup>
          {#if forgeIds.length > 1}
            <FilterGroup label="Forge" id="milestones-forge">
              <FilterPill
                pressed={forge.pressed("")}
                hidden={forge.shared !== undefined}
                onclick={() => pick({ forge: "" })}
              >
                All
              </FilterPill>
              {#each forgeIds as id (id)}
                {const n = $derived(forgeCounts[id] ?? 0)}
                {const pressed = $derived(forge.pressed(id))}
                <FilterPill
                  forge={id}
                  {pressed}
                  onclick={() => forge.press(id, (v) => pick({ forge: v }))}
                  {...tally(n, pressed)}
                >
                  {forgeLabelOf(id)}
                  {#if ruledOut(n, pressed)}
                    {@render nothing()}
                  {/if}
                </FilterPill>
              {/each}
            </FilterGroup>
          {/if}
          <FilterGroup label="Search" id="milestones-search-group" multiple>
            <span class="search-wrap">
              <input
                type="search"
                class="col-filter filter-field"
                id="milestones-search"
                aria-label="Search milestones"
                placeholder="Milestones, repos, descriptions"
                autocomplete="off"
                value={filters.search}
                oninput={(event) => {
                  type(event.currentTarget.value);
                }}
              />
              <button
                type="button"
                class="search-clear"
                aria-label="Clear search"
                onclick={() => {
                  pick({ search: "" });
                  document.getElementById("milestones-search")?.focus();
                }}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  aria-hidden="true"
                >
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </span>
          </FilterGroup>
        </div>
        <div class="result-bar" id="result-bar">
          <button
            type="button"
            class="filters-trigger"
            id="filters-button"
            aria-haspopup="dialog"
            aria-controls="filter-sheet"
            aria-expanded="false"
          >
            Filters
          </button>
          <ClearFiltersButton
            id="clear-filters-button"
            disabled={!filtered}
            onclick={clearFilters}
          />
        </div>
      </div>
      <FilterSheet />

      {#if list.message}
        <p class="note error" role="alert">{list.message}</p>
      {/if}
      {#if unreadable.length > 0}
        <p class="note" role="status">
          Couldn’t read milestones from {unreadable
            .map(forgeLabelOf)
            .join(", ")}. The rest are shown.
        </p>
      {/if}
      {#if data?.filling}
        <p class="note" role="status">
          Still reading milestones from your repositories. More may appear.
        </p>
      {/if}

      {#if data?.all === 0}
        <p class="blank">
          No milestones yet. They appear here once a tracked repository has one.
        </p>
      {:else}
        <!-- A row just closed can be all there is to show. -->
        <EmptyResults empty={rows.length === 0} view={emptyView} />
        {#if rows.length > 0}
          <ul class="mile-list" {@attach fitCuts}>
            {#each rows as m (key(m))}
              {const due = $derived(
                m.state === "closed" ? null : dueChip(m.dueOn, now, zone),
              )}
              {const note = $derived(progressNote(m))}
              {const countsId = $derived(
                `milestone-counts-${domSafeId(key(m))}`,
              )}
              <!-- The row is a pointer shortcut to its title, so it is no
                   control of its own to a keyboard or screen reader. A click
                   on its link, its Close or Reopen control, its question or
                   selected text keeps that meaning. -->
              <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
              <li
                class="mile-row"
                data-edge={edgeOf(m, today)}
                onclick={openFromRow}
              >
                <div class="mile-text">
                  <button
                    type="button"
                    class="mile-title"
                    id="milestone-title-{domSafeId(key(m))}"
                    aria-haspopup="dialog"
                    aria-describedby={countsId}
                    onclick={(event) => openTitle(m, event.currentTarget)}
                  >
                    <Marked text={m.title} ranges={marksOf(m.title)} />
                  </button>
                  <div class="mile-line">
                    <span class="mile-repo">
                      <ForgeMark
                        forge={m.forge}
                        label={forgeLabelOf(m.forge)}
                      />
                      <a href={m.url} class="repo-link">
                        <Marked text={m.repo} ranges={marksOf(m.repo)} />
                      </a>
                    </span>
                    {#if m.state === "closed"}
                      <span class="mile-closed">Closed</span>
                    {:else if due}
                      <AttrChip
                        name={due.overdue ? "due overdue" : "due"}
                        label={due.label}
                        icon="calendar"
                      />
                    {:else if !m.dueOn}
                      <span class="no-due">No due date</span>
                    {/if}
                  </div>
                  {#if m.description}
                    <p class="mile-desc">
                      <Marked
                        text={m.description}
                        ranges={marksOf(m.description)}
                      />
                    </p>
                  {/if}
                </div>
                <MilestoneRowActions
                  {m}
                  hold={list.hold}
                  forget={list.forget}
                  refusal={refusalOf(m)}
                >
                  <div class="mile-progress">
                    <p
                      class={["mile-counts", { done: note.done }]}
                      id={countsId}
                    >
                      <span>{note.closed}</span>
                      {#if note.open}
                        <span>{note.open}</span>
                      {/if}
                    </p>
                    <div class="milestone-meter" aria-hidden="true">
                      <span style:width="{note.percent}%"></span>
                    </div>
                  </div>
                </MilestoneRowActions>
              </li>
            {/each}
          </ul>
          <div class="pagination">
            <div class="pagination-pages">
              <ListPager page={data?.page ?? 1} {pages} onpage={turnTo} />
            </div>
          </div>
        {/if}
      {/if}
    </section>
  {/if}
</div>

{#snippet nothing()}
  <span class="filter-pill-nothing">matches nothing</span>
{/snippet}

<style>
  .milestones {
    max-width: 72rem;
    margin: 0 auto;
    padding: 1rem;
  }
  .note,
  .blank {
    margin: 0;
    padding: 0.75rem 1rem;
    color: var(--ink-2);
  }
  .note.error {
    color: var(--warning);
    background: var(--warning-bg);
  }
  .mile-done {
    margin: 0;
    padding: 0 0 0.75rem;
    color: var(--ink);
    font-size: 0.8125rem;
  }
  .mile-done:empty {
    padding: 0;
  }
  .mile-lost {
    margin: 0;
    padding: 0 0 0.75rem;
    color: var(--critical);
    font-size: 0.8125rem;
    overflow-wrap: anywhere;
  }
  /* The card clips to its corners, which would cut the last row's menu off.
     Lifted only while one is open, as for a locked button's reason (#6408). */
  section.board:has(:global(.actions-menu-list)) {
    overflow: visible;
    min-width: 0;
  }
  .mile-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  /* The left edge says what to look at first: amber when overdue, green when
     done, teal while open, grey when there is nothing to do. The words carry
     it too, so colour is never alone. Progress has a column of one width, so
     rows compare. */
  .mile-row {
    display: grid;
    position: relative;
    grid-template-columns: minmax(0, 1fr) 220px;
    grid-template-rows: auto 1fr;
    align-items: start;
    column-gap: 24px;
    padding: 12px 16px 12px 13px;
    border-left: 3px solid var(--accent);
    border-bottom: 1px solid var(--border);
    min-width: 0;
    cursor: pointer;
  }
  .mile-row[data-edge="overdue"] {
    border-left-color: var(--warning);
  }
  .mile-row[data-edge="done"] {
    border-left-color: var(--good);
  }
  .mile-row[data-edge="closed"],
  .mile-row[data-edge="empty"] {
    border-left-color: var(--border-strong);
  }
  .mile-row:hover,
  .mile-row:has(.mile-title:focus-visible) {
    background: var(--surface-sunken);
  }
  .mile-row:last-child {
    border-bottom: 0;
  }
  .mile-text {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .mile-title {
    align-self: flex-start;
    max-width: 100%;
    border: 0;
    padding: 0;
    background: none;
    color: var(--ink);
    font: inherit;
    font-size: 0.9375rem;
    font-weight: 600;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .mile-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    min-width: 0;
  }
  .mile-repo {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .repo-link {
    color: var(--ink-2);
    font-size: 0.8125rem;
    text-decoration: underline;
  }
  .no-due {
    color: var(--ink-3);
    font-size: 0.8125rem;
  }
  .mile-counts {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    margin: 0;
    color: var(--ink-2);
    font-size: 0.8125rem;
    font-variant-numeric: tabular-nums;
  }
  .mile-counts.done {
    font-weight: 600;
    color: var(--ink);
  }
  .mile-closed {
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    padding: 1px 8px;
    font-size: 0.75rem;
    font-weight: 700;
    color: var(--ink-2);
  }
  .mile-desc {
    margin: 0;
    color: var(--ink-2);
    font-size: 0.8125rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mile-desc:global([data-open-cut]) {
    display: block;
    overflow: visible;
    white-space: normal;
    -webkit-line-clamp: none;
    line-clamp: none;
  }
  @media (width <= 760px) {
    .milestones {
      padding: 0.5rem;
    }
    .mile-row {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: none;
    }
    /* Room for the ⋯ button in the top right. */
    .mile-row:has(:global(.actions-menu)) :is(.mile-title, .mile-line) {
      margin-right: 48px;
    }
    /* A 44px box that moves nothing: the margin gives back the padding. The
       repository link comes later, so it stays on top where they overlap. */
    .mile-title {
      min-height: var(--tap, 44px);
      padding-block: 10px;
      margin-block: -10px;
    }
    .repo-link {
      display: inline-flex;
      align-items: center;
      min-height: var(--tap, 44px);
    }
    .mile-desc {
      white-space: normal;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      -webkit-box-orient: vertical;
    }
  }
</style>
