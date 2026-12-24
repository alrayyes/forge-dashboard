<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect } from "storybook/test";
  import SubIssuesChip from "./SubIssuesChip.svelte";

  // How far an issue's sub-issues are, on its row (#8047). Dummy data only.
  const { Story } = defineMeta({
    title: "Rows/SubIssuesChip",
    component: SubIssuesChip,
  });

  let opened = 0;

  const STATES = [
    { done: 0, total: 4 },
    { done: 3, total: 7 },
    { done: 5, total: 5 },
  ];

  async function expectStates(el: HTMLElement) {
    const chips = [...el.querySelectorAll(".attr-chip.sub-issues")];
    await expect(chips.map((chip) => chip.textContent?.trim())).toEqual(
      STATES.map((s) => `${s.done} of ${s.total} done`),
    );
    const { violations } = await axe.run(el);
    await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }
</script>

<Story
  asChild
  name="Pressable, opens the dialog at the sub-issues"
  play={async ({ canvasElement }) => {
    const chip = canvasElement.querySelector<HTMLButtonElement>(
      "button.attr-chip.sub-issues",
    );
    await expect(chip?.getAttribute("aria-haspopup")).toBe("dialog");
    chip?.click();
    await expect(opened).toBe(1);
    const { violations } = await axe.run(canvasElement);
    await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }}
>
  <div style="padding: 24px 12px">
    <SubIssuesChip done={3} total={7} id="chip" onpress={() => (opened += 1)} />
  </div>
</Story>

<Story
  asChild
  name="None, some and all done"
  play={async ({ canvasElement }) => expectStates(canvasElement)}
>
  <div style="display: flex; gap: 12px; flex-wrap: wrap; padding: 24px 12px">
    {#each STATES as s (s.done)}
      <SubIssuesChip {...s} />
    {/each}
  </div>
</Story>
