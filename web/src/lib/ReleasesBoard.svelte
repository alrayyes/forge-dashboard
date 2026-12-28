<script lang="ts">
  import { onMount, type Snippet, untrack } from "svelte";
  import {
    ClearFiltersButton,
    createFilterSheet,
    EmptyResults,
    FilterSheet,
    SortSelect,
  } from "#lib/features/filters/index.js";
  import { ListPager, relativeTime } from "#lib/features/rows/index.js";
  import { focusTitleSearchOnSlash } from "#lib/title-search-shortcut.js";
  import type { Schema } from "./data/api.js";
  import { domSafeId } from "./data/pull-key";
  import { modalDialogOpen } from "./ui/dom.js";
  import FilterGroup from "./FilterGroup.svelte";
  import FilterPill from "./FilterPill.svelte";
  import ForgeMark from "./ForgeMark.svelte";
  import { forgeLabelOf } from "./forges";
  import ListSkeleton from "./ListSkeleton.svelte";
  import LoadFailureActions from "./LoadFailureActions.svelte";
  import { openRelease } from "./release-dialog";
  import { releasePackages } from "./release-packages.svelte";
  import { createReleasesList } from "./releases-list.svelte";
  import { releasesState } from "./releases-state.svelte";
  import {
    activeCount,
    addressQuery,
    AGES,
    defaultFilters,
    filtersFromAddress,
    isFiltered,
    linkNote,
    publishedShown as showsPublished,
    PAGE_SIZES,
    type ReleaseFilters,
    type ReleaseSort,
    splitRepository,
    waitingMatches,
    waitingShown,
  } from "./releases-view";
  import SectionHeader from "./SectionHeader.svelte";
  import { formatDateTime, tickingNow } from "./time.svelte";
  import ActivityDate from "./ui/ActivityDate.svelte";
  import { createPointerHold } from "./ui/pointer-hold.js";

  // The Releases page (#8065): the open release pull requests, which the pull
  // request board draws into `waiting`, above the releases already published,
  // which the server filters, sorts, pages and counts.

  let {
    waiting,
    actions,
    waitingPending,
    onfilters,
    paused,
  }: {
    waiting: Snippet;
    actions: Snippet;
    /** The first refresh of the pull requests has not finished. */
    waitingPending: boolean;
    /** The filters changed: the open release pull requests are drawn again. */
    onfilters: () => void;
    /** The Live updates switch is off. */
    paused: boolean;
  } = $props();

  let sort = $state<ReleaseSort>("newest");
  let page = $state(1);
  let perPage = $state(25);
  // Why the choice just pressed was not applied.
  let why = $state("");

  const filters = $derived(releasesState.filters);
  const list = createReleasesList({
    query: () => ({
      filters: releasesState.filters,
      sort,
      page,
      perPage,
      now: Date.now(),
    }),
    given: (given) => (page = given),
  });

  // What the page reads on its own waits, as the pull request rows do, while
  // Live updates is off or the list is in use.
  let publishedList: HTMLDivElement | undefined = $state();
  let pointer: ReturnType<typeof createPointerHold> | undefined;
  let stale = false;
  const held = () =>
    paused ||
    modalDialogOpen() ||
    Boolean(pointer?.restsOnList()) ||
    Boolean(
      pointer?.movedByKeyboard() &&
      publishedList?.contains(document.activeElement),
    );
  function reread() {
    stale = held();
    if (!stale) void list.load({ held, dropped: () => (stale = true) });
  }
  const settle = () => {
    if (stale) reread();
  };
  // The focus has moved on only after the event that says it left.
  const settleSoon = () => void setTimeout(settle);
  $effect(() => {
    if (!paused) untrack(settle);
  });
  $effect(() => {
    const element = publishedList;
    if (!element) return;
    const made = createPointerHold({
      lists: [element],
      toasts: null,
      settle,
    });
    pointer = made;
    element.addEventListener("focusout", settleSoon);
    return () => {
      made.stop();
      pointer = undefined;
      element.removeEventListener("focusout", settleSoon);
    };
  });

  onMount(() => {
    const arrived = filtersFromAddress(location.search);
    releasesState.filters = arrived.filters;
    sort = arrived.sort;
    onfilters();
    void list.load();
    // A release that was polled, not delivered, is announced by nothing.
    const onVisible = () => {
      if (!document.hidden) reread();
    };
    const timer = setInterval(onVisible, 60_000);
    const stopRefreshed = releasesState.onRefreshed(() => {
      stale = false;
      void list.load();
    });
    const stopChanged = releasePackages.changed(reread);
    const stopSlash = focusTitleSearchOnSlash(document, searchBox ?? null);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      list.stop();
      clearInterval(timer);
      stopChanged();
      stopRefreshed();
      stopSlash();
      document.removeEventListener("visibilitychange", onVisible);
    };
  });

  const reply = $derived(list.shown?.reply);
  const rows = $derived(reply?.releases ?? []);
  const pages = $derived(
    reply ? Math.max(1, Math.ceil(reply.total / reply.perPage)) : 1,
  );
  const publishedShown = $derived(showsPublished(filters));

  const matching = (change: Partial<ReleaseFilters> = {}) =>
    releasesState.waiting.filter((row) =>
      waitingMatches(row, { ...filters, ...change }),
    ).length;
  const matched = $derived(matching());
  // A filter that leaves no open one takes the section with it; none open at
  // all is for the section to say.
  const waitingHidden = $derived(
    !waitingShown(filters) ||
      (matched === 0 && releasesState.waiting.length > 0),
  );
  const total = $derived(matched + (publishedShown ? (reply?.total ?? 0) : 0));
  const unfiltered = $derived(releasesState.waiting.length + (reply?.all ?? 0));
  const filtered = $derived(isFiltered(filters));
  const noun = $derived(
    (filtered ? unfiltered : total) === 1 ? "release" : "releases",
  );

  // Open release pull requests count towards their forge, published ones too.
  const forgeCount = (forge: Schema<"Forge">) =>
    (publishedShown ? (reply?.counts[forge] ?? 0) : 0) + matching({ forge });
  const unreadable = $derived((reply?.forges ?? []).filter((f) => !f.readable));
  const repositories = $derived(reply?.counts.repositories ?? []);

  function apply(next: ReleaseFilters) {
    releasesState.filters = next;
    page = 1;
    why = "";
    onfilters();
    writeAddress();
  }
  function pick(change: Partial<ReleaseFilters>) {
    apply({ ...releasesState.filters, ...change });
    void list.load();
  }
  // Typing is asked for once it pauses.
  function type(search: string) {
    apply({ ...releasesState.filters, search });
    list.loadAfterPause();
  }
  function writeAddress() {
    const query = addressQuery(releasesState.filters, sort);
    history.replaceState(
      history.state,
      "",
      `${location.pathname}${query}${location.hash}`,
    );
  }
  // A choice that would leave nothing is not applied: it says why instead.
  function choose(
    n: number,
    change: Partial<ReleaseFilters>,
    what: string,
    pressed: boolean,
  ) {
    if (pressed) return;
    if (n === 0) {
      why = `No ${what} matches the other filters.`;
      return;
    }
    pick(change);
  }
  function turnTo(next: number) {
    page = next;
    void list.load();
  }
  function clearFilters() {
    apply(defaultFilters());
    void list.load();
  }

  const tally = (n: number, pressed: boolean) =>
    n > 0
      ? { count: n }
      : { count: pressed ? undefined : 0, noMatch: true as const };

  const SORTS = [
    { value: "newest", label: "Sorted by Newest" },
    { value: "repository", label: "Sorted by Repository" },
  ] as const;

  const statuses = $derived([
    {
      value: "waiting" as const,
      label: "Waiting to ship",
      what: "open release pull request",
      n: matching({ status: "waiting" }),
    },
    {
      value: "published" as const,
      label: "Published",
      what: "published release",
      n: filters.link ? 0 : (reply?.counts.published ?? 0),
    },
    {
      value: "prerelease" as const,
      label: "Pre-release",
      what: "pre-release",
      n: filters.link ? 0 : (reply?.counts.prerelease ?? 0),
    },
  ]);
  const latest = $derived(publishedShown ? (reply?.counts.latest ?? 0) : 0);

  const emptyView = $derived({
    text: "No release matches these filters.",
    resets: (
      [
        ["Search", "Clear search", { search: "" }, filters.search.trim()],
        ["Status", "All statuses", { status: "all" }, filters.status !== "all"],
        ["Forge", "All forges", { forge: "" }, filters.forge],
        [
          "Versions",
          "All versions",
          { versions: "all" },
          filters.versions !== "all",
        ],
        ["Repository", "All repos", { repository: "" }, filters.repository],
        ["Published", "Any publish date", { published: "" }, filters.published],
        ["Link", "Show all releases", { link: "" }, filters.link],
      ] as const
    )
      .filter(([, , , set]) => set)
      .map(([label, reset, change]) => ({
        label,
        reset,
        clear: () => pick(change),
        focus: () => filterBar ?? null,
      })),
  });

  const failure = $derived(
    `Could not load the releases: ${list.message.replace(/\.$/, "")}.`,
  );

  let filterBar: HTMLDivElement | undefined = $state();
  let searchBox: HTMLInputElement | undefined = $state();
  let sheet: ReturnType<typeof createFilterSheet> | undefined = $state();
  $effect(() => {
    const made = createFilterSheet();
    sheet = made;
    return made.destroy;
  });
  $effect(() => {
    sheet?.render({
      filters: activeCount(filters),
      results: reply ? total : null,
      unfiltered: !filtered,
    });
  });

  type Release = (typeof rows)[number];
  const idOf = (r: Release) =>
    `release-${domSafeId(`${r.forge}/${r.repo}/${r.tag}`)}`;
  const age = (iso: string) => {
    void tickingNow();
    return relativeTime(iso);
  };
  // A click on the row's body is a click on its title. Controls and a text
  // selection keep their own meaning.
  function openFromRow(event: MouseEvent & { currentTarget: HTMLElement }) {
    const target = event.target as HTMLElement;
    if (
      target.closest("a, button, .when-tip-host") ||
      getSelection()?.isCollapsed === false
    )
      return;
    // The dialog closes on a click that reaches the page outside it, and this
    // one is still on its way up.
    event.stopPropagation();
    event.currentTarget
      .querySelector<HTMLButtonElement>("button.release-tag")
      ?.click();
  }
