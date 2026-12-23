<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";

  // The one control for a yes-or-no filter (#8334): Show drafts, Hide
  // Dependency Dashboard, "N hidden". A toggle button, not a checkbox or a
  // switch: the name stays fixed and `aria-pressed` carries the state (ARIA
  // APG, Button pattern), as it does on every pill. It draws as a filter pill,
  // so size, tint, focus ring and the 44px phone hit area come from there. A
  // choice among several options is a pill group, never this (CONTRIBUTING.md,
  // "Filter controls").
  let {
    pressed,
    class: className = "",
    children,
    ...rest
  }: {
    pressed: boolean;
    children: Snippet;
  } & Omit<HTMLButtonAttributes, "aria-pressed"> = $props();
</script>

<button
  type="button"
  {...rest}
  class="filter-pill filter-toggle {className}"
  aria-pressed={pressed}
>
  {@render children()}
</button>
