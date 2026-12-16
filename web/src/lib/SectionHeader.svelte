<script lang="ts" module>
  // The page's name, for its heading and its tab title.
  export function sectionHeading(view: string): string {
    return view === "issues"
      ? "Issues"
      : view === "releases"
        ? "Releases"
        : view === "bots"
          ? "Bots"
          : "Pull requests";
  }
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  // The one section header of an overview page (#5896): the heading, then what
  // the page puts beside it, then anything that belongs under it. The page
  // draws the panel and this goes first inside it, so the heading names the
  // panel and Tab reaches the controls in the order they are read.
  let {
    heading,
    class: extra = "",
    controls,
    after,
  }: {
    heading: string;
    // The page's own class, for what its styles reach by name.
    class?: string;
    controls?: Snippet;
    after?: Snippet;
  } = $props();
</script>

<div class="board-head {extra}">
  <h1>{heading}</h1>
  <div class="board-head-controls">
    {@render controls?.()}
  </div>
  {@render after?.()}
</div>
