<script lang="ts">
  import { onMount } from "svelte";
  import type { Schema } from "../../data/api";
  import AuditIcon from "./AuditIcon.svelte";
  import ClearFiltersButton from "#lib/ui/ClearFiltersButton.svelte";
  import { createFilterSheet } from "#lib/ui/filter-sheet.js";
  import FilterSheet from "#lib/ui/FilterSheet.svelte";
  import {
    auditGroups,
    auditSubject,
    auditDialogTitle,
    otherSubjectLabel,
    subjectsInGroup,
  } from "./audit-event-label";
  import {
    type AuditCounts,
    auditCounts,
    readAuditFacets,
    targetChoices,
  } from "./audit-log-facets";
  import { type AuditFilters, auditQuery, dayGroups } from "./audit-log-query";
  import {
    type AuditTab,
    auditAddress,
    byOf,
    dayHeading,
    defaultState,
    footerRange,
    isDefault,
    outcomeView,
    parseAuditAddress,
    utcOffset,
  } from "./audit-log-view";
  import { mergeEvents, readAuditPage } from "./audit-log-read";
  import { dashboardRead } from "../../data/dashboard-read.svelte.ts";
  import FilterGroup from "../../ui/FilterGroup.svelte";
  import FilterPill from "../../FilterPill.svelte";
  import {
    catchItemLinks,
    nameLink,
    openPastPopup,
    type TrackedRepo,
  } from "../../ui/in-app-links";
  import { isPlainClick } from "../../ui/plain-click";
  import LiveControl from "../../LiveControl.svelte";
  import RepoCombobox from "./RepoCombobox.svelte";
  import AuditEventDialog from "./AuditEventDialog.svelte";
  import {
    checksTargetOf,
    resultsJson,
    type ChecksTarget,
  } from "./audit-event-dialog";
  import { PipelineDialog } from "../../dialogs/index.js";
  import { pipelineTarget } from "../../pipeline-target";
  import { PullRequestDetailsDialog } from "../../dialogs/index.js";
  import Tabs from "../../Tabs.svelte";
  import { effectiveZone, formatClock, timezone } from "../../time.svelte.ts";
  import { zonedInstant } from "./zoned-instant";
  import ForgeBadge from "../../ForgeBadge.svelte";
  import ForgeMark from "../../ForgeMark.svelte";
  import { forgeLabelOf } from "../../data/forges";

  type ServerEvent = Schema<"ServerEvent">;

  // The server's own record of what it did, newest first, as the #7072
  // mockups draw it: two tabs, each with its own filters, kept in the address
  // so Back and a shared link land on the same view (#7472).
  let view = $state(
    typeof location === "undefined"
      ? defaultState()
      : parseAuditAddress(location.search),
  );
  const filters = $derived(view[view.tab]);

  let events = $state<ServerEvent[]>([]);
  let cut = $state(false);
  let earliest = $state<string | undefined>(undefined);
  let nextBefore = $state<string | undefined>(undefined);
  let phase = $state<"loading" | "ready" | "error" | "signed-out">("loading");
  let message = $state("");
  let updatedAt = $state<string | null>(null);
  let paused = $state(false);
  let newCount = $state(0);
  let announcement = $state("");
  let copied = $state<number | "all" | null>(null);
  let now = $state(new Date());

  const zone = $derived(effectiveZone());
  const offset = $derived(utcOffset(zone, now));
  // The zone the person chose in Settings, by name. With none saved the page
  // follows the browser's, which they never picked, so it says "your timezone"
  // and leaves the name out (#7473).
  const zoneName = $derived(
    timezone.setting && timezone.setting === zone ? zone : "your timezone",
  );

  const tabs = [
    { id: "actions", label: "Forge actions" },
    { id: "requests", label: "API requests" },
  ];

  // Each read gets a number; an answer to an older one is dropped, so a slow
  // read can't overwrite what a newer filter asked for.
  let latest = 0;
  let loadingOlder = $state(false);
  let olderError = $state("");
  let rangeError = $state("");

  async function load(older: boolean) {
    const mine = ++latest;
    if (older) {
      loadingOlder = true;
      olderError = "";
    }
    now = new Date();
    const read = await readAuditPage(
      auditQuery(filters, now, older ? nextBefore : undefined),
    );
    if (mine !== latest) return;
    loadingOlder = false;
    if (read.kind === "signed-out") {
      phase = "signed-out";
      return;
    }
    if (read.kind === "error") {
      // Older events failing must not throw away the ones already shown.
      if (older) olderError = read.message;
      else {
        phase = "error";
        message = read.message;
      }
      return;
    }
    events = older ? mergeEvents(events, read.page.events) : read.page.events;
    cut = read.page.cut;
    earliest = read.page.earliest;
    nextBefore = read.page.nextBefore;
    if (!older) {
      newCount = 0;
      updatedAt = new Date().toISOString();
    }
    phase = "ready";
  }

  // What each filter would keep, counted by the server over the whole set with
  // every other filter on. An older answer is dropped, and the counts on
  // screen stay until a newer one arrives, so the pills don't flicker. A count
  // that can't be read leaves the pills as they were without counts.
  let liveCounts = $state<AuditCounts | null>(null);
  let liveRead = 0;

  async function loadCounts(f: AuditFilters) {
    const mine = ++liveRead;
    const read = await readAuditFacets(
      auditQuery($state.snapshot(f), new Date()),
    );
    if (mine !== liveRead) return;
    let counts = read.kind === "ready" ? auditCounts(read.facets) : null;
    // Nothing counted at all under no filter: no events yet, so no 0s (#8337).
    if (counts && counts.outcome.any === 0 && isDefault(f)) counts = null;
    liveCounts = counts;
  }

  function reload() {
    // A refused range stays refused until it is fixed; nothing is read for it.
    if (rangeError) return;
    phase = "loading";
    loadingOlder = false;
    void load(false);
    void loadCounts(filters);
  }

  // The address follows the filters. A tab change is a place to go back to; a
  // filter change only edits the place.
  function writeAddress(push: boolean) {
    const url = `${location.pathname}${auditAddress(view)}`;
    if (push) history.pushState(history.state, "", url);
    else history.replaceState(history.state, "", url);
  }

  function selectTab(id: string) {
    if (id === view.tab) return;
    view.tab = id as AuditTab;
    // The other tab's counts describe other events.
    liveCounts = null;
    rangeError = "";
    writeAddress(true);
    reload();
  }

  function filtersChanged() {
    writeAddress(false);
    reload();
  }

  // The pills edit the page's own filters, in the bar or in the shared sheet
  // while it is open: each change reads at once, as on the list pages.
  function toggleGroup(f: AuditFilters, group: string) {
    f.groups = f.groups.includes(group)
      ? f.groups.filter((g) => g !== group)
      : [...f.groups, group];
    filtersChanged();
  }

  function setGroups(f: AuditFilters, groups: string[]) {
    f.groups = groups;
    filtersChanged();
  }

  function setOutcome(f: AuditFilters, value: "any" | "warnings" | "errors") {
    f.outcome = value;
    filtersChanged();
  }

  function setBy(f: AuditFilters, value: AuditFilters["by"]) {
    f.by = value;
    filtersChanged();
  }

  function setRepo(f: AuditFilters, value: string) {
    f.repo = value;
    filtersChanged();
  }

  function setWhen(f: AuditFilters, value: "1h" | "24h" | "7d" | "custom") {
    f.when = value;
    rangeError = "";
    if (value === "custom") changeRange();
    else filtersChanged();
  }

  // ---- the phone sheet ----
  // The shared Filters sheet (#828): on a phone, or a short window held
  // sideways, the controls move into it while it is open and apply as they
  // change, as on the list pages (#8339).
  const PHONE =
    "(width <= 760px), (max-height: 440px) and (orientation: landscape)";
  let phone = $state(false);
  let sheet: ReturnType<typeof createFilterSheet> | undefined = $state();

  const activeCount = $derived(
    filters.groups.length +
      (filters.outcome === "any" ? 0 : 1) +
      (filters.repo ? 1 : 0) +
      (filters.show === "actions" && filters.by !== "anyone" ? 1 : 0) +
      (filters.when === "24h" ? 0 : 1),
  );

  $effect(() => {
    sheet?.render({
      filters: activeCount,
      results: cut ? null : events.length,
      unfiltered: isDefault(filters),
    });
  });

  // A range that ends before it starts would only ever be empty, so it is
  // refused and nothing is read.
  function changeRange() {
    const { from, to } = filters;
    if (from && to && zonedInstant(from, zone) >= zonedInstant(to, zone)) {
      rangeError = "From must come before To.";
      // Drop what the last range showed, and any answer still on its way.
      latest += 1;
      events = [];
      nextBefore = undefined;
      cut = false;
      loadingOlder = false;
      phase = "ready";
      return;
    }
    rangeError = "";
    filtersChanged();
  }

  function clearFilters() {
    view[view.tab] = defaultState()[view.tab];
    rangeError = "";
    filtersChanged();
  }

  const outcomes = $derived(
    view.tab === "actions"
      ? ([
          ["any", "Any"],
          ["warnings", "Warnings and errors"],
        ] as const)
      : ([
          ["any", "Any"],
          ["warnings", "Warnings and errors"],
          ["errors", "Errors only"],
        ] as const),
  );

  // A choice's count and how it is drawn (#7363's rule): nothing matching is
  // dimmed and still pressable, and a chosen one says so in words instead of
  // a 0. `all` is a choice that is every event: it shows no count, as on every
  // page (#8337).
  function tally(n: number | undefined, pressed: boolean, all = false) {
    if (n === undefined || all) return {};
    if (n > 0) return { count: n };
    return {
      count: pressed ? undefined : 0,
      noMatch: true,
    };
  }
  const ruledOut = (n: number | undefined, pressed: boolean) =>
    pressed && n === 0;

  const bys = [
    ["anyone", "Anyone", null],
    ["you", "You", "user"],
    ["automation", "Automation", "bot"],
    ["server", "Server", "server"],
  ] as const;

  const groupIcon = (group: string) =>
    auditSubject(subjectsInGroup(group)[0] ?? "").icon;

  // The tracked repositories, for a target's address and its in-app dialog.
  const repos = $derived(
    ((dashboardRead.data?.repos ?? []) as TrackedRepo[]).filter(
      (r) => r?.url && r.fullName,
    ),
  );

  // What Target offers: the tracked repositories and those in the events on
  // screen, each once whatever its case, and the chosen one even if neither
  // lists it.
  const repoOptions = $derived.by(() => {
    const seen = new Map<string, string>();
    const add = (name?: string) => {
      if (name && !seen.has(name.toLowerCase()))
        seen.set(name.toLowerCase(), name);
    };
    for (const r of repos) add(r.fullName);
    for (const e of events) add(e.attrs?.repo);
    add(filters.repo);
    return [...seen.values()].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base" }),
    );
  });

  function targetOf(e: ServerEvent) {
    const repo = e.attrs?.repo;
    const forge = e.attrs?.forge ?? "";
    if (!repo) {
      return {
        text: forge ? `All ${forgeLabelOf(forge)} repositories` : "",
        href: "",
        forge,
        link: false,
        checks: null,
      };
    }
    const number = e.attrs?.number;
    const tracked = repos.find(
      (r) =>
        r.fullName.toLowerCase() === repo.toLowerCase() &&
        (!forge || r.forge === forge),
    );
    const base = tracked?.url.replace(/\/+$/, "");
    return {
      text: number ? `${repo}#${number}` : repo,
      // /issues/N redirects to the pull request on both forges.
      href: base ? (number ? `${base}/issues/${number}` : base) : "",
      forge: forge || tracked?.forge || "",
      link: !!base,
      // An event about a run opens that pull request's checks.
      checks: base ? checksTargetOf(e) : null,
    };
  }

  let pipeline = $state<PipelineDialog>();

  // A plain click on a run's target opens the checks here, past the event
  // dialog it was clicked in. Any other click still goes to the forge.
  function openChecks(ev: MouseEvent, checks: ChecksTarget) {
    if (!isPlainClick(ev)) return;
    const anchor = ev.currentTarget as HTMLAnchorElement;
    ev.preventDefault();
    nameLink(anchor);
    openPastPopup(anchor, (from) =>
      pipeline?.open({
        ...pipelineTarget({
          forge: checks.forge,
          fullName: checks.repo,
          number: checks.number,
        }),
        opener: document.getElementById(from) ?? anchor,
      }),
    );
  }

  function eventWords(e: ServerEvent) {
    if (e.type === "forge_call") {
      const s = auditSubject(e.subject ?? "");
      return { label: s.label, icon: s.icon };
    }
    return {
      label: otherSubjectLabel(e.subject ?? "") ?? e.subject ?? e.type,
      icon: e.type === "request" ? "code" : "tag",
    } as const;
  }

  function duration(ms: number | undefined): string {
    if (ms === undefined) return "";
    return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
  }

  const groups = $derived(dayGroups(events, zone));
  const showBy = $derived(events.some((e) => byOf(e).text !== ""));
  const footer = $derived(footerRange(events, now, zone));
  const oldestKept = $derived(
    earliest
      ? new Intl.DateTimeFormat("en-GB", {
          timeZone: zone,
          weekday: "short",
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        })
          .format(new Date(earliest))
          .replace(/^(\w+),? /, "$1 ")
          .replace(/(\w) (\d\d:\d\d)$/, "$1, $2")
      : "",
  );

  async function copyText(text: string, key: number | "all") {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    copied = key;
    announcement = "Copied";
    setTimeout(() => {
      if (copied === key) copied = null;
    }, 1500);
  }

  // The newest events, read quietly: only whether there are more than shown.
  async function poll() {
    if (paused || document.hidden || phase !== "ready" || rangeError) return;
    const mine = latest;
    const read = await readAuditPage(auditQuery(filters, new Date()));
    if (read.kind !== "ready" || mine !== latest) return;
    const top = events.reduce((m, e) => Math.max(m, e.id), 0);
    const fresh = read.page.events.filter((e) => e.id > top).length;
    if (fresh > 0 && fresh !== newCount) {
      if (newCount === 0) {
        announcement = `${fresh} new ${fresh === 1 ? "event" : "events"}`;
      }
      newCount = fresh;
    }
  }

  function togglePause() {
    paused = !paused;
    if (!paused) void poll();
  }

  function refreshNow() {
    reload();
  }

  let dialog = $state<PullRequestDetailsDialog>();
  let eventDialog = $state<AuditEventDialog>();

  // A click on a row, away from its own controls, opens the event too. The
  // arrow button is the keyboard's way in.
  function rowOpen(e: ServerEvent, ev: MouseEvent) {
    const el = ev.target as HTMLElement;
    if (el.closest("a, button")) return;
    // Selecting text in a row is not asking to open it.
    if (getSelection()?.toString()) return;
    const btn = (ev.currentTarget as HTMLElement).querySelector<HTMLElement>(
      "button[aria-haspopup='dialog']",
    );
    eventDialog?.open(e, btn);
  }

  // Draws the Event cell's pill: forge actions take their group's tone.
  function eventTone(e: ServerEvent): "merged" | "accent" | "plain" {
    if (e.type !== "forge_call") return "plain";
    const group = auditSubject(e.subject ?? "").group;
    if (group === "Merging") return "merged";
    if (group === "Branch updates") return "accent";
    return "plain";
  }

  onMount(() => {
    const phoneMedia = window.matchMedia(PHONE);
    phone = phoneMedia.matches;
    const onPhone = () => {
      phone = phoneMedia.matches;
    };
    phoneMedia.addEventListener("change", onPhone);
    sheet = createFilterSheet();
    void load(false);
    void loadCounts(filters);
    const timer = setInterval(() => void poll(), 15_000);
    const onVisible = () => {
      if (!document.hidden) void poll();
    };
    const onPop = () => {
      view = parseAuditAddress(location.search);
      rangeError = "";
      reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("popstate", onPop);
    const stopLinks = catchItemLinks(
      () => repos,
      ({ forge, repo, number, url }, from) =>
        dialog?.open(
          {
            forge,
            repo,
            number,
            subject: "issue",
            title: `Issue #${number}`,
            url,
          },
          from,
        ),
    );
    return () => {
      phoneMedia.removeEventListener("change", onPhone);
      sheet?.destroy();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("popstate", onPop);
      stopLinks();
    };
  });
</script>

<div class="audit-log">
  <div class="audit-head">
    <div>
      <h1>Audit log</h1>
      <p class="lede">
        The forge actions and API requests the server recorded, and who asked
        for them. Kept for 7 days.
      </p>
    </div>
    <LiveControl
      {paused}
      {updatedAt}
      onpause={togglePause}
      onrefresh={refreshNow}
    />
  </div>

  <Tabs label="Show" {tabs} selected={view.tab} onselect={selectTab}>
    {#snippet panel()}
      <div
        class="filter-bar"
        role="search"
        aria-label="Filter the audit log"
        tabindex="-1"
      >
        <div class="filter-controls audit-controls" id="filter-controls">
          {@render controls()}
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
            disabled={isDefault(filters)}
            onclick={clearFilters}
          />
        </div>
      </div>
      <FilterSheet />

      {#if cut}
        <p class="note">
          Showing the newest {events.length} events. Narrow the time range, or load
          older ones at the bottom.
        </p>
      {/if}

      <div class="card results">
        {#if phase === "loading"}
          <p role="status" class="pad">Loading…</p>
        {:else if phase === "signed-out"}
          <p role="alert" class="pad">Sign in to read the audit log.</p>
        {:else if phase === "error"}
          <p role="alert" class="pad">{message}</p>
        {:else}
          {#if newCount > 0}
            <div class="new-row">
              <button type="button" class="new-pill" onclick={refreshNow}>
                ↑ {newCount} new {newCount === 1 ? "event" : "events"}
              </button>
            </div>
          {/if}
          <div class="results-head">
            <p class="line">
              <span class="eyebrow">Events</span>
              <span>
                {events.length} shown · newest first · times in {zoneName} ({offset})
              </span>
            </p>
            {#if events.length > 0}
              <button
                type="button"
                class="clear-filters"
                onclick={() =>
                  copyText(
                    resultsJson(
                      auditQuery(filters, now),
                      { cut, earliest },
                      events,
                    ),
                    "all",
                  )}
              >
                {copied === "all" ? "Copied" : "Copy results as JSON"}
              </button>
            {/if}
          </div>
          {#if events.length === 0}
            <div class="pad empty">
              <p>No events match.</p>
              {#if !isDefault(filters)}
                <ClearFiltersButton onclick={clearFilters} />
              {/if}
            </div>
          {:else if phone}
            <div class="cards" role="region" aria-label="Events">
              {#each groups as day (day.day)}
                {const heading = $derived(dayHeading(day.day, now, zone))}
                <h2 class="day-head">
                  {#if heading.lead}<strong>{heading.lead}</strong>{/if}
                  {heading.date}
                </h2>
                <ul class="event-list">
                  {#each day.events as e (e.id)}
                    {const words = $derived(eventWords(e))}
                    {const outcome = $derived(outcomeView(e))}
                    {const by = $derived(byOf(e))}
                    {const target = $derived(targetOf(e))}
                    <!-- The arrow button is the keyboard's way in. -->
                    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
                    <li
                      class="event-card"
                      data-testid="audit-card"
                      onclick={(ev) => rowOpen(e, ev)}
                    >
                      <div class="card-top">
                        <span class="mono time">
                          {formatClock(e.at, zone, true)}
                        </span>
                        {@render outcomePill(outcome)}
                      </div>
                      <div class="card-event">
                        {@render eventPill(e, words)}
                      </div>
                      {#if view.tab === "actions"}
                        {#if target.text}
                          <div class="card-target target">
                            {@render targetCell(e, target)}
                          </div>
                        {/if}
                      {:else if e.durationMs !== undefined}
                        <div class="card-by">{duration(e.durationMs)}</div>
                      {/if}
                      <div class="card-foot">
                        {#if showBy}
                          <span class="card-by">
                            by {@render byPill(by)}
                          </span>
                        {/if}
                        <span class="tools">
                          {@render copyButton(e, words)}
                          {@render openLink(e, words)}
                        </span>
                      </div>
                    </li>
                  {/each}
                </ul>
              {/each}
            </div>
            {@render foot()}
          {:else}
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <div
              class="table-scroll"
              role="region"
              aria-label="Events"
              tabindex="0"
            >
              <table class={{ requests: view.tab === "requests" }}>
                <caption class="sr-only">
                  Times in {zoneName}, newest first.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">Outcome</th>
                    <th scope="col">Event</th>
                    {#if view.tab === "actions"}
                      <th scope="col">Target</th>
                    {:else}
                      <th scope="col" class="num">Duration</th>
                    {/if}
                    {#if showBy}<th scope="col" class="by">By</th>{/if}
                    <th scope="col" class="tools">
                      <span class="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                {#each groups as day (day.day)}
                  {const heading = $derived(dayHeading(day.day, now, zone))}
                  <tbody>
                    <tr class="day">
                      <th scope="colgroup" colspan="6">
                        {#if heading.lead}<strong>{heading.lead}</strong>{/if}
                        {heading.date}
                      </th>
                    </tr>
                    {#each day.events as e (e.id)}
                      {const words = $derived(eventWords(e))}
                      {const outcome = $derived(outcomeView(e))}
                      {const by = $derived(byOf(e))}
                      {const target = $derived(targetOf(e))}
                      <tr class="event-row" onclick={(ev) => rowOpen(e, ev)}>
                        <td class="mono time">
                          {formatClock(e.at, zone, true)}
                        </td>
                        <td class="outcome">{@render outcomePill(outcome)}</td>
                        <td class="event">{@render eventPill(e, words)}</td>
                        {#if view.tab === "actions"}
                          <td class="target">
                            {@render targetCell(e, target)}
                            {#if showBy}
                              <span class="by-inline">
                                by {by.kind === "server"
                                  ? "the server"
                                  : by.text.toLowerCase()}
                              </span>
                            {/if}
                          </td>
                        {:else}
                          <td class="num mono">{duration(e.durationMs)}</td>
                        {/if}
                        {#if showBy}
                          <td class="by">
                            {@render byPill(by)}
                          </td>
                        {/if}
                        <td class="tools">
                          {@render copyButton(e, words)}
                          {@render openLink(e, words)}
                        </td>
                      </tr>
                    {/each}
                  </tbody>
                {/each}
              </table>
            </div>
            {@render foot()}
          {/if}
        {/if}
      </div>
    {/snippet}
  </Tabs>

  <p class="sr-only" role="status" aria-live="polite">{announcement}</p>
</div>

{#snippet byPill(by: ReturnType<typeof byOf>)}
  {#if by.kind === "account"}
    {by.text}
  {:else}
    <span class="by-pill" data-testid="by-pill">
      <AuditIcon
        name={by.kind === "user"
          ? "user"
          : by.kind === "automation"
            ? "bot"
            : "server"}
      />
      {by.text}
    </span>
  {/if}
{/snippet}

{#snippet controls()}
  {const f = $derived(filters)}
  {const err = $derived(rangeError)}
  {const counts = $derived(liveCounts)}
  {const target = $derived(
    counts
      ? targetChoices(repoOptions, counts.repo, f.repo)
      : { names: repoOptions, leftOut: [], counts: undefined },
  )}
  <FilterGroup label="Outcome" id="audit-outcome">
    {#each outcomes as [value, name] (value)}
      <FilterPill
        pressed={f.outcome === value}
        onclick={() => setOutcome(f, value)}
        {...tally(counts?.outcome[value], f.outcome === value, value === "any")}
      >
        {name}
        {#if value !== "any" && ruledOut(counts?.outcome[value], f.outcome === value)}
          {@render nothing()}
        {/if}
      </FilterPill>
    {/each}
  </FilterGroup>
  {#if view.tab === "actions"}
    <FilterGroup
      label="Event"
      id="audit-action"
      multiple
      hint="Choose one or more"
      chosen={f.groups.length}
    >
      <FilterPill
        pressed={f.groups.length === 0}
        onclick={() => setGroups(f, [])}
        {...tally(counts?.anyGroup, f.groups.length === 0, true)}
      >
        Any
      </FilterPill>
      {#each auditGroups.filter((g) => g !== "Other") as group (group)}
        <FilterPill
          pressed={f.groups.includes(group)}
          onclick={() => toggleGroup(f, group)}
          {...tally(counts?.group[group], f.groups.includes(group))}
        >
          <AuditIcon name={groupIcon(group)} />
          {group}
          {#if ruledOut(counts?.group[group], f.groups.includes(group))}
            {@render nothing()}
          {/if}
        </FilterPill>
      {/each}
    </FilterGroup>
  {/if}
  <FilterGroup label="Target" id="audit-target" class="target-group">
    <RepoCombobox
      id="audit-target-input"
      labelledby="audit-target-label"
      options={target.names}
      counts={target.counts}
      leftOut={target.leftOut}
      value={f.repo}
      inline={phone}
      onchange={(v) => setRepo(f, v)}
    />
  </FilterGroup>
  {#if view.tab === "actions"}
    <FilterGroup label="By" id="audit-by">
      {#each bys as [value, name, icon] (value)}
        <FilterPill
          pressed={f.by === value}
          onclick={() => setBy(f, value)}
          {...tally(counts?.by[value], f.by === value, value === "anyone")}
        >
          {#if icon}<AuditIcon name={icon} />{/if}
          {name}
          {#if value !== "anyone" && ruledOut(counts?.by[value], f.by === value)}
            {@render nothing()}
          {/if}
        </FilterPill>
      {/each}
    </FilterGroup>
  {/if}
  <FilterGroup label="When" id="audit-when">
    {#each [["1h", "Last hour"], ["24h", "Last 24 hours"], ["7d", "Last 7 days"], ["custom", "Custom…"]] as const as [value, name] (value)}
      <FilterPill
        pressed={f.when === value}
        onclick={() => setWhen(f, value)}
        {...tally(
          value === "custom" ? undefined : counts?.when[value],
          f.when === value,
        )}
      >
        {name}
        {#if value !== "custom" && ruledOut(counts?.when[value], f.when === value)}
          {@render nothing()}
        {/if}
      </FilterPill>
    {/each}
    {#if oldestKept}
      <span class="oldest">Oldest kept: {oldestKept}</span>
    {/if}
  </FilterGroup>
  {#if f.when === "custom"}
    <FilterGroup label="Range" id="audit-range" multiple class="filter-range">
      <label>
        From
        <input
          class="filter-field"
          type="datetime-local"
          bind:value={f.from}
          onchange={changeRange}
          aria-invalid={err ? "true" : undefined}
          aria-describedby={err ? "audit-range-error" : undefined}
        />
      </label>
      <label>
        To
        <input
          class="filter-field"
          type="datetime-local"
          bind:value={f.to}
          onchange={changeRange}
          aria-invalid={err ? "true" : undefined}
          aria-describedby={err ? "audit-range-error" : undefined}
        />
      </label>
      {#if err}
        <p role="alert" id="audit-range-error">{err}</p>
      {/if}
    </FilterGroup>
  {/if}
{/snippet}

{#snippet nothing()}
  <span class="nothing">matches nothing</span>
{/snippet}

{#snippet outcomePill(outcome: ReturnType<typeof outcomeView>)}
  <span
    class="pill tone-{outcome.tone}"
    title={outcome.tone === "neutral" ? outcome.label : undefined}
  >
    <svg
      viewBox="0 0 16 16"
      width="12"
      height="12"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      {#if outcome.shape === "check"}
        <path d="m3 8.5 3.5 3.5L13 4.5" />
      {:else if outcome.shape === "triangle"}
        <path d="M8 2.5 14 13H2zM8 6.5v3M8 11.3v.2" />
      {:else if outcome.shape === "tag"}
        <path d="M2.5 8.5V3a.5.5 0 0 1 .5-.5h5.5l5 5-5.5 5.5z" />
      {:else}
        <path d="m4 4 8 8M12 4l-8 8" />
      {/if}
    </svg>
    <span class="pill-text">{outcome.label}</span>
  </span>
{/snippet}

<!-- One pill per kind of event: a decorative icon and the name, so colour and
     glyph never carry the meaning alone. -->
{#snippet eventPill(e: ServerEvent, words: ReturnType<typeof eventWords>)}
  <span
    class="event-pill ev-{eventTone(e)}"
    title={view.tab === "requests" ? words.label : undefined}
  >
    <AuditIcon name={words.icon} />
    {#if view.tab === "requests" && e.method}
      <span class="method">{e.method}</span>
    {/if}
    <span class={["event-label", { mono: view.tab === "requests" }]}>
      {words.label}
    </span>
  </span>
{/snippet}

{#snippet targetCell(e: ServerEvent, target: ReturnType<typeof targetOf>)}
  {#if target.forge && e.attrs?.repo}
    <!-- The forge's mark leads the name; its word is hidden text. A forge
      with no drawing keeps its badge, in the same place. -->
    <span class="target-mark">
      <ForgeMark forge={target.forge} size={16} alone>
        {#snippet children()}<span aria-hidden="true">
            <ForgeBadge forge={target.forge} />
          </span>{/snippet}
      </ForgeMark><span class="sr-only">{forgeLabelOf(target.forge)}</span>
    </span>
  {/if}
  {#if target.link}
    <!-- A run's target opens the checks: the rule for forge links leaves it
      to openChecks. -->
    <a
      href={target.href}
      data-forge-link={target.checks ? "" : undefined}
      onclick={target.checks
        ? (ev) => openChecks(ev, target.checks!)
        : undefined}
    >
      {target.text}
    </a>
  {:else if target.text}
    <span class={{ muted: !e.attrs?.repo }}>{target.text}</span>
  {/if}
{/snippet}

{#snippet copyButton(e: ServerEvent, words: ReturnType<typeof eventWords>)}
  <button
    type="button"
    class="icon-btn"
    aria-label="Copy event {words.label} at {formatClock(e.at, zone, true)}"
    onclick={() => copyText(JSON.stringify(e, null, 2), e.id)}
  >
    {#if copied === e.id}
      <span class="copied">Copied</span>
    {:else}
      <svg
        viewBox="0 0 16 16"
        width="16"
        height="16"
        aria-hidden="true"
        focusable="false"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
        <path
          d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"
        />
      </svg>
    {/if}
  </button>
{/snippet}

{#snippet openLink(e: ServerEvent, words: ReturnType<typeof eventWords>)}
  <button
    type="button"
    class="icon-btn"
    aria-haspopup="dialog"
    aria-label="Open event {words.label} at {formatClock(e.at, zone, true)}"
    onclick={(ev) => eventDialog?.open(e, ev.currentTarget)}
  >
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  </button>
{/snippet}

{#snippet foot()}
  <div class="foot">
    <p>{footer}</p>
    {#if olderError}
      <p role="alert">{olderError}</p>
    {/if}
    {#if nextBefore}
      <button
        type="button"
        class="clear-filters"
        disabled={loadingOlder}
        onclick={() => load(true)}
      >
        Load older events
      </button>
    {/if}
  </div>
{/snippet}

<AuditEventDialog
  bind:this={eventDialog}
  {zone}
  heading={(e) => {
    const w = eventWords(e);
    return {
      label:
        e.type === "forge_call"
          ? auditDialogTitle(e.subject ?? "", w.label)
          : w.label,
      icon: w.icon,
    };
  }}
  targetOf={(e) => targetOf(e)}
  {openChecks}
  copy={(e) => copyText(JSON.stringify(e, null, 2), e.id)}
  copiedKey={copied}
/>

<PipelineDialog bind:this={pipeline} />

<PullRequestDetailsDialog
  bind:this={dialog}
  trackedRepo={(forge, repo) =>
    repos.some(
      (r) =>
        r.forge === forge && r.fullName.toLowerCase() === repo.toLowerCase(),
    )}
/>

<style>
  .audit-log {
    max-width: 72rem;
    margin: 0 auto;
    padding: 1rem;
  }
  .audit-head {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-start;
    gap: 0.75rem 1.5rem;
    margin-bottom: 1rem;
  }
  .lede {
    margin: 0.25rem 0 0;
    color: var(--ink-3);
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    margin-block: 1rem;
  }
  .audit-controls :global(.filter-pill) {
    gap: 6px;
  }
  /* Chosen, and ruled out by the other filters: still pressed, with the dashed
     edge every choice that matches nothing has, and the words. */
  .audit-controls
    :global(
      .filter-pill[data-no-match="true"]:is(
          [aria-pressed="true"],
          [aria-checked="true"]
        )
    ) {
    border-style: dashed;
  }
  .nothing {
    font-size: 0.75rem;
    font-style: italic;
  }
  .oldest {
    align-self: center;
    color: var(--ink-3);
    font-size: 0.8125rem;
  }
  .note {
    margin: 0 0 1rem;
    padding: 0.5rem 0.75rem;
    color: var(--ink-2);
    background: var(--accent-tint);
    border-radius: 8px;
  }
  .pad {
    padding: 1rem;
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.5rem;
  }
  .new-row {
    display: flex;
    justify-content: center;
    padding-top: 0.5rem;
  }
  .new-pill {
    min-height: var(--tap, 44px);
    padding: 0 14px;
    font: inherit;
    font-size: 0.8125rem;
    color: var(--accent-text, var(--accent));
    background: var(--accent-tint);
    border: 1px solid var(--accent);
    border-radius: 999px;
    cursor: pointer;
  }
  .results-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
    border-bottom: 1px solid var(--border);
  }
  .line {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 0.75rem;
    color: var(--ink-2);
    font-size: 0.8125rem;
  }
  .eyebrow {
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--ink-3);
  }
  /* Six columns don't fit a phone: the table scrolls inside its card, never the page. */
  .table-scroll {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: left;
    padding: 0.5rem 0.75rem;
    vertical-align: middle;
  }
  thead th {
    font-size: 0.75rem;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-3);
  }
  tbody tr:not(.day) {
    border-top: 1px solid var(--border);
  }
  .day th {
    padding-top: 1rem;
    font-weight: 400;
    color: var(--ink-2);
    background: var(--surface-sunken);
  }
  .day strong {
    margin-right: 0.4rem;
    color: var(--ink);
  }
  .mono {
    font-family: var(--mono, ui-monospace, monospace);
    font-size: 0.8125rem;
  }
  /* Time, Outcome and Event never wrap: a column that is short of room makes
     the table scroll, not these cells break per character. */
  .time {
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .outcome,
  .event {
    white-space: nowrap;
  }
  .event-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    padding: 2px 10px 2px 8px;
    font-size: 0.8125rem;
    font-weight: 600;
    white-space: nowrap;
    overflow-wrap: normal;
    border: 1px solid var(--border);
    border-radius: 999px;
    box-sizing: border-box;
  }
  /* A known label is three words or fewer and shows whole. An API route
     pattern can be longer than a phone is wide: it is cut here, and the full
     text is in the pill's title and in the copied event. */
  .event-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .event-pill :global(.audit-icon) {
    flex: none;
    color: inherit;
  }
  .event-pill.ev-plain {
    color: var(--ink-2);
    background: var(--surface-sunken);
  }
  .event-pill.ev-merged {
    color: var(--merged);
    background: var(--merged-bg);
    border-color: currentColor;
  }
  .event-pill.ev-accent {
    color: var(--accent-text, var(--accent));
    background: var(--accent-tint);
    border-color: currentColor;
  }
  .num {
    text-align: right;
  }
  .method {
    font-family: var(--mono, ui-monospace, monospace);
    font-size: 0.6875rem;
    font-weight: 700;
    padding: 2px 6px;
    border: 1px solid var(--control-border);
    border-radius: 4px;
    color: var(--ink-2);
  }
  .target {
    overflow-wrap: break-word;
  }
  .target a {
    color: var(--accent-text, var(--accent));
    text-decoration: underline;
    margin-right: 0.4rem;
  }
  .muted {
    color: var(--ink-3);
  }
  .target-mark {
    display: inline-flex;
    align-items: center;
    vertical-align: middle;
    margin-inline-end: 8px;
    color: var(--ink);
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--ink);
    border: 1px solid currentColor;
    border-radius: 999px;
    white-space: nowrap;
  }
  .pill.tone-good {
    color: var(--good);
    background: var(--good-bg);
  }
  .pill.tone-warn {
    color: var(--warning);
    background: var(--warning-bg);
  }
  .pill.tone-bad {
    color: var(--critical);
    background: var(--critical-bg);
  }
  .pill.tone-neutral {
    color: var(--ink-3);
    background: transparent;
    max-width: 12rem;
  }
  .pill-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .by-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--ink-2);
    background: var(--surface-sunken);
    border: 1px solid var(--control-border);
    border-radius: 999px;
    white-space: nowrap;
  }
  .tools {
    white-space: nowrap;
    text-align: right;
  }
  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: var(--tap, 44px);
    min-height: var(--tap, 44px);
    padding: 0 6px;
    color: var(--ink-2);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .event-row,
  .event-card {
    cursor: pointer;
  }
  .icon-btn:hover {
    color: var(--ink);
  }
  .copied {
    font-size: 0.75rem;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
    border-top: 1px solid var(--border);
    color: var(--ink-3);
    font-size: 0.8125rem;
  }
  .foot p {
    margin: 0;
  }
  .by-inline {
    display: none;
    color: var(--ink-3);
    font-size: 0.8125rem;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* A phone shows one card per event, not a table. */
  .cards {
    padding-bottom: 0.25rem;
  }
  .day-head {
    margin: 0;
    padding: 0.75rem 1rem 0.5rem;
    font-size: 0.875rem;
    font-weight: 400;
    color: var(--ink-2);
  }
  .day-head strong {
    margin-right: 0.4rem;
    color: var(--ink);
  }
  .event-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .event-card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.375rem;
    padding: 0.75rem 1rem;
    border-top: 1px solid var(--border);
  }
  .card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    width: 100%;
  }
  .card-event {
    max-width: 100%;
  }
  .card-target {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 0.25rem;
  }
  .card-target a {
    display: inline-flex;
    align-items: center;
    min-height: var(--tap, 44px);
  }
  .card-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    width: 100%;
  }
  .card-by {
    color: var(--ink-3);
    font-size: 0.8125rem;
  }
  /* Under 1024px the By column folds under the target, so six columns don't
     push the page sideways. */
  @media (max-width: 1023px) {
    .by {
      display: none;
    }
    .by-inline {
      display: block;
    }
    table.requests .by {
      display: table-cell;
    }
  }
</style>
