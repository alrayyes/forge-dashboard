<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, fn, userEvent, within } from "storybook/test";
  import ClearFiltersButton from "./ClearFiltersButton.svelte";

  const { Story } = defineMeta({
    title: "ClearFiltersButton",
    component: ClearFiltersButton,
    args: { onclick: fn() },
  });
</script>

<Story
  name="With a filter set"
  play={async ({ canvasElement, args }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Clear filters" }),
    );
    await expect(args.onclick).toHaveBeenCalledOnce();
  }}
/>

<Story
  name="Nothing to clear"
  args={{ disabled: true }}
  play={async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: "Clear filters" }),
    ).toBeDisabled();
  }}
/>
