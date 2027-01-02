<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { textMarks } from "#lib/ui/search-marks.js";
  import Marked from "./Marked.svelte";

  // What a search matched, inside <mark> (#8468). The flash after a typing
  // pause and the opening of a cut title need a real box and a real reader; the
  // component tests cover them.
  const { Story } = defineMeta({
    title: "Marked",
    component: Marked,
  });

  const title = "Merge queue: retry a merge after a failed merge";
</script>

<Story
  name="Every occurrence"
  args={{ text: title, ranges: textMarks(title, "merge") }}
/>
<Story name="Start of a number" args={{ text: "412", ranges: [[0, 2]] }} />
<Story name="Nothing matched" args={{ text: title, ranges: [] }} />
