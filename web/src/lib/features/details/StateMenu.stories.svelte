<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, userEvent, within } from "storybook/test";
  import StateMenu from "./StateMenu.svelte";

  // The issue state menu with an icon before each item (#8256). The pull
  // request menu draws none. Each story opens the menu, so the picture shows
  // the items.
  const { Story } = defineMeta({
    title: "StateMenu",
    component: StateMenu,
    parameters: { layout: "padded" },
  });

  const run = () => {};

  const open = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: /change state/ }),
    );
  };

  const icons = (root: HTMLElement) =>
    root.querySelectorAll('[role="menuitem"] svg').length;
</script>

<Story
  name="Issue, close reasons"
  args={{
    menu: {
      label: "Open",
      items: [
        { id: "a", label: "Close as completed", icon: "check-circle", run },
        { id: "b", label: "Close as not planned", icon: "not-planned", run },
        { id: "c", label: "Close with a comment", icon: "comment", run },
      ],
    },
  }}
  play={async (ctx) => {
    await open(ctx);
    await expect(icons(ctx.canvasElement)).toBe(3);
  }}
/>
<Story
  name="Issue, no close reasons"
  args={{
    menu: {
      label: "Open",
      items: [
        { id: "a", label: "Close issue", icon: "check-circle", run },
        { id: "c", label: "Close with a comment", icon: "comment", run },
      ],
    },
  }}
  play={async (ctx) => {
    await open(ctx);
    await expect(icons(ctx.canvasElement)).toBe(2);
  }}
/>
<Story
  name="Closed issue"
  args={{
    menu: {
      label: "Closed",
      items: [{ id: "r", label: "Reopen issue", icon: "reopen", run }],
    },
  }}
  play={async (ctx) => {
    await open(ctx);
    await expect(icons(ctx.canvasElement)).toBe(1);
  }}
/>
<Story
  name="Pull request, unchanged"
  args={{
    menu: {
      label: "Open",
      alongside: true,
      items: [
        { id: "p", label: "Close pull request", run },
        { id: "c", label: "Close with a comment", run },
      ],
    },
  }}
  play={async (ctx) => {
    await open(ctx);
    await expect(icons(ctx.canvasElement)).toBe(0);
  }}
/>
