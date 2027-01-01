<!--
@component
The recent deployments of one environment, opened from its name on the
Deployments tab. The history is read when it opens. A native modal: Escape, the
close button and a click on the backdrop close it, and focus goes back to what
opened it.
-->
<script module lang="ts">
  import type { HistoryTarget } from "./deployment-history.js";

  export type HistoryDialogTarget = HistoryTarget & {
    repoUrl: string;
    historyUrl?: string;
    opener?: HTMLElement | null;
    // Takes focus on close if a push removed the opener's row meanwhile.
    fallback?: () => HTMLElement | null;
  };
</script>

<script lang="ts">
  import { onDestroy } from "svelte";
  import ExternalLinkIcon from "#lib/ExternalLinkIcon.svelte";
  import { retryRestartRead } from "#lib/features/forge-health/index.js";
  import { UPDATING_MESSAGE } from "#lib/data/updating.js";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import { forgeLabelOf } from "#lib/forges.js";
  import { goToSignIn } from "#lib/data/sign-in.js";
  import ListSkeleton from "#lib/ListSkeleton.svelte";
  import { formatDateTime, tickingNow } from "#lib/time.svelte.js";
  import ActivityDate from "#lib/ui/ActivityDate.svelte";
  import CiPill from "#lib/ui/CiPill.svelte";
  import type CommitHash from "#lib/ui/CommitHash.svelte";
  import DialogHeader from "#lib/ui/DialogHeader.svelte";
  import RefChip from "#lib/ui/RefChip.svelte";
  import DeployActor from "./DeployActor.svelte";
  import {
    type DeploymentHistory,
    readDeploymentHistory,
    stateOf,
  } from "./deployment-history.js";
  import { pillOf, whenOf } from "./deployments.js";

  let dialog: HTMLDialogElement;
  // Handed down by the page, which has it already: an import here would split
  // it into a script of its own on the first load (#8706).
  let { commitHash: CommitHashView }: { commitHash: typeof CommitHash } =
    $props();

  let target = $state.raw<HistoryDialogTarget | null>(null);
  let history = $state.raw<DeploymentHistory | null>(null);
  let message = $state("");
  // The read is waiting out a restart: say so, not an error.
  let updating = $state(false);
  // Only the newest read may draw.
  let request = 0;

  const now = $derived(tickingNow());
  const forgeName = $derived(target ? forgeLabelOf(target.forge) : "");
  const allUrl = $derived(history?.historyUrl ?? target?.historyUrl);

  // What the dialog says while it has no list to show. One element that stays,
  // so a change of its words is announced.
  let status: HTMLParagraphElement;
  const says = $derived.by(() => {
    if (!target || message) return "";
    if (!history) return updating ? UPDATING_MESSAGE : "Loading deployments";
    return history.items.length === 0
      ? `No deployments of ${history.environment} yet.`
      : "";
  });

  // Retry goes once the read starts again: focus moves to the status, so a
  // keyboard user stays in the dialog.
  function retry() {
    status.focus();
    void load();
  }

  export function open(next: HistoryDialogTarget) {
    if (dialog.open) return;
    target = next;
    void load();
    dialog.showModal();
  }

  async function load() {
    const asked = target;
    if (!asked) return;
    const mine = ++request;
    history = null;
    message = "";
    updating = false;
    const result = await readDeploymentHistory(asked, (url) =>
      retryRestartRead(() => fetch(url), {
        shouldStop: () => mine !== request,
        onWaiting: () => {
          if (mine === request) updating = true;
        },
      }),
    );
    if (mine !== request) return;
    if (result.kind === "signed-out") goToSignIn();
    else if (result.kind === "error") message = result.message;
    else history = result.history;
  }

  function closed() {
    request++;
    const back = target?.opener?.isConnected
      ? target.opener
      : target?.fallback?.();
    back?.focus();
    target = null;
  }

  onDestroy(() => request++);
</script>

<dialog
  bind:this={dialog}
  class="dh"
  aria-labelledby="dh-title"
  onclose={closed}
  onclick={(e) => {
    if (e.target === dialog) dialog.close();
  }}
