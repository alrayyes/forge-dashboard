<script module lang="ts">
  import { UPDATING_MESSAGE } from "#lib/features/forge-health/index.js";
  import { goToSignIn } from "#lib/data/sign-in.js";

  // What the Branches page hands the dialog to open it.
  export type AdvisoriesTarget = {
    forge: string;
    fullName: string;
    // The default branch, shown under the title.
    branch?: string;
    // The row's own count and severity, shown in the header before any list
    // arrives, and whether the server keeps the list (listReadAt).
    advisories?: Advisories;
    // The repository's open leaked secrets, listed above the advisories.
    secrets?: SecretAlert[];
    // The vulnerabilities reported privately to the repository, after the
    // secrets and before the advisories.
    reports?: VulnerabilityReport[];
    // The open code scanning alerts, after the reports and before the
    // advisories.
    codeAlerts?: CodeScanningAlert[];
    // A read of the list already out, started when the pill was hovered: the
    // dialog waits on it rather than make a second.
    warm?: Promise<AdvisoryRead>;
    // The control to give focus back to when the dialog closes.
    opener?: HTMLElement | null;
    onClose?: () => void;
  };
</script>

<script lang="ts">
  import { fromAction } from "svelte/attachments";
  // The open dependency advisories of one repository: a list sorted by severity
  // and a detail view for the row picked, both drawn from the one read made when
  // the dialog opens. Like the pipeline dialog it is a native modal: Escape, the
  // close button and a click on the backdrop close it, and focus goes back to
  // the control that opened it.
  import { tick } from "svelte";
  import {
    acceptHref,
    accountFor,
    dialogNote,
    type UnacceptedAccount,
  } from "#lib/data/unaccepted-permissions.js";
  import FilterGroup from "#lib/FilterGroup.svelte";
  import FilterPill from "#lib/FilterPill.svelte";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import { forgeLabelOf } from "#lib/forges.js";
  import {
    type CodeScanningAlert,
    codeAlertsOf,
  } from "#lib/features/needs-you/code-scanning-alerts.js";
  import {
    type SecretAlert,
    SECRET_WORKS,
    secretsOf,
  } from "#lib/features/needs-you/secret-alerts.js";
  import {
    reportsOf,
    type VulnerabilityReport,
  } from "#lib/features/needs-you/vulnerability-reports.js";
  import LoadFailureActions from "#lib/LoadFailureActions.svelte";
  import { highlightCode } from "#lib/highlight-dom.js";
  import { renderMarkdown } from "#lib/markdown.js";
  import {
    type Advisories,
    advisoryPill,
    ago,
    httpHref,
  } from "#lib/main-branches.js";
  import { formatWithAge } from "#lib/time.svelte.js";
  import {
    type AdvisoryItem,
    type AdvisoryList,
    type AlertRow,
    type ShowFilter,
    alertRows,
    chipsOf,
    cvssBand,
    epssText,
    filterRows,
    forgeWords,
    keyOf,
    listNote,
    olderNote,
    sameContent,
    summaryOf,
    unreadableText,
    readAdvisoryList,
    type AdvisoryRead,
    referenceLinks,
    showCounts,
  } from "#lib/advisories-dialog.js";

  // What accounts have not accepted, which is why a kind of alert may be
  // missing from the list.
  let { unaccepted = [] }: { unaccepted?: UnacceptedAccount[] } = $props();

  let dialog: HTMLDialogElement;
  let body: HTMLDivElement | undefined = $state();
  let target = $state<AdvisoriesTarget | null>(null);
  let phase = $state<"loading" | "error" | "ready">("loading");
  // A read that failed like a restart is waiting to try again (#7471).
  let updating = $state(false);
  let message = $state("");
  let list = $state<AdvisoryList | null>(null);
  // A refresh is out. The list stays up behind it.
  let refreshing = $state(false);
  // Set when the last refresh failed: the list on show is the last good one.
  let older = $state("");
  // The server holds no list for this row, so the first read is a real wait.
  let cold = $state(true);
  let filter = $state<ShowFilter>("all");
  let selected = $state<string | null>(null);
  // The vulnerability report whose own page is open, by id.
  let openedReport = $state<string | null>(null);
  let html = $state<Record<string, string>>({});
  // Why a description could not be drawn, by advisory.
  let failed = $state<Record<string, string>>({});
  // The text each description was last drawn from, or is being drawn from.
  let sources: Record<string, string> = {};
  // The list's scroll position, put back when the way back from a detail lands.
  let scrolled = 0;
  // Only the newest request may draw.
  let request = 0;
  // Which opening this is: a description rendered for one is not for the next.
  let opening = 0;
  // A refresh from the forge is out.
  let liveOut = false;
  // The row moved while a read was out that must not be dropped.
  let moved = false;

  const account = $derived(
    target ? accountFor(unaccepted, target.forge, target.fullName) : undefined,
  );
  const unacceptedNote = $derived(dialogNote(account));
  const secrets = $derived(target?.secrets ?? []);
  // A repository with a leaked secret and no advisories to show: the dialog
  // holds only the secrets the page already has, so it reads nothing.
  const onlySecrets = (row: AdvisoriesTarget | null) =>
    (row?.secrets?.length ?? 0) +
      (row?.reports?.length ?? 0) +
      (row?.codeAlerts?.length ?? 0) >
      0 && advisoryPill(row?.advisories) === null;
  const secretsOnly = $derived(onlySecrets(target));
  const reports = $derived(target?.reports ?? []);
  const codeAlerts = $derived(target?.codeAlerts ?? []);
  const items = $derived(list?.advisories ?? []);
  const rows = $derived(alertRows(secrets, reports, codeAlerts, items));
  const counts = $derived(showCounts(rows));
  // The last alert of the chosen kind can go while the dialog is open.
  const active = $derived(counts[filter] > 0 ? filter : "all");
  const shown = $derived(filterRows(rows, active));
  const current = $derived(
    selected === null
      ? null
      : (items.find((i) => keyOf(i) === selected) ?? null),
  );
  // Gone from the list (answered meanwhile), the page closes with it.
  const reportOpen = $derived(
    openedReport === null
      ? null
      : (reports.find((r) => r.id === openedReport) ?? null),
  );
  const inDetail = $derived(current !== null || reportOpen !== null);
  const summary = $derived(summaryOf(target?.advisories, list));
  // The alerts page: the list's own once it is here, the row's before that, so
  // the header holds the same controls while it loads.
  const forgeUrl = $derived(list?.url ?? target?.advisories?.url ?? "");
  const forgeName = $derived(target ? forgeLabelOf(target.forge) : "");
  const words = $derived(forgeWords(target?.forge ?? ""));
  const FILTERS: { key: ShowFilter; label: string }[] = [
    { key: "all", label: "All open" },
    { key: "leaked", label: "Leaked secret" },
    { key: "reported", label: "Reported to you" },
    { key: "critical", label: "Critical" },
    { key: "high", label: "High" },
    { key: "medium", label: "Medium" },
    { key: "low", label: "Low" },
  ];
  const partialNote =
    "Some packages were left out because they may be private, so this list covers only the rest.";

  export function open(next: AdvisoriesTarget) {
    if (dialog.open) return;
    target = next;
    filter = "all";
    selected = null;
    opening++;
    html = {};
    failed = {};
    sources = {};
    list = null;
    older = "";
    refreshing = false;
    liveOut = false;
    cold = !next.advisories?.listReadAt;
    void load(next, true);
    dialog.showModal();
  }

  // `warm` is the read a hover started; it serves the first load only, so Try
  // again asks afresh.
  async function load(row: AdvisoriesTarget, useWarm = false) {
    const mine = ++request;
    moved = false;
    updating = false;
    if (onlySecrets(row)) {
      phase = "ready";
      return;
    }
    phase = "loading";
    // The hover's warm read serves the first load as it is; the dialog's own
    // read waits out a restart (#7471).
    const result = await ((useWarm ? row.warm : undefined) ??
      readAdvisoryList(row.forge, row.fullName, undefined, {
        retry: {
          shouldStop: () => mine !== request,
          onWaiting: () => {
            if (mine === request) updating = true;
          },
        },
      }));
    if (mine !== request) return;
    updating = false;
    if (result.kind === "signed-out") {
      goToSignIn();
      return;
    }
    if (result.kind === "error") {
      message = `Couldn't load the advisories for ${row.fullName}: ${result.message}`;
      phase = "error";
      return;
    }
    list = result.list;
    older = listNote(result.list);
    phase = "ready";
    void catchUp();
  }

  // `note` is what a failed refresh said, which the read after it keeps.
  async function catchUp(note = "") {
    if (!moved) return;
    moved = false;
    await reread(false);
    if (note) older = note;
  }

  // The board moved on. Its row says when the server's list did, so a changed
  // row is read again, from what the server keeps: the forge isn't asked (#6992).
  // The page's leaked secrets come with the rows, so one closed or found while
  // the dialog is open shows at once.
  export function follow(
    rows: {
      forge: string;
      fullName: string;
      advisories?: Advisories;
    }[],
    alerts?: readonly SecretAlert[],
    vulnerabilityReports?: readonly VulnerabilityReport[],
    scanning?: readonly CodeScanningAlert[],
  ) {
    const open = target;
    if (!open) return;
    let next = open;
    if (alerts) {
      const now = secretsOf(alerts, open.forge, open.fullName);
      if (JSON.stringify(now) !== JSON.stringify(open.secrets ?? []))
        next = { ...next, secrets: now };
    }
    if (vulnerabilityReports) {
      const now = reportsOf(vulnerabilityReports, open.forge, open.fullName);
      if (JSON.stringify(now) !== JSON.stringify(open.reports ?? []))
        next = { ...next, reports: now };
    }
    if (scanning) {
      const now = codeAlertsOf(scanning, open.forge, open.fullName);
      if (JSON.stringify(now) !== JSON.stringify(open.codeAlerts ?? []))
        next = { ...next, codeAlerts: now };
    }
    const now = rows.find(
      (r) => r.forge === open.forge && r.fullName === open.fullName,
    )?.advisories;
    const moved_ = !!now && stampOf(now) !== stampOf(open.advisories);
    if (moved_) next = { ...next, advisories: now, warm: undefined };
    if (next !== open) target = next;
    if (!moved_ || onlySecrets(next)) return;
    // Advisories that were never read start now.
    if (onlySecrets(open)) {
      cold = true;
      void load(next);
      return;
    }
    // Replacing the first load or a refresh would throw away what the user
    // asked for: read again once it has landed.
    if (phase === "loading" || liveOut) moved = true;
    else if (phase === "ready") void reread(false);
  }

  const stampOf = (a: Advisories | undefined) =>
    [a?.state, a?.count, a?.highest, a?.listReadAt, a?.partial].join("|");

  function refresh() {
    if (!refreshing && phase === "ready") void reread(true);
  }

  // Read the list behind the one on show, from the forge when `live`. The list
  // is swapped only when its content changed, and then the row being read keeps
  // its place.
  async function reread(live: boolean) {
    const row = target;
    if (!row) return;
    const mine = ++request;
    refreshing = true;
    liveOut = live;
    if (live) moved = false;
    const result = await readAdvisoryList(
      row.forge,
      row.fullName,
      (url) => fetch(url),
      { refresh: live },
    );
    if (mine !== request) return;
    refreshing = false;
    liveOut = false;
    if (result.kind === "signed-out") {
      goToSignIn();
      return;
    }
    if (result.kind === "error") {
      older = olderNote(list?.readAt);
    } else {
      older = listNote(result.list);
      if (!list || !sameContent(list, result.list)) await swap(result.list);
    }
    await catchUp(result.kind === "error" ? older : "");
  }

  // Put a changed list on screen, then scroll so the first row that was in
  // view sits where it did.
  async function swap(next: AdvisoryList) {
    const drawn = [
      ...(body?.querySelectorAll<HTMLElement>(".adv-list > li > [data-key]") ??
        []),
    ];
    const edge = body?.getBoundingClientRect().top ?? 0;
    const anchor = drawn.find((r) => r.getBoundingClientRect().bottom > edge);
    const key = anchor?.dataset.key;
    const offset = anchor ? anchor.getBoundingClientRect().top - edge : 0;
    list = next;
    await tick();
    // The open advisory's description may be new or changed.
    const open = next.advisories.find((i) => keyOf(i) === selected);
    if (open && sources[keyOf(open)] !== open.description) {
      // Focus on Try again, or on a link in the old text, would be lost.
      const held = body?.querySelector(
        ".adv-description:focus-within, " + RETRY + ":focus",
      );
      void (held ? describeKeepingFocus(open) : describe(open));
    }
    if (!body || key === undefined) return;
    const same = body.querySelector<HTMLElement>(`[data-key="${key}"]`);
    if (same)
      body.scrollTop += same.getBoundingClientRect().top - edge - offset;
  }

  function closed() {
    request++;
    const done = target;
    target = null;
    selected = null;
    openedReport = null;
    done?.opener?.focus();
    done?.onClose?.();
  }

  function outside(event: MouseEvent) {
    if (event.target === dialog) dialog.close();
  }

  async function show(item: AdvisoryItem) {
    scrolled = body?.scrollTop ?? 0;
    selected = keyOf(item);
    await tick();
    if (body) body.scrollTop = 0;
    // The Back button is first in the tab order; the keyboard starts there.
    dialog.querySelector<HTMLElement>(".adv-back")?.focus();
    await describe(item);
  }

  const RETRY = '[data-testid="advisory-description-retry"]';

  // Draws a description unless the same text is drawn or on its way already. A
  // failure is kept apart from the drawn text, so the next try asks again.
  async function describe(item: AdvisoryItem) {
    if (!item.description) return;
    const key = keyOf(item);
    const source = item.description;
    if (sources[key] === source && failed[key] === undefined) return;
    sources[key] = source;
    const mine = opening;
    delete failed[key];
    // The dialog may have closed or opened on another repo meanwhile, or a
    // refresh brought newer text.
    const stale = () => mine !== opening || sources[key] !== source;
    let text: string;
    try {
      text = await renderMarkdown(source, { underHeading: true });
    } catch (error) {
      if (stale()) return;
      // Older text must not pass for the current one.
      delete html[key];
      failed[key] = error instanceof Error ? error.message : String(error);
      return;
    }
    if (!stale()) html[key] = text;
  }

  // What held focus is replaced by what comes next (Try again, or a link in
  // the old text), so focus moves to the description, or to Try again when
  // there is none.
  async function describeKeepingFocus(item: AdvisoryItem) {
    await describe(item);
    await tick();
    const lost =
      document.activeElement === document.body ||
      document.activeElement === dialog;
    if (lost && selected === keyOf(item))
      (
        dialog.querySelector<HTMLElement>(".adv-description") ??
        dialog.querySelector<HTMLElement>(RETRY)
      )?.focus();
  }

  async function showReport(item: VulnerabilityReport) {
    scrolled = body?.scrollTop ?? 0;
    openedReport = item.id;
    await tick();
    if (body) body.scrollTop = 0;
    dialog.querySelector<HTMLElement>(".adv-back")?.focus();
  }

  async function back() {
    const key = selected ?? openedReport;
    selected = null;
    openedReport = null;
    await tick();
    if (body) body.scrollTop = scrolled;
    dialog
      .querySelector<HTMLElement>(`[data-key="${key}"]`)
      ?.focus({ preventScroll: true });
  }

  function pick(key: ShowFilter) {
    filter = key;
  }

  const sevLabel = (s: string | undefined) =>
    s ? s.charAt(0).toUpperCase() + s.slice(1) : "Unrated";
