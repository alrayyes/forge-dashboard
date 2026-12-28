<script lang="ts">
  // Stands in a card for what is still being read (#8986). The rows paint, and
  // the message is said, only after a short wait, so a fast answer flashes
  // nothing. The card it sits in carries aria-busy.
  //
  // It draws the list skeleton's classes from style.css and imports nothing: a
  // new importer of ListSkeleton or ReservedSpace moves them between the
  // bundles, which puts some 180 KB on the dashboard's first load. It has no
  // <style> either: that would be inlined in the pages' documents, which have
  // no room. A card pads itself, so the rows add nothing at the sides.
  let { message, rows = 2 }: { message: string; rows?: number } = $props();

  // FIRST_REFRESH_SHOW_DELAY_MS, not imported for the same reason.
  const SHOW_DELAY_MS = 200;

  let waited = $state(false);
  $effect(() => {
    const timer = setTimeout(() => {
      waited = true;
    }, SHOW_DELAY_MS);
    return () => clearTimeout(timer);
  });
</script>

<p class="sr-only" role="status">{waited ? message : ""}</p>
<div
  class="list-skeleton"
  style:visibility={waited ? null : "hidden"}
  aria-hidden="true"
  data-testid="list-skeleton"
>
  {#each Array.from({ length: rows }, (_, i) => i) as i (i)}
    <div class="skeleton-row" style:padding-inline="0">
      <span class="skeleton-bar skeleton-bar-repo"></span>
      <span class="skeleton-bar skeleton-bar-title"></span>
      <span class="skeleton-bar skeleton-bar-meta"></span>
    </div>
  {/each}
</div>
