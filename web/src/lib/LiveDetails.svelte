<script lang="ts">
  // The details behind the live status (#6350): for each forge with a fault or a
  // budget, what it says in words, the budgets, and Retry where trying again can
  // help. A bottom sheet on a phone and a centred modal on desktop. It is a
  // native modal <dialog>, so the browser traps focus, closes on Escape and the
  // close button, and focus goes back to the control that opened it.
  import { forgeLabelOf } from "#lib/forges.js";
  import { type CausedForges } from "#lib/live-control.js";
  import { goToSignIn } from "#lib/data/sign-in.js";
  import type { Schema } from "#lib/data/api.js";
  import { detailsOf, sharedNoteOf } from "#lib/live-details.js";
  import { formatTime } from "#lib/time.svelte.js";

  let {
    forges = [],
    now = Date.now(),
    onretry,
    busy = false,
    fallback,
    shared,
    onsignin = goToSignIn,
  }: {
    forges?: CausedForges;
    now?: number;
    onretry?: (forge: string) => void;
    // A refresh runs or is locked: Retry stays focusable but does nothing,
    // as the refresh button does.
    busy?: boolean;
    // Where focus goes when the opener is gone, as when the fault clears
    // while the dialog is open.
    fallback?: () => HTMLElement | null;
    // What every forge failing together says about where the fault is.
    shared?: Schema<"SharedFailure">;
    // Opens the sign-in page, for a forge whose sign-in has expired.
    onsignin?: () => void;
  } = $props();

  // Ids are per instance, so a second control on a page can't duplicate them.
  const uid = $props.id();
  let dialog: HTMLDialogElement;
  let opener: HTMLElement | null = null;

  const rows = $derived(
    forges
      .map((f) => detailsOf(f, now, (iso) => formatTime(iso)))
      .filter((d) => d.words !== null || d.budgets.length > 0),
  );
  const sharedNote = $derived(
    sharedNoteOf(shared, rows.filter((r) => r.words !== null).length),
  );

  export function open(from: HTMLElement | null = null) {
    if (dialog.open) return;
    opener = from;
    dialog.showModal();
  }

  function onclose() {
    (opener?.isConnected ? opener : (fallback?.() ?? null))?.focus();
    opener = null;
  }

  // A click on the backdrop lands on the dialog itself. The padding is on the
  // inner body, so a click beside the content doesn't count.
  function scrim(e: MouseEvent) {
    if (e.target === dialog) dialog.close();
  }
</script>

<dialog
  bind:this={dialog}
  class="live-details"
  aria-labelledby="live-details-title-{uid}"
  {onclose}
  onclick={scrim}
