<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect, fn, userEvent } from "storybook/test";
  import { type ClosingIssue, closingRow } from "#lib/closing-issues.js";
  import { createTitleHover } from "#lib/ui/title-hover.js";
  import ItemPills from "#lib/ui/ItemPills.svelte";
  import TitleAndLabels from "./TitleAndLabels.svelte";

  // A row's linked numbers (#5888): each relation said once, then bare
  // numbers on the labels line after the label chips. "Closes" is strong,
  // "Refs" is muted, a closed issue's number is struck through, and every
  // number past the third waits behind a "+N".

  const { Story } = defineMeta({
    title: "Rows/LinkedNumbers",
    component: ItemPills,
  });

  const REPO = "demo-owner/demo-repo";
  const issue = (
    number: number,
    over: Partial<ClosingIssue> = {},
  ): ClosingIssue => ({
    repo: REPO,
    number,
    url: `https://example.com/issues/${number}`,
    pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
    state: "open",
    title: `Demo issue ${number}`,
    ...over,
  });

  const labels = [
    { name: "kind/bug", color: "d73a4a" },
    { name: "documentation", color: "0075ca" },
  ];
  const detailsRef = {
    owner: "o",
    repo: "r",
    number: 7,
    kind: "pull",
  } as never;

  // Four numbers over two relations: three show, one waits behind "+1".
  const rows = [
    closingRow("closes", REPO, [
      issue(12, { kind: "issue" }),
      issue(13, { state: "closed", kind: "issue" }),
    ]),
    closingRow("refs", REPO, [
      issue(21, { relation: "refs", kind: "issue" }),
      issue(22, { relation: "refs" }),
    ]),
  ];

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

  const onmore = fn();

  async function play(canvasElement: HTMLElement, phone = false) {
    const leads = [...canvasElement.querySelectorAll(".linked-pr-lead")];
    await expect(leads.map((l) => l.textContent?.trim())).toEqual([
      "Closes",
      "Refs",
    ]);
    await expect(leads[0].classList.contains("strong")).toBe(true);
    await expect(leads[1].classList.contains("muted")).toBe(true);
    // The tones are what is drawn: Refs is lighter in colour and in weight.
    const strong = getComputedStyle(leads[0]);
    const muted = getComputedStyle(leads[1]);
    await expect(strong.color).not.toBe(muted.color);
    await expect(Number(muted.fontWeight)).toBeLessThan(
      Number(strong.fontWeight),
    );

    const numbers = [...canvasElement.querySelectorAll(".linked-ref")];
    await expect(numbers).toHaveLength(3);
    // Each number says it is an issue's; the "+N" stands for several.
    await expect(
      canvasElement.querySelectorAll(
        '.linked-ref .kind-icon[data-kind="issue"]',
      ),
    ).toHaveLength(3);
    await expect(
      canvasElement.querySelector(".linked-pr-more .kind-icon"),
    ).toBeNull();
    // The closed number is struck through and says why in text.
    const struck = numbers[1].querySelector(".linked-pr-struck");
    await expect(struck?.textContent?.trim()).toBe("#13");
    await expect(
      numbers[1].querySelector(".linked-pr-closed")?.textContent?.trim(),
    ).toBe("closed");
    await expect(getComputedStyle(struck!).textDecorationLine).toBe(
      "line-through",
    );
    await expect(
      canvasElement.querySelectorAll(".linked-pr-closed"),
    ).toHaveLength(1);
    // The word is for a screen reader: it takes no room on the line.
    const word = numbers[1].querySelector(".linked-pr-closed")!;
    await expect(word.getBoundingClientRect().width).toBeLessThanOrEqual(1);

    // The numbers are drawn apart from a label chip (#5872): a chip is an
    // outlined pill, a number has a transparent edge and the link colour.
    const chip = getComputedStyle(canvasElement.querySelector(".label-chip")!);
    const number = getComputedStyle(numbers[0]);
    await expect(chip.borderTopWidth).not.toBe("0px");
    await expect(chip.borderTopColor).not.toBe("rgba(0, 0, 0, 0)");
    await expect(number.borderTopColor).toBe("rgba(0, 0, 0, 0)");
    await expect(number.color).not.toBe(chip.color);

    const more =
      canvasElement.querySelector<HTMLButtonElement>(".linked-pr-more");
    await expect(more?.textContent?.trim()).toBe("+1");
    onmore.mockClear();
    await userEvent.click(more!);
    await expect(onmore).toHaveBeenCalledTimes(1);

    await expectLeadsWithNumbers(canvasElement, phone);
    await expectClean(canvasElement);
  }

  const middle = (e: Element) => {
    const r = e.getBoundingClientRect();
    return r.top + r.height / 2;
  };

  // A lead word wraps with its first number: "Refs" never ends a line with
  // its number on the next (#5888's mockups). On a phone the row is checked at
  // every width from 300 up, since where a line breaks moves with the width.
  async function expectLeadsWithNumbers(el: HTMLElement, sweep: boolean) {
    const cell = el.querySelector<HTMLElement>(".title-cell");
    if (!cell) throw new Error("the row draws no title cell");
    const own = cell.style.width;
    const widths = sweep ? [300, 310, 320, 330, 340, 350, 360, 370, 380] : [];
    for (const width of [...widths, 0]) {
      cell.style.width = width ? `${width}px` : own;
      for (const lead of el.querySelectorAll(".linked-pr-lead")) {
        const next = lead.nextElementSibling;
        const number = next?.matches(".linked-pr")
          ? next
          : next?.querySelector(".linked-pr");
        if (!number) throw new Error("no number follows the lead word");
        await expect(Math.abs(middle(lead) - middle(number))).toBeLessThan(8);
      }
    }
    cell.style.width = own;
  }
</script>

{#snippet row(width = "auto")}
  <div
    class="title-cell"
    style="display: flex; flex-wrap: wrap; gap: 6px; padding: 24px; box-sizing: border-box; width: {width}"
  >
    <TitleAndLabels
      item={{ number: 7, title: "Fix the thing", labels }}
      triggerId="story-row"
      {detailsRef}
      prefetch={{ enter: fn(), leave: fn() }}
      titleHover={createTitleHover()}
      onOpen={fn()}
    />
    <ItemPills {rows} onopen={fn()} {onmore} />
  </div>
{/snippet}

<Story
  asChild
  name="Closes, Refs, a closed number and +N, light"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => play(canvasElement)}
>
  {@render row()}
</Story>

<Story
  asChild
  name="Closes, Refs, a closed number and +N, dark"
  beforeEach={() => theme("dark")}
  play={async ({ canvasElement }) => play(canvasElement)}
>
  {@render row()}
</Story>

<Story
  asChild
  name="Closes, Refs, a closed number and +N, light, 390 px"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => play(canvasElement, true)}
>
  {@render row("390px")}
</Story>

<Story
  asChild
  name="Closes, Refs, a closed number and +N, dark, 390 px"
  beforeEach={() => theme("dark")}
  play={async ({ canvasElement }) => play(canvasElement, true)}
>
  {@render row("390px")}
</Story>
