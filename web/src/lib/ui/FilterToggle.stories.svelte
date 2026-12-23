<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { createRawSnippet } from "svelte";
  import { expect, within } from "storybook/test";
  import FilterToggle from "./FilterToggle.svelte";

  const label = createRawSnippet(() => ({
    render: () => "<span>Show drafts</span>",
  }));

  const { Story } = defineMeta({
    title: "FilterToggle",
    component: FilterToggle,
    args: { pressed: false, children: label },
    parameters: { a11y: { test: "error" } },
  });
</script>

<!-- Off: a button whose pressed state is false, no tint. -->
<Story
  name="Off"
  play={async ({ canvasElement }) => {
    const toggle = within(canvasElement).getByRole("button", {
      name: "Show drafts",
    });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
  }}
/>

<!-- On: same name, pressed true, the shared accent tint. -->
<Story
  name="On"
  args={{ pressed: true }}
  play={async ({ canvasElement }) => {
    const toggle = within(canvasElement).getByRole("button", {
      name: "Show drafts",
    });
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
  }}
/>
