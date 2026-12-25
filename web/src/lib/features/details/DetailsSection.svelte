<script lang="ts">
  // One titled section of the details dialog's body (#5182): the heading and
  // the room between sections. What the caller puts inside is its own, so the
  // note's style reaches in with :global.
  import type { Snippet } from "svelte";

  // No heading when the section's own control names it, as a folded bot
  // description does (#7284).
  // `section` names it for the dialog to land on (#8047).
  let {
    heading,
    section,
    children,
  }: { heading?: string; section?: string; children: Snippet } = $props();
</script>

<section class="details-section" data-section={section}>
  {#if heading}<h3>{heading}</h3>{/if}
  {@render children()}
</section>

<style>
  /* Between two sections, each of them this component: a rule above all but
     the first (#8606). */
  :global(.details-section + .details-section) {
    margin-top: 22px;
    padding-top: 20px;
    border-top: 2px solid var(--border-strong);
  }
  .details-section h3 {
    margin: 0 0 8px;
  }
  /* A folded bot description's summary is its section's heading (#7284). */
  .details-section h3,
  .details-section :global(.details-collapsed summary) {
    font-size: 0.6875rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  .details-section :global(.details-note) {
    margin: 8px 0 0;
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .details-section :global(.details-note a) {
    color: var(--accent);
    overflow-wrap: anywhere;
  }
</style>
