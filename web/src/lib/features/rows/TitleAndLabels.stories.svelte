<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect, fn, userEvent, within } from "storybook/test";
  import { createTitleHover } from "#lib/title-hover.js";
  import TitleAndLabels from "./TitleAndLabels.svelte";

  // A row's labels (#5890): two outlined chips with the forge's colour as a dot,
  // then a counted "+N" that opens a popover listing every label.

  const { Story } = defineMeta({
    title: "Rows/TitleAndLabels",
    component: TitleAndLabels,
  });

  const labels = [
    { name: "kind/bug", color: "d73a4a" },
    { name: "documentation", color: "0075ca" },
    { name: "good first issue", color: "7057ff" },
    { name: "topic/web", color: "008672" },
    { name: "wontfix", color: "ffffff" },
  ];

  const detailsRef = {
    owner: "o",
    repo: "r",
    number: 7,
    kind: "pull",
  } as never;

  // The stylesheet's dark tokens hang on the root's data-theme.
  function theme(value: "light" | "dark") {
    const root = document.documentElement;
    const before = root.getAttribute("data-theme");
    root.setAttribute("data-theme", value);

    return () => {
      if (before === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", before);
    };
  }

  async function expectClean(el: HTMLElement) {
    const { violations } = await axe.run(el);
    await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }

  async function expectPopover(canvasElement: HTMLElement) {
    const canvas = within(canvasElement);
    const more = canvas.getByRole("button", { name: "3 more labels" });
    await expect(more.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(more);
    await expect(more.getAttribute("aria-expanded")).toBe("true");
    const group = canvas.getByRole("group", { name: "All labels" });
    await expect(group.querySelectorAll(".label-chip")).toHaveLength(5);
    await expect(within(group).queryAllByRole("button")).toHaveLength(0);
    await expectClean(canvasElement);
    await userEvent.keyboard("{Escape}");
    await expect(more.getAttribute("aria-expanded")).toBe("false");
    await expect(document.activeElement).toBe(more);
  }
</script>

{#snippet row(shown: typeof labels)}
  <div class="title-cell" style="display: flex; gap: 6px; padding: 24px">
    <TitleAndLabels
      item={{ number: 7, title: "Fix the thing", labels: shown }}
      triggerId="story-row"
      activeLabel=""
      {detailsRef}
      prefetch={{ enter: fn(), leave: fn() }}
      titleHover={createTitleHover()}
      onOpen={fn()}
    />
  </div>
{/snippet}

<!-- Two labels fit, so no count follows. -->
<Story
  asChild
  name="Two labels, light"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => {
    await expect(canvasElement.querySelector(".label-more")).toBeNull();
    await expectClean(canvasElement);
  }}
>
  {@render row(labels.slice(0, 2))}
</Story>

<!-- Five labels: two chips, "+3", and the popover on click. -->
<Story
  asChild
  name="Five labels with the popover, light"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => expectPopover(canvasElement)}
>
  {@render row(labels)}
</Story>

<Story
  asChild
  name="Five labels with the popover, dark"
  beforeEach={() => theme("dark")}
  play={async ({ canvasElement }) => expectPopover(canvasElement)}
>
  {@render row(labels)}
</Story>
