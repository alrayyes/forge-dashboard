<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect } from "storybook/test";
  import OutsideContributorChip from "./OutsideContributorChip.svelte";

  // The mark on a row someone else wrote (#8048). Dummy data only.
  const { Story } = defineMeta({
    title: "Rows/OutsideContributorChip",
    component: OutsideContributorChip,
  });

  async function expectChips(el: HTMLElement) {
    const chips = [...el.querySelectorAll(".attr-chip.outside")];
    await expect(chips.map((chip) => chip.textContent?.trim())).toEqual([
      "Outside contributor",
      "First-time contributor",
    ]);
    const { violations } = await axe.run(el);
    await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }
</script>

<Story
  asChild
  name="Plain and first-time, and nobody to mark"
  play={async ({ canvasElement }) => expectChips(canvasElement)}
>
  <div style="display: flex; gap: 12px; flex-wrap: wrap; padding: 24px 12px">
    <OutsideContributorChip item={{ authorIsMe: false }} />
    <OutsideContributorChip
      item={{ authorIsMe: false, firstContribution: true }}
    />
    <OutsideContributorChip item={{ authorIsMe: true }} />
  </div>
</Story>

<Story
  asChild
  name="Waiting for a reply"
  play={async ({ canvasElement }) => {
    const chip = canvasElement.querySelector(".attr-chip.outside");
    await expect(chip?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Outside contributor · no reply for 12 days",
    );
    const { violations } = await axe.run(canvasElement);
    await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }}
>
  <div style="display: flex; gap: 12px; flex-wrap: wrap; padding: 24px 12px">
    <OutsideContributorChip item={{ authorIsMe: false }} waiting={12} />
  </div>
</Story>
