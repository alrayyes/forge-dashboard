<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";

  // A labelled group of filter pills (#4279): the label is visible and names
  // the group, and the pills are `aria-pressed` buttons, one choice at a time.
  // Other attributes land on the group itself, so a page can mark it (the pull
  // request page's `data-group`, `hidden`, and the class its sheet copy uses).
  let {
    label,
    id,
    hint,
    chosen = 0,
    class: className = "",
    children,
    ...rest
  }: {
    label: string;
    id: string;
    // A line that tells how to use a group, tied to it with aria-describedby,
    // and how many pills are chosen, for a group that takes several (#7611).
    hint?: string;
    chosen?: number;
    children: Snippet;
  } & Omit<
    HTMLAttributes<HTMLDivElement>,
    "role" | "aria-labelledby"
  > = $props();
</script>

<div
  {...rest}
  class="filter-group {className}"
  role="group"
  aria-labelledby="{id}-label"
  aria-describedby={hint
    ? chosen > 0
      ? `${id}-hint ${id}-badge`
      : `${id}-hint`
    : undefined}
>
  {#if hint}
    <span class="filter-group-head">
      <span class="filter-group-label" id="{id}-label">{label}</span>
      {#if chosen > 0}
        <span class="filter-group-badge" id="{id}-badge">
          {chosen}<span class="sr-only"> chosen</span>
        </span>
      {/if}
      <span class="filter-group-hint" id="{id}-hint">{hint}</span>
    </span>
  {:else}
    <span class="filter-group-label" id="{id}-label">{label}</span>
  {/if}
  <div class="filter-pills">
    {@render children()}
  </div>
</div>
