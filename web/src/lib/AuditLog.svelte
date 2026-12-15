<script lang="ts">
  import { onMount } from "svelte";
  import type { Schema } from "./data/api";
  import AuditIcon from "./AuditIcon.svelte";
  import {
    auditGroups,
    auditSubject,
    subjectsInGroup,
  } from "./audit-event-label";
  import { auditQuery, dayGroups } from "./audit-log-query";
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
  import { dashboardRead } from "./dashboard-read.svelte";
  import FilterGroup from "./FilterGroup.svelte";
  import FilterPill from "./FilterPill.svelte";
  import { catchItemLinks, type TrackedRepo } from "./in-app-links";
  import LiveControl from "./LiveControl.svelte";
  import PullRequestDetailsDialog from "./PullRequestDetailsDialog.svelte";
  import Tabs from "./Tabs.svelte";
  import { effectiveZone, formatClock, timezone } from "./time.svelte";
  import { zonedInstant } from "./zoned-instant";
  import ForgeBadge from "./ui/ForgeBadge.svelte";
  import { forgeLabelOf } from "./forges";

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

  function reload() {
    // A refused range stays refused until it is fixed; nothing is read for it.
    if (rangeError) return;
    phase = "loading";
    loadingOlder = false;
    void load(false);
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
    rangeError = "";
    writeAddress(true);
    reload();
  }

  function filtersChanged() {
    writeAddress(false);
    reload();
  }

  function toggleGroup(group: string) {
    filters.groups = filters.groups.includes(group)
      ? filters.groups.filter((g) => g !== group)
      : [...filters.groups, group];
    filtersChanged();
  }

  function setOutcome(value: "any" | "warnings" | "errors") {
    filters.outcome = value;
    filtersChanged();
  }

  function setWhen(value: "1h" | "24h" | "7d" | "custom") {
    filters.when = value;
    rangeError = "";
    if (value === "custom") changeRange();
    else filtersChanged();
  }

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

  const groupIcon = (group: string) =>
    auditSubject(subjectsInGroup(group)[0] ?? "").icon;

  // The tracked repositories, for a target's address and its in-app dialog.
  const repos = $derived(
    ((dashboardRead.data?.repos ?? []) as TrackedRepo[]).filter(
      (r) => r?.url && r.fullName,
    ),
  );

  function targetOf(e: ServerEvent) {
    const repo = e.attrs?.repo;
    const forge = e.attrs?.forge ?? "";
    if (!repo) {
      return {
        text: forge ? `All ${forgeLabelOf(forge)} repositories` : "",
        href: "",
        forge,
        link: false,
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
    };
  }

  function eventWords(e: ServerEvent) {
    if (e.type === "forge_call") {
      const s = auditSubject(e.subject ?? "");
      return { label: s.label, icon: s.icon };
    }
    return {
      label: e.subject ?? e.type,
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

  onMount(() => {
    void load(false);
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
      <form class="card filter-card" onsubmit={(e) => e.preventDefault()}>
        {#if view.tab === "actions"}
          <FilterGroup label="Action" id="audit-action">
            <FilterPill
              pressed={filters.groups.length === 0}
              onclick={() => {
                filters.groups = [];
                filtersChanged();
              }}
            >
              Any
            </FilterPill>
            {#each auditGroups.filter((g) => g !== "Other") as group (group)}
              <FilterPill
                pressed={filters.groups.includes(group)}
                onclick={() => toggleGroup(group)}
              >
                <AuditIcon name={groupIcon(group)} />
                {group}
              </FilterPill>
            {/each}
          </FilterGroup>
        {/if}
        <FilterGroup label="Outcome" id="audit-outcome">
          {#each outcomes as [value, name] (value)}
            <FilterPill
              pressed={filters.outcome === value}
              onclick={() => setOutcome(value)}
            >
              {name}
            </FilterPill>
          {/each}
        </FilterGroup>
        <FilterGroup label="When" id="audit-when">
          {#each [["1h", "Last hour"], ["24h", "Last 24 hours"], ["7d", "Last 7 days"], ["custom", "Custom…"]] as const as [value, name] (value)}
            <FilterPill
              pressed={filters.when === value}
              onclick={() => setWhen(value)}
            >
              {name}
            </FilterPill>
          {/each}
          {#if oldestKept}
            <span class="oldest">Oldest kept: {oldestKept}</span>
          {/if}
        </FilterGroup>
        {#if filters.when === "custom"}
          <div class="range">
            <label>
              From
              <input
                type="datetime-local"
                bind:value={filters.from}
                onchange={changeRange}
                aria-invalid={rangeError ? "true" : undefined}
                aria-describedby={rangeError ? "audit-range-error" : undefined}
              />
            </label>
            <label>
              To
              <input
                type="datetime-local"
                bind:value={filters.to}
                onchange={changeRange}
                aria-invalid={rangeError ? "true" : undefined}
                aria-describedby={rangeError ? "audit-range-error" : undefined}
              />
            </label>
            {#if rangeError}
              <p role="alert" id="audit-range-error">{rangeError}</p>
            {/if}
          </div>
        {/if}
        {#if !isDefault(filters)}
          <button type="button" class="clear-filters" onclick={clearFilters}>
            Clear filters
          </button>
        {/if}
      </form>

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
                onclick={() => copyText(JSON.stringify(events, null, 2), "all")}
              >
                {copied === "all" ? "Copied" : "Copy results as JSON"}
              </button>
            {/if}
          </div>
          {#if events.length === 0}
            <div class="pad empty">
              <p>No events match.</p>
              {#if !isDefault(filters)}
                <button
                  type="button"
                  class="clear-filters"
                  onclick={clearFilters}
                >
                  Clear filters
                </button>
              {/if}
            </div>
          {:else}
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <div
              class="table-scroll"
              role="region"
              aria-label="Events"
              tabindex="0"
            >
              <table class:requests={view.tab === "requests"}>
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
                  {@const heading = dayHeading(day.day, now, zone)}
                  <tbody>
                    <tr class="day">
                      <th scope="colgroup" colspan="6">
                        {#if heading.lead}<strong>{heading.lead}</strong>{/if}
                        {heading.date}
                      </th>
                    </tr>
                    {#each day.events as e (e.id)}
                      {@const words = eventWords(e)}
                      {@const outcome = outcomeView(e)}
                      {@const by = byOf(e)}
                      {@const target = targetOf(e)}
                      <tr>
                        <td class="mono">{formatClock(e.at, zone, true)}</td>
                        <td>
                          <span class="pill tone-{outcome.tone}">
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
                              {:else}
                                <path d="m4 4 8 8M12 4l-8 8" />
                              {/if}
                            </svg>
                            {outcome.label}
                          </span>
                        </td>
                        <td class="event">
                          <span class="event-name">
                            <AuditIcon name={words.icon} />
                            {#if view.tab === "requests" && e.method}
                              <span class="method">{e.method}</span>
                            {/if}
                            <strong class:mono={view.tab === "requests"}>
                              {words.label}
                            </strong>
                          </span>
                        </td>
                        {#if view.tab === "actions"}
                          <td class="target">
                            {#if target.link}
                              <a href={target.href}>{target.text}</a>
                            {:else if target.text}
                              <span class:muted={!e.attrs?.repo}>
                                {target.text}
                              </span>
                            {/if}
                            {#if target.forge && e.attrs?.repo}
                              <ForgeBadge forge={target.forge} />
                            {/if}
                            {#if showBy}
                              <span class="by-inline">
                                by {by.server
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
                            {#if by.server}
                              <span class="server-tag">server</span>
                            {:else}
                              {by.text === "You" ? "you" : by.text}
                            {/if}
                          </td>
                        {/if}
                        <td class="tools">
                          <button
                            type="button"
                            class="icon-btn"
                            aria-label="Copy event {words.label} at {formatClock(
                              e.at,
                              zone,
                              true,
                            )}"
                            onclick={() =>
                              copyText(JSON.stringify(e, null, 2), e.id)}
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
                                <rect
                                  x="5.5"
                                  y="5.5"
                                  width="8"
                                  height="8"
                                  rx="1.5"
                                />
                                <path
                                  d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"
                                />
                              </svg>
                            {/if}
                          </button>
                          {#if view.tab === "actions" && target.link}
                            <a
                              class="icon-btn"
                              href={target.href}
                              aria-label="Open {target.text}"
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
                            </a>
                          {/if}
                        </td>
                      </tr>
                    {/each}
                  </tbody>
                {/each}
              </table>
            </div>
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
          {/if}
        {/if}
      </div>
    {/snippet}
  </Tabs>

  <p class="sr-only" role="status" aria-live="polite">{announcement}</p>
</div>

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
    overflow-wrap: anywhere;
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
  .filter-card {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 0.75rem 1rem;
  }
  .filter-card :global(.filter-pill) {
    gap: 6px;
  }
  .oldest {
    align-self: center;
    color: var(--ink-3);
    font-size: 0.8125rem;
  }
  .range {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 1.5rem;
  }
  .range label {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .range input,
  .clear-filters {
    min-height: var(--tap, 44px);
  }
  .filter-card .clear-filters {
    align-self: flex-start;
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
    background: var(--surface-2, transparent);
  }
  .day strong {
    margin-right: 0.4rem;
    color: var(--ink);
  }
  .mono {
    font-family: var(--mono, ui-monospace, monospace);
    font-size: 0.8125rem;
  }
  .num {
    text-align: right;
  }
  .event-name {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .event-name :global(.audit-icon) {
    color: var(--ink-3);
    flex: none;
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
  .target a {
    color: var(--accent-text, var(--accent));
    text-decoration: underline;
    margin-right: 0.4rem;
  }
  .muted {
    color: var(--ink-3);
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
  .server-tag {
    font-family: var(--mono, ui-monospace, monospace);
    font-size: 0.75rem;
    padding: 2px 6px;
    border: 1px solid var(--control-border);
    border-radius: 4px;
    color: var(--ink-2);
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
