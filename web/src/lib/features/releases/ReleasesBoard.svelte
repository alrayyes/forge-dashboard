<script lang="ts">
  import { onMount, type Snippet, tick, untrack } from "svelte";
  import { afterNavigate } from "$app/navigation";
  import EmptyResults from "#lib/ui/EmptyResults.svelte";
  import ClearFiltersButton from "#lib/ui/ClearFiltersButton.svelte";
  import { createFilterSheet } from "#lib/ui/filter-sheet.js";
  import FilterSheet from "#lib/ui/FilterSheet.svelte";
  import SortSelect from "#lib/ui/SortSelect.svelte";
  import ListPager from "#lib/ui/ListPager.svelte";
  import { focusTitleSearchOnSlash } from "#lib/ui/title-search-shortcut.js";
  import type { Schema } from "../../data/api.js";
  import { domSafeId } from "../../data/pull-key";
  import { modalDialogOpen } from "../../ui/dom.js";
  import FilterGroup from "../../ui/FilterGroup.svelte";
  import FilterPill from "../../FilterPill.svelte";
  import ForgeMark from "../../ForgeMark.svelte";
  import { forgeIds, forgeLabelOf } from "../../data/forges";
  import ListSkeleton from "../../ui/ListSkeleton.svelte";
  import LoadFailureActions from "../../LoadFailureActions.svelte";
  import { openRelease } from "../../release-dialog";
  import { releasePackages } from "../../release-packages.svelte.ts";
  import { createReleasesList } from "./releases-list.svelte.ts";
  import { releasesState } from "../../releases-state.svelte.ts";
  import {
    activeCount,
    addressQuery,
    AGES,
    defaultFilters,
    filtersFromAddress,
    isFiltered,
    linkNote,
    PAGE_SIZES,
    type ReleaseFilters,
    type ReleaseSort,
    type ReleaseTab,
    releaseTab,
    splitRepository,
    tabFilters,
    waitingMatches,
  } from "../../releases-view";
  import SectionHeader, { sectionHeading } from "../../SectionHeader.svelte";
  import Tabs from "../../Tabs.svelte";
  import { formatDateTime, tickingNow } from "../../time.svelte.ts";
  import ActivityDate from "../../ui/ActivityDate.svelte";
  import { createPointerHold } from "../../ui/pointer-hold.js";

  // The Releases page (#8065), in two tabs (#9158): the open release pull
  // requests, which the pull request board draws into `waiting`, and the
  // releases already published, which the server filters, sorts, pages and
  // counts. Each tab has its own filters, and the address holds the shown
  // tab's. The waiting rows stay in the page while Published shows.

  let {
    waiting,
    actions,
    waitingPending,
    onfilters,
    paused,
    ago,
  }: {
    waiting: Snippet;
    actions: Snippet;
    /** The first refresh of the pull requests has not finished. */
    waitingPending: boolean;
    /** The filters changed: the open release pull requests are drawn again. */
    onfilters: () => void;
    /** The Live updates switch is off. */
    paused: boolean;
    /** The rows' words for an age, handed in so this imports no rows. */
    ago: (iso: string) => string;
  } = $props();

  let sort = $state<ReleaseSort>("newest");
  let page = $state(1);
  let perPage = $state(25);
  // Why the choice just pressed was not applied.
  let why = $state("");

  const TABS: { id: ReleaseTab; label: string }[] = [
    { id: "waiting", label: "Waiting" },
    { id: "published", label: "Published" },
  ];
  const tab = $derived(releasesState.tab);
  const published = $derived(tab === "published");
  let publishedFilters = $state.raw<ReleaseFilters>(defaultFilters());
  const filtersOf = (of: ReleaseTab) =>
    of === "published" ? publishedFilters : releasesState.filters;
  // Only Published sorts: a sort in the address opens it.
  const addressOf = (of: ReleaseTab) =>
    addressQuery(filtersOf(of), of === "published" ? sort : "newest");
  const filters = $derived(filtersOf(tab));
  const list = createReleasesList({
    query: () => ({
      filters: publishedFilters,
      sort,
      page,
      perPage,
      now: Date.now(),
    }),
    given: (given) => (page = given),
  });

  // What the published list was last asked for; null until its tab is opened.
  let askedFor: string | null = null;
  function load() {
    askedFor = addressOf("published");
    void list.load();
  }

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
    if (askedFor === null) return;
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

  // Takes the tab the address names, and the filters it holds for that tab.
  // An address with none leaves the tab's own filters, and is given them.
  function readAddress() {
    const next = releaseTab(location.search, location.hash);
    if (location.search) take(next, filtersFromAddress(location.search));
    releasesState.tab = next;
    why = "";
    onfilters();
    const bare = !location.search && addressOf(next) !== "";
    if (bare || (next === "published" && location.hash !== "#published"))
      writeAddress();
    if (next !== "published") return;
    if (askedFor !== addressOf(next)) load();
    else settle();
  }
  function take(
    of: ReleaseTab,
    arrived: ReturnType<typeof filtersFromAddress>,
  ) {
    const next = tabFilters(arrived.filters, of);
    if (of === "waiting") {
      releasesState.filters = next;
      return;
    }
    publishedFilters = next;
    sort = arrived.sort;
    if (askedFor !== addressOf(of)) page = 1;
  }
  function selectTab(id: string) {
    const next = id as ReleaseTab;
    if (next === tab) return;
    history.pushState(
      history.state,
      "",
      `${location.pathname}${addressOf(next)}#${next}`,
    );
    readAddress();
  }
  // The link goes with the tab it leaves, so the focus moves to the tab it opens.
  async function showPublished(event: MouseEvent) {
    // A new tab or window is the browser's to open.
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    selectTab("published");
    await tick();
    document
      .querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      ?.focus();
  }

  // The app's own links change the address without a hashchange event.
  afterNavigate(readAddress);
  // /releases and /releases.html are the one page.
  const path = () => location.pathname.replace(/\.html$/, "");
  let mounted = $state(false);
  onMount(() => {
    mounted = true;
    releasesState.filters = defaultFilters();
    readAddress();
    // Back to another page is heard here before the board is gone, with that
    // page's address already in place.
    const home = path();
    const moved = () => {
      if (path() === home) readAddress();
    };
    // A release that was polled, not delivered, is announced by nothing.
    const onVisible = () => {
      if (!document.hidden) reread();
    };
    const timer = setInterval(onVisible, 60_000);
    const stopRefreshed = releasesState.onRefreshed(() => {
      if (askedFor === null) return;
      stale = false;
      load();
    });
    const stopChanged = releasePackages.changed(reread);
    const stopSlash = focusTitleSearchOnSlash(document, searchBox ?? null);
    document.addEventListener("visibilitychange", onVisible);
    // Back and forward between a tab's addresses can leave the hash alone.
    window.addEventListener("hashchange", moved);
    window.addEventListener("popstate", moved);
    return () => {
      list.stop();
      clearInterval(timer);
      stopChanged();
      stopRefreshed();
      stopSlash();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("hashchange", moved);
      window.removeEventListener("popstate", moved);
    };
  });

  const reply = $derived(list.shown?.reply);
  const rows = $derived(reply?.releases ?? []);
  const pages = $derived(
    reply ? Math.max(1, Math.ceil(reply.total / reply.perPage)) : 1,
  );

  const matching = (change: Partial<ReleaseFilters> = {}) =>
    releasesState.waiting.filter((row) =>
      waitingMatches(row, { ...releasesState.filters, ...change }),
    ).length;
  const matched = $derived(matching());
  const open = $derived(releasesState.waiting.length);
  const total = $derived(published ? (reply?.total ?? 0) : matched);
  const unfiltered = $derived(published ? (reply?.all ?? 0) : open);
  const counted = $derived(published ? Boolean(reply) : !waitingPending);
  const filtered = $derived(isFiltered(filters));
  const noun = $derived(
    (filtered ? unfiltered : total) === 1 ? "release" : "releases",
  );

  const forges = $derived<Schema<"Forge">[]>(
    published
      ? (reply?.forges ?? []).map((f) => f.forge)
      : (forgeIds() as Schema<"Forge">[]),
  );
  const forgeCount = (forge: Schema<"Forge">) =>
    published ? (reply?.counts[forge] ?? 0) : matching({ forge });
  const unreadable = $derived((reply?.forges ?? []).filter((f) => !f.readable));
  // The waiting rows' repositories, each with how many are open.
  function openRepositories() {
    const found = new Map<
      string,
      { forge: string; repo: string; count: number }
    >();
    for (const { forge, repo } of releasesState.waiting) {
      const key = `${forge}:${repo}`;
      const count = (found.get(key)?.count ?? 0) + 1;
      found.set(key, { forge, repo, count });
    }
    return [...found.values()].sort((a, b) => a.repo.localeCompare(b.repo));
  }
  const repositories = $derived(
    published ? (reply?.counts.repositories ?? []) : openRepositories(),
  );

  function apply(next: ReleaseFilters) {
    why = "";
    if (published) {
      publishedFilters = next;
      page = 1;
    } else {
      releasesState.filters = next;
      onfilters();
    }
    writeAddress();
  }
  function pick(change: Partial<ReleaseFilters>) {
    apply({ ...filters, ...change });
    if (published) load();
  }
  // Typing is asked for once it pauses.
  function type(search: string) {
    apply({ ...filters, search });
    if (!published) return;
    askedFor = addressOf("published");
    list.loadAfterPause();
  }
  function writeAddress() {
    const hash = published ? "#published" : location.hash;
    history.replaceState(
      history.state,
      "",
      `${location.pathname}${addressOf(tab)}${hash}`,
    );
  }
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
    if (published) load();
  }

  const tally = (n: number, pressed: boolean) =>
    n > 0
      ? { count: n }
      : { count: pressed ? undefined : 0, noMatch: true as const };

  const SORTS = [
    { value: "newest", label: "Sorted by Newest" },
    { value: "repository", label: "Sorted by Repository" },
  ] as const;

  const types = $derived([
    {
      value: "published" as const,
      label: "Stable",
      what: "stable release",
      n: reply?.counts.published ?? 0,
    },
    {
      value: "prerelease" as const,
      label: "Pre-release",
      what: "pre-release",
      n: reply?.counts.prerelease ?? 0,
    },
  ]);
  const latest = $derived(reply?.counts.latest ?? 0);

  const emptyView = $derived({
    text: "No release matches these filters.",
    resets: (
      [
        ["Search", "Clear search", { search: "" }, filters.search.trim()],
        ["Type", "All types", { status: "all" }, filters.status !== "all"],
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
      results: published && !reply ? null : total,
      unfiltered: !filtered,
    });
  });

  type Release = (typeof rows)[number];
  const idOf = (r: Release) =>
    `release-${domSafeId(`${r.forge}/${r.repo}/${r.tag}`)}`;
  const age = (iso: string) => {
    void tickingNow();
    return ago(iso);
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

<Tabs label="Releases" tabs={TABS} selected={tab} onselect={selectTab}>
  {#snippet panel()}
    <div class="releases-tab">
      <section class="board" aria-label="Releases">
        <SectionHeader heading={sectionHeading("releases")}>
          {#snippet controls()}
            {#if counted}
              <p class="result-count" id="releases-count">
                <strong>{total}</strong>
                {filtered ? `of ${unfiltered} ` : ""}{noun}
              </p>
            {/if}
            {#if published}
              <div class="board-sorting">
                <SortSelect
                  id="releases-sort"
                  noun="releases"
                  options={SORTS}
                  value={sort}
                  onchange={(event) => {
                    sort = event.currentTarget.value as ReleaseSort;
                    writeAddress();
                    askedFor = addressOf("published");
                    turnTo(1);
                  }}
                />
              </div>
            {/if}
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
            {#if published}
              <FilterGroup label="Type" id="releases-status">
                <FilterPill
                  pressed={filters.status === "all"}
                  onclick={() => pick({ status: "all" })}
                >
                  All
                </FilterPill>
                {#each types as option (option.value)}
                  {const pressed = $derived(filters.status === option.value)}
                  <FilterPill
                    {pressed}
                    {...tally(option.n, pressed)}
                    onclick={() =>
                      choose(
                        option.n,
                        { status: option.value },
                        option.what,
                        pressed,
                      )}
                  >
                    {option.label}
                  </FilterPill>
                {/each}
              </FilterGroup>
            {/if}
            {#if forges.length > 1}
              <FilterGroup label="Forge" id="releases-forge">
                <FilterPill
                  pressed={filters.forge === ""}
                  onclick={() => pick({ forge: "" })}
                >
                  All
                </FilterPill>
                {#each forges as forge (forge)}
                  {const n = $derived(forgeCount(forge))}
                  {const pressed = $derived(filters.forge === forge)}
                  <FilterPill
                    {forge}
                    {pressed}
                    {...tally(n, pressed)}
                    onclick={() =>
                      choose(
                        n,
                        { forge },
                        `${forgeLabelOf(forge)} release`,
                        pressed,
                      )}
                  >
                    {forgeLabelOf(forge)}
                  </FilterPill>
                {/each}
              </FilterGroup>
            {/if}
            {#if published}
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
            {/if}
            <FilterGroup label="Narrow to" id="releases-narrow" multiple>
              <select
                class="group-select"
                id="releases-repository"
                aria-label="Repository"
                value={filters.repository}
                onchange={(event) =>
                  pick({ repository: event.currentTarget.value })}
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
              {#if published}
                <select
                  class="group-select"
                  id="releases-published"
                  aria-label="Published"
                  value={filters.published}
                  onchange={(event) =>
                    pick({ published: event.currentTarget.value })}
                >
                  <option value="">Any publish date</option>
                  {#each AGES as [minutes, label] (minutes)}
                    <option value={minutes}>{label}</option>
                  {/each}
                </select>
              {/if}
            </FilterGroup>
            <p class="filter-note" role="status">{why}</p>
          </div>
        </div>

        {#if !published && filters.link}
          <p class="note releases-link">
            From your link: {linkNote(filters.link)}.
          </p>
        {/if}

        <div
          class="releases-waiting"
          hidden={published || (!waitingPending && matched === 0 && open > 0)}
        >
          {@render waiting()}
          <!-- Not prerendered: the crawler would want an element with that id. -->
          {#if mounted && !waitingPending && open === 0}
            <p class="note see-published">
              <a href="#published" onclick={showPublished}>
                See published releases
              </a>
            </p>
          {/if}
        </div>
        {#if !published}
          <EmptyResults
            empty={!waitingPending && open > 0 && matched === 0}
            view={emptyView}
          />
        {/if}

        {#if published}
          <div class="releases-published" bind:this={publishedList}>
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
                      onclick={load}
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
                  {forgeLabelOf(f.forge)} can't be read right now, so its releases
                  {f.lastReadAt
                    ? `are the ones last read ${age(f.lastReadAt)}.`
                    : "may be missing."}
                </p>
              {/each}
              {#if reply.filling}
                <p class="note" role="status">
                  Still reading releases from your repositories. More may
                  appear.
                </p>
              {/if}
              {#if reply.all === 0}
                <p class="empty-state">
                  No releases yet. When a repository you track publishes one, it
                  shows here.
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
                          <ForgeMark
                            forge={r.forge}
                            label={forgeLabelOf(r.forge)}
                          />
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
    </div>
  {/snippet}
</Tabs>
<FilterSheet />

<style>
  .releases-tab {
    padding-top: 16px;
  }
  .see-published {
    padding-bottom: 1.5rem;
    text-align: center;
  }
  /* Alone on its line, so it needs a target of its own. */
  .see-published a {
    display: inline-block;
    padding: 4px 8px;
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
