<script lang="ts">
  import { untrack } from "svelte";
  import LoadingRows from "#lib/ui/LoadingRows.svelte";
  import {
    type AllowanceAccount,
    allowanceRow,
    readActionsAllowance,
  } from "./actions-allowance.js";

  // What is left of each GitHub account's included Actions use (#8764). No
  // account, as with no GitHub App, draws no card. Only the answer says
  // whether there is one, so the card waits with a placeholder while a board
  // with a GitHub connection is asking (#8986).
  let {
    after,
    offered,
    signedOut,
  }: {
    // Whether a connected forge can have an allowance.
    offered: boolean;
    // The dashboard answer to read after; undefined while that read is pending.
    after: string | null | undefined;
    signedOut: () => void;
  } = $props();

  let accounts = $state.raw<AllowanceAccount[]>();
  let failed = $state(false);
  let asked = 0;

  async function load() {
    const mine = ++asked;
    const read = await readActionsAllowance((url, init) => fetch(url, init));
    if (mine !== asked) return;
    if (read.kind === "signed-out") return signedOut();
    // A failed read keeps what an earlier one brought. With nothing read yet
    // there is no card: only an account in the answer says one belongs here.
    if (read.kind === "ready") accounts = read.accounts;
    failed = read.kind === "failed";
  }

  $effect(() => {
    if (after === undefined) return;
    untrack(load);
  });

  const pending = $derived(
    offered && after !== undefined && accounts === undefined && !failed,
  );
  const rows = $derived(
    (accounts ?? []).map((a) => ({ account: a.account, ...allowanceRow(a) })),
  );
</script>

{#snippet heading()}
  <h2>GitHub Actions allowance</h2>
  <p class="hint">
    What's left of the Actions use that comes free with each GitHub plan. GitHub
    counts it in dollars. Public repositories and your own runners don't use it.
    Dependabot's free runs are counted as used too, so you may have more left
    than shown.
  </p>
{/snippet}

{#if pending}
  <div class="card waiting" aria-busy="true">
    {@render heading()}
    <LoadingRows message="Loading the GitHub Actions allowance…" />
  </div>
{:else if rows.length}
  <div class="card">
    {@render heading()}

    <!-- list-style: none drops list semantics in WebKit without the role. -->
    <ul class="allowance" role="list">
      {#each rows as row (row.account)}
        <li class={{ exhausted: row.level === "used-up" }}>
          <div class="head">
            <span class="account">{row.account}</span>
            {#if row.figure}
              <span class="figure">{row.figure}</span>
            {/if}
          </div>
          <!-- The figure above says what the bar draws. -->
          {#if row.share !== null}
            <div class="bar" aria-hidden="true">
              <div
                class={["fill", row.level]}
                style={`width: ${row.share}%`}
              ></div>
            </div>
          {/if}
          {#if row.level === "used-up"}
            <p class="mono">{row.why}</p>
          {/if}
          {#if row.minutes}
            <p class="mono">{row.minutes}</p>
          {/if}
          {#if row.why && row.level !== "used-up"}
            <p class="why">
              {row.why}
              {#if row.link}
                <a href={row.link.href}>{row.link.text}</a>
              {/if}
            </p>
          {/if}
        </li>
      {/each}
    </ul>
  </div>
{/if}

<style>
  /* The whole card waits: an answer with no account takes it away again. The
     status line stays in the accessibility tree, so its words are heard. */
  .waiting {
    visibility: hidden;
    animation: waited 0s 0.2s forwards;
  }
  .waiting :global([role="status"]) {
    visibility: visible;
  }
  @keyframes waited {
    to {
      visibility: visible;
    }
  }
  .allowance {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
    gap: 14px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  @media (max-width: 480px) {
    .allowance {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  li {
    border-radius: 8px;
    overflow-wrap: anywhere;
  }
  li.exhausted {
    background: var(--critical-bg);
    border: 1px solid var(--critical);
    padding: 8px 10px;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 6px;
  }
  .account {
    font-size: 0.71875rem;
    letter-spacing: 0.04em;
    color: var(--ink-3);
    font-weight: 500;
  }
  .figure,
  .mono {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
  }
  .figure {
    font-size: 0.78125rem;
    color: var(--ink);
  }
  .bar {
    height: 16px;
    border-radius: 8px;
    background: var(--surface-sunken);
    overflow: hidden;
  }
  .fill {
    height: 100%;
    border-radius: 8px;
    min-width: 2px;
  }
  .fill.good {
    background: var(--good);
  }
  .fill.warning {
    background: var(--warning);
  }
  .fill.critical,
  .fill.used-up {
    background: var(--critical);
  }
  .mono {
    font-size: 0.71875rem;
    color: var(--ink-3);
    margin: 4px 0 0;
  }
  .why {
    font-size: 0.78125rem;
    color: var(--ink-3);
    margin: 4px 0 0;
  }
  .why a {
    color: var(--accent-text);
  }
  li.exhausted .account,
  li.exhausted .figure {
    color: var(--critical);
    font-weight: 600;
  }
  li.exhausted .mono {
    color: var(--critical);
  }
</style>
