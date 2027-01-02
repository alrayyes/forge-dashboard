<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";
  import { provideGroupKind, radioGroup } from "#lib/ui/pill-radio.js";

  // A labelled group of filter pills (#4279): the label is visible and names
  // the group. One choice at a time is a radio group (#8335); `multiple` is a
  // group of `aria-pressed` toggles. Other attributes land on the group itself, so a page can mark it (the pull
  // request page's `data-group`, `hidden`, and the class its sheet copy uses).
  let {
    label,
    id,
    hint,
    chosen = 0,
    multiple = false,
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
    // The group takes several choices: its pills are toggles, not radios.
    multiple?: boolean;
    children: Snippet;
  } & Omit<
    HTMLAttributes<HTMLDivElement>,
    "role" | "aria-labelledby"
  > = $props();

  provideGroupKind({
    get radio() {
      return !multiple;
    },
  });
</script>

<div
  {...rest}
  class="filter-group {className}"
  role={multiple ? "group" : "radiogroup"}
  {@attach multiple ? undefined : radioGroup}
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
