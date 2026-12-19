<script lang="ts">
  import { chartHover } from "#lib/chart-hover.js";
  import { chartMotion } from "#lib/chart-motion.svelte.js";
  import CountUp from "#lib/CountUp.svelte";
  import FilterPill from "#lib/FilterPill.svelte";
  import ListSkeleton from "#lib/ListSkeleton.svelte";
  import { effectiveZone } from "#lib/time.svelte.js";
  import {
    axisTop,
    closedPerDay,
    dayLabel,
    perDayHint,
  } from "#lib/closed-per-day.js";
  import {
    CLOSE_PERIODS,
    type ClosedIssue,
    type ClosePeriod,
    timeToClose,
  } from "#lib/time-to-close.js";

  // The Closed per day card on Insights (#7421): one bar for each of the last
  // 7, 30 or 90 days. The page reads the closed issues, applies its filters and
  // owns the period, which Time to close shares; this works out (closed-per-
  // day.ts) and draws the answer. Its look comes from the page's own card rules.
  let {
    read,
    issues,
    filling,
    windowDays,
    unfiltered,
    period = $bindable(),
    now,
    showSkeleton,
    view,
  }: {
    read: "loading" | "ready" | "failed";
    issues: ClosedIssue[];
    filling: boolean;
    windowDays: number;
    // Every closed issue read, before the page's filters.
    unfiltered: ClosedIssue[];
    period: ClosePeriod;
    now: number;
    showSkeleton: boolean;
    // The page's filters, so a change of them is told from a live update.
    view: string;
  } = $props();

  const result = $derived(closedPerDay(issues, period, now, effectiveZone()));
  const narrowed = $derived(
    result.total === 0 &&
      timeToClose(unfiltered, period, now, effectiveZone()).total > 0,
  );

  // The day the figures are about: today until the buttons pick one, and
  // again when the period changes. Pointing at a day, tapping it or moving to
  // it with the arrow keys shows that day for as long as it is there (#7422),
  // then the figures go back to the picked day.
  let picked = $state<number | null>(null);
  let shown = $state<string | null>(null);
  $effect(() => {
    void period;
    picked = null;
  });
  const last = $derived(result.days.length - 1);
  // The chart's rows, which change with the period and at midnight.
  const slots = $derived(result.days.map((d) => d.key).join());
  const chosen = $derived(Math.min(picked ?? last, last));
  const shownAt = $derived(result.days.findIndex((d) => d.key === shown));
  const selected = $derived(shownAt >= 0 ? shownAt : chosen);
  const day = $derived(result.days[selected]);

  const top = $derived(axisTop(result.maxCount));
  const size = (count: number) => (count / top) * 100;
  const motion = chartMotion(() => ({
    view: `${period} ${view}`,
    bars: Object.fromEntries(result.days.map((d) => [d.key, size(d.count)])),
    texts: Object.fromEntries(
      result.total === 0
        ? []
        : [
            ["day", `${day.count} closed`],
            ["typical", String(result.typical)],
          ],
    ),
  }));
  // A date under the bar of each week back from today; four weeks apart at 90
  // days, where each week would not fit on a phone.
  const labelEvery = $derived(period > 30 ? 28 : 7);
  const labelled = $derived(
    result.days
      .map((d, i) => ({ d, i }))
      .filter(({ i }) => (last - i) % labelEvery === 0),
  );
  const shortDate = (key: string) => dayLabel(key).replace(/^\w+ /, "");
</script>

<div
  class="card half cpd"
  id="closed-per-day"
  aria-busy={read === "loading" ? "true" : undefined}
