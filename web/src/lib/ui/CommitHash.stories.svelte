<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import CommitHash from "./CommitHash.svelte";

  // A main branch row's head commit: the short hash linked to its forge and the
  // button that copies the whole id (#6141). The 32px phone size needs a real
  // viewport; the component test covers it.
  const { Story } = defineMeta({
    title: "CommitHash",
    component: CommitHash,
  });

  const full = "d98f3c2a41b0e7c6f5d4a3b2c1d0e9f8a7b6c5d4";
</script>

<Story
  name="Linked with Copy"
  args={{
    short: "d98f3c2",
    full,
    url: `https://example.com/demo/app/commit/${full}`,
  }}
/>
<Story name="Hash only" args={{ short: "d98f3c2" }} />
