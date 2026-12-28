<script lang="ts">
  import { chartHover } from "#lib/chart-hover.js";
  import { chartMotion } from "#lib/chart-motion.svelte.js";
  import CountUp from "#lib/CountUp.svelte";
  import FilterPill from "#lib/FilterPill.svelte";
  import ReservedSpace from "#lib/ReservedSpace.svelte";
  import { effectiveZone } from "#lib/time.svelte.js";
  import {
    ageText,
    axisTop,
    backlog,
    dayLabel,
    deltaText,
  } from "#lib/backlog.js";
  import { BACKLOG_KINDS, type ClosedKind } from "#lib/closed-kind.js";
  import {
    CLOSE_PERIODS,
    type ClosedItem,
    type ClosePeriod,
  } from "#lib/time-to-close.js";

  // The Backlog card on Insights (#7665, and #8504 for pull requests): how
  // many were open at the end of each of the last 7, 30 or 90 days, with what
  // opened (up) and closed (down) from one zero line below it. The page reads
  // them, applies its filters and owns the period, which the time card shares;
  // this works out (backlog.ts) and draws the answer. Its look comes from the page's card rules.
  let {
    kind,
    read,
    closed,
    open,
    filling,
    windowDays,
    unfilteredClosed,
    unfilteredOpen,
    period = $bindable(),
    now,
    view,
  }: {
    kind: ClosedKind;
    read: "loading" | "ready" | "failed";
    // The closed and the open ones, after the page's filters.
    closed: ClosedItem[];
    open: { createdAt: string }[];
    filling: boolean;
    windowDays: number;
    // The same before the filters, to tell a quiet period from a narrowed one.
    unfilteredClosed: ClosedItem[];
    unfilteredOpen: { createdAt: string }[];
    period: ClosePeriod;
    now: number;
    // The page's filters, so a change of them is told from a live update.
    view: string;
  } = $props();

  const of = $derived(BACKLOG_KINDS[kind]);
  const result = $derived(backlog(closed, open, period, now, effectiveZone()));
  const quiet = $derived(result.opened + result.closed === 0);
  const narrowed = $derived(
    quiet &&
      (() => {
        const all = backlog(
          unfilteredClosed,
          unfilteredOpen,
          period,
          now,
          effectiveZone(),
        );
        return all.opened + all.closed > 0;
      })(),
  );
  // What stands in for the figures while there are none, sized like a real
  // answer so the card keeps its height (#8453).
  const sample = $derived({
    ...backlog([], [], period, now, effectiveZone()),
    openNow: 100,
    openBefore: 90,
    typicalAge: 8,
    opened: 100,
    closed: 100,
  });
  const ready = $derived(read === "ready");
  const drawn = $derived(ready && !quiet ? result : sample);
  const delta = $derived(deltaText(drawn.openNow, drawn.openBefore, period));

  // The day the figures are about: today until the buttons pick one, and
  // again when the period changes. Pointing at a day, tapping it or moving to
  // it with the arrow keys shows that day for as long as it is there, then the
  // figures go back to the picked day.
  let picked = $state<number | null>(null);
  let shown = $state<string | null>(null);
  $effect(() => {
    void period;
    picked = null;
  });
  const last = $derived(drawn.days.length - 1);
  // The chart's rows, which change with the period and at midnight.
  const slots = $derived(result.days.map((d) => d.key).join());
  const chosen = $derived(Math.min(picked ?? last, last));
  const shownAt = $derived(result.days.findIndex((d) => d.key === shown));
  const selected = $derived(shownAt >= 0 ? shownAt : chosen);
  const day = $derived(drawn.days[selected] ?? drawn.days[last]);

  const lineTop = $derived(axisTop(drawn.maxOpen));
  const flowTop = $derived(axisTop(drawn.maxFlow));
  const size = (count: number) => (count / flowTop) * 100;
  // A point sits in the middle of its day's slot.
  const xOf = (i: number) => ((i + 0.5) / drawn.days.length) * 100;
  const yOf = (count: number) => 100 - (count / lineTop) * 100;
  const stroke = $derived(
    drawn.days
      .map((d, i) => `${i === 0 ? "M" : "L"}${xOf(i)} ${yOf(d.open)}`)
      .join(" "),
  );
  const area = $derived(`${stroke} L${xOf(last)} 100 L${xOf(0)} 100 Z`);

  const motion = chartMotion(() => ({
    view: `${period} ${view}`,
    bars: Object.fromEntries(
      result.days.flatMap((d) => [
        [`${d.key}:opened`, size(d.opened)],
        [`${d.key}:closed`, size(d.closed)],
      ]),
    ),
    texts: Object.fromEntries(
      quiet
        ? []
        : [
            ["now", String(result.openNow)],
            ["age", ageText(result.typicalAge)],
            ["open", String(day.open)],
            ["opened", String(day.opened)],
            ["closed", String(day.closed)],
          ],
    ),
  }));
  // A date under the bar of each week back from today; four weeks apart at 90
  // days, where each week would not fit on a phone.
  const labelEvery = $derived(period > 30 ? 28 : 7);
  const labelled = $derived(
    drawn.days
      .map((d, i) => ({ d, i }))
      .filter(({ i }) => (last - i) % labelEvery === 0),
  );
  const shortDate = (key: string) => dayLabel(key).replace(/^\w+ /, "");
