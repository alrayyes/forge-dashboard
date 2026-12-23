<script lang="ts">
  // The details behind the live status (#6350): every forge, faults first, with
  // its state in words, its budgets as the Insights gauges draw them, and Retry
  // and Copy error details where trying again or reporting can help. A bottom
  // sheet on a phone and a centred modal on desktop. It is a native modal <dialog>, so the browser traps focus, closes on Escape and the
  // close button, and focus goes back to the control that opened it.
  import { chartHover } from "#lib/chart-hover.js";
  import { forgeLabelOf } from "#lib/forges.js";
  import { type CausedForges } from "#lib/live-control.js";
  import { goToSignIn } from "#lib/data/sign-in.js";
  import type { Schema } from "#lib/data/api.js";
  import {
    detailsOf,
    failureTextOf,
    faultsFirst,
    sharedNoteOf,
  } from "#lib/live-details.js";
  import LoadFailureActions from "#lib/LoadFailureActions.svelte";
  import RateLimitGauge from "#lib/RateLimitGauge.svelte";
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
    faultsFirst(forges.map((f) => detailsOf(f, now, (iso) => formatTime(iso)))),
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
      <p class="live-details-empty">No forge is connected.</p>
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
        <div class="live-details-forge-head">
          <h3 id="live-details-forge-{uid}-{i}">{forgeLabelOf(row.forge)}</h3>
          <span class="live-details-pill live-details-pill-{row.pill.tone}">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              {#if row.pill.tone === "ok"}
                <path d="M20 6 9 17l-5-5" />
              {:else if row.pill.tone === "warn"}
                <path d="M12 4 2 20h20zM12 10v4M12 17.5v.01" />
              {:else}
                <path d="M18 6 6 18M6 6l12 12" />
              {/if}
            </svg>
            {row.pill.label}
          </span>
        </div>
        {#if row.upstream}<p class="live-details-note">{row.upstream}</p>{/if}
        {#if row.incident}<p class="live-details-note">{row.incident}</p>{/if}
        {#if row.next}<p class="live-details-note">{row.next}</p>{/if}
        {#if row.age}<p class="live-details-note">{row.age}.</p>{/if}
        {#if row.older}<p class="live-details-note">{row.older}</p>{/if}
        {#if row.held}<p class="live-details-note">{row.held}</p>{/if}
        {#if row.off}<p class="live-details-note">{row.off}</p>{/if}
        {#if row.gauges.length > 0}
          <!-- The gauges are one chart per forge, as on Insights (#7422): hover,
               tap and the keyboard show how much is left. -->
          <div
            class="live-details-gauges"
            role="group"
            aria-label={`${forgeLabelOf(row.forge)} rate limits`}
            data-chart
            {@attach (gauges) => {
              void row.gauges;
              return chartHover(gauges);
            }}
          >
            {#each row.gauges as g (g.kind)}
              <RateLimitGauge
                kind={g.kind}
                budget={g.budget}
                {now}
                chart
                forge={forgeLabelOf(row.forge)}
              />
            {/each}
          </div>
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
        {#if row.signIn || row.words !== null}
          <div class="live-details-actions">
            {#if row.signIn}
              <button type="button" onclick={onsignin}>Sign in</button>
            {/if}
            {#if row.words !== null}
              <LoadFailureActions
                failure={failureTextOf(row, shared)}
                copyClass="live-details-copy"
              >
                {#snippet retry()}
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
                {/snippet}
              </LoadFailureActions>
            {/if}
          </div>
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
    width: min(520px, 100vw);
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
  .live-details-close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    padding: 0;
  }
  .live-details-forge {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }
  .live-details-forge-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .live-details-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 10px;
    border: 1px solid currentColor;
    border-radius: 999px;
    font-size: 0.8125rem;
    font-weight: 500;
    white-space: nowrap;
  }
  .live-details-pill-ok {
    color: var(--good);
    background: var(--good-bg);
  }
  .live-details-pill-warn {
    color: var(--warning);
    background: var(--warning-bg);
  }
  .live-details-pill-bad {
    color: var(--critical);
    background: var(--critical-bg);
  }
  .live-details-gauges {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin: 4px 0 8px;
  }
  .live-details-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .live-details-actions :global(button) {
    min-height: 44px;
    min-width: 44px;
    padding: 0 16px;
    border: 1px solid var(--accent);
    border-radius: 8px;
    background: var(--accent);
    color: var(--accent-ink);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }
  /* Copy is the secondary action: outlined, so Retry reads as the primary. */
  .live-details-actions :global(button.live-details-copy) {
    border-color: var(--border-strong);
    background: transparent;
    color: var(--ink);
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
