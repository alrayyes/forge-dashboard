<!--
@component
What needs the person now, one line each, above the default branches. It draws
nothing where there is nothing to say.
-->
<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import type { AccessChange } from "./access-changes.js";
  import { type SecretAlert, SECRET_WORKS } from "./secret-alerts.js";
  import type { OfflineRunner } from "./offline-runners.js";
  import type { PushMirror, PushMirrorSyncResult } from "./push-mirrors.js";
  import type { VulnerabilityReport } from "./vulnerability-reports.js";
  import type { FailedDeployment } from "#lib/main-branches-deployed.js";

  // `ago` words an age the way the rows below do. Leaked secrets come first,
  // then vulnerability reports, offline runners, failed deployments, access
  // changes and failing
  // push mirrors last. `ondismiss` and `onundo` say whether the server kept the
  // answer. `onSync` asks for a repository's mirrors to sync and resolves with
  // how it came out.
  let {
    alerts,
    reports = [],
    runners = [],
    deployments = [],
    waitingRuns = () => 0,
    access = [],
    mirrors = [],
    ago,
    onSync = async () => ({ result: "failed" }),
    ondismiss = async () => true,
    onundo = async () => true,
  }: {
    alerts: SecretAlert[];
    reports?: VulnerabilityReport[];
    runners?: OfflineRunner[];
    deployments?: FailedDeployment[];
    // How many runs wait for a runner that has nothing else online.
    waitingRuns?: (runner: OfflineRunner) => number;
    access?: AccessChange[];
    mirrors?: PushMirror[];
    ago: (iso: string) => string;
    onSync?: (fullName: string) => Promise<PushMirrorSyncResult>;
    ondismiss?: (id: string) => Promise<boolean>;
    onundo?: (id: string) => Promise<boolean>;
  } = $props();

  // Changes answered here, kept whole so the note and Undo outlive the next
  // read, which no longer lists them.
  let dismissed = $state.raw<Record<string, AccessChange>>({});
  const forget = (id: string) => {
    const { [id]: _, ...rest } = dismissed;
    dismissed = rest;
  };
  const dismiss = async (change: AccessChange) => {
    dismissed = { ...dismissed, [change.id]: change };
    if (!(await ondismiss(change.id))) forget(change.id);
  };
  const undo = async (change: AccessChange) => {
    forget(change.id);
    if (!(await onundo(change.id)))
      dismissed = { ...dismissed, [change.id]: change };
  };
  const accessRows = $derived([
    ...access,
    ...Object.values(dismissed).filter(
      (d) => !access.some((a) => a.id === d.id),
    ),
  ]);
  const KIND_WORDS = {
    public: "the visibility settings of",
    deployKey: "the deploy key page of",
    collaborator: "the collaborators page of",
  };
  const what = (c: AccessChange) =>
    c.kind === "deployKey"
      ? `new deploy key on ${c.fullName}`
      : c.kind === "public"
        ? `${c.fullName} going public`
        : `${c.subject} joining ${c.fullName}`;

  type Line =
    | { kind: "secret"; key: string; alert: SecretAlert }
    | { kind: "report"; key: string; report: VulnerabilityReport }
    | { kind: "runner"; key: string; runner: OfflineRunner }
    | { kind: "deployment"; key: string; deployment: FailedDeployment }
    | { kind: "access"; key: string; change: AccessChange }
    | { kind: "mirror"; key: string; mirror: PushMirror };
  const lines = $derived<Line[]>([
    ...alerts.map((alert) => ({
      kind: "secret" as const,
      key: `secret:${alert.fullName}#${alert.number}`,
      alert,
    })),
    ...reports.map((report) => ({
      kind: "report" as const,
      key: `report:${report.fullName}#${report.id}`,
      report,
    })),
    ...runners.map((runner) => ({
      kind: "runner" as const,
      key: `runner:${runner.fullName}/${runner.name}`,
      runner,
    })),
    ...deployments.map((deployment) => ({
      kind: "deployment" as const,
      key: `deployment:${deployment.forge}:${deployment.fullName}/${deployment.environment}`,
      deployment,
    })),
    ...accessRows.map((change) => ({
      kind: "access" as const,
      key: `access:${change.id}`,
      change,
    })),
    ...mirrorLines(mirrors),
  ]);
  // Two failing mirrors of one repository can push to the same host and fail
  // at the same moment, and the server gives them no name, so the count of
  // lines already seen for that repository and host keeps each key its own.
  function mirrorLines(list: PushMirror[]) {
    const seen: Record<string, number> = {};
    return list.map((mirror) => {
      const base = `mirror:${mirror.fullName}@${mirror.host}`;
      seen[base] = (seen[base] ?? 0) + 1;
      return { kind: "mirror" as const, key: `${base}#${seen[base]}`, mirror };
    });
  }

  // What each repository's last requested sync came to. A repository whose
  // mirrors work again leaves the card at once and is told of in a note.
  let syncing = $state<string[]>([]);
  let outcomes = $state<Record<string, PushMirrorSyncResult>>({});
  // A repository told to work again is hidden by when its mirrors were first
  // seen failing, so one that fails again is a new failure and shows.
  let healed = $state<{ fullName: string; host: string; since: string[] }[]>(
    [],
  );
  async function sync(mirror: PushMirror) {
    const name = mirror.fullName;
    syncing = [...syncing, name];
    const result = await onSync(name);
    syncing = syncing.filter((n) => n !== name);
    if (result.result === "worksAgain") {
      const since = mirrors
        .filter((m) => m.fullName === name)
        .map((m) => m.failingSince);
      healed = [...healed, { fullName: name, host: mirror.host, since }];
      delete outcomes[name];
    } else {
      outcomes[name] = result;
    }
  }
  const visible = $derived(
    lines.filter(
      (line) =>
        line.kind !== "mirror" ||
        !healed.some(
          (note) =>
            note.fullName === line.mirror.fullName &&
            note.since.includes(line.mirror.failingSince),
        ),
    ),
  );
  // The note goes once the repository fails again.
  const notes = $derived(
    healed.filter(
      (note) =>
        !mirrors.some(
          (m) =>
            m.fullName === note.fullName &&
            !note.since.includes(m.failingSince),
        ),
    ),
  );
  const forTheHost = (host: string) => (host ? ` to ${host}` : "");
  const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
  const failingFor = (iso: string) => {
    const age = ago(iso).replace(/ ago$/, "");
    return age === "just now"
      ? "Failing since just now."
      : `Failing for ${age}.`;
  };
  const SAYS = (outcome: PushMirrorSyncResult | undefined) => {
    switch (outcome?.result) {
      case "stillFailing":
        return `Tried just now, failed again: ${lower(outcome.error ?? "The last sync failed.")}`;
      case "pending":
        return "Sync requested. It hasn't finished yet.";
      case "notAllowed":
        return "Syncing wasn't allowed. The token needs write access to the repository.";
      case "failed":
        return "Couldn't ask for a sync. Try again.";
      default:
        return "";
    }
  };
  // Dismissed rows stay drawn, as a note, but no longer need the person.
  const open = $derived(
    visible.filter((l) => l.kind !== "access" || !dismissed[l.change.id])
      .length,
  );
  // "3h ago" reads "for 3h"; a time too short to count ("just now") stands alone.
  const seen = (iso: string) => {
    const age = ago(iso);
    return age.endsWith(" ago")
      ? `Seen offline for ${age.slice(0, -4)}.`
      : `Seen offline ${age}.`;
  };
  const word = (severity: string) =>
    severity.charAt(0).toUpperCase() + severity.slice(1);

  const phone = new MediaQuery("max-width: 760px");
  const kept = $derived(phone.current ? 2 : 3);
  let all = $state(false);
  const shown = $derived(all ? visible : visible.slice(0, kept));
  const more = $derived(visible.length - kept);
