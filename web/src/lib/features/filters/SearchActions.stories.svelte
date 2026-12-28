<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, fn, userEvent, within } from "storybook/test";
  import SearchActions from "./SearchActions.svelte";

  // The end of a list's search row. filter-sheet.ts wires the Filters button
  // on the page, so here it only shows where the two sit.
  const { Story } = defineMeta({
    title: "SearchActions",
    component: SearchActions,
    args: { clear: { disabled: true } },
  });

  const onclick = fn();
</script>

<Story
  name="Nothing picked"
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Filters" })).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Clear filters" }),
    ).toBeDisabled();
  }}
/>

<Story
  name="With a filter set"
  args={{ clear: { onclick } }}
  play={async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Clear filters" }),
    );
    await expect(onclick).toHaveBeenCalledOnce();
  }}
/>
