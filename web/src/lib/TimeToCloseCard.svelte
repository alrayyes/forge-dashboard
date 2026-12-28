<script lang="ts">
  import { chartHover } from "#lib/chart-hover.js";
  import { chartMotion } from "#lib/chart-motion.svelte.js";
  import CountUp from "#lib/CountUp.svelte";
  import FilterPill from "#lib/FilterPill.svelte";
  import ReservedSpace from "#lib/ReservedSpace.svelte";
  import { effectiveZone } from "#lib/time.svelte.js";
  import { type ClosedKind, TIME_KINDS } from "#lib/closed-kind.js";
  import {
    CLOSE_PERIODS,
    type ClosedItem,
    type ClosePeriod,
    closeRowLabel,
    formatSpan,
    type TimeToClose,
  } from "#lib/time-to-close.js";

  // The Time to close card on Insights (#7420), and Time to merge on the Pull
  // requests tab (#8504): how long the issues closed, or the pull requests
  // merged, in the last 7, 30 or 90 days had been open, in the same ranges as
  // Issue age. The page reads the closed ones and applies its filters; this
  // only works out and draws the answer (time-to-close.ts). Its look comes from the
  // page's own card and bar rules, which it shares with Issue age.
  let {
    kind,
    read,
    items,
    filling,
    windowDays,
    unfiltered,
    period = $bindable(),
    now,
    view,
  }: {
    kind: ClosedKind;
    // Whether the closed ones have been read, or the read failed.
    read: "loading" | "ready" | "failed";
    // The closed ones the page's filters let through.
    items: ClosedItem[];
    // The server is still reading the window for the first time.
    filling: boolean;
    windowDays: number;
    // Every closed one read, before the page's filters. With `items` it
    // tells a quiet period from filters that hid what the window held.
    unfiltered: ClosedItem[];
    period: ClosePeriod;
    now: number;
    // The page's filters, so a change of them is told from a live update.
    view: string;
  } = $props();

  const of = $derived(TIME_KINDS[kind]);
  const result = $derived(of.measure(items, period, now, effectiveZone()));
  // What the window holds: for pull requests the unmerged ones count too.
  const held = (r: TimeToClose) => r.total + r.unmerged;
  const quiet = $derived(held(result) === 0);
  // The filters, not a quiet period, left the card nothing to count: judged on
  // the chosen window only, not the whole 90 days.
  const narrowed = $derived(
    quiet && held(of.measure(unfiltered, period, now, effectiveZone())) > 0,
  );

  // What stands in for the figures while there are none, sized like a real
  // answer so the card keeps its height (#8453).
  const sample = $derived({
    ...of.measure([], period, now, effectiveZone()),
    median: 3 * 86_400_000,
    p85: 12 * 86_400_000,
    total: 100,
    unmerged: 10,
  });
  const ready = $derived(read === "ready");

  const size = (count: number) =>
    result.maxCount > 0 ? (count / result.maxCount) * 100 : 0;
  const motion = chartMotion(() => ({
    view: `${period} ${view}`,
    bars: Object.fromEntries(
      result.rows.map((row) => [row.key, size(row.count)]),
    ),
    texts: quiet
      ? {}
      : Object.fromEntries([
          ["median", formatSpan(result.median)],
          ["p85", formatSpan(result.p85)],
          ["total", String(result.total)],
          ["unmerged", String(result.unmerged)],
          ...result.rows.flatMap((row) => [
            [`count ${row.key}`, String(row.count)],
            [`share ${row.key}`, `${row.share}%`],
          ]),
        ]),
  }));
</script>

