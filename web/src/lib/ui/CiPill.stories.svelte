<script module lang="ts">
  import { defineMeta } from "@storybook/addon-svelte-csf";
  import axe from "axe-core";
  import { expect, userEvent } from "storybook/test";
  import CiPill from "./CiPill.svelte";
  import { ciPillModel } from "./ci-pill-model.js";

  // The CI pill: one fixed-size fill pill. A run shows its word and one count
  // and fills as checks finish; a finished run fills whole and shows the word.
  const { Story } = defineMeta({
    title: "CiPill",
    component: CiPill,
  });

  type Counts = {
    passed: number;
    running: number;
    waiting: number;
    failed: number;
    skipped?: number;
    cancelled?: number;
  };
  const all = (passed: number, running: number, waiting: number, failed = 0) =>
    ({ passed, running, waiting, failed }) satisfies Counts;

  // The state a board hands over, and the word and name it must show.
  const STATES = [
    {
      story: "Running",
      word: "Running",
      name: "Running. 12 of 44 checks done",
      model: ciPillModel({
        cls: "pending",
        glyph: "running",
        word: "Running",
        counts: all(12, 2, 30),
      }),
    },
    {
      story: "Queued",
      word: "Queued",
      name: "Queued. 0 of 5 checks done",
      model: ciPillModel({
        cls: "pending",
        glyph: "running",
        word: "Running",
        reportsQueued: true,
        counts: all(0, 0, 5),
      }),
    },
    {
      story: "Passed",
      word: "Passed",
      name: "Passed. 44 checks passed",
      model: ciPillModel({
        cls: "success",
        glyph: "success",
        word: "Passed",
        counts: all(44, 0, 0),
      }),
    },
    {
      story: "Failed",
      word: "Failed",
      name: "Failed. 4 of 44 checks failed",
      model: ciPillModel({
        cls: "failure",
        glyph: "failure",
        word: "Failed",
        counts: all(40, 0, 0, 4),
      }),
    },
    {
      story: "Failing",
      word: "Failing",
      name: "Failing. 13 of 44 checks done, 3 failed",
      model: ciPillModel({
        cls: "failure",
        glyph: "failure",
        word: "Failed",
        counts: all(10, 3, 28, 3),
      }),
    },
    {
      story: "Skipped",
      word: "Skipped",
      name: "Skipped. 3 checks skipped",
      model: ciPillModel({
        cls: "success",
        glyph: "success",
        word: "Passed",
        counts: { ...all(3, 0, 0), skipped: 3 },
      }),
    },
    {
      story: "Cancelled",
      word: "Cancelled",
      name: "Cancelled. 4 passed, 9 cancelled",
      model: ciPillModel({
        cls: "cancelled",
        glyph: "cancelled",
        word: "Cancelled",
        counts: { ...all(4, 0, 0), cancelled: 9 },
      }),
    },
    {
      story: "Approval",
      word: "Approval",
      name: "Approval. Waiting for workflow approval",
      model: ciPillModel({
        cls: "pending",
        glyph: "awaiting_approval",
        word: "Waiting for workflow approval",
        awaiting: true,
        counts: all(1, 0, 2),
      }),
    },
    {
      story: "No checks",
      word: "No checks",
      name: "No checks",
      model: ciPillModel({ cls: "none", glyph: "", word: "No checks" }),
    },
    {
      story: "Incomplete list",
      word: "Running",
      name: "Running. The list of checks is not complete yet.",
      model: ciPillModel({
        cls: "pending",
        glyph: "running",
        word: "Running",
        incomplete: true,
        counts: all(1, 1, 2),
      }),
    },
  ];

  const pill = (el: HTMLElement) => el.querySelector<HTMLElement>(".ci-pill");

  async function expectState(el: HTMLElement, word: string, name: string) {
    const found = pill(el) as HTMLElement;
    await expect(
      found.querySelector(".ci-label:not(.ci-label-over) .ci-word")
        ?.textContent,
    ).toBe(word);
    await expect(found.textContent?.replace(/\s+/g, " ").trim()).toContain(
      name.split(". ")[0],
    );
    await expect(found.getAttribute("title")).toBeNull();
  }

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

  // The popover (#6059): hover or keyboard focus opens it with the summary and
  // a line per state; axe finds nothing with it open, and it moves nothing.
  async function expectPopover(
    el: HTMLElement,
    summary: string,
    rows: string[],
    open: (pill: HTMLElement) => Promise<void>,
  ) {
    const pill = el.querySelector<HTMLElement>(".ci-pill")!;
    const before = pill.getBoundingClientRect();
    await open(pill);
    const tip = el.querySelector(".ci-tip");
    await expect(tip?.getAttribute("aria-hidden")).toBe("true");
    await expect(el.querySelector(".ci-tip-summary")?.textContent).toBe(
      summary,
    );
    await expect(
      [...el.querySelectorAll(".ci-tip-row")].map((r) => r.textContent?.trim()),
    ).toEqual(rows);
    const after = pill.getBoundingClientRect();
    await expect([after.width, after.height]).toEqual([
      before.width,
      before.height,
    ]);
    const results = await axe.run(el, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
    });
    await expect(results.violations).toEqual([]);
  }
  const hover = (pill: HTMLElement) => userEvent.hover(pill);
  const focus = async () => {
    await userEvent.tab();
  };

  // Every state is the same box, and none has an axe violation.
  async function expectEvery(el: HTMLElement) {
    const boxes = [...el.querySelectorAll<HTMLElement>(".ci-pill")].map((p) => {
      const r = p.getBoundingClientRect();
      return `${Math.round(r.width)}x${Math.round(r.height)}`;
    });
    await expect(boxes).toHaveLength(STATES.length);
    await expect(new Set(boxes).size).toBe(1);
    const results = await axe.run(el, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
    });
    await expect(results.violations).toEqual([]);
  }
