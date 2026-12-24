<script lang="ts">
  import { chartHover } from "#lib/chart-hover.js";
  import { chartMotion } from "#lib/chart-motion.svelte.js";
  import CountUp from "#lib/CountUp.svelte";
  import FilterPill from "#lib/FilterPill.svelte";
  import ReservedSpace from "#lib/ReservedSpace.svelte";
  import { effectiveZone } from "#lib/time.svelte.js";
  import {
    CLOSE_PERIODS,
    type ClosedIssue,
    type ClosePeriod,
    closeHint,
    closeRowLabel,
    formatSpan,
    timeToClose,
  } from "#lib/time-to-close.js";

  // The Time to close card on Insights (#7420): how long the issues closed in
  // the last 7, 30 or 90 days had been open, in the same ranges as Issue age.
  // The page reads the closed issues and applies its filters; this only works
  // out and draws the answer (time-to-close.ts). Its look comes from the
  // page's own card and bar rules, which it shares with Issue age.
  let {
    read,
    issues,
    filling,
    windowDays,
    unfiltered,
    period = $bindable(),
    now,
    view,
  }: {
    // Whether the closed issues have been read, or the read failed.
    read: "loading" | "ready" | "failed";
    // The closed issues the page's filters let through.
    issues: ClosedIssue[];
    // The server is still reading the window for the first time.
    filling: boolean;
    windowDays: number;
    // Every closed issue read, before the page's filters. With `issues` it
    // tells a quiet period from filters that hid what the window held.
    unfiltered: ClosedIssue[];
    period: ClosePeriod;
    now: number;
    // The page's filters, so a change of them is told from a live update.
    view: string;
  } = $props();

  const result = $derived(timeToClose(issues, period, now, effectiveZone()));
  // The filters, not a quiet period, left the card nothing to count: judged on
  // the chosen window only, not the whole 90 days.
  const narrowed = $derived(
    result.total === 0 &&
      timeToClose(unfiltered, period, now, effectiveZone()).total > 0,
  );

  // What stands in for the figures while there are none, sized like a real
  // answer so the card keeps its height (#8453).
  const sample = $derived({
    ...timeToClose([], period, now, effectiveZone()),
    median: 3 * 86_400_000,
    p85: 12 * 86_400_000,
    total: 100,
  });
  const ready = $derived(read === "ready");

  const size = (count: number) =>
    result.maxCount > 0 ? (count / result.maxCount) * 100 : 0;
  const motion = chartMotion(() => ({
    view: `${period} ${view}`,
    bars: Object.fromEntries(
      result.rows.map((row) => [row.key, size(row.count)]),
    ),
    texts:
      result.total === 0
        ? {}
        : Object.fromEntries([
            ["median", formatSpan(result.median)],
            ["p85", formatSpan(result.p85)],
            ["total", String(result.total)],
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
      <dt>Half closed within</dt>
      <dd><span class="ph">{formatSpan(sample.median)}</span></dd>
    </div>
    <div>
      <dt>85% closed within</dt>
      <dd><span class="ph">{formatSpan(sample.p85)}</span></dd>
    </div>
    <div>
      <dt>Closed</dt>
      <dd><span class="ph">{sample.total}</span></dd>
    </div>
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
  id="time-to-close"
  aria-busy={read === "loading" ? "true" : undefined}
>
  <div class="ttc-head">
    <h2>Time to close</h2>
    <!-- Drawn in every state, so the header keeps its height (#8453). -->
    <div
      class="filter-pills"
      class:unready={!ready}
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
    <p class="hint">{closeHint(period, false)}</p>
    <ReservedSpace loading={read === "loading"}>
      {#snippet message()}<p class="empty-state">Data unavailable</p>{/snippet}
      {@render ghost()}
    </ReservedSpace>
  {:else}
    <p class="hint">{closeHint(period, result.reasonUnknown)}</p>
    <!-- Always here, so a screen reader hears it arrive and go. -->
    <p class="ttc-filling" role="status">
      {filling
        ? `Still filling: the server is reading the last ${windowDays} days of closed issues, so these counts may grow.`
        : ""}
    </p>

    {#if result.total === 0}
      <ReservedSpace loading={false}>
        {#snippet message()}
          {#if !filling}
            <p class="empty-state">
              {narrowed
                ? `No issues closed in the last ${period} days match your filters.`
                : `No issues closed in the last ${period} days.`}
            </p>
          {/if}
        {/snippet}
        {@render ghost()}
      </ReservedSpace>
    {:else}
      <dl class="ttc-figures">
        <div>
          <dt>Half closed within</dt>
          <dd>
            <CountUp
              value={formatSpan(result.median)}
              step={motion.text("median")}
            />
          </dd>
        </div>
        <div>
          <dt>85% closed within</dt>
          <dd>
            <CountUp value={formatSpan(result.p85)} step={motion.text("p85")} />
          </dd>
        </div>
        <div>
          <dt>Closed</dt>
          <dd>
            <CountUp value={result.total} step={motion.text("total")} />
          </dd>
        </div>
      </dl>

      <!-- Hover and focus show a running total (#7422); the table below
           gives a screen reader every share (#6203). -->
      <div
        class="age-bars"
        id="time-to-close-chart"
        role="group"
        aria-label="Time to close"
        data-chart
        {@attach chartHover}
      >
        {#each result.rows as row, index (row.key)}
          {@const pct = motion.bar(row.key, size(row.count))}
          <div
            class="age-bar-row ttc-row"
            data-age-bucket={row.key}
            data-chart-row
            data-empty={row.count === 0 ? "" : undefined}
            role="img"
            aria-label={`${row.label}: ${row.count} closed, ${row.share}%`}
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
        <table id="time-to-close-table">
          <caption class="sr-only">
            Closed issue counts by time to close
          </caption>
          <thead>
            <tr>
              <th scope="col">Time to close</th>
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