>
  <div class="cpd-head">
    <h2>Closed per day</h2>
    {#if read === "ready"}
      <div
        class="filter-pills"
        role="group"
        aria-label="Period for closed per day"
      >
        {#each CLOSE_PERIODS as days (days)}
          <FilterPill pressed={period === days} onclick={() => (period = days)}>
            {days} days
          </FilterPill>
        {/each}
      </div>
    {/if}
  </div>

  {#if read === "loading"}
    <p class="hint">How many issues closed on each of the last few days.</p>
    {#if showSkeleton}<ListSkeleton rows={3} />{/if}
  {:else if read === "failed"}
    <p class="hint">How many issues closed on each of the last few days.</p>
    <p class="empty-state">Data unavailable</p>
  {:else}
    <p class="hint">{perDayHint(period, result.reasonUnknown)}</p>
    <p class="cpd-filling" role="status">
      {filling
        ? `Still filling: the server is reading the last ${windowDays} days of closed issues, so these counts may grow.`
        : ""}
    </p>

    {#if result.total === 0}
      {#if !filling}
        <p class="empty-state">
          {narrowed
            ? `No issues closed in the last ${period} days match your filters.`
            : `No issues closed in the last ${period} days.`}
        </p>
      {/if}
    {:else}
      <div class="cpd-top">
        <dl class="cpd-figures" aria-live="polite">
          <div>
            <dt>{dayLabel(day.key)}</dt>
            <dd>
              <CountUp
                value={`${day.count} closed`}
                step={motion.text("day")}
              />
            </dd>
          </div>
          <div>
            <dt>Typical day</dt>
            <dd>
              <CountUp value={result.typical} step={motion.text("typical")} />
            </dd>
          </div>
        </dl>
        <div class="cpd-steps">
          <button
            type="button"
            class="cpd-step"
            aria-label="Previous day"
            disabled={chosen === 0}
            onclick={() => (picked = chosen - 1)}
          >
            ‹
          </button>
          <button
            type="button"
            class="cpd-step"
            aria-label="Next day"
            disabled={chosen === last}
            onclick={() => (picked = chosen + 1)}
          >
            ›
          </button>
        </div>
      </div>

      <!-- Each day names itself, and the table below says the same as a table
           (#6203). The axis and dates only repeat what those say. -->
      <div class="cpd-chart" id="closed-per-day-chart">
        <div class="cpd-axis" aria-hidden="true">
          {#each [top, top / 2, 0] as tick (tick)}
            <span style={`bottom: ${(tick / top) * 100}%`}>{tick}</span>
          {/each}
        </div>
        <div class="cpd-plot">
          {#each [top, top / 2, 0] as tick (tick)}
            <div
              class="cpd-grid"
              aria-hidden="true"
              style={`bottom: ${(tick / top) * 100}%`}
            ></div>
          {/each}
          <div
            class="cpd-bars"
            role="group"
            aria-label="Closed per day"
            data-chart
            {@attach (bars) => {
              void slots;
              // Later, since a focused column that goes with the card reports
              // its focus lost while Svelte is tearing the card down.
              return chartHover(bars, (row) => {
                const day = row?.dataset.day ?? null;
                queueMicrotask(() => (shown = day));
              });
            }}
          >
            {#each result.days as d, i (d.key)}
              <div
                class="cpd-col"
                class:selected={i === selected}
                data-chart-row
                role="group"
                aria-label={`${dayLabel(d.key)}: ${d.count} closed`}
                data-day={d.key}
                data-count={d.count}
              >
                {#if d.count > 0}
                  <div
                    class="cpd-bar"
                    data-chart-bar
                    style={`height: ${motion.bar(d.key, size(d.count))}%`}
                  ></div>
                {/if}
              </div>
            {/each}
          </div>
          <div class="cpd-dates" aria-hidden="true">
            {#each labelled as { d, i } (d.key)}
              <span style={`left: ${((i + 0.5) / result.days.length) * 100}%`}>
                {shortDate(d.key)}
              </span>
            {/each}
          </div>
        </div>
      </div>

      <div class="sr-only">
        <table id="closed-per-day-table">
          <caption class="sr-only">Issues closed per day</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Closed</th>
            </tr>
          </thead>
          <tbody>
            {#each result.days as d (d.key)}
              <tr>
                <td>{dayLabel(d.key)}</td>
                <td class="num">{d.count}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {/if}
</div>

<style>
  .cpd-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    margin-bottom: 4px;
  }
  .cpd-head h2 {
    margin: 0;
  }
  .cpd-filling {
    margin: -8px 0 12px;
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .cpd-filling:empty {
    display: none;
  }
  .cpd-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
  }
  .cpd-figures {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 32px;
    margin: 0;
  }
  .cpd-figures div {
    min-width: 0;
  }
  .cpd-figures dt {
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .cpd-figures dd {
    margin: 2px 0 0;
    font-size: 1.375rem;
    font-weight: 600;
    color: var(--ink);
  }
  .cpd-steps {
    display: flex;
    gap: 8px;
    flex-shrink: 0;
  }
  .cpd-step {
    width: 32px;
    height: 32px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    color: var(--ink);
    font-size: 1.125rem;
    line-height: 1;
    cursor: pointer;
  }
  .cpd-step:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .cpd-chart {
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr);
    height: 160px;
    padding-bottom: 20px;
    box-sizing: border-box;
  }
  .cpd-axis {
    position: relative;
  }
  .cpd-axis span {
    position: absolute;
    right: 6px;
    transform: translateY(50%);
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.6875rem;
    color: var(--ink-2);
  }
  .cpd-plot {
    position: relative;
  }
  .cpd-grid {
    position: absolute;
    left: 0;
    right: 0;
    border-top: 1px solid var(--border);
  }
  /* The chart rules (#7422) pad a row and pull the chart out by 10px, which
     suits a list; a column is one slot of the plot. */
  .cpd-bars[data-chart] {
    position: absolute;
    inset: 0;
    display: flex;
    margin-inline: 0;
    touch-action: pan-y;
  }
  .cpd-col {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    align-items: flex-end;
    padding: 0 1px;
    box-sizing: border-box;
    border-radius: 3px 3px 0 0;
  }
  .cpd-col.selected {
    background: var(--surface-sunken);
  }
  .cpd-bar {
    width: 100%;
    min-height: 2px;
    border-radius: 2px 2px 0 0;
    background: var(--accent);
  }
  .cpd-dates {
    position: absolute;
    left: 0;
    right: 0;
    top: 100%;
    margin-top: 4px;
  }
  .cpd-dates span {
    position: absolute;
    transform: translateX(-50%);
    white-space: nowrap;
    font-size: 0.6875rem;
    color: var(--ink-2);
  }
</style>