</script>

{#snippet figures(ghost: boolean)}
  <dl class="bl-figures">
    <div>
      <dt>Open now</dt>
      <dd>
        <span class={{ ph: ghost }}>
          <CountUp
            value={drawn.openNow}
            step={ghost ? undefined : motion.text("now")}
          />
        </span>
      </dd>
      <dd class="bl-delta">
        {#if delta.arrow}<span aria-hidden="true" class={{ ph: ghost }}>
            {delta.arrow}
          </span>{/if}
        <span class={{ ph: ghost }}>{delta.text}</span>
      </dd>
    </div>
    <div>
      <dt>Typical age</dt>
      <dd>
        <span class={{ ph: ghost }}>
          <CountUp
            value={ageText(drawn.typicalAge)}
            step={ghost ? undefined : motion.text("age")}
          />
        </span>
      </dd>
      {#if drawn.typicalAge !== null}
        <dd class="bl-delta">
          <span class={{ ph: ghost }}>half are older</span>
        </dd>
      {/if}
    </div>
  </dl>

  <!-- The line only repeats what the columns below name and the table
           says as a table, so it is drawn for the eye alone. -->
  <p class="bl-title">{of.lineTitle}</p>
  {#if ghost}
    <div class="bl-chart bl-line">
      <div></div>
      <div class="skeleton-bar ph-block"></div>
    </div>
  {:else}
    <div class="bl-chart bl-line" id={`${of.id}-line`} aria-hidden="true">
      <div class="bl-axis">
        {#each [lineTop, 0] as tick (tick)}
          <span style={`bottom: ${(tick / lineTop) * 100}%`}>{tick}</span>
        {/each}
      </div>
      <div class="bl-plot">
        {#each [lineTop, 0] as tick (tick)}
          <div
            class="bl-grid"
            style={`bottom: ${(tick / lineTop) * 100}%`}
          ></div>
        {/each}
        <div
          class="bl-band"
          style={`left: ${(selected / drawn.days.length) * 100}%; width: ${100 / drawn.days.length}%`}
        ></div>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <path class="bl-area" d={area} />
          <path
            class="bl-stroke"
            d={stroke}
            vector-effect="non-scaling-stroke"
          />
        </svg>
        <span
          class="bl-dot"
          style={`left: ${xOf(selected)}%; top: ${yOf(day.open)}%`}
        ></span>
      </div>
    </div>
  {/if}

  <!-- The keys and totals only repeat what the columns name, so they are
           hidden; the buttons are not, and a focusable control cannot sit in
           a hidden block. -->
  <div class="bl-legend-row">
    <p class="bl-legend">
      <span aria-hidden="true"><i class="bl-key opened"></i>Opened</span>
      <span aria-hidden="true"><i class="bl-key closed"></i>Closed</span>
      <span class="bl-total">
        <span class={{ ph: ghost }}>
          {period} days: {drawn.opened} opened, {drawn.closed} closed
        </span>
      </span>
    </p>
    {#if ghost}
      <div class="bl-steps">
        <span class="bl-step ph"></span>
        <span class="bl-step ph"></span>
      </div>
    {:else}
      <div class="bl-steps">
        <button
          type="button"
          class="bl-step"
          aria-label="Previous day"
          disabled={chosen === 0}
          onclick={() => (picked = chosen - 1)}
        >
          ‹
        </button>
        <button
          type="button"
          class="bl-step"
          aria-label="Next day"
          disabled={chosen === last}
          onclick={() => (picked = chosen + 1)}
        >
          ›
        </button>
      </div>
    {/if}
  </div>

  <!-- The picked or pointed-at day, over its own column. It is always
           drawn, never only on hover. -->
  <div class="bl-chart bl-callrow">
    <div aria-hidden="true"></div>
    <div class="bl-track">
      <div
        class={["bl-callout", { ph: ghost }]}
        aria-live={ghost ? undefined : "polite"}
        style={`left: ${xOf(selected)}%; transform: translateX(-${(selected / Math.max(last, 1)) * 100}%); max-width: calc(100% * (1 - 0.5 / ${drawn.days.length}))`}
      >
        <b>{dayLabel(day.key)}</b>
        <span class="bl-cv">
          <CountUp
            value={String(day.open)}
            step={ghost ? undefined : motion.text("open")}
          />
          <small>open</small>
        </span>
        <span class="bl-cv">
          <i class="bl-key opened" aria-hidden="true"></i>
          <CountUp
            value={String(day.opened)}
            step={ghost ? undefined : motion.text("opened")}
          />
          <small>opened</small>
        </span>
        <span class="bl-cv">
          <i class="bl-key closed" aria-hidden="true"></i>
          <CountUp
            value={String(day.closed)}
            step={ghost ? undefined : motion.text("closed")}
          />
          <small>closed</small>
        </span>
      </div>
      <span
        class="bl-pointer"
        aria-hidden="true"
        style={`left: ${xOf(selected)}%`}
      ></span>
    </div>
  </div>

  <!-- Each day names itself, and the table below says the same as a table
           (#6203). The axis and dates only repeat what those say. -->
  {#if ghost}
    <div class="bl-chart bl-flow">
      <div></div>
      <div class="bl-plot">
        <div class="skeleton-bar ph-block"></div>
        <div class="bl-dates">
          {#each labelled as { d, i } (d.key)}
            <span class="ph" style={`left: ${xOf(i)}%`}>
              {shortDate(d.key)}
            </span>
          {/each}
        </div>
      </div>
    </div>
  {:else}
    <div class="bl-chart bl-flow" id={`${of.id}-chart`}>
      <div class="bl-axis" aria-hidden="true">
        {#each [flowTop, 0, flowTop] as tick, i (i)}
          <span style={`bottom: ${(2 - i) * 50}%`}>{tick}</span>
        {/each}
      </div>
      <div class="bl-plot">
        {#each [0, 50, 100] as at (at)}
          <div
            class="bl-grid"
            aria-hidden="true"
            style={`bottom: ${at}%`}
          ></div>
        {/each}
        <div
          class="bl-bars"
          role="group"
          aria-label="Opened and closed per day"
          data-chart
          {@attach (bars) => {
            void slots;
            // Later, since a focused column that goes with the card reports
            // its focus lost while Svelte is tearing the card down.
            return chartHover(
              bars,
              (row) => {
                const day = row?.dataset.day ?? null;
                queueMicrotask(() => (shown = day));
              },
              // The line is the same days in the same slots.
              bars
                .closest<HTMLElement>(".bl")
                ?.querySelector<HTMLElement>(".bl-line .bl-plot"),
            );
          }}
        >
          {#each drawn.days as d, i (d.key)}
            <div
              class={["bl-col", { selected: i === selected }]}
              data-chart-row
              role="group"
              aria-label={`${dayLabel(d.key)}: ${d.open} open, ${d.opened} opened, ${d.closed} closed`}
              data-day={d.key}
              data-opened={d.opened}
              data-closed={d.closed}
            >
              <div class="bl-half up">
                {#if d.opened > 0}
                  <div
                    class="bl-bar opened"
                    data-chart-bar
                    style={`height: ${motion.bar(`${d.key}:opened`, size(d.opened))}%`}
                  ></div>
                {/if}
              </div>
              <div class="bl-half down">
                {#if d.closed > 0}
                  <div
                    class="bl-bar closed"
                    data-chart-bar
                    style={`height: ${motion.bar(`${d.key}:closed`, size(d.closed))}%`}
                  ></div>
                {/if}
              </div>
            </div>
          {/each}
        </div>
        <div class="bl-dates" aria-hidden="true">
          {#each labelled as { d, i } (d.key)}
            <span style={`left: ${xOf(i)}%`}>{shortDate(d.key)}</span>
          {/each}
        </div>
      </div>
    </div>

    <div class="sr-only">
      <table id={`${of.id}-table`}>
        <caption class="sr-only">
          {of.caption}
        </caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Open</th>
            <th scope="col">Opened</th>
            <th scope="col">Closed</th>
          </tr>
        </thead>
        <tbody>
          {#each drawn.days as d (d.key)}
            <tr>
              <td>{dayLabel(d.key)}</td>
              <td class="num">{d.open}</td>
              <td class="num">{d.opened}</td>
              <td class="num">{d.closed}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
{/snippet}

<div
  class="card half bl"
  id={of.id}
  aria-busy={read === "loading" ? "true" : undefined}
>
  <div class="bl-head">
    <h2>Backlog</h2>
    <!-- Drawn in every state, so the header keeps its height (#8453). -->
    <div
      class={["filter-pills", { unready: !ready }]}
      role="group"
      aria-label="Period for backlog"
    >
      {#each CLOSE_PERIODS as days (days)}
        <FilterPill pressed={period === days} onclick={() => (period = days)}>
          {days} days
        </FilterPill>
      {/each}
    </div>
  </div>

  {#if !ready}
    <p class="hint">{of.hint(period)}</p>
    <ReservedSpace loading={read === "loading"}>
      {#snippet message()}<p class="empty-state">Data unavailable</p>{/snippet}
      {@render figures(true)}
    </ReservedSpace>
  {:else}
    <p class="hint">{of.hint(period)}</p>
    <p class="bl-filling" role="status">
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
                ? `No ${of.plural} opened or closed in the last ${period} days match your filters.`
                : `No ${of.plural} opened or closed in the last ${period} days.`}
            </p>
          {/if}
        {/snippet}
        {@render figures(true)}
      </ReservedSpace>
    {:else}
      {@render figures(false)}
    {/if}
  {/if}
</div>

<style>
  .bl-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    margin-bottom: 4px;
  }
  .bl-head h2 {
    margin: 0;
  }
  .unready {
    visibility: hidden;
  }
  .bl-filling {
    margin: -8px 0 12px;
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .bl-filling:empty {
    display: none;
  }
  .bl-figures {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 40px;
    margin: 0 0 16px;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--border);
  }
  .bl-figures div {
    min-width: 0;
  }
  .bl-figures dt {
    font-size: 0.875rem;
    color: var(--ink-2);
  }
  .bl-figures dd {
    margin: 2px 0 0;
    font-size: 1.625rem;
    font-weight: 600;
    color: var(--ink);
    /* At a large text size even one word can be wider than the card. */
    overflow-wrap: anywhere;
  }
  .bl-figures dd :global(.count-up) {
    max-width: 100%;
  }
  .bl-figures dd.bl-delta {
    font-size: 0.875rem;
    font-weight: 400;
    color: var(--ink-2);
  }
  .bl-steps {
    display: flex;
    gap: 8px;
    flex-shrink: 0;
  }
  .bl-step {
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
  /* A thumb needs more than a pointer does. */
  @media (max-width: 760px) {
    .bl-step {
      width: 44px;
      height: 44px;
    }
  }
  .bl-step:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .bl-title {
    margin: 0 0 6px;
    color: var(--ink-2);
  }
  .bl-chart {
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr);
    box-sizing: border-box;
  }
  .bl-line {
    height: 110px;
    margin-bottom: 12px;
  }
  .bl-flow {
    height: 150px;
    padding-bottom: 20px;
  }
  .bl-axis {
    position: relative;
  }
  .bl-axis span {
    position: absolute;
    right: 6px;
    transform: translateY(50%);
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.6875rem;
    color: var(--ink-2);
  }
  .bl-plot {
    position: relative;
    touch-action: pan-y;
  }
  .bl-grid {
    position: absolute;
    left: 0;
    right: 0;
    border-top: 1px solid var(--border);
  }
  .bl-band {
    position: absolute;
    top: 0;
    bottom: 0;
    background: var(--surface-sunken);
  }
  .bl-plot svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .bl-area {
    fill: color-mix(in srgb, var(--ink) 8%, transparent);
    stroke: none;
  }
  .bl-stroke {
    fill: none;
    stroke: var(--ink);
    stroke-width: 2;
  }
  .bl-dot {
    position: absolute;
    width: 8px;
    height: 8px;
    margin: -4px 0 0 -4px;
    border-radius: 50%;
    background: var(--ink);
    box-shadow: 0 0 0 2px var(--surface);
  }
  .bl-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 20px;
    margin: 0;
    color: var(--ink-2);
  }
  .bl-key {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: 6px;
    border-radius: 2px;
  }
  .bl-key.opened,
  .bl-bar.opened {
    background: var(--ink-2);
  }
  .bl-key.closed,
  .bl-bar.closed {
    background: var(--accent);
  }
  /* The chart rules (#7422) pad a row and pull the chart out by 10px, which
     suits a list; a column is one slot of the plot. */
  .bl-bars[data-chart] {
    position: absolute;
    inset: 0;
    display: flex;
    margin-inline: 0;
    touch-action: pan-y;
  }
  .bl-col {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    padding: 0 1px;
    box-sizing: border-box;
    border-radius: 3px;
  }
  .bl-col.selected {
    background: var(--surface-sunken);
  }
  .bl-half {
    flex: 1 1 0;
    min-height: 0;
    display: flex;
  }
  .bl-half.up {
    align-items: flex-end;
  }
  .bl-half.down {
    align-items: flex-start;
  }
  .bl-bar {
    width: 100%;
    min-height: 2px;
  }
  .bl-half.up .bl-bar {
    border-radius: 2px 2px 0 0;
  }
  .bl-half.down .bl-bar {
    border-radius: 0 0 2px 2px;
  }
  .bl-dates {
    position: absolute;
    left: 0;
    right: 0;
    top: 100%;
    margin-top: 4px;
  }
  .bl-dates span {
    position: absolute;
    transform: translateX(-50%);
    white-space: nowrap;
    font-size: 0.6875rem;
    color: var(--ink-2);
  }
  /* The last day sits at the card's edge, where a label centred on it, at a
     large text size, would reach past it. */
  .bl-dates span:last-child {
    transform: translateX(-100%);
  }
  .bl-legend-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    margin: 4px 0 8px;
  }
  .bl-total {
    font-size: 0.8125rem;
    font-weight: 400;
    color: var(--ink-2);
  }
  .bl-callrow {
    margin-bottom: 8px;
  }
  /* The row's height is kept for a day's worth of text: one line, or two
     where the date takes its own, so a change of day does not move the chart.
     The panel box is padding 6 + border 1 each side, then the pointer's 7. */
  .bl-track {
    position: relative;
    min-height: calc(1lh + 14px + 7px);
    padding-bottom: 7px;
    box-sizing: border-box;
  }
  @media (max-width: 479px) {
    .bl-track {
      min-height: calc(2lh + 14px + 7px);
    }
  }
  /* The panel is placed by left and transform, which a transition would slide
     (and reduced motion must not), so neither is ever animated. */
  .bl-callout {
    position: relative;
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 14px;
    width: max-content;
    box-sizing: border-box;
    padding: 6px 10px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface-sunken);
    color: var(--ink);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
    transition: none;
  }
  .bl-callout b {
    font-weight: 600;
  }
  .bl-cv {
    font-weight: 600;
  }
  .bl-cv small {
    font-size: 0.8125rem;
    font-weight: 400;
    color: var(--ink-2);
  }
  .bl-cv .bl-key {
    margin-right: 4px;
  }
  /* On a phone the date takes its own line, the three counts the next. */
  @media (max-width: 479px) {
    .bl-callout b {
      flex-basis: 100%;
    }
  }
  .bl-pointer {
    position: absolute;
    bottom: 0;
    width: 0;
    height: 0;
    margin-left: -6px;
    border: 6px solid transparent;
    border-bottom: 0;
    border-top-color: var(--border);
  }
</style>