</script>

{#snippet every()}
  <div style="display: grid; gap: 0.5rem; justify-items: start; padding: 1rem">
    {#each STATES as state (state.story)}
      <CiPill model={state.model} onopen={() => {}} />
    {/each}
  </div>
{/snippet}

<Story
  asChild
  name="Every state, light"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => expectEvery(canvasElement)}
>
  {@render every()}
</Story>

<Story
  asChild
  name="Every state, dark"
  beforeEach={() => theme("dark")}
  play={async ({ canvasElement }) => expectEvery(canvasElement)}
>
  {@render every()}
</Story>

<Story
  name="Running"
  args={{ model: STATES[0].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[0].word, STATES[0].name)}
/>

<Story
  name="Queued"
  args={{ model: STATES[1].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[1].word, STATES[1].name)}
/>

<Story
  name="Passed"
  args={{ model: STATES[2].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[2].word, STATES[2].name)}
/>

<Story
  name="Failed"
  args={{ model: STATES[3].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[3].word, STATES[3].name)}
/>

<Story
  name="Failing"
  args={{ model: STATES[4].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[4].word, STATES[4].name)}
/>

<Story
  name="Skipped"
  args={{ model: STATES[5].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[5].word, STATES[5].name)}
/>

<Story
  name="Cancelled"
  args={{ model: STATES[6].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[6].word, STATES[6].name)}
/>

<Story
  name="Approval"
  args={{ model: STATES[7].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[7].word, STATES[7].name)}
/>

<Story
  name="No checks"
  args={{ model: STATES[8].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[8].word, STATES[8].name)}
/>

<Story
  name="Incomplete list"
  args={{ model: STATES[9].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[9].word, STATES[9].name)}
/>

<!-- Room under the pill for the popover, so the story shows all of it. -->
<Story
  name="Popover, failed"
  args={{ model: STATES[3].model, onopen: () => {} }}
  parameters={{ layout: "padded" }}
  play={async ({ canvasElement }) =>
    expectPopover(
      canvasElement,
      "4 of 44 checks failed",
      ["4 checks failed", "40 checks passed"],
      hover,
    )}
/>

<Story
  name="Popover, failing"
  args={{ model: STATES[4].model, onopen: () => {} }}
  parameters={{ layout: "padded" }}
  play={async ({ canvasElement }) =>
    expectPopover(
      canvasElement,
      "13 of 44 checks done, 3 failed",
      [
        "3 checks failed",
        "3 checks running",
        "28 checks waiting",
        "10 checks passed",
      ],
      hover,
    )}
/>

<Story
  name="Popover, running, on keyboard focus"
  args={{ model: STATES[0].model, onopen: () => {} }}
  parameters={{ layout: "padded" }}
  play={async ({ canvasElement }) =>
    expectPopover(
      canvasElement,
      "12 of 44 checks done",
      ["2 checks running", "30 checks waiting", "12 checks passed"],
      focus,
    )}
/>

<Story
  name="Popover, list not complete"
  args={{ model: STATES[9].model, onopen: () => {} }}
  parameters={{ layout: "padded" }}
  play={async ({ canvasElement }) =>
    expectPopover(
      canvasElement,
      "The list of checks is not complete yet.",
      ["1 check running", "2 checks waiting", "1 check passed"],
      hover,
    )}
/>
