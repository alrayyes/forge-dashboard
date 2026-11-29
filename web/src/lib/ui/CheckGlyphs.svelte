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