</script>

<section class="board" aria-label="Releases">
  <SectionHeader heading="Releases">
    {#snippet controls()}
      {#if reply}
        <p class="result-count" id="releases-count">
          <strong>{total}</strong>
          {filtered ? `of ${unfiltered} ` : ""}{noun}
        </p>
      {/if}
      <div class="board-sorting">
        <SortSelect
          id="releases-sort"
          noun="releases"
          options={SORTS}
          value={sort}
          onchange={(event) => {
            sort = event.currentTarget.value as ReleaseSort;
            writeAddress();
            turnTo(1);
          }}
        />
      </div>
      {@render actions()}
    {/snippet}
  </SectionHeader>

  <div
    class="filter-bar folds"
    data-own-filters
    role="search"
    aria-label="Filter releases"
    tabindex="-1"
    bind:this={filterBar}
  >
    <div class="filter-bar-top">
      <span class="filter-group-label bar-label" aria-hidden="true">
        Search
      </span>
      <span class="search-wrap">
        <input
          type="search"
          class="col-filter filter-field"
          id="releases-search"
          aria-label="Search releases"
          placeholder="Repo, version or title"
          autocomplete="off"
          value={filters.search}
          bind:this={searchBox}
          oninput={(event) => type(event.currentTarget.value)}
        />
        <button
          type="button"
          class="search-clear"
          aria-label="Clear search"
          onclick={() => {
            pick({ search: "" });
            searchBox?.focus();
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
        <kbd class="search-hint" aria-hidden="true">/</kbd>
      </span>
      <div class="search-actions">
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
    <div class="filter-controls" id="filter-controls">
      <FilterGroup label="Status" id="releases-status">
        <FilterPill
          pressed={filters.status === "all"}
          onclick={() => pick({ status: "all" })}
        >
          All
        </FilterPill>
        {#each statuses as option (option.value)}
          {const pressed = $derived(filters.status === option.value)}
          <FilterPill
            {pressed}
            {...tally(option.n, pressed)}
            onclick={() =>
              choose(option.n, { status: option.value }, option.what, pressed)}
          >
            {option.label}
          </FilterPill>
        {/each}
      </FilterGroup>
      {#if (reply?.forges.length ?? 0) > 1}
        <FilterGroup label="Forge" id="releases-forge">
          <FilterPill
            pressed={filters.forge === ""}
            onclick={() => pick({ forge: "" })}
          >
            All
          </FilterPill>
          {#each reply?.forges ?? [] as { forge } (forge)}
            {const n = $derived(forgeCount(forge))}
            {const pressed = $derived(filters.forge === forge)}
            <FilterPill
              {forge}
              {pressed}
              {...tally(n, pressed)}
              onclick={() =>
                choose(n, { forge }, `${forgeLabelOf(forge)} release`, pressed)}
            >
              {forgeLabelOf(forge)}
            </FilterPill>
          {/each}
        </FilterGroup>
      {/if}
      <FilterGroup label="Versions" id="releases-versions">
        <FilterPill
          pressed={filters.versions === "all"}
          onclick={() => pick({ versions: "all" })}
        >
          All
        </FilterPill>
        <FilterPill
          pressed={filters.versions === "latest"}
          {...tally(latest, filters.versions === "latest")}
          onclick={() =>
            choose(
              latest,
              { versions: "latest" },
              "latest release",
              filters.versions === "latest",
            )}
        >
          Latest only
        </FilterPill>
      </FilterGroup>
      <FilterGroup label="Narrow to" id="releases-narrow" multiple>
        <select
          class="group-select"
          id="releases-repository"
          aria-label="Repository"
          value={filters.repository}
          onchange={(event) => pick({ repository: event.currentTarget.value })}
        >
          <option value="">All repos</option>
          {#if filters.repository && !repositories.some((r) => `${r.forge}:${r.repo}` === filters.repository)}
            <option value={filters.repository}>
              {splitRepository(filters.repository).repo} (0)
            </option>
          {/if}
          {#each repositories as r (`${r.forge}:${r.repo}`)}
            <option value="{r.forge}:{r.repo}">
              {r.repo} · {forgeLabelOf(r.forge)} ({r.count})
            </option>
          {/each}
        </select>
        <select
          class="group-select"
          id="releases-published"
          aria-label="Published"
          value={filters.published}
          onchange={(event) => pick({ published: event.currentTarget.value })}
        >
          <option value="">Any publish date</option>
          {#each AGES as [minutes, label] (minutes)}
            <option value={minutes}>{label}</option>
          {/each}
        </select>
      </FilterGroup>
      <p class="filter-note" role="status">{why}</p>
    </div>
  </div>
  <FilterSheet />

  {#if filters.link}
    <p class="note releases-link">
      From your link: {linkNote(filters.link)}. Only release pull requests
      waiting to ship match these.
    </p>
    <!-- With no published list, this is where an empty page says so. -->
    <EmptyResults
      empty={!waitingPending && !!reply && total === 0}
      view={emptyView}
    />
  {/if}

  <div class="releases-waiting" hidden={!waitingPending && waitingHidden}>
    <h2>
      Waiting to ship
      {#if !waitingPending}<span class="section-count">{matched}</span>{/if}
    </h2>
    {@render waiting()}
  </div>

  {#if publishedShown}
    <div class="releases-published" bind:this={publishedList}>
      <h2>
        Published
        {#if reply}<span class="section-count">{reply.total}</span>{/if}
      </h2>
      {#if list.phase === "loading"}
        <p class="note" role="status">Loading published releases…</p>
        <ListSkeleton />
      {:else if list.phase === "signed-out"}
        <p class="note">
          Sign in to read the releases.
          <a href="/login.html?next=%2Freleases.html">Sign in</a>
        </p>
      {:else if list.phase === "error"}
        <div class="releases-failed" role="alert">
          <p>{failure}</p>
          <LoadFailureActions failure={{ error: failure }}>
            {#snippet retry()}
              <button
                type="button"
                class="row-action row-action-outlined releases-retry"
                onclick={() => void list.load()}
              >
                Retry
              </button>
            {/snippet}
          </LoadFailureActions>
        </div>
      {:else if reply}
        {#if list.message}
          <p class="note error" role="alert">{failure}</p>
        {/if}
        {#each unreadable as f (f.forge)}
          <p class="note releases-unreadable" role="status">
            {forgeLabelOf(f.forge)} can't be read right now, so its releases {f.lastReadAt
              ? `are the ones last read ${age(f.lastReadAt)}.`
              : "may be missing."}
          </p>
        {/each}
        {#if reply.filling}
          <p class="note" role="status">
            Still reading releases from your repositories. More may appear.
          </p>
        {/if}
        {#if reply.all === 0}
          <p class="empty-state">
            No releases yet. When a repository you track publishes one, it shows
            here.
          </p>
        {:else}
          <EmptyResults empty={reply.total === 0} view={emptyView} />
          {#if rows.length > 0}
            <ul class="release-list">
              {#each rows as r (idOf(r))}
                <!-- The row is a pointer shortcut to its tag, which stays the
                     one control. -->
                <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
                <li class="release-row" onclick={openFromRow}>
                  <span class="release-repo">
                    <ForgeMark forge={r.forge} label={forgeLabelOf(r.forge)} />
                    <span class="release-repo-name">{r.repo}</span>
                  </span>
                  <div class="release-text">
                    <p class="release-line">
                      <button
                        type="button"
                        class="release-tag"
                        id={idOf(r)}
                        aria-haspopup="dialog"
                        onclick={(event) =>
                          void openRelease({
                            forge: r.forge,
                            repo: r.repo,
                            tag: r.tag,
                            url: r.url,
                            openerId: event.currentTarget.id,
                          })}
                      >
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          aria-hidden="true"
                        >
                          <path
                            d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z"
                          />
                          <circle cx="7" cy="7" r="1" />
                        </svg>
                        <span class="sr-only">{r.repo} </span>{r.tag}
                      </button>
                      {#if r.name && r.name !== r.tag}
                        <span class="release-name">{r.name}</span>
                      {/if}
                      {#if r.prerelease}
                        <span class="release-chip pre">Pre-release</span>
                      {:else if r.latest}
                        <span class="release-chip">Latest</span>
                      {/if}
                    </p>
                    {#if r.summary}
                      <p class="release-summary">{r.summary}</p>
                    {/if}
                  </div>
                  <span class="release-age">
                    <ActivityDate
                      word="published"
                      iso={r.publishedAt}
                      age={age(r.publishedAt)}
                      tip={formatDateTime(r.publishedAt)}
                    />
                  </span>
                  <span class="release-go" aria-hidden="true">→</span>
                </li>
              {/each}
            </ul>
          {/if}
          {#if reply.total > PAGE_SIZES[0]}
            <div class="pagination">
              <div class="pagination-pages">
                <ListPager page={reply.page} {pages} onpage={turnTo} />
              </div>
              <label class="pagination-size">
                Per page
                <select
                  aria-label="Releases per page"
                  value={perPage}
                  onchange={(event) => {
                    perPage = Number(event.currentTarget.value);
                    turnTo(1);
                  }}
                >
                  {#each PAGE_SIZES as size (size)}
                    <option value={size}>{size}</option>
                  {/each}
                </select>
              </label>
            </div>
          {/if}
        {/if}
      {/if}
    </div>
  {/if}
</section>

<style>
  h2 {
    margin: 0;
    padding: 12px 18px 8px;
    border-bottom: 1px solid var(--border);
    color: var(--ink-2);
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .section-count {
    margin-inline-start: 4px;
    font-variant-numeric: tabular-nums;
  }
  .releases-published {
    border-top: 1px solid var(--border);
  }
  .note {
    margin: 0;
    padding: 0.75rem 18px;
    color: var(--ink-2);
    font-size: 0.8125rem;
    overflow-wrap: anywhere;
  }
  .note.error {
    color: var(--warning);
    background: var(--warning-bg);
  }
  .releases-unreadable {
    border-left: 3px solid var(--accent);
  }
  .releases-failed {
    padding: 12px 18px;
    background: var(--critical-bg);
    color: var(--critical);
    font-size: 0.8125rem;
  }
  .releases-failed p {
    margin: 0 0 8px;
    overflow-wrap: anywhere;
  }
  .filter-note:empty {
    margin: 0;
  }
  .release-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .release-row {
    display: grid;
    grid-template-columns: minmax(0, 16rem) minmax(0, 1fr) auto auto;
    align-items: start;
    gap: 4px 16px;
    padding: 12px 18px;
    border-bottom: 1px solid var(--border);
    cursor: pointer;
  }
  .release-row:last-child {
    border-bottom: 0;
  }
  .release-row:hover,
  .release-row:has(.release-tag:focus-visible) {
    background: var(--surface-sunken);
  }
  .release-repo {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    min-height: 24px;
  }
  .release-repo-name,
  .release-tag {
    font-family: var(--mono, ui-monospace, monospace);
    font-size: 0.8125rem;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .release-text {
    min-width: 0;
  }
  .release-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    margin: 0;
  }
  .release-tag {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    min-height: 24px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--ink);
    font-weight: 700;
    text-align: left;
    text-decoration: underline;
    cursor: pointer;
  }
  .release-tag svg {
    flex: none;
  }
  .release-name {
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: 0.875rem;
    font-weight: 600;
  }
  .release-chip {
    padding: 1px 8px;
    border: 1px solid var(--good);
    border-radius: 999px;
    color: var(--good);
    font-size: 0.75rem;
  }
  .release-chip.pre {
    border-color: var(--warning);
    color: var(--warning);
  }
  .release-summary {
    margin: 2px 0 0;
    color: var(--ink-2);
    font-size: 0.8125rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .release-age {
    color: var(--ink-2);
    font-size: 0.8125rem;
    white-space: nowrap;
  }
  .release-go {
    color: var(--ink-3);
  }
  @media (width <= 760px) {
    .release-row {
      grid-template-columns: minmax(0, 1fr) auto;
      padding-inline: 12px;
    }
    .release-repo,
    .release-text {
      grid-column: 1 / -1;
    }
    .release-go {
      justify-self: end;
    }
    /* A 44px box that moves nothing: the margin gives back the padding. */
    .release-tag {
      min-height: var(--tap, 44px);
      margin-block: -8px;
    }
    .release-summary {
      display: -webkit-box;
      white-space: normal;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      -webkit-box-orient: vertical;
    }
  }
</style>
