<script lang="ts" module>
  import { releasesState } from "./releases-state.svelte.js";

  // The page's name, for its heading and its tab title. Releases is named by
  // the tab it shows (#9158).
  export function sectionHeading(view: string): string {
    return view === "issues"
      ? "Issues"
      : view === "releases"
        ? releasesState.tab === "published"
          ? "Published releases"
          : "Waiting to ship"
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

  // While the header sticks to the top of the screen, a focused control must
  // scroll in below it (WCAG 2.2 SC 2.4.11), so its measured height goes to
  // the page's scroll padding (style.css). A released header lends nothing.
  let head: HTMLDivElement | undefined = $state();
  $effect(() => {
    if (!head) return;
    const el = head;
    const root = document.documentElement;
    const publish = () => {
      if (getComputedStyle(el).position === "sticky") {
        root.style.setProperty("--board-head-h", `${el.offsetHeight}px`);
      } else {
        root.style.removeProperty("--board-head-h");
      }
    };
    publish();
    const watch = new ResizeObserver(publish);
    watch.observe(el);
    return () => {
      watch.disconnect();
      root.style.removeProperty("--board-head-h");
    };
  });
</script>

<div class="board-head {extra}" bind:this={head}>
  <h1>{heading}</h1>
  <div class="board-head-controls">
    {@render controls?.()}
  </div>
  {@render after?.()}
</div>
