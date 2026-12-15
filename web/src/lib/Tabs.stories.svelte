<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, userEvent } from "storybook/test";
  import Tabs from "./Tabs.svelte";

  const { Story } = defineMeta({
    title: "Tabs",
    component: Tabs,
  });

  const tabs = [
    { id: "forge", label: "Forge actions" },
    { id: "api", label: "API requests" },
  ];
</script>

{#snippet panel(id: string)}
  <p>The {id} view.</p>
{/snippet}

<!-- The first tab selected; the second is out of the tab order. -->
<Story
  name="First tab selected"
  args={{ label: "Show", tabs, selected: "forge", onselect: () => {}, panel }}
/>

<!-- The second tab selected. -->
<Story
  name="Second tab selected"
  args={{ label: "Show", tabs, selected: "api", onselect: () => {}, panel }}
/>

<!-- Keyboard focus on the selected tab. -->
<Story
  name="Focused"
  args={{ label: "Show", tabs, selected: "forge", onselect: () => {}, panel }}
  play={async ({ canvasElement }) => {
    await userEvent.tab();
    await expect(document.activeElement).toBe(
      canvasElement.querySelector('[role="tab"][aria-selected="true"]'),
    );
  }}
/>
