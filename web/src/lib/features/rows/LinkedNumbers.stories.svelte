<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect, fn } from "storybook/test";
  import { type ClosingIssue, closingRow } from "#lib/closing-issues.js";
  import { createTitleHover } from "#lib/title-hover.js";
  import ItemPills from "#lib/ui/ItemPills.svelte";
  import type { PillRow } from "#lib/ui/pill-model.js";
  import TitleAndLabels from "./TitleAndLabels.svelte";

  // A pull request row's linked numbers (#5888): a lead word, then plain
  // numbers after the label chips, with a struck-through closed issue and a
  // counted "+N" for the rest.

  const { Story } = defineMeta({
    title: "Rows/Linked numbers",
    component: ItemPills,
  });

  const REPO = "alrayyes/app";
  const issue = (
    number: number,
    over: Partial<ClosingIssue> = {},
  ): ClosingIssue => ({
    repo: REPO,
    number,
    url: `https://example.com/issues/${number}`,
    pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
    state: "open",
    ...over,
  });

  const closes = [issue(12), issue(14, { state: "closed" })];
  const refs = [
    issue(21, { relation: "refs" }),
    issue(22, { relation: "refs" }),
    issue(23, { relation: "refs" }),
  ];
  const labels = [
    { name: "kind/bug", color: "d73a4a" },
    { name: "topic/web", color: "008672" },
  ];
  const detailsRef = {
    owner: "o",
    repo: "r",
    number: 7,
    kind: "pull",
  } as never;

  const rows = (...lists: ClosingIssue[][]) =>
    lists.map((list, i) =>
      closingRow(i === 0 ? "story" : "story:refs", REPO, list),
    ) as unknown as PillRow<unknown>[];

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

  const leads = (el: HTMLElement) =>
    [...el.querySelectorAll(".linked-pr-lead")].map((l) =>
      l.textContent?.trim(),
    );

  async function expectGrammar(canvasElement: HTMLElement, phone = false) {
    // Closes once, Refs once: the first three numbers share the room.
    await expect(leads(canvasElement)).toEqual(["Closes", "Refs"]);
    const numbers = [
      ...canvasElement.querySelectorAll<HTMLElement>(".linked-pr"),
    ];
    await expect(
      numbers.map((n) => n.textContent?.replace(/\s+/g, " ").trim()),
    ).toEqual(["#12", "#14 closed", "#21"]);
    // A closed number is struck through, and a word says why.
    const closed = numbers[1];
    await expect(closed.querySelector(".linked-pr-closed")?.textContent).toBe(
      "closed",
    );
    const struck = closed.querySelector<HTMLElement>(".linked-pr-struck");
    if (!struck) throw new Error("the closed number has no struck part");
    await expect(getComputedStyle(struck).textDecorationLine).toContain(
      "line-through",
    );
    const more = canvasElement.querySelector(".linked-pr-more");
    await expect(more?.textContent?.trim()).toBe("+2");
    await expectLeadsWithNumbers(canvasElement, phone);
    await expectApart(canvasElement);
    await expectClean(canvasElement);
  }

  // A lead word wraps with its first number: "Refs" never ends a line with its
  // number on the next (#5888's mockups).
  // On a phone the row is checked at every width from 300 to the story's,
  // since where a line breaks moves with the width.
  async function expectLeadsWithNumbers(el: HTMLElement, sweep: boolean) {
    const cell = el.querySelector<HTMLElement>(".title-cell");
    if (!cell) throw new Error("the row draws no title cell");
    const own = cell.style.width;
    const widths = sweep ? [300, 310, 320, 330, 340, 350, 360, 370, 380] : [];
    for (const width of [...widths, 0]) {
      cell.style.width = width ? `${width}px` : own;
      await expectLeadsShareLines(el);
    }
    cell.style.width = own;
  }

  async function expectLeadsShareLines(el: HTMLElement) {
    for (const lead of el.querySelectorAll(".linked-pr-lead")) {
      const next = lead.nextElementSibling;
      const number = next?.matches(".linked-pr")
        ? next
        : next?.querySelector(".linked-pr");
      if (!number) throw new Error("no number follows the lead word");
      const middle = (e: Element) => {
        const r = e.getBoundingClientRect();
        return r.top + r.height / 2;
      };
      await expect(Math.abs(middle(lead) - middle(number))).toBeLessThan(8);
    }
  }

  // The reference reads as a plain link, apart from the outlined label chips
  // (criterion 7): no border, no fill, the accent colour, and not a chip.
  async function expectApart(canvasElement: HTMLElement) {
    const chip = canvasElement.querySelector<HTMLElement>(".label-chip");
    const ref = canvasElement.querySelector<HTMLElement>(".linked-pr");
    if (!chip || !ref) throw new Error("the row draws no chip or no number");
    const chipLook = getComputedStyle(chip);
    const refLook = getComputedStyle(ref);
    await expect(ref.classList.contains("label-chip")).toBe(false);
    await expect(chipLook.borderTopWidth).toBe("1px");
    await expect(chipLook.borderTopColor).not.toBe("rgba(0, 0, 0, 0)");
    await expect(refLook.borderTopColor).toBe("rgba(0, 0, 0, 0)");
    await expect(refLook.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    await expect(refLook.color).not.toBe(chipLook.color);
    await expect(refLook.borderRadius).not.toBe(chipLook.borderRadius);
  }
</script>

{#snippet row(width: string)}
  <div
    class="title-cell"
    style="display: flex; flex-wrap: wrap; gap: 6px; padding: 24px; align-items: center; box-sizing: border-box; width: {width}"
  >
    <TitleAndLabels
      item={{ number: 7, title: "Fix the thing", labels }}
      triggerId="story-row"
      {detailsRef}
      prefetch={{ enter: fn(), leave: fn() }}
      titleHover={createTitleHover()}
      onOpen={fn()}
    />
    <ItemPills rows={rows(closes, refs)} onopen={fn()} onmore={fn()} />
  </div>
{/snippet}

<!-- Two chips, Closes with a closed number, Refs, and a +2 for the rest. -->
<Story
  asChild
  name="Closes, Refs, a closed number and a +N, light, 1280 px"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => expectGrammar(canvasElement)}
>
  {@render row("1280px")}
</Story>

<Story
  asChild
  name="Closes, Refs, a closed number and a +N, dark, 1280 px"
  beforeEach={() => theme("dark")}
  play={async ({ canvasElement }) => expectGrammar(canvasElement)}
>
  {@render row("1280px")}
</Story>

<Story
  asChild
  name="Closes, Refs, a closed number and a +N, light, 390 px"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => expectGrammar(canvasElement, true)}
>
  {@render row("390px")}
</Story>

<Story
  asChild
  name="Closes, Refs, a closed number and a +N, dark, 390 px"
  beforeEach={() => theme("dark")}
  play={async ({ canvasElement }) => expectGrammar(canvasElement, true)}
>
  {@render row("390px")}
</Story>