</script>

{#each notes as note (note.fullName)}
  <p class="needs-you-note" role="status">
    <strong>
      Push mirror of {note.fullName}{forTheHost(note.host)} works again.
    </strong>
    Synced just now.
  </p>
{/each}

{#if open > 0 || Object.keys(dismissed).length > 0}
  <section class="needs-you" aria-labelledby="needs-you-heading">
    <h2 id="needs-you-heading">
      Needs you <span class="needs-you-count">{open}</span>
    </h2>
    <ul>
      {#each shown as line (line.key)}
        <li>
          <span class="needs-you-icon" aria-hidden="true">
            <svg viewBox="0 0 16 16" focusable="false">
              {#if line.kind === "secret"}
                <circle cx="5" cy="8" r="3" />
                <path d="M8 8h6.5M12 8v3M14.5 8v2" />
              {:else if line.kind === "mirror"}
                <path d="M2.5 8a5.5 5.5 0 0 1 9.4-3.9L13.5 5.5M13.5 2v3.5H10" />
                <path
                  d="M13.5 8a5.5 5.5 0 0 1-9.4 3.9L2.5 10.5M2.5 14v-3.5H6"
                />
              {:else if line.kind === "deployment"}
                <circle cx="8" cy="8" r="6" />
                <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" />
              {:else if line.kind === "runner"}
                <rect x="2" y="2.5" width="12" height="4" rx="1" />
                <rect x="2" y="9.5" width="12" height="4" rx="1" />
                <path d="M5 4.5v.01M5 11.5v.01" />
              {:else if line.kind === "access"}
                {#if line.change.kind === "public"}
                  <path
                    d="M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8z"
                  />
                  <circle cx="8" cy="8" r="2" />
                {:else if line.change.kind === "deployKey"}
                  <circle cx="5" cy="8" r="3" />
                  <path d="M8 8h6.5M12 8v3M14.5 8v2" />
                {:else}
                  <circle cx="6" cy="5" r="2.5" />
                  <path
                    d="M1.5 14c0-2.7 2-4.5 4.5-4.5s4.5 1.8 4.5 4.5M13 4v4M11 6h4"
                  />
                {/if}
              {:else}
                <path
                  d="M8 1.5 13.5 3.5v4c0 3-2.3 5.6-5.5 7-3.2-1.4-5.5-4-5.5-7v-4z"
                />
                <path d="M8 5.5v3M8 10.5v.01" />
              {/if}
            </svg>
          </span>
          {#if line.kind === "secret"}
            <p>
              <strong>Leaked secret in {line.alert.fullName}.</strong>
              {line.alert.secretType}. {SECRET_WORKS[line.alert.validity]} Revoke
              it where it was issued, then close the alert.
              <span class="needs-you-age">{ago(line.alert.createdAt)}</span>
            </p>
            <a href={line.alert.url} target="_blank" rel="noopener noreferrer">
              Show
              <span class="sr-only">
                the leaked secret in {line.alert.fullName}
              </span>
            </a>
          {:else if line.kind === "runner"}
            {@const waiting = waitingRuns(line.runner)}
            <p>
              <strong>Runner “{line.runner.name}” is offline.</strong>
              {#if waiting > 0}
                {waiting === 1 ? "1 run is" : `${waiting} runs are`} waiting for it.
              {:else}
                In {line.runner.fullName}.
              {/if}
              {seen(line.runner.offlineSince)}
            </p>
            <a href={line.runner.url} target="_blank" rel="noopener noreferrer">
              Open
              <span class="sr-only">
                the runners of {line.runner.fullName}
              </span>
            </a>
          {:else if line.kind === "deployment"}
            <p>
              <strong>
                Deployment to {line.deployment.environment} failed for {line
                  .deployment.fullName}.
              </strong>
              {#if line.deployment.stillOn}Still on {line.deployment
                  .stillOn}.{/if}
              {#if line.deployment.at}
                <span class="needs-you-age">{ago(line.deployment.at)}</span>
              {/if}
            </p>
            {#if line.deployment.url}
              <a
                href={line.deployment.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open run
                <span class="sr-only">
                  the failed deployment to {line.deployment.environment} of {line
                    .deployment.fullName}
                </span>
              </a>
            {/if}
          {:else if line.kind === "access" && dismissed[line.change.id]}
            <p>Dismissed: {what(line.change)}.</p>
            <button type="button" onclick={() => undo(line.change)}>
              Undo
              <span class="sr-only">dismissing {what(line.change)}</span>
            </button>
          {:else if line.kind === "access"}
            <p>
              <strong>
                {#if line.change.kind === "public"}
                  {line.change.fullName} is now public.
                {:else if line.change.kind === "deployKey"}
                  New deploy key on {line.change.fullName}: "{line.change
                    .subject}".
                {:else}
                  {line.change.subject} can now access {line.change.fullName}.
                {/if}
              </strong>
              {#if line.change.kind === "public"}
                Anyone can read its code and history.
              {:else if line.change.kind === "deployKey"}
                {line.change.canWrite
                  ? "It can write to the repository."
                  : "It can only read the repository."}
              {:else}
                Added as a collaborator.
              {/if}
              <span class="needs-you-age">{ago(line.change.at)}</span>
            </p>
            <span class="needs-you-actions">
              <a
                href={line.change.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open
                <span class="sr-only">
                  {KIND_WORDS[line.change.kind]}
                  {line.change.fullName}
                </span>
              </a>
              <button type="button" onclick={() => dismiss(line.change)}>
                Dismiss
                <span class="sr-only">{what(line.change)}</span>
              </button>
            </span>
          {:else if line.kind === "mirror"}
            <p>
              <strong>
                Push mirror of {line.mirror.fullName}{forTheHost(
                  line.mirror.host,
                )} is failing.
              </strong>
              {line.mirror.error}
              {failingFor(line.mirror.failingSince)}
              {#if SAYS(outcomes[line.mirror.fullName])}
                <span class="needs-you-said" role="status">
                  {SAYS(outcomes[line.mirror.fullName])}
                </span>
              {/if}
            </p>
            <button
              type="button"
              class="needs-you-sync"
              disabled={syncing.includes(line.mirror.fullName)}
              onclick={() => sync(line.mirror)}
            >
              {#if syncing.includes(line.mirror.fullName)}
                Syncing…
              {:else if line.mirror.mirrors > 1}
                Sync all {line.mirror.mirrors} now
              {:else}
                Sync now
              {/if}
              <span class="sr-only">
                the push mirror of {line.mirror.fullName}
              </span>
            </button>
          {:else}
            <p>
              <strong>
                New vulnerability report for {line.report.fullName}.
              </strong>
              {line.report.severity
                ? word(line.report.severity)
                : "Reported to you"}, waiting for your answer.
              <span class="needs-you-age">{ago(line.report.createdAt)}</span>
            </p>
            <a href={line.report.url} target="_blank" rel="noopener noreferrer">
              Show
              <span class="sr-only">
                the vulnerability report in {line.report.fullName}
              </span>
            </a>
          {/if}
        </li>
      {/each}
    </ul>
    {#if more > 0}
      <button type="button" aria-expanded={all} onclick={() => (all = !all)}>
        {all ? "Show fewer" : `Show ${more} more`}
      </button>
    {/if}
  </section>
{/if}

<style>
  .needs-you {
    background: var(--surface);
    border: 1px solid var(--critical);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    margin-bottom: 14px;
  }
  h2 {
    margin: 0;
    padding: 12px 18px;
    border-bottom: 1px solid var(--border);
    font-size: 0.875rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-2);
  }
  .needs-you-count,
  .needs-you-age {
    color: var(--ink-2);
    font-weight: 400;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 18px;
  }
  li + li {
    border-top: 1px solid var(--border);
  }
  .needs-you-icon {
    display: grid;
    place-items: center;
    flex: none;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    background: var(--critical);
    color: var(--ci-ink-on-fill);
  }
  svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5px;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  p {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 0.875rem;
    overflow-wrap: anywhere;
  }
  .needs-you-age {
    margin-inline-start: 6px;
    white-space: nowrap;
  }
  a,
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-height: 32px;
    padding: 0 14px;
    border: 1px solid var(--control-border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
  }
  .needs-you-actions {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: 8px;
  }
  .needs-you-actions button,
  li > button {
    margin: 0;
  }
  .needs-you-sync {
    flex: none;
  }
  .needs-you-said {
    display: block;
    color: var(--ink-2);
  }
  .needs-you-note {
    margin: 0 0 14px;
    padding: 12px 18px;
    border: 1px solid var(--ok, var(--border));
    border-radius: var(--radius);
    background: var(--surface);
  }
  section > button {
    margin: 0 18px 12px;
  }
  @media (max-width: 760px) {
    h2 {
      padding: 12px;
    }
    li {
      gap: 10px;
      padding: 12px;
    }
    a,
    button {
      min-width: 44px;
      min-height: 44px;
    }
    section > button {
      margin: 0 12px 12px;
    }
  }
</style>