{#snippet ghost()}
  <dl class="ttc-figures">
    <div>
      <dt>Half {of.ended} within</dt>
      <dd><span class="ph">{formatSpan(sample.median)}</span></dd>
    </div>
    <div>
      <dt>85% {of.ended} within</dt>
      <dd><span class="ph">{formatSpan(sample.p85)}</span></dd>
    </div>
    <div>
      <dt>{of.Ended}</dt>
      <dd><span class="ph">{sample.total}</span></dd>
    </div>
    {#if kind === "pulls"}
      <div>
        <dt>Closed without merging</dt>
        <dd><span class="ph">{sample.unmerged}</span></dd>
      </div>
    {/if}
  </dl>
  <div class="age-bars" data-chart>
    {#each sample.rows as row (row.key)}
      <div class="age-bar-row ttc-row" data-chart-row>
        <span class="age-bar-label">{row.label}</span>
        <div class="age-bar-track">
          <div class="skeleton-bar ph-block"></div>
        </div>
        <span class="age-count"><span class="ph">0</span></span>
        <span class="ttc-share"><span class="ph">0%</span></span>
      </div>
    {/each}
  </div>
{/snippet}

<div
  class="card half ttc"
  id={of.id}
  aria-busy={read === "loading" ? "true" : undefined}
>
  <div class="ttc-head">
    <h2>{of.title}</h2>
    <!-- Drawn in every state, so the header keeps its height (#8453). -->
    <div
      class={["filter-pills", { unready: !ready }]}
      role="group"
      aria-label="Period"
    >
      {#each CLOSE_PERIODS as days (days)}
        <FilterPill pressed={period === days} onclick={() => (period = days)}>
          {days} days
        </FilterPill>
      {/each}
    </div>
  </div>

  {#if !ready}
    <p class="hint">{of.hint(sample, period)}</p>
    <ReservedSpace loading={read === "loading"}>
      {#snippet message()}<p class="empty-state">Data unavailable</p>{/snippet}
      {@render ghost()}
    </ReservedSpace>
  {:else}
    <p class="hint">{of.hint(result, period)}</p>
    <!-- Always here, so a screen reader hears it arrive and go. -->
    <p class="ttc-filling" role="status">
      {filling
        ? `Still filling: the server is reading the last ${windowDays} days of closed ${of.plural}, so these counts may grow.`
        : ""}
    </p>

    {#if quiet}
      <ReservedSpace loading={false}>
        {#snippet message()}
          {#if !filling}
            <p class="empty-state">
              {narrowed
                ? `No ${of.plural} ${of.ended} in the last ${period} days match your filters.`
                : `No ${of.plural} ${of.ended} in the last ${period} days.`}
            </p>
          {/if}
        {/snippet}
        {@render ghost()}
      </ReservedSpace>
    {:else}
      <dl class="ttc-figures">
        <div>
          <dt>Half {of.ended} within</dt>
          <dd>
            <CountUp
              value={formatSpan(result.median)}
              step={motion.text("median")}
            />
          </dd>
        </div>
        <div>
          <dt>85% {of.ended} within</dt>
          <dd>
            <CountUp value={formatSpan(result.p85)} step={motion.text("p85")} />
          </dd>
        </div>
        <div>
          <dt>{of.Ended}</dt>
          <dd>
            <CountUp value={result.total} step={motion.text("total")} />
          </dd>
        </div>
        {#if kind === "pulls"}
          <div>
            <dt>Closed without merging</dt>
            <dd>
              <CountUp value={result.unmerged} step={motion.text("unmerged")} />
            </dd>
          </div>
        {/if}
      </dl>

      <!-- Hover and focus show a running total (#7422); the table below
           gives a screen reader every share (#6203). -->
      <div
        class="age-bars"
        id={`${of.id}-chart`}
        role="group"
        aria-label={of.title}
        data-chart
        {@attach chartHover}
      >
        {#each result.rows as row, index (row.key)}
          {const pct = $derived(motion.bar(row.key, size(row.count)))}
          <div
            class="age-bar-row ttc-row"
            data-age-bucket={row.key}
            data-chart-row
            data-empty={row.count === 0 ? "" : undefined}
            role="img"
            aria-label={`${row.label}: ${row.count} ${of.ended}, ${row.share}%`}
          >
            <span class="age-bar-label">{row.label}</span>
            <div class="age-bar-track" data-chart-track>
              <div
                class="age-bar-fill"
                data-chart-bar
                style={`width: ${pct}%`}
              ></div>
            </div>
            <span class="age-count">
              <CountUp
                value={row.count}
                step={motion.text(`count ${row.key}`)}
              />
            </span>
            <span class="ttc-share">
              <CountUp
                value={`${row.share}%`}
                step={motion.text(`share ${row.key}`)}
              />
            </span>
            <span data-chart-label>
              {closeRowLabel(result.rows, index, result.total)}
            </span>
          </div>
        {/each}
      </div>

      <div class="sr-only">
        <table id={`${of.id}-table`}>
          <caption class="sr-only">
            {of.caption}
          </caption>
          <thead>
            <tr>
              <th scope="col">{of.title}</th>
              <th scope="col">Count</th>
              <th scope="col">Share</th>
            </tr>
          </thead>
          <tbody>
            {#each result.rows as row (row.key)}
              <tr>
                <td>{row.label}</td>
                <td class="num">{row.count}</td>
                <td class="num">{row.share}%</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {/if}
</div>

<style>
  /* The pills sit beside the title where there is room, and under it where
     there is not. */
  .ttc-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    margin-bottom: 4px;
  }
  .ttc-head h2 {
    margin: 0;
  }
  .unready {
    visibility: hidden;
  }
  .ttc-filling {
    margin: -8px 0 12px;
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .ttc-filling:empty {
    display: none;
  }
  .ttc-figures {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 32px;
    margin: 0 0 18px;
  }
  .ttc-figures div {
    min-width: 0;
  }
  .ttc-figures dt {
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .ttc-figures dd {
    margin: 2px 0 0;
    font-size: 1.375rem;
    font-weight: 600;
    color: var(--ink);
  }
  /* The share is a fourth column after the count. */
  .ttc-row {
    grid-template-columns: 88px 1fr 32px 40px;
    --count-left: auto;
  }
  .ttc-share {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.78125rem;
    color: var(--ink-2);
    text-align: right;
  }
</style>