</script>

<dialog
  bind:this={dialog}
  id="advisories-dialog"
  class="adv-dialog"
  aria-labelledby="adv-title"
  onclose={closed}
  onclick={outside}
  data-testid="advisories-dialog"
>
  <div class="adv-header" data-testid="advisories-header">
    <div class="adv-heading">
      {#if inDetail}
        <button
          type="button"
          class="adv-back"
          data-testid="advisory-back"
          aria-label="Back to alerts"
          onclick={back}
        >
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            focusable="false"
          >
            <path d="M15 18l-6-6 6-6" />
          </svg>Back to alerts
        </button>
      {/if}
      {#if !inDetail}
        <h2 class="adv-title" id="adv-title">Security alerts</h2>
        <p class="adv-subtitle">
          {target?.fullName ?? ""}{target?.branch ? ` · ${target.branch}` : ""}
          <span class="adv-source">{forgeName}</span>
        </p>
        <p class="adv-summary" data-testid="advisories-summary">{summary}</p>
      {/if}
    </div>
    <div class="adv-header-actions">
      {#if !inDetail && forgeUrl && httpHref(forgeUrl)}
        {@render openLink(forgeUrl)}
      {/if}
      <button
        type="button"
        class="adv-close dialog-close"
        aria-label="Close"
        onclick={() => dialog.close()}
      >
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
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
  </div>

  <!-- Outside the scrolling body, so Refresh and the older line stay in view
       however far the list is scrolled, and their room is held while the list
       loads so nothing below them moves when it arrives. -->
  {#if !inDetail && !secretsOnly}
    {@render meta()}
  {/if}

  <div class="adv-body" bind:this={body} aria-busy={phase === "loading"}>
    {#if reportOpen}
      {@render reportDetail(reportOpen)}
    {:else if current}
      {@render detail(current)}
    {:else}
      <!-- What is left to say about the advisory read. The alerts the page
           already holds are listed whatever it did. -->
      {#if secretsOnly}
        <!-- There is no advisory list to wait on. -->
      {:else if phase === "loading"}
        {#if cold}
          <p class="adv-status" data-testid="advisories-loading" role="status">
            {updating ? UPDATING_MESSAGE : "Loading advisories…"}
          </p>
        {/if}
      {:else if phase === "error"}
        <p class="adv-status adv-error" role="alert">{message}</p>
        {#snippet retryButton()}
          <button
            type="button"
            class="adv-ghost"
            data-testid="advisories-retry"
            onclick={() => target && load(target)}
          >
            Try again
          </button>
        {/snippet}
        <LoadFailureActions
          failure={{
            error: message,
            forge: forgeName,
            repository: target?.fullName,
            branch: target?.branch,
          }}
          retry={retryButton}
        />
      {:else if list?.state === "unknown"}
        <p class="adv-status" data-testid="advisories-unknown" role="status">
          The advisories could not be read. {unreadableText(
            target?.forge ?? "",
            list.reason,
          )}
        </p>
      {:else}
        {#if items.length === 0}
          <p class="adv-status" data-testid="advisories-empty" role="status">
            {words.empty}
          </p>
        {/if}
        {#if list?.partial}
          <p class="adv-status" data-testid="advisories-partial" role="status">
            {partialNote}
          </p>
        {/if}
      {/if}
      {#if account && unacceptedNote}
        <p class="adv-status" data-testid="advisories-unaccepted">
          {unacceptedNote}
          <a
            href={acceptHref(account)}
            target={account.url ? "_blank" : undefined}
            rel={account.url ? "noopener noreferrer" : undefined}
          >
            How to accept them{#if account.url}<span class="sr-only">
                (opens in a new tab)
              </span>{/if}
          </a>
        </p>
      {/if}
      {#if rows.length > 0}
        {@render alerts()}
      {/if}
    {/if}
  </div>

  <!-- The detail view has Back and Close in its header, so it needs no footer
       repeating them (#3390). -->
  {#if !inDetail}
    <div class="adv-footer">
      <button type="button" class="adv-ghost" onclick={() => dialog.close()}>
        Close
      </button>
    </div>
  {/if}
</dialog>

{#snippet meta()}
  <div class="adv-meta">
    <p class="adv-older" data-testid="advisories-older" role="status">
      {older}
    </p>
    <button
      type="button"
      class={[
        "adv-ghost",
        { "adv-held": phase !== "ready" || list?.state !== "known" },
      ]}
      data-testid="advisories-refresh"
      aria-busy={refreshing}
      onclick={refresh}
    >
      Refresh
    </button>
  </div>
{/snippet}

{#snippet alerts()}
  <div class="adv-filters">
    <FilterGroup label="Show" id="adv-show">
      {#each FILTERS as f (f.key)}
        {#if f.key === "all" || counts[f.key] > 0}
          <FilterPill
            data-testid="advisory-filter-{f.key}"
            pressed={active === f.key}
            count={f.key === "all" ? undefined : counts[f.key]}
            onclick={() => pick(f.key)}
          >
            {f.label}
          </FilterPill>
        {/if}
      {/each}
    </FilterGroup>
    <span class="adv-sorted">Most urgent first</span>
  </div>
  <ul class="adv-list" aria-label="Alerts">
    {#each shown as row (`${row.kind} ${row.key}`)}
      <li>{@render alertRow(row)}</li>
    {/each}
  </ul>
{/snippet}

{#snippet alertRow(row: AlertRow)}
  {#if row.kind === "secret"}
    {@render leaked(row.alert, row.key)}
  {:else if row.kind === "report"}
    {@render reported(row.report)}
  {:else if row.kind === "code"}
    {@render scanned(row.alert, row.key)}
  {:else}
    {@render advisory(row.item)}
  {/if}
{/snippet}

<!-- A leaked secret is urgent in words and a key, not by colour alone. The
     secret itself never reaches the page: the alert has no field for it. -->
{#snippet leaked(alert: SecretAlert, key: string)}
  <div class="adv-card" data-testid="secret-alert-row" data-key={key}>
    <span class="adv-secret-badge">
      <svg
        viewBox="0 0 16 16"
        width="12"
        height="12"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <circle cx="5" cy="8" r="3" />
        <path d="M8 8h6.5M12 8v3M14.5 8v2" />
      </svg>
      Leaked secret
    </span>
    <span class="adv-card-side">
      <span class="adv-row-main">
        <span class="adv-row-title">{alert.secretType}</span>
        <span class="adv-row-meta">
          {SECRET_WORKS[alert.validity]} Revoke it where it was issued, then close
          the alert. Found {ago(alert.createdAt)}.
        </span>
      </span>
      {#if httpHref(alert.url)}
        <a
          class="adv-ghost"
          href={alert.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open<span class="sr-only">
            {" "}the leaked secret {alert.secretType} on {forgeName} (opens in a new
            tab)
          </span>
        </a>
      {/if}
    </span>
  </div>
{/snippet}

<!-- A vulnerability someone reported privately and nobody has answered. The
     chip says so in words and a shield, not by colour alone. The reporter's
     description never reaches the page, so only their own summary shows. -->
{#snippet reported(item: VulnerabilityReport)}
  <div class="adv-card" data-testid="report-row">
    <span class="adv-badge-cell">
      {#if item.severity}{@render sev(item.severity)}{/if}
    </span>
    <span class="adv-card-side">
      <button
        type="button"
        class="adv-report-open"
        data-testid="report-open"
        data-key={item.id}
        onclick={() => showReport(item)}
      >
        <span class="adv-row-main">
          <span class="adv-row-title">{item.title}</span>
          <span class="adv-chips">
            <span class="adv-report-badge">
              <svg
                viewBox="0 0 16 16"
                width="12"
                height="12"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  d="M8 1.5 13.5 3.5v4c0 3-2.3 5.5-5.5 7-3.2-1.5-5.5-4-5.5-7v-4z"
                />
              </svg>
              Reported to you
            </span>
            {" "}
            <span class="adv-chip">Waiting for you</span>
          </span>
          <span class="adv-row-meta">Reported {ago(item.createdAt)}</span>
        </span>
      </button>
      {#if httpHref(item.url)}
        <a
          class="adv-ghost"
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open<span class="sr-only">
            {" "}the report {item.title} on {forgeName} (opens in a new tab)
          </span>
        </a>
      {/if}
    </span>
  </div>
{/snippet}

<!-- A report's own page. Only what the list already holds shows: the
     reporter's description is never read, and answering is done on GitHub. -->
{#snippet reportDetail(item: VulnerabilityReport)}
  <div data-testid="report-detail">
    <div class="adv-detail-head">
      <h2 class="adv-title" id="adv-title">{item.title}</h2>
      <p class="adv-subtitle">
        {target?.fullName ?? ""}{target?.branch ? ` · ${target.branch}` : ""}
      </p>
      {#if httpHref(item.url)}{@render openLink(item.url)}{/if}
    </div>
    <div class="adv-badges">
      <span class="adv-chip">Open</span>
      {#if item.severity}{@render sev(item.severity)}{/if}
    </div>
    <p class="adv-report-note">
      Someone reported this privately against your own code. Only you can read
      it here. Answer, accept or close it on {forgeName}.
    </p>
    <dl class="adv-fields">
      <div>
        <dt>State</dt>
        <dd>Waiting for you</dd>
      </div>
      {#if item.reporter}
        <div>
          <dt>Reported by</dt>
          <dd>{item.reporter}</dd>
        </div>
      {/if}
      <div>
        <dt>Opened</dt>
        <dd>{formatWithAge(item.createdAt)}</dd>
      </div>
    </dl>
  </div>
{/snippet}

<!-- A finding of the code scanner. Only its rule, severity and age reach the
     page: the server keeps no code, path or message. -->
{#snippet scanned(item: CodeScanningAlert, key: string)}
  <div class="adv-card" data-testid="code-alert-row" data-key={key}>
    <span class="adv-badge-cell">
      {#if item.severity}{@render sev(item.severity)}{/if}
    </span>
    <span class="adv-card-side">
      <span class="adv-row-main">
        <span class="adv-row-title">{item.rule}</span>
        <span class="adv-chips">
          <span class="adv-chip">Code scanning</span>
        </span>
        <span class="adv-row-meta">Opened {ago(item.createdAt)}</span>
      </span>
      {#if httpHref(item.url)}
        <a
          class="adv-ghost"
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open<span class="sr-only">
            {" "}the code scanning alert {item.rule} on {forgeName} (opens in a new
            tab)
          </span>
        </a>
      {/if}
    </span>
  </div>
{/snippet}

{#snippet advisory(item: AdvisoryItem)}
  <button
    type="button"
    class="adv-row"
    data-testid="advisory-row"
    data-number={item.number}
    data-key={keyOf(item)}
    onclick={() => show(item)}
  >
    {@render sev(item.severity)}
    <span class="adv-row-main">
      <span class="adv-row-title">{item.summary}</span>
      <span class="adv-chips">
        {#each chipsOf(item) as chip (chip.kind)}
          <span class="adv-chip adv-chip-{chip.kind}">
            {chip.text}{chip.detail ? ` · ${chip.detail}` : ""}
          </span>
          {" "}
        {/each}
      </span>
      <span class="adv-row-meta">
        {#if item.manifestPath}{words.foundIn}
          <code>{item.manifestPath}</code>{/if}
        {#if item.openedAt}{item.manifestPath
            ? " · "
            : ""}{`${words.dateWord} ${ago(item.openedAt)}`}{/if}
      </span>
    </span>
  </button>
{/snippet}

{#snippet sev(severity: string | undefined)}
  <span class="adv-sev" data-severity={severity ?? "none"}>
    <svg
      viewBox="0 0 16 16"
      width="12"
      height="12"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      {#if severity === "critical" || severity === "high"}<path
          d="M8 1.5 15 14H1z"
        />{:else if severity === "medium"}<path
          d="M8 1.5 14.5 8 8 14.5 1.5 8z"
        />{:else}<circle cx="8" cy="8" r="5.5" />{/if}
    </svg>{sevLabel(severity)}
  </span>
{/snippet}

{#snippet openLink(href: string)}
  <a
    class="adv-ghost"
    data-testid="advisory-open-on-forge"
    {href}
    target="_blank"
    rel="noopener noreferrer"
    aria-label="Open on {words.linkName} (opens in a new tab)"
  >
    <ForgeMark forge={target?.forge} />Open on {words.linkName}
  </a>
{/snippet}

{#snippet detail(item: AdvisoryItem)}
  <!-- The title block scrolls with the body, so a long title does not take the
       screen from the description on a small phone (#3390). -->
  <div class="adv-detail-head">
    <h2 class="adv-title" id="adv-title">{item.summary}</h2>
    <p class="adv-subtitle">
      {target?.fullName ?? ""}{target?.branch ? ` · ${target.branch}` : ""}
    </p>
    {#if item.url && httpHref(item.url)}{@render openLink(item.url)}{/if}
  </div>
  <div class="adv-badges">
    <span class="adv-chip">{item.state === "open" ? "Open" : item.state}</span>
    {@render sev(item.severity)}
    {#if item.id && item.id !== item.ghsaId && item.id !== item.cveId}<span
        class="adv-chip adv-id"
      >
        {item.id}
      </span>{/if}
    {#if item.ghsaId}<span class="adv-chip adv-id">{item.ghsaId}</span>{/if}
    {#if item.cveId}<span class="adv-chip adv-id">{item.cveId}</span>{/if}
  </div>
  <dl class="adv-fields" data-testid="advisory-detail">
    {#if item.package}
      <div>
        <dt>Package</dt>
        <dd>
          {item.package}{item.ecosystem
            ? ` (${item.ecosystem})`
            : ""}{item.relationship ? `, ${item.relationship}` : ""}{item.scope
            ? `, ${item.scope}`
            : ""}
        </dd>
      </div>
    {/if}
    {#if item.manifestPath}
      <div>
        <dt>{words.fileLabel}</dt>
        <dd><code>{item.manifestPath}</code></dd>
      </div>
    {/if}
    {#if item.openedAt}
      <div>
        <dt>{words.dateWord}</dt>
        <dd>{formatWithAge(item.openedAt)}</dd>
      </div>
    {/if}
    {#if item.vulnerableVersions}
      <div>
        <dt>Vulnerable versions</dt>
        <dd><code>{item.vulnerableVersions}</code></dd>
      </div>
    {/if}
    <div>
      <dt>{words.patchedLabel}</dt>
      <dd>
        {#if item.patchedVersion}<code>{item.patchedVersion}</code>{:else}No
          patched version yet{/if}
      </dd>
    </div>
    {#if item.cvss && item.cvss.score !== undefined}
      <div>
        <dt>Severity score</dt>
        <dd>
          {item.cvss.score.toFixed(1)} ({cvssBand(
            item.cvss.score,
          )}){#if item.cvss.vector}
            <code class="adv-vector">{item.cvss.vector}</code>{/if}
        </dd>
      </div>
    {/if}
    {#if item.weaknesses?.length}
      <div>
        <dt>Weaknesses</dt>
        <dd>
          {item.weaknesses
            .map((w) => (w.name ? `${w.id} ${w.name}` : w.id))
            .join(", ")}
        </dd>
      </div>
    {/if}
    {#if item.epss}
      <div>
        <dt>EPSS</dt>
        <dd>{epssText(item.epss)}</dd>
      </div>
    {/if}
  </dl>
  {#if item.description}
    <h3 class="adv-h3">Description</h3>
    {#if html[keyOf(item)] !== undefined}
      <div
        class="markdown adv-description"
        tabindex="-1"
        {@attach fromAction(highlightCode)}
      >
        <!-- nosemgrep: svelte-at-html -- html holds only renderMarkdown() output: markdown-it with raw HTML narrowed to an allow-list and rebuilt as tokens, the image rule off and non-http(s)/mailto links turned to text, never raw forge text -->
        {@html html[keyOf(item)]}
      </div>
    {:else if failed[keyOf(item)] !== undefined}
      <p class="adv-status adv-error" role="alert">
        Couldn't show the description.
      </p>
      {#snippet descriptionRetry()}
        <button
          type="button"
          class="adv-ghost"
          data-testid="advisory-description-retry"
          onclick={() => describeKeepingFocus(item)}
        >
          Try again
        </button>
      {/snippet}
      <LoadFailureActions
        failure={{
          error: `Couldn't show the description: ${failed[keyOf(item)]}`,
          forge: forgeName,
          repository: target?.fullName,
          branch: target?.branch,
        }}
        retry={descriptionRetry}
      />
    {:else}
      <p class="adv-status">Loading the description&hellip;</p>
    {/if}
  {/if}
  {#if referenceLinks(item.references).length}
    <h3 class="adv-h3">References</h3>
    <ul class="adv-refs">
      {#each referenceLinks(item.references) as ref (ref.url)}
        <li>
          <a href={ref.url} target="_blank" rel="noopener noreferrer">
            {ref.url}<span class="sr-only"> (opens in a new tab)</span>
          </a>
          <span class="adv-host">{ref.host}</span>
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

<style>
  .adv-dialog {
    position: fixed;
    inset: 0;
    margin: auto;
    box-sizing: border-box;
    width: min(
      760px,
      calc(100vw - env(safe-area-inset-left) - env(safe-area-inset-right))
    );
    max-width: 100vw;
    height: 86vh;
    height: 86dvh;
    max-height: 100%;
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 0 0 env(safe-area-inset-bottom, 0px);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow);
  }
  .adv-dialog[open] {
    display: flex;
    flex-direction: column;
  }
  .adv-dialog::backdrop {
    background: var(--backdrop);
  }
  .adv-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 16px 18px 12px;
    border-bottom: 1px solid var(--border);
    flex: none;
  }
  .adv-heading {
    min-width: 0;
  }
  .adv-title {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .adv-subtitle {
    margin: 4px 0 0;
    font-size: 0.78125rem;
    color: var(--ink-2);
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    overflow-wrap: anywhere;
  }
  .adv-summary {
    margin: 4px 0 0;
    font-size: 0.8125rem;
    color: var(--ink);
    min-height: 1.25em;
  }
  /* The room for the "older" line is always there, so a failed refresh adds
     words without moving the list. Two lines on a narrow screen. */
  .adv-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 18px 0;
    flex: none;
  }
  .adv-held {
    visibility: hidden;
  }
  .adv-older {
    margin: 0;
    flex: 1 1 auto;
    min-height: 1.4em;
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  @media (max-width: 480px) {
    .adv-older {
      min-height: 2.8em;
    }
  }
  .adv-report-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 0.75rem;
    font-weight: 600;
    white-space: nowrap;
    border: 1px solid var(--ink);
    color: var(--ink);
  }
  .adv-report-open {
    flex: 1 1 14rem;
    min-width: 0;
    min-height: 32px;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .adv-report-open:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .adv-report-note {
    margin: 0 0 12px;
    color: var(--ink-2);
    font-size: 0.84375rem;
  }
  .adv-secret-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 0.75rem;
    font-weight: 600;
    white-space: nowrap;
    background: var(--ink);
    color: var(--surface);
    justify-self: start;
  }
  @media (width <= 760px) {
    .adv-card .adv-ghost {
      min-height: 44px;
    }
  }
  .adv-detail-head {
    margin-bottom: 12px;
  }
  .adv-detail-head .adv-ghost {
    margin-top: 10px;
  }
  .adv-source {
    font-family: inherit;
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 0 8px;
    margin-left: 6px;
  }
  .adv-header-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
  }
  .adv-back {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 32px;
    margin: 0 0 8px;
    padding: 0 10px 0 6px;
    border: 1px solid var(--control-border);
    border-radius: 8px;
    background: var(--surface-sunken);
    color: var(--ink);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
  }
  .adv-ghost,
  .adv-back,
  .adv-row {
    cursor: pointer;
  }
  .adv-ghost {
    display: inline-flex;
    align-items: center;
    min-height: 32px;
    padding: 0 12px;
    border: 1px solid var(--control-border);
    border-radius: 8px;
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    font-size: 0.8125rem;
    text-decoration: none;
  }
  .adv-ghost:focus-visible,
  .adv-back:focus-visible,
  .adv-row:focus-visible,
  .adv-refs a:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .adv-body {
    padding: 14px 18px 18px;
    overflow-y: auto;
    /* A changed list is swapped in and the reading position put back in
       swap(), the same way in every browser; Safari has no native anchoring. */
    overflow-anchor: none;
    flex: 1 1 auto;
  }
  .adv-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 10px 18px;
    border-top: 1px solid var(--border);
    flex: none;
  }
  .adv-status {
    margin: 0 0 12px;
    color: var(--ink-2);
    font-size: 0.84375rem;
  }
  .adv-error {
    color: var(--critical);
  }
  .adv-filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;
  }
  .adv-sorted {
    margin-left: auto;
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .adv-list {
    list-style: none;
    margin: 0;
    padding: 0;
    /* One badge column shared by every row, sized by the widest badge, so the
       text column starts at the same x in each. li and button are subgrids. */
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 8px 12px;
  }
  .adv-list > li {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
  }
  .adv-row,
  .adv-card {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    gap: 12px;
    align-items: start;
    width: 100%;
    box-sizing: border-box;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    text-align: left;
  }
  .adv-row:hover {
    background: var(--surface-sunken);
  }
  /* A row that is no single button: its text and Open sit side by side, and
     Open drops under the text when there is no room. */
  /* The severity fills the badge column, as it does in an advisory's row. */
  .adv-badge-cell {
    display: grid;
    align-content: start;
  }
  .adv-card-side {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 8px 12px;
    min-width: 0;
  }
  .adv-card-side > .adv-row-main {
    flex: 1 1 14rem;
  }
  .adv-row-main {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .adv-row-title {
    font-weight: 600;
    font-size: 0.875rem;
    overflow-wrap: anywhere;
  }
  .adv-row-meta {
    font-size: 0.78125rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .adv-chips,
  .adv-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .adv-badges {
    margin-bottom: 12px;
  }
  .adv-chip,
  .adv-sev {
    display: inline-flex;
    align-items: center;
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 0.75rem;
    font-weight: 600;
    background: var(--neutral-bg);
    color: var(--ink-2);
    white-space: nowrap;
  }
  /* A list chip wraps inside its row instead of running past it, so a long
     package name keeps the ecosystem that follows it visible. */
  .adv-chips .adv-chip {
    max-width: 100%;
    box-sizing: border-box;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .adv-sev {
    gap: 4px;
  }
  .adv-sev[data-severity="critical"],
  .adv-sev[data-severity="high"] {
    background: var(--critical-bg);
    color: var(--critical);
  }
  .adv-sev[data-severity="medium"] {
    background: var(--warning-bg);
    color: var(--warning);
  }
  .adv-fields {
    margin: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px 20px;
  }
  .adv-fields dt {
    font-size: 0.75rem;
    color: var(--ink-2);
  }
  .adv-fields dd {
    margin: 2px 0 0;
    font-size: 0.84375rem;
    overflow-wrap: anywhere;
  }
  .adv-vector {
    display: block;
    font-size: 0.75rem;
    color: var(--ink-2);
  }
  .adv-h3 {
    margin: 18px 0 8px;
    font-size: 0.875rem;
  }
  .adv-description {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 10px 14px;
    background: var(--surface-sunken);
    overflow-wrap: anywhere;
  }
  .adv-description:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  /* The sizes the written levels had before they moved down (#6184). */
  .adv-description :global(.md-h1) {
    font-size: 2em;
    margin: 0.67em 0;
  }
  .adv-description :global(.md-h2) {
    font-size: 1.5em;
    margin: 0.83em 0;
  }
  .adv-description :global(.md-h3) {
    font-size: 1.17em;
    margin: 1em 0;
  }
  .adv-description :global(.md-h4) {
    font-size: 1em;
    margin: 1.33em 0;
  }
  .adv-description :global(.md-h5) {
    font-size: 0.83em;
    margin: 1.67em 0;
  }
  .adv-description :global(.md-h6) {
    font-size: 0.67em;
    margin: 2.33em 0;
  }
  .adv-description :global(pre) {
    overflow-x: auto;
    padding: 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
  }
  .adv-description :global(pre:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .adv-refs {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 0.8125rem;
  }
  .adv-refs a {
    overflow-wrap: anywhere;
  }
  .adv-host {
    color: var(--ink-2);
    margin-left: 6px;
  }
  @media (width <= 760px) {
    .adv-dialog {
      inset: auto 0 0 0;
      margin: 0 auto;
      width: calc(
        100vw - env(safe-area-inset-left) - env(safe-area-inset-right)
      );
      height: 92vh;
      border-radius: 14px 14px 0 0;
    }
    .adv-fields {
      grid-template-columns: minmax(0, 1fr);
    }
    .adv-sorted {
      margin-left: 0;
      flex-basis: 100%;
    }
    .adv-row,
    .adv-ghost,
    .adv-back {
      min-height: 44px;
    }
    /* The title and the X share the first row; Open on GitHub, when there is
       one, takes the row under them. The grid places the controls without
       moving them in the DOM, so the tab order stays as it was. */
    .adv-header {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: start;
    }
    .adv-header-actions {
      display: contents;
    }
    .adv-close {
      grid-column: 2;
      grid-row: 1;
    }
    .adv-header-actions .adv-ghost {
      grid-column: 1 / -1;
      grid-row: 2;
      justify-self: start;
    }
  }
</style>
