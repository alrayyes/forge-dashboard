<!--
@component
The glyphs of one check state, as the pipeline panel draws them. Nothing for a
state with none. They are hidden from screen readers: the words beside them say
the state.
-->
<script lang="ts">
  import { CHECK_GLYPHS } from "../check-glyphs.js";

  let { state }: { state: string } = $props();
</script>

<!-- No whitespace between the glyphs, or a pill's text would gain a space. -->
{#each CHECK_GLYPHS[state] ?? [] as { name, body }}<svg
    viewBox="0 0 16 16"
    class="check-glyph check-glyph-{name}"
    data-glyph={name}
    aria-hidden="true"
    focusable="false"
  >
    <!-- nosemgrep: svelte-at-html -- body comes only from the static CHECK_GLYPHS constant in ../check-glyphs, never from forge data; state only picks the entry -->
    {@html body}
  </svg>{/each}

<style>
  /* The glyph carries its own paint (#7672, #7371): an outline in the current
     colour. Left to a container's rule, any place without one drew the
     browser's default black fill. :where() keeps specificity at zero, so a
     container may still set the size or the weight. */
  :global(:where(.check-glyph)) {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* Running draws two glyphs: the spinning arc, and a still clock for
     prefers-reduced-motion. Without this a container that misses the rules in
     style.css drew both, as two dots. */
  :global(:where(.check-glyph-clock)) {
    display: none;
  }
  :global(:where(.check-glyph-arc)) {
    animation: check-spin 1.2s linear infinite;
  }
  /* Only the arc of the failing and part-way queued glyphs turns; the mark
     inside stays. */
  @media (prefers-reduced-motion: no-preference) {
    :global(:where(.check-glyph-spin)) {
      transform-origin: 8px 8px;
      animation: check-spin 1.2s linear infinite;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    :global(:where(.check-glyph-arc)) {
      display: none;
    }
    :global(:where(.check-glyph-clock)) {
      display: block;
    }
  }
</style>
