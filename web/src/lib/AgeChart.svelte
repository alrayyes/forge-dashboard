<script lang="ts">
  import { chartHover, shareLabel } from "#lib/chart-hover.js";
  import type { chartMotion } from "#lib/chart-motion.svelte.js";
  import CountUp from "#lib/CountUp.svelte";
  import { AGE_BUCKETS } from "#lib/insights.js";
  import { barSize } from "#lib/insights-motion.js";

  // The Pull request age and Issue age charts, each with its table for screen
  // readers. The page's own age-bar rules draw the bars.
  let {
    id,
    name,
    caption,
    counts,
    maxCount,
    motion,
  }: {
    // The chart is `<id>-chart`, its table `<id>-table`.
    id: string;
    name: string;
    caption: string;
    counts: Record<string, number>;
    maxCount: number;
    // The page's, so it outlives the empty state (#7423).
    motion: ReturnType<typeof chartMotion>;
  } = $props();

  const total = $derived(
    AGE_BUCKETS.reduce((sum, bucket) => sum + counts[bucket.key], 0),
  );
  const percent = (count: number) =>
    total > 0 ? Math.round((count / total) * 100) : 0;
</script>

<div
  class="age-bars"
  id={`${id}-chart`}
  role="group"
  aria-label={name}
  data-chart
  {@attach chartHover}
>
  {#each AGE_BUCKETS as bucket (bucket.key)}
    {const count = $derived(counts[bucket.key])}
    {const share = $derived(shareLabel(count, total))}
    <div
      class="age-bar-row"
      data-age-bucket={bucket.key}
      data-chart-row
      data-empty={count === 0 ? "" : undefined}
      role="img"
      aria-label={`${bucket.label}: ${share}`}
    >
      <span class="age-bar-label">{bucket.label}</span>
      <div class="age-bar-track" data-chart-track>
        <div
          class="age-bar-fill"
          data-chart-bar
          style={`width: ${motion.bar(bucket.key, barSize(count, maxCount))}%`}
        ></div>
      </div>
      <span class="age-count">
        <CountUp value={count} step={motion.text(bucket.key)} />
      </span>
      <span data-chart-label>{share}</span>
    </div>
  {/each}
</div>

<div class="sr-only">
  <table id={`${id}-table`}>
    <caption class="sr-only">{caption}</caption>
    <thead>
      <tr>
        <th scope="col">Age</th>
        <th scope="col">Count</th>
        <th scope="col">Share</th>
      </tr>
    </thead>
    <tbody>
      {#each AGE_BUCKETS as bucket (bucket.key)}
        <tr>
          <td>{bucket.label}</td>
          <td class="num">{counts[bucket.key]}</td>
          <td class="num">{percent(counts[bucket.key])}%</td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>