>
  <DialogHeader
    class="dh-header"
    align="start"
    titleId="dh-title"
    title="Deployments to {target?.environment ?? ''}"
    closeLabel="Close"
    onclose={() => dialog.close()}
  >
    <p class="dh-repo">{target?.fullName}</p>
  </DialogHeader>

  <!-- Outside the busy region, which would hold its announcement back. -->
  <p class="dh-status" role="status" tabindex="-1" bind:this={status}>{says}</p>

  <div class="dh-body" aria-busy={!history && !message}>
    {#if !target}
      <!-- Closed: nothing to announce. -->
    {:else if message}
      <div class="dh-error" role="alert">
        <p>{message}</p>
        <button
          type="button"
          class="row-action row-action-outlined"
          onclick={retry}
        >
          Retry
        </button>
      </div>
    {:else if !history}
      <ListSkeleton rows={5} />
    {:else if history.items.length > 0}
      <ul class="dh-list">
        {#each history.items as item, i (i)}
          {const state = $derived(stateOf(item.state))}
          {const when = $derived(whenOf({ state, deployment: item }, now))}
          <li class="dh-row">
            <div class="dh-pill"><CiPill model={pillOf(state)} /></div>
            <p class="dh-what">
              {#if item.tag}<RefChip icon="tag" text={item.tag} />{/if}
              <CommitHashView
                short={item.sha}
                url="{target.repoUrl}/commit/{encodeURIComponent(item.fullSha)}"
              />
              {#if item.live}<strong class="dh-live">Live now</strong>{/if}
            </p>
            <div class="dh-who">
              {#if item.actor}
                <DeployActor forge={target.forge} actor={item.actor} />
              {/if}
              {#if item.at}
                <ActivityDate
                  word={when.split(" ")[0]}
                  iso={item.at}
                  age={when.slice(when.indexOf(" ") + 1)}
                  tip={formatDateTime(item.at)}
                />
              {:else}
                <span>{when}</span>
              {/if}
            </div>
            <div class="dh-act">
              <a
                class="row-action row-action-outlined"
                href={item.runUrl ?? allUrl ?? target.repoUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {item.runUrl ? "Open run" : `Open on ${forgeName}`}
                <span class="sr-only">
                  {item.tag ?? item.sha}, {when} (opens in a new tab)
                </span>
              </a>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </div>

  {#if allUrl && target}
    <div class="dh-footer">
      <a
        class="row-action row-action-outlined"
        href={allUrl}
        target="_blank"
        rel="noopener noreferrer"
      >
        <ForgeMark forge={target.forge} />All deployments on {forgeName}
        <ExternalLinkIcon />
        <span class="sr-only">(opens in a new tab)</span>
      </a>
    </div>
  {/if}
</dialog>

<style>
  .dh {
    position: fixed;
    inset: 0;
    margin: auto;
    box-sizing: border-box;
    width: min(
      760px,
      calc(100% - env(safe-area-inset-left) - env(safe-area-inset-right))
    );
    max-width: 100%;
    height: fit-content;
    max-height: 86vh;
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 0 0 env(safe-area-inset-bottom, 0px);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow);
  }
  .dh[open] {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .dh::backdrop {
    background: var(--backdrop);
  }
  :global(.dh-header) {
    flex: none;
    padding: 16px 18px 12px;
    border-bottom: 1px solid var(--border);
  }
  .dh-repo {
    margin: 4px 0 0;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.8125rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .dh-body {
    overflow-y: auto;
    padding: 0 18px;
    min-height: 0;
  }
  .dh-status,
  .dh-error {
    margin: 16px 0;
  }
  .dh-status {
    flex: none;
    padding: 0 18px;
  }
  .dh-status:empty {
    margin: 0;
  }
  /* One set of columns for every row, whatever each one's button says. */
  .dh-list {
    display: grid;
    grid-template-columns: 110px fit-content(45%) minmax(0, 1fr) auto;
    column-gap: 16px;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .dh-row {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    grid-template-areas: "pill what who act";
    align-items: center;
    row-gap: 8px;
    padding: 14px 0;
    font-size: 0.78125rem;
  }
  .dh-row + .dh-row {
    border-top: 1px solid var(--border);
  }
  .dh-pill {
    grid-area: pill;
    justify-self: start;
  }
  .dh-what {
    grid-area: what;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    margin: 0;
    min-width: 0;
  }
  .dh-live {
    color: var(--good);
  }
  .dh-who {
    grid-area: who;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    min-width: 0;
    color: var(--ink-2);
  }
  .dh-act {
    grid-area: act;
    justify-self: end;
  }
  .dh a {
    text-underline-offset: 2px;
  }
  .dh-act a,
  .dh-footer a {
    text-decoration: none;
  }
  .dh-footer {
    flex: none;
    padding: 12px 18px;
    border-top: 1px solid var(--border);
  }
  .dh-footer a {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  @media (width <= 600px) {
    .dh-list {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .dh-row {
      grid-template-areas:
        "pill act"
        "what what"
        "who who";
    }
  }
</style>
