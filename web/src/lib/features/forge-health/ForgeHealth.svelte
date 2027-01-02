<script lang="ts">
  // The toolbar's forge health: a chip while a forge is starting up or rate
  // limited, the note that its rows are old, each budget with a label, and the
  // cause of an outage. A healthy forge draws nothing (#3681) and an outage is
  // the status details' to say (#3719); the live region speaks both.
  import { forgeLabelOf } from "#lib/data/forges.js";
  import {
    chipClass,
    chipLabel,
    isOutage,
    isUnreachable,
    needsChip,
    rowsAgeSince,
    staleNote,
    type StartingHealth,
  } from "#lib/data/forge-starting.js";
  import {
    budgetLabel,
    budgetText,
    isRateLimited,
    showsOnOverview,
  } from "#lib/data/rate-limit.js";
  import type { Schema } from "#lib/data/api.js";

  type Forge = StartingHealth &
    Partial<Pick<Schema<"ForgeHealth">, "error" | "rateLimits">> & {
      // Only the label and its abbreviation are read here.
      capabilities?: Partial<Schema<"ForgeCapabilities">>;
    };

  let {
    forges,
    ago,
  }: {
    forges: Forge[];
    // The age of the rows, as the page words it ("5m ago").
    ago: (iso: string) => string;
  } = $props();

  // The abbreviation the server sent for a tight header. Empty or missing means
  // it doesn't know the forge: the label shows, never one worked out from the id.
  const shortName = (f: Forge) => f.capabilities?.shortLabel || name(f);

  // One friendly, actionable line per error kind, taking precedence over the
  // raw error string. "unreachable" names the refresh button as the way to
  // retry now, not just "wait."
  const ERROR_HEADLINES: Record<string, string> = {
    unreachable:
      "Temporarily unreachable — try the refresh button above, or it’ll retry automatically.",
    upstream_error:
      "The forge answered with a server error — it’ll retry automatically.",
    unauthorized: "Reconnect the account in Settings.",
    not_found: "Check the instance URL in Settings.",
    rate_limited: "Rate limit exceeded.",
  };

  const name = (f: Forge) => forgeLabelOf(f.forge);
  const headline = (f: Forge) =>
    (f.errorKind && ERROR_HEADLINES[f.errorKind]) ||
    `Something went wrong talking to ${name(f)}.`;
  const limited = (f: Forge) =>
    (f.rateLimits ?? []).some((b) => isRateLimited(b));
  const budgets = (f: Forge) =>
    [...(f.rateLimits ?? [])]
      .sort((a, b) => budgetLabel(a.name).localeCompare(budgetLabel(b.name)))
      .filter((b) => showsOnOverview(b))
      .map((b) => budgetText(`${shortName(f)} ${budgetLabel(b.name)}`, b));
  // An unreachable forge is the status details': no chip, no age line, no cause line.
  // One that is rate limited as well has no unreachable banner, so it keeps all
  // three.
  const shown = (f: Forge) => !(isOutage(f) && !limited(f));
  // The age counts on while no new snapshot arrives. `ago` reads the clock,
  // which is not reactive, so the line reads this tick to be worked out again.
  let tick = $state(0);
  $effect(() => {
    const timer = setInterval(() => tick++, 1000);
    return () => clearInterval(timer);
  });

  // Rows held from an earlier read, from a slow or an unreachable forge, say
  // how old they are (#933), as plain text for every error kind.
  const note = (f: Forge, _tick: number) => {
    const since = rowsAgeSince(f);
    return since ? staleNote(f, ago(since)) : null;
  };
  // The reason is real text, not a hover title: a tooltip never reaches touch.
  // The raw string sits in a native <details>. rate_limited has its own banner.
  const cause = (f: Forge) =>
    isUnreachable(f) && !!f.error && f.errorKind !== "rate_limited";
</script>

<!-- Several hosts of one forge kind each have an entry, so the kind alone is
  not a key: two of them made this block throw. -->
{#each forges.filter(shown) as f, i (`${f.forge}#${i}`)}
  {const lines = $derived(budgets(f))}
  {const age = $derived(note(f, tick))}
  {#if needsChip(f, limited(f)) || age || lines.length > 0 || cause(f)}
    <div class="forge-health-item">
      {#if needsChip(f, limited(f))}
        <span class={chipClass(f)}>
          <span class="pulse-dot"></span>{chipLabel(name(f), f)}
        </span>
      {/if}
      {#if age}<span class="forge-health-stale">{age}</span>{/if}
      <!-- The numbers change on every poll, so they stay out of the live region. -->
      {#each lines as line, n (`${n}:${line}`)}
        <span class="forge-health-budget" aria-live="off">{line}</span>
      {/each}
      {#if cause(f)}
        <span class="forge-health-error">{headline(f)}</span>
        <details class="forge-health-detail">
          <summary>Show details</summary>{f.error}
        </details>
      {/if}
    </div>
  {/if}
{/each}

<style>
  /* :global(...):where(*), as in features/rows/AuthorAndTimes.svelte. The
     tap target of the details toggle is sized in /style.css with the other
     controls. */
  :global(.forge-health-item):where(*) {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  :global(.forge-health-error):where(*) {
    font-size: 0.6875rem;
    color: var(--critical);
    max-width: 320px;
  }

  :global(.forge-health-detail):where(*) {
    font-size: 0.6875rem;
    color: var(--ink-3);
    max-width: 320px;
  }

  :global(.forge-health-detail summary):where(*) {
    cursor: pointer;
    color: var(--ink-2);
  }

  :global(.forge-health-detail[open] summary):where(*) {
    margin-bottom: 2px;
  }

  :global(.forge-health):where(*) {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.75rem;
    color: var(--ink-2);
    background: var(--surface);
    border: 1px solid var(--border);
    padding: 6px 10px 6px 8px;
    border-radius: 999px;
  }

  :global(.forge-health.unreachable):where(*) {
    color: var(--critical);
    border-color: var(--critical-bg);
  }

  :global(.forge-health.starting .pulse-dot):where(*) {
    background: var(--ink-2);
    animation: none;
    box-shadow: none;
  }

  :global(.pulse-dot):where(*) {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--good);
    box-shadow: 0 0 0 0 rgba(21, 115, 71, 0.5);
    animation: pulse 2.2s infinite;
  }

  :global(.forge-health.unreachable .pulse-dot):where(*) {
    background: var(--critical);
    animation: none;
  }

  :global(.forge-health.slow .pulse-dot):where(*) {
    background: var(--warning);
    animation: none;
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.pulse-dot):where(*) {
      animation: none;
    }
  }

  @keyframes pulse {
    0% {
      box-shadow: 0 0 0 0 rgba(21, 115, 71, 0.35);
    }
    70% {
      box-shadow: 0 0 0 6px rgba(21, 115, 71, 0);
    }
    100% {
      box-shadow: 0 0 0 0 rgba(21, 115, 71, 0);
    }
  }

  /* The header's budget text, e.g. "GH REST: 0/5,000 reqs, resets 14:32". */
  :global(.forge-health-budget):where(*) {
    font-family: "IBM Plex Mono", monospace;
    font-variant-numeric: tabular-nums;
    font-size: 0.75rem;
    color: var(--ink-2);
  }

  /* A forge showing its last good data after a failed refresh (#933). */
  :global(.forge-health-stale):where(*) {
    font-size: 0.75rem;
    color: var(--ink-2);
  }
</style>
