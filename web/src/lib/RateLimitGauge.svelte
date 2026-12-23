<script lang="ts">
  import { leftShareLabel } from "#lib/chart-hover.js";
  import {
    budgetLeftText,
    budgetResetText,
    pollCostText,
    type RateLimitBudget,
    rateLimitSeverity,
  } from "#lib/rate-limit.js";

  // One budget's gauge: its count, a bar coloured by how healthy the budget is,
  // when it comes back, and the last poll's cost. Insights draws one per
  // budget (#7573); the Live details can draw the same one. The colour follows
  // the budget's health, not forge identity (--tone-slate/--tone-orange don't
  // pass as chart-mark fills). rateLimitSeverity grades it (#2929), the same
  // grade the banner and the lock use; this only picks the colour. A spent
  // budget (severity exceeded) wears the alert variant. On Insights it is also
  // a row of the rate limits chart (#7422): `chart` gives it the hover and
  // focus parts, and `forge` names it for a screen reader.
  let {
    kind,
    budget,
    now = Date.now(),
    chart = false,
    forge = "",
    rateLimitKind = "unreported",
  }: {
    kind: string;
    // Undefined when the forge reported no such budget.
    budget: RateLimitBudget | undefined;
    now?: number;
    chart?: boolean;
    forge?: string;
    // What a missing budget means, as the server says (ForgeHealth.rateLimitKind).
    // An unknown value reads as unreported.
    rateLimitKind?: string;
  } = $props();

  const STATUS_CLASS = {
    ok: "rl-good",
    warning: "rl-warning",
    low: "rl-critical",
    exceeded: "rl-critical",
  } as const;

  const severity = $derived(budget ? rateLimitSeverity(budget, now) : "ok");
  const exhausted = $derived(severity === "exceeded");
  const pct = $derived(
    budget && budget.limit > 0 ? (budget.remaining / budget.limit) * 100 : 0,
  );
  const cost = $derived(budget ? pollCostText(budget) : null);
  const share = $derived(
    budget ? leftShareLabel(budget.remaining, budget.limit) : "",
  );
  const rowName = $derived(
    budget
      ? `${forge ? `${forge} ` : ""}${kind}: ${budgetLeftText(budget)}, ${share}`
      : undefined,
  );
</script>

{#if !budget && rateLimitKind === "unlimited"}
  <div
    class="rate-limit-budget"
    data-rate-limit-kind={kind}
    role={chart ? "group" : undefined}
    aria-label={chart
      ? `${forge ? `${forge} ` : ""}${kind}: no limit reported`
      : undefined}
  >
    <div class="rate-limit-head">
      <span class="rate-limit-forge">{kind}</span>
      <span class="rate-limit-count">No limit reported</span>
    </div>
  </div>
{:else if !budget}
  <div class="rate-limit-budget">
    <div class="rate-limit-head">
      <span class="rate-limit-forge">{kind}</span>
    </div>
    <p class="rate-limit-note">Not reported.</p>
  </div>
{:else}
  <div
    class={`rate-limit-budget${exhausted ? " rl-exhausted" : ""}`}
    data-rate-limit-kind={kind}
    data-chart-row={chart ? "" : undefined}
    role={chart ? "group" : undefined}
    aria-label={chart ? rowName : undefined}
  >
    <div class="rate-limit-head">
      <span class="rate-limit-forge">{kind}</span>
      <span class="rate-limit-count">{budgetLeftText(budget)}</span>
    </div>
    <div class="rate-limit-track">
      <div class="rate-limit-bar" data-chart-track={chart ? "" : undefined}>
        <div
          class={`rate-limit-fill ${STATUS_CLASS[severity]}`}
          data-chart-bar={chart ? "" : undefined}
          style={`width: ${pct}%`}
        ></div>
      </div>
      {#if chart}
        <span data-chart-label aria-hidden="true">{share}</span>
      {/if}
    </div>
    <p class="rate-limit-reset">
      {exhausted ? "Rate limit exceeded, " : ""}{budgetResetText(
        budget.resetsAt,
        now,
      )}
    </p>
    {#if cost}
      <p class="rate-limit-cost">{cost}</p>
    {/if}
  </div>
{/if}

<style>
  .rate-limit-budget {
    border-radius: 8px;
  }
  /* Exhausted reads as an alert, not just a colored bar — the same
     "more prominent than a subtle fill" treatment the dashboard's own
     red failed pill in the nav gets, borrowed here since a fully drained
     budget is exactly as actionable as CI failing is. */
  .rate-limit-budget.rl-exhausted {
    background: var(--critical-bg);
    border: 1px solid var(--critical);
    padding: 8px 10px;
  }
  .rate-limit-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    margin-bottom: 6px;
  }
  .rate-limit-forge {
    font-size: 0.71875rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--ink-3);
    font-weight: 500;
  }
  .rate-limit-count {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.78125rem;
    color: var(--ink);
  }
  .rate-limit-budget.rl-exhausted .rate-limit-forge,
  .rate-limit-budget.rl-exhausted .rate-limit-count {
    color: var(--critical);
    font-weight: 600;
  }
  /* The hover label (#7422) is placed along this box, which the bar's own
     overflow would clip. */
  .rate-limit-track {
    position: relative;
  }
  .rate-limit-bar {
    height: 16px;
    border-radius: 8px;
    background: var(--surface-sunken);
    overflow: hidden;
  }
  .rate-limit-fill {
    height: 100%;
    border-radius: 8px;
    min-width: 2px;
  }
  .rate-limit-fill.rl-good {
    background: var(--good);
  }
  .rate-limit-fill.rl-warning {
    background: var(--warning);
  }
  .rate-limit-fill.rl-critical {
    background: var(--critical);
  }
  .rate-limit-reset {
    font-size: 0.71875rem;
    color: var(--ink-3);
    margin: 4px 0 0;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
  }
  .rate-limit-budget.rl-exhausted .rate-limit-reset {
    color: var(--critical);
  }
  .rate-limit-cost {
    font-size: 0.71875rem;
    color: var(--ink-3);
    margin: 2px 0 0;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
  }
  .rate-limit-note {
    font-size: 0.78125rem;
    color: var(--ink-3);
  }
</style>
