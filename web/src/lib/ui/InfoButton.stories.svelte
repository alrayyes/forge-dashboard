<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, userEvent, within } from "storybook/test";
  import InfoButton from "./InfoButton.svelte";

  const { Story } = defineMeta({
    title: "InfoButton",
    component: InfoButton,
  });
</script>

{#snippet explanation()}
  Rebase bots sends Dependabot and Renovate pull requests their own rebase when
  they fall behind.
{/snippet}

<!-- Closed: a named button, nothing shown, nothing opens on hover. -->
<Story
  name="Closed"
  args={{ label: "About rebase bots", children: explanation }}
  play={async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole("button", {
      name: "About rebase bots",
    });
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await userEvent.hover(button);
    await expect(button).toHaveAttribute("aria-expanded", "false");
  }}
/>

<!-- Open: a press shows the explanation, Escape closes it again. -->
<Story
  name="Open"
  args={{ label: "About rebase bots", children: explanation }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const button = canvas.getByRole("button", { name: "About rebase bots" });
    await userEvent.click(button);
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByRole("status")).toHaveTextContent(
      "their own rebase",
    );
    await userEvent.keyboard("{Escape}");
    await expect(button).toHaveAttribute("aria-expanded", "false");
  }}
/>
