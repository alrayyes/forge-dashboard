<script lang="ts">
  import { onMount } from "svelte";
  import type { Schema } from "./data/api";
  import AuditIcon from "./AuditIcon.svelte";
  import { auditGroups, auditSubject } from "./audit-event-label";
  import {
    type AuditFilters,
    auditQuery,
    dayGroups,
    outcomeOf,
  } from "./audit-log-query";
  import { mergeEvents, readAuditPage } from "./audit-log-read";

  type ServerEvent = Schema<"ServerEvent">;

  // The server's own record of what it did, newest first: forge actions by
  // default, with the requests and everything else a filter away (#7072).
  let filters = $state<AuditFilters>({
    show: "actions",
    groups: [],
    outcome: "any",
    when: "24h",
  });
  let events = $state<ServerEvent[]>([]);
  let cut = $state(false);
  let nextBefore = $state<string | undefined>(undefined);
  let phase = $state<"loading" | "ready" | "error" | "signed-out">("loading");
  let message = $state("");

  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const offset = (() => {
    const m = -new Date().getTimezoneOffset();
    const sign = m < 0 ? "-" : "+";
    const abs = Math.abs(m);
    return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  })();
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  async function load(older: boolean) {
    const read = await readAuditPage(
      auditQuery(filters, new Date(), older ? nextBefore : undefined),
    );
    if (read.kind === "signed-out") {
      phase = "signed-out";
      return;
    }
    if (read.kind === "error") {
      phase = "error";
      message = read.message;
      return;
    }
    events = older ? mergeEvents(events, read.page.events) : read.page.events;
    cut = read.page.cut;
    nextBefore = read.page.nextBefore;
    phase = "ready";
  }

  function reload() {
    phase = "loading";
    void load(false);
  }

  function toggleGroup(group: string) {
    filters.groups = filters.groups.includes(group)
      ? filters.groups.filter((g) => g !== group)
      : [...filters.groups, group];
    reload();
  }

  // Forge actions never fail worse than a warning, so errors only is not offered.
  const outcomes = $derived(
    filters.show === "actions"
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

  function changeShow() {
    if (filters.show === "actions" && filters.outcome === "errors") {
      filters.outcome = "warnings";
    }
    reload();
  }

  function eventWords(e: ServerEvent) {
    if (e.type === "forge_call") {
      const s = auditSubject(e.subject ?? "");
      return { label: s.label, icon: s.icon };
    }
    const what = [e.method, e.subject ?? e.type].filter(Boolean).join(" ");
    return {
      label: what,
      icon: e.type === "request" ? "code" : "tag",
    } as const;
  }

  function target(e: ServerEvent) {
    const repo = e.attrs?.repo;
    if (!repo) return "";
    return e.attrs?.number ? `${repo}#${e.attrs.number}` : repo;
  }

  const groups = $derived(dayGroups(events, zone));

  onMount(() => {
    void load(false);
  });
</script>

<main class="audit-log">
  <h1>Audit log</h1>

  <form class="filters" onsubmit={(e) => e.preventDefault()}>
    <label>
      Show
      <select bind:value={filters.show} onchange={changeShow}>
        <option value="actions">Forge actions</option>
        <option value="requests">API requests</option>
        <option value="everything">Everything</option>
      </select>
    </label>
    <fieldset>
      <legend>Action</legend>
      {#each auditGroups.filter((g) => g !== "Other") as group (group)}
        <label>
          <input
            type="checkbox"
            checked={filters.groups.includes(group)}
            onchange={() => toggleGroup(group)}
          />
          {group}
        </label>
      {/each}
    </fieldset>
    <label>
      Outcome
      <select bind:value={filters.outcome} onchange={reload}>
        {#each outcomes as [value, name] (value)}
          <option {value}>{name}</option>
        {/each}
      </select>
    </label>
    <label>
      When
      <select bind:value={filters.when} onchange={reload}>
        <option value="1h">Last hour</option>
        <option value="24h">Last 24 hours</option>
        <option value="7d">Last 7 days</option>
      </select>
    </label>
  </form>

  {#if phase === "loading"}
    <p role="status">Loading…</p>
  {:else if phase === "signed-out"}
    <p role="alert">Sign in to read the audit log.</p>
  {:else if phase === "error"}
    <p role="alert">{message}</p>
  {:else}
    {#if cut}
      <p class="note">
        Older events aren't kept, so only the newest are shown.
      </p>
    {/if}
    {#if events.length === 0}
      <p>No events match.</p>
    {:else}
      <table>
        <caption>Times are {zone} ({offset}), newest first.</caption>
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Outcome</th>
            <th scope="col">Event</th>
            <th scope="col">Target</th>
            <th scope="col">By</th>
          </tr>
        </thead>
        {#each groups as day (day.day)}
          <tbody>
            <tr class="day"><th scope="colgroup" colspan="5">{day.day}</th></tr>
            {#each day.events as e (e.id)}
              {@const words = eventWords(e)}
              <tr>
                <td>{time.format(new Date(e.at))}</td>
                <td>{outcomeOf(e)}</td>
                <td><AuditIcon name={words.icon} /> {words.label}</td>
                <td>{target(e)}</td>
                <td>{e.actor ?? ""}</td>
              </tr>
            {/each}
          </tbody>
        {/each}
      </table>
      {#if nextBefore}
        <button type="button" onclick={() => load(true)}>
          Load older events
        </button>
      {/if}
    {/if}
  {/if}
</main>

<style>
  .audit-log {
    max-width: 72rem;
    margin: 0 auto;
    padding: 1rem;
    overflow-wrap: anywhere;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 1.5rem;
    margin-block: 1rem;
  }
  fieldset {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    border: 0;
    padding: 0;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: left;
    padding: 0.35rem 0.5rem;
  }
  .day th {
    padding-top: 1rem;
    color: var(--ink-3);
  }
  .note {
    color: var(--ink-3);
  }
</style>