>
  <div class="live-details-body">
    <div class="live-details-head">
      <h2 id="live-details-title-{uid}">Forge status</h2>
      <button
        class="live-details-close"
        type="button"
        aria-label="Close"
        onclick={() => dialog.close()}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>
    </div>
    {#if rows.length === 0}
      <p class="live-details-empty">Every forge is answering.</p>
    {/if}
    {#if sharedNote && rows.length > 0}
      <div class="live-details-forge" role="group" aria-label="Shared cause">
        <p class="live-details-note">{sharedNote.text}</p>
        {#if sharedNote.signals.length > 0}
          <ul class="live-details-budgets">
            {#each sharedNote.signals as signal (signal)}<li>
                {signal}
              </li>{/each}
          </ul>
        {/if}
      </div>
    {/if}
    {#each rows as row, i (i)}
      <div
        class="live-details-forge"
        role="group"
        aria-labelledby="live-details-forge-{uid}-{i}"
      >
        <h3 id="live-details-forge-{uid}-{i}">
          {forgeLabelOf(row.forge)}{#if row.words}: {row.words}{/if}
        </h3>
        {#if row.upstream}<p class="live-details-note">{row.upstream}</p>{/if}
        {#if row.incident}<p class="live-details-note">{row.incident}</p>{/if}
        {#if row.next}<p class="live-details-note">{row.next}</p>{/if}
        {#if row.age}<p class="live-details-note">{row.age}.</p>{/if}
        {#if row.older}<p class="live-details-note">{row.older}</p>{/if}
        {#if row.budgets.length > 0}
          <ul class="live-details-budgets">
            {#each row.budgets as line (line)}<li>{line}</li>{/each}
          </ul>
        {/if}
        {#if row.statusUrl || row.docsUrl}
          <p class="live-details-note">
            {#if row.statusUrl}
              <a href={row.statusUrl} target="_blank" rel="noopener noreferrer">
                {forgeLabelOf(row.forge)} status page<span class="sr-only">
                  (opens in a new tab)
                </span>
              </a>
            {/if}
            {#if row.docsUrl}
              <a href={row.docsUrl} target="_blank" rel="noopener noreferrer">
                {forgeLabelOf(row.forge)} rate limit docs<span class="sr-only">
                  (opens in a new tab)
                </span>
              </a>
            {/if}
          </p>
        {/if}
        {#if row.off}<p class="live-details-note">{row.off}</p>{/if}
        {#if row.why}
          <details class="live-details-why">
            <summary>Why?</summary>
            <p>{row.why.text}</p>
          </details>
        {/if}
        {#if row.stillWorks.length > 0}
          <details class="live-details-why">
            <summary>What still works</summary>
            <ul>
              {#each row.stillWorks as text (text)}<li>{text}</li>{/each}
            </ul>
          </details>
        {/if}
        {#if row.failure}
          <details class="live-details-why">
            <summary>Last failed refresh</summary>
            <p>{row.failure.what}</p>
            <dl class="live-details-facts">
              {#each row.failure.facts as fact (fact.term)}
                <div>
                  <dt>{fact.term}:</dt>
                  <dd>{fact.value}</dd>
                </div>
              {/each}
            </dl>
          </details>
        {/if}
        {#if row.signIn}
          <button type="button" onclick={onsignin}>Sign in</button>
        {/if}
        {#if row.retry && onretry}
          <button
            type="button"
            aria-label="Retry {forgeLabelOf(row.forge)}"
            aria-disabled={busy ? "true" : undefined}
            onclick={() => {
              if (!busy) onretry?.(row.forge);
            }}
          >
            Retry
          </button>
        {/if}
      </div>
    {/each}
  </div>
</dialog>

<style>
  .live-details:not([open]) {
    display: none;
  }
  .live-details[open] {
    box-sizing: border-box;
    width: min(440px, 100vw);
    max-height: 88vh;
    overflow-y: auto;
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: 12px;
    background: var(--surface);
    color: var(--ink);
  }
  .live-details-body {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px 16px;
  }
  .live-details::backdrop {
    background: rgba(0, 0, 0, 0.45);
  }
  /* A phone gets a sheet pinned to the bottom edge, as the More sheet is. */
  @media (max-width: 640px) {
    .live-details[open] {
      position: fixed;
      inset: auto 0 0 0;
      width: 100%;
      max-width: none;
      margin: 0;
      border-bottom: 0;
      border-radius: 16px 16px 0 0;
    }
    .live-details-body {
      padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
    }
  }
  .live-details-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .live-details-head h2,
  .live-details-forge h3 {
    margin: 0;
    font-size: 0.9375rem;
  }
  .live-details-forge h3 {
    font-size: 0.875rem;
  }
  .live-details-budgets {
    margin: 4px 0 8px;
    padding-left: 18px;
    color: var(--ink-3);
    font-size: 0.8125rem;
  }
  .live-details-note {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    margin: 4px 0 8px;
    color: var(--ink-3);
    font-size: 0.8125rem;
  }
  .live-details-why {
    margin: 0 0 8px;
    color: var(--ink-2);
    font-size: 0.8125rem;
  }
  .live-details-why summary {
    cursor: pointer;
    min-height: 24px;
    color: var(--ink);
    font-weight: 500;
  }
  .live-details-why p {
    margin: 4px 0;
  }
  .live-details-why ul {
    margin: 4px 0 0;
    padding-left: 18px;
  }
  /* Sign in and Retry are the actions of the dialog, so they are touch-sized. */
  .live-details-forge > button {
    align-self: flex-start;
    min-height: 44px;
    min-width: 44px;
  }
  .live-details-facts {
    margin: 4px 0 0;
  }
  .live-details-facts div {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
  }
  .live-details-facts dt {
    font-weight: 500;
  }
  .live-details-facts dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .live-details-empty {
    margin: 0;
    color: var(--ink-3);
  }
  @media (forced-colors: active) {
    .live-details[open] {
      border: 1px solid CanvasText;
    }
  }
</style>
