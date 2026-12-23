<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, fn, userEvent, within } from "storybook/test";
  import RefChip from "./RefChip.svelte";

  const { Story } = defineMeta({
    title: "RefChip",
    component: RefChip,
    args: { icon: "tag", text: "v2.4.1" },
    parameters: { a11y: { test: "error" } },
  });
</script>

<!-- A release tag or deployed version: the tag icon and the name. -->
<Story
  name="Tag"
  play={async ({ canvasElement }) => {
    await expect(canvasElement.querySelector(".ref-chip")).toHaveTextContent(
      "v2.4.1",
    );
    await expect(canvasElement.querySelector("svg")).not.toBeNull();
  }}
/>

<!-- A branch name: a screen reader hears "Branch main". -->
<Story
  name="Branch"
  args={{ icon: "branch", text: "main", prefix: "Branch" }}
  play={async ({ canvasElement }) => {
    await expect(canvasElement.querySelector(".ref-chip")).toHaveTextContent(
      "Branch main",
    );
    await expect(canvasElement.querySelector(".sr-only")).toHaveTextContent(
      "Branch",
    );
  }}
/>

<!-- A commit has no tag to draw, so the chip has no icon. -->
<Story
  name="No icon"
  args={{ icon: undefined, text: "d98f3c2" }}
  play={async ({ canvasElement }) => {
    await expect(canvasElement.querySelector("svg")).toBeNull();
  }}
/>

<!-- The latest release tag: a button that opens the release dialog. -->
<Story
  name="Button"
  args={{
    haspopup: true,
    label: "Latest release v2.4.1, open details",
    onclick: fn(),
  }}
  play={async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole("button", {
      name: "Latest release v2.4.1, open details",
    });
    await userEvent.click(button);
    await expect(args.onclick).toHaveBeenCalledTimes(1);
  }}
/>

<!-- A long name is cut to one line. -->
<Story
  name="Long name"
  args={{
    icon: "branch",
    text: "feature/a-very-long-branch-name-that-goes-on-and-on-and-on-and-on-and-on",
  }}
  decorators={[]}
  play={async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector(".ref-chip-text"),
    ).toBeInTheDocument();
  }}
/>
